import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { AssetTypeSchema, LedgerEntryInputSchema, SnapshotInputSchema } from "./finance.js";
import type { LedgerEntryInput, PositionInput, SnapshotInput } from "./finance.js";

export interface CsvValidationIssue {
  row: number;
  message: string;
}

export interface BrokerageInstrumentMetadata {
  code: string;
  name: string;
  assetType: PositionInput["assetType"];
  primarySector: string;
  sectors: string[];
}

export interface ParsedSnapshotCsv {
  rowCount: number;
  snapshots: SnapshotInput[];
  errors: CsvValidationIssue[];
  preview: Record<string, string>[];
}

export interface ParsedLedgerCsv {
  rowCount: number;
  ledgerEntries: LedgerEntryInput[];
  instruments: BrokerageInstrumentMetadata[];
  errors: CsvValidationIssue[];
  preview: Record<string, string>[];
}

const snapshotColumns = [
  "business_date",
  "total_assets",
  "cash",
  "notes",
  "source",
  "code",
  "name",
  "asset_type",
  "primary_sector",
  "sectors",
  "quantity",
  "unit_price",
  "market_value",
  "cost_basis",
] as const;

const ledgerColumns = [
  "business_date",
  "type",
  "code",
  "amount",
  "quantity",
  "unit_price",
  "fee",
  "tax",
  "note",
  "instrument_name",
  "instrument_asset_type",
  "instrument_primary_sector",
  "instrument_sectors",
] as const;

export function parseSnapshotCsv(content: string): ParsedSnapshotCsv {
  const parsedRows = parseRows(content);
  if (!parsedRows.ok) {
    return { rowCount: 0, snapshots: [], errors: [{ row: 0, message: parsedRows.error }], preview: [] };
  }

  const rows = parsedRows.rows;
  const errors: CsvValidationIssue[] = [];
  const groups = new Map<string, SnapshotInput>();

  rows.forEach((row, index) => {
    try {
      const businessDate = cell(row, "business_date", "date", "日期");
      if (!businessDate) throw new Error("缺少 business_date。");
      const metadata: Pick<SnapshotInput, "totalAssets" | "cash" | "notes" | "source"> = {
        totalAssets: cell(row, "total_assets", "总资产"),
        cash: cell(row, "cash", "现金"),
        notes: cell(row, "notes", "备注"),
        source: SnapshotInputSchema.shape.source.parse(cell(row, "source", "来源") || "csv"),
      };
      const current: SnapshotInput = groups.get(businessDate) || {
        businessDate,
        ...metadata,
        positions: [],
      };

      if (groups.has(businessDate)) assertSnapshotMetadataMatches(current, metadata);

      const code = cell(row, "code", "证券代码");
      if (code) {
        current.positions.push({
          code,
          name: cell(row, "name", "证券名称"),
          assetType: AssetTypeSchema.exclude(["CASH"]).parse(cell(row, "asset_type", "资产类型").toUpperCase()),
          primarySector: cell(row, "primary_sector", "sector", "板块") || "未分类",
          sectors: parseSectorList(cell(row, "sectors", "标签")),
          quantity: cell(row, "quantity", "数量"),
          unitPrice: cell(row, "unit_price", "价格"),
          marketValue: cell(row, "market_value", "市值"),
          costBasis: cell(row, "cost_basis", "成本"),
        });
      }
      groups.set(businessDate, current);
    } catch (error) {
      errors.push({ row: index + 2, message: errorMessage(error) });
    }
  });

  const snapshots: SnapshotInput[] = [];
  for (const snapshot of groups.values()) {
    const parsed = SnapshotInputSchema.safeParse(snapshot);
    if (parsed.success) snapshots.push(parsed.data);
    else errors.push({
      row: 0,
      message: `${snapshot.businessDate}: ${parsed.error.issues.map((issue) => issue.message).join("; ")}`,
    });
  }

  return { rowCount: rows.length, snapshots, errors, preview: rows };
}

export function parseLedgerCsv(content: string): ParsedLedgerCsv {
  const parsedRows = parseRows(content);
  if (!parsedRows.ok) {
    return { rowCount: 0, ledgerEntries: [], instruments: [], errors: [{ row: 0, message: parsedRows.error }], preview: [] };
  }

  const rows = parsedRows.rows;
  const errors: CsvValidationIssue[] = [];
  const ledgerEntries: LedgerEntryInput[] = [];
  const instrumentsByCode = new Map<string, BrokerageInstrumentMetadata>();

  rows.forEach((row, index) => {
    const instrumentCode = cell(row, "code", "证券代码") || undefined;
    const parsed = LedgerEntryInputSchema.safeParse({
      businessDate: cell(row, "business_date", "date", "日期"),
      type: cell(row, "type", "类型").toUpperCase(),
      instrumentCode,
      amount: cell(row, "amount", "金额"),
      quantity: cell(row, "quantity", "数量") || undefined,
      unitPrice: cell(row, "unit_price", "价格") || undefined,
      fee: cell(row, "fee", "手续费") || "0",
      tax: cell(row, "tax", "税费") || "0",
      note: cell(row, "note", "备注"),
    });
    if (parsed.success) ledgerEntries.push(parsed.data);
    else errors.push({
      row: index + 2,
      message: parsed.error.issues.map((issue) => issue.message).join("; "),
    });

    const instrumentName = cell(row, "instrument_name");
    if (!instrumentCode || !instrumentName) return;
    try {
      const metadata: BrokerageInstrumentMetadata = {
        code: instrumentCode,
        name: instrumentName,
        assetType: AssetTypeSchema.exclude(["CASH"]).parse(cell(row, "instrument_asset_type").toUpperCase()),
        primarySector: cell(row, "instrument_primary_sector") || "未分类",
        sectors: parseSectorList(cell(row, "instrument_sectors")),
      };
      const existing = instrumentsByCode.get(instrumentCode);
      if (existing && JSON.stringify(existing) !== JSON.stringify(metadata)) {
        throw new Error(`证券 ${instrumentCode} 的元数据不一致。`);
      }
      instrumentsByCode.set(instrumentCode, metadata);
    } catch (error) {
      errors.push({ row: index + 2, message: errorMessage(error) });
    }
  });

  return {
    rowCount: rows.length,
    ledgerEntries,
    instruments: [...instrumentsByCode.values()],
    errors,
    preview: rows,
  };
}

export function stringifySnapshotCsv(snapshots: SnapshotInput[]): string {
  const records: Record<(typeof snapshotColumns)[number], string>[] = [];
  for (const snapshot of snapshots) {
    const positions = snapshot.positions.length > 0 ? snapshot.positions : [null];
    for (const position of positions) {
      records.push({
        business_date: snapshot.businessDate,
        total_assets: snapshot.totalAssets,
        cash: snapshot.cash,
        notes: snapshot.notes,
        source: snapshot.source,
        code: position?.code || "",
        name: position?.name || "",
        asset_type: position?.assetType || "",
        primary_sector: position?.primarySector || "",
        sectors: position ? JSON.stringify(position.sectors) : "",
        quantity: position?.quantity || "",
        unit_price: position?.unitPrice || "",
        market_value: position?.marketValue || "",
        cost_basis: position?.costBasis || "",
      });
    }
  }
  return stringify(records, { header: true, columns: snapshotColumns, record_delimiter: "\n" });
}

export function stringifyLedgerCsv(
  entries: Array<{ input: LedgerEntryInput; instrument?: BrokerageInstrumentMetadata }>,
): string {
  const records = entries.map(({ input, instrument }) => ({
    business_date: input.businessDate,
    type: input.type,
    code: input.instrumentCode || "",
    amount: input.amount,
    quantity: input.quantity || "",
    unit_price: input.unitPrice || "",
    fee: input.fee || "0",
    tax: input.tax || "0",
    note: input.note,
    instrument_name: instrument?.name || "",
    instrument_asset_type: instrument?.assetType || "",
    instrument_primary_sector: instrument?.primarySector || "",
    instrument_sectors: instrument ? JSON.stringify(instrument.sectors) : "",
  }));
  return stringify(records, { header: true, columns: ledgerColumns, record_delimiter: "\n" });
}

function parseRows(content: string):
  | { ok: true; rows: Record<string, string>[] }
  | { ok: false; error: string } {
  try {
    return {
      ok: true,
      rows: parse(content, {
        columns: true,
        bom: true,
        skip_empty_lines: true,
        trim: true,
        relax_column_count: true,
      }) as Record<string, string>[],
    };
  } catch (error) {
    return { ok: false, error: `CSV 解析失败：${errorMessage(error)}` };
  }
}

function assertSnapshotMetadataMatches(
  current: SnapshotInput,
  candidate: Pick<SnapshotInput, "totalAssets" | "cash" | "notes" | "source">,
): void {
  if (
    current.totalAssets !== candidate.totalAssets
    || current.cash !== candidate.cash
    || current.notes !== candidate.notes
    || current.source !== candidate.source
  ) {
    throw new Error(`日期 ${current.businessDate} 的总资产、现金、备注或来源不一致。`);
  }
}

function parseSectorList(value: string): string[] {
  if (!value) return [];
  if (value.startsWith("[")) {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) {
      throw new Error("sectors JSON 必须是字符串数组。");
    }
    return parsed.map((item) => item.trim()).filter(Boolean);
  }
  return value.split(/[|;]/).map((item) => item.trim()).filter(Boolean);
}

function cell(row: Record<string, string>, ...keys: string[]): string {
  for (const key of keys) {
    if (row[key] !== undefined) return String(row[key]).trim();
  }
  return "";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

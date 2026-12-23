import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  LedgerEntryInputSchema,
  SnapshotInputSchema,
  calculateOverallPerformance,
  calculatePositionPerformance,
  currentUnrealizedPnl,
  parseLedgerCsv,
  parseMoneyToMinor,
  parsePriceToScaled,
  parseQuantityToScaled,
  parseSnapshotCsv,
  type BrokerageInstrumentMetadata,
  type AssetType,
  type CalculationQuality,
  type LedgerEntryInput,
  type SnapshotInput,
} from "@ayf/domain";
import type { FastifyInstance } from "fastify";
import { DEFAULT_ACCOUNT_ID, withTransaction } from "./db.js";

interface SnapshotRow {
  id: string;
  businessDate: string;
  capturedAt: string;
  totalAssetsMinor: number;
  cashMinor: number;
  notes: string;
  source: string;
}

interface PositionRow {
  instrumentId: string;
  code: string;
  name: string;
  assetType: AssetType;
  primarySector: string | null;
  quantityScaled: number;
  unitPriceScaled: number;
  marketValueMinor: number;
  costBasisMinor: number;
}

interface LedgerRow {
  id: string;
  businessDate: string;
  type: string;
  instrumentId: string | null;
  instrumentCode: string | null;
  instrumentName: string | null;
  amountMinor: number;
  quantityScaled: number | null;
  unitPriceScaled: number | null;
  feeMinor: number;
  taxMinor: number;
  note: string;
  createdAt: string;
}

interface InstrumentActivity {
  buysMinor: number;
  sellsMinor: number;
  incomeMinor: number;
  feesMinor: number;
  taxesMinor: number;
  hasLinkedTradeEvents: boolean;
}

export async function registerBrokerageRoutes(app: FastifyInstance, db: DatabaseSync): Promise<void> {
  app.get("/api/v1/brokerage/account", async () => {
    const account = db.prepare(`
      SELECT id, name, broker, currency, created_at AS createdAt
      FROM accounts
      WHERE id = ?
    `).get(DEFAULT_ACCOUNT_ID);
    return { account };
  });

  app.get("/api/v1/brokerage/sectors", async () => ({
    sectors: db.prepare("SELECT id, name FROM sectors ORDER BY name").all(),
  }));

  app.get("/api/v1/brokerage/instruments", async () => ({
    instruments: db.prepare(`
      SELECT
        i.id,
        i.code,
        i.name,
        i.asset_type AS assetType,
        COALESCE(s.name, '未分类') AS primarySector
      FROM instruments i
      LEFT JOIN sectors s ON s.id = i.primary_sector_id
      ORDER BY i.asset_type, i.code
    `).all(),
  }));

  app.get("/api/v1/brokerage/snapshots", async () => ({
    snapshots: listSnapshots(db),
  }));

  app.get<{ Params: { businessDate: string } }>("/api/v1/brokerage/snapshots/:businessDate", async (request, reply) => {
    const snapshot = getSnapshotByDate(db, request.params.businessDate);
    if (!snapshot) return reply.code(404).send({ error: "未找到该日期的资产快照。" });
    return { snapshot: { ...snapshot, positions: listPositions(db, snapshot.id) } };
  });

  app.post<{ Body: unknown }>("/api/v1/brokerage/snapshots", async (request, reply) => {
    const parsed = SnapshotInputSchema.safeParse(request.body);
    if (!parsed.success) return sendValidationError(reply, parsed.error.issues);

    const snapshotId = withTransaction(db, () => saveSnapshot(db, parsed.data));
    return reply.code(201).send({ snapshotId, businessDate: parsed.data.businessDate });
  });

  app.get<{
    Querystring: { from?: string; to?: string; limit?: string };
  }>("/api/v1/brokerage/ledger", async (request) => {
    const conditions = ["le.account_id = ?"];
    const values: Array<string | number> = [DEFAULT_ACCOUNT_ID];
    if (request.query.from) {
      conditions.push("le.business_date >= ?");
      values.push(request.query.from);
    }
    if (request.query.to) {
      conditions.push("le.business_date <= ?");
      values.push(request.query.to);
    }
    const limit = Math.min(1000, Math.max(1, Number(request.query.limit || 200)));
    values.push(limit);

    const entries = db.prepare(`
      SELECT
        le.id,
        le.business_date AS businessDate,
        le.type,
        le.instrument_id AS instrumentId,
        i.code AS instrumentCode,
        i.name AS instrumentName,
        le.amount_minor AS amountMinor,
        le.quantity_scaled AS quantityScaled,
        le.unit_price_scaled AS unitPriceScaled,
        le.fee_minor AS feeMinor,
        le.tax_minor AS taxMinor,
        le.note,
        le.created_at AS createdAt
      FROM ledger_entries le
      LEFT JOIN instruments i ON i.id = le.instrument_id
      WHERE ${conditions.join(" AND ")}
      ORDER BY le.business_date DESC, le.created_at DESC
      LIMIT ?
    `).all(...values);

    return { entries };
  });

  app.post<{ Body: unknown }>("/api/v1/brokerage/ledger", async (request, reply) => {
    const parsed = LedgerEntryInputSchema.safeParse(request.body);
    if (!parsed.success) return sendValidationError(reply, parsed.error.issues);
    const entryId = withTransaction(db, () => saveLedgerEntry(db, parsed.data));
    return reply.code(201).send({ entryId });
  });

  app.delete<{ Params: { id: string } }>("/api/v1/brokerage/ledger/:id", async (request, reply) => {
    const result = db.prepare("DELETE FROM ledger_entries WHERE id = ? AND account_id = ?")
      .run(request.params.id, DEFAULT_ACCOUNT_ID);
    if (result.changes === 0) return reply.code(404).send({ error: "未找到该条流水。" });
    return reply.code(204).send();
  });

  app.get<{
    Querystring: { from?: string; to?: string };
  }>("/api/v1/brokerage/analytics", async (request) => {
    return buildAnalytics(db, request.query.from, request.query.to);
  });

  app.post("/api/v1/brokerage/imports", async (request, reply) => {
    const upload = await readCsvUpload(request);
    if (!upload.file) return reply.code(400).send({ error: "请选择 CSV 文件。" });
    if (upload.kind !== "snapshot" && upload.kind !== "ledger") {
      return reply.code(400).send({ error: "导入类型必须是 snapshot 或 ledger。" });
    }
    const importKind = upload.kind;

    const result = parseCsvUpload(importKind, upload.file.toString("utf8"));
    if (result.errors.length > 0 || upload.dryRun) {
      return {
        dryRun: true,
        kind: importKind,
        rowCount: result.rowCount,
        preview: result.preview.slice(0, 20),
        errors: result.errors,
      };
    }

    const contentHash = createHash("sha256").update(importKind).update(upload.file).digest("hex");
    const duplicate = db.prepare("SELECT id FROM import_batches WHERE content_hash = ?").get(contentHash);
    if (duplicate) return reply.code(409).send({ error: "该文件已经导入过。" });

    const importId = randomUUID();
    withTransaction(db, () => {
      for (const snapshot of result.snapshots) saveSnapshot(db, snapshot);
      for (const entry of result.ledgerEntries) saveLedgerEntry(db, entry);
      db.prepare(`
        INSERT INTO import_batches (
          id, content_hash, file_name, kind, imported_at, row_count, status
        ) VALUES (?, ?, ?, ?, ?, ?, 'committed')
      `).run(importId, contentHash, upload.fileName || "import.csv", importKind, new Date().toISOString(), result.rowCount);
    });

    return reply.code(201).send({
      importId,
      kind: importKind,
      rowCount: result.rowCount,
      errors: [],
    });
  });
}

export function saveSnapshot(db: DatabaseSync, input: SnapshotInput): string {
  const existing = db.prepare(`
    SELECT id FROM account_snapshots WHERE account_id = ? AND business_date = ?
  `).get(DEFAULT_ACCOUNT_ID, input.businessDate) as { id: string } | undefined;
  const snapshotId = existing?.id || randomUUID();
  const capturedAt = new Date().toISOString();

  if (existing) {
    db.prepare(`
      UPDATE account_snapshots
      SET captured_at = ?, total_assets_minor = ?, cash_minor = ?, notes = ?, source = ?
      WHERE id = ?
    `).run(
      capturedAt,
      parseMoneyToMinor(input.totalAssets),
      parseMoneyToMinor(input.cash),
      input.notes,
      input.source,
      snapshotId,
    );
    db.prepare("DELETE FROM position_snapshots WHERE snapshot_id = ?").run(snapshotId);
  } else {
    db.prepare(`
      INSERT INTO account_snapshots (
        id, account_id, business_date, captured_at, total_assets_minor, cash_minor, notes, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      snapshotId,
      DEFAULT_ACCOUNT_ID,
      input.businessDate,
      capturedAt,
      parseMoneyToMinor(input.totalAssets),
      parseMoneyToMinor(input.cash),
      input.notes,
      input.source,
    );
  }

  for (const position of input.positions) {
    const instrumentId = upsertInstrument(db, position);
    db.prepare(`
      INSERT INTO position_snapshots (
        id, snapshot_id, instrument_id, quantity_scaled, unit_price_scaled,
        market_value_minor, cost_basis_minor
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      randomUUID(),
      snapshotId,
      instrumentId,
      parseQuantityToScaled(position.quantity),
      parsePriceToScaled(position.unitPrice),
      parseMoneyToMinor(position.marketValue),
      parseMoneyToMinor(position.costBasis),
    );
  }

  return snapshotId;
}

export function saveLedgerEntry(db: DatabaseSync, input: LedgerEntryInput): string {
  const instrumentId = input.instrumentCode
    ? (db.prepare("SELECT id FROM instruments WHERE code = ?").get(input.instrumentCode) as { id: string } | undefined)?.id
    : undefined;

  if (input.instrumentCode && !instrumentId) {
    throw new Error("流水关联的证券代码不存在，请先通过快照建立该证券。");
  }

  const id = randomUUID();
  db.prepare(`
    INSERT INTO ledger_entries (
      id, account_id, business_date, type, instrument_id, amount_minor,
      quantity_scaled, unit_price_scaled, fee_minor, tax_minor, note, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    DEFAULT_ACCOUNT_ID,
    input.businessDate,
    input.type,
    instrumentId || null,
    parseMoneyToMinor(input.amount),
    input.quantity ? parseQuantityToScaled(input.quantity) : null,
    input.unitPrice ? parsePriceToScaled(input.unitPrice) : null,
    parseMoneyToMinor(input.fee || "0"),
    parseMoneyToMinor(input.tax || "0"),
    input.note,
    new Date().toISOString(),
  );
  return id;
}

function upsertInstrument(db: DatabaseSync, position: SnapshotInput["positions"][number]): string {
  return upsertInstrumentMetadata(db, {
    code: position.code,
    name: position.name,
    assetType: position.assetType,
    primarySector: position.primarySector,
    sectors: position.sectors,
  });
}

export function upsertInstrumentMetadata(db: DatabaseSync, instrument: BrokerageInstrumentMetadata): string {
  const now = new Date().toISOString();
  const primarySectorId = upsertSector(db, instrument.primarySector);
  const existing = db.prepare("SELECT id FROM instruments WHERE code = ?").get(instrument.code) as
    | { id: string }
    | undefined;
  const instrumentId = existing?.id || randomUUID();

  if (existing) {
    db.prepare(`
      UPDATE instruments
      SET name = ?, asset_type = ?, primary_sector_id = ?, updated_at = ?
      WHERE id = ?
    `).run(instrument.name, instrument.assetType, primarySectorId, now, instrumentId);
  } else {
    db.prepare(`
      INSERT INTO instruments (
        id, code, name, asset_type, currency, primary_sector_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'CNY', ?, ?, ?)
    `).run(instrumentId, instrument.code, instrument.name, instrument.assetType, primarySectorId, now, now);
  }

  const sectors = new Set([instrument.primarySector, ...instrument.sectors.filter(Boolean)]);
  db.prepare("DELETE FROM instrument_sectors WHERE instrument_id = ?").run(instrumentId);
  for (const sectorName of sectors) {
    const sectorId = upsertSector(db, sectorName);
    db.prepare(`
      INSERT INTO instrument_sectors (instrument_id, sector_id, is_primary)
      VALUES (?, ?, ?)
    `).run(instrumentId, sectorId, sectorId === primarySectorId ? 1 : 0);
  }
  return instrumentId;
}

function upsertSector(db: DatabaseSync, name: string): string {
  const existing = db.prepare("SELECT id FROM sectors WHERE name = ?").get(name) as { id: string } | undefined;
  if (existing) return existing.id;
  const id = randomUUID();
  db.prepare("INSERT INTO sectors (id, name, created_at) VALUES (?, ?, ?)")
    .run(id, name, new Date().toISOString());
  return id;
}

function listSnapshots(db: DatabaseSync): SnapshotRow[] {
  return db.prepare(`
    SELECT
      s.id,
      s.business_date AS businessDate,
      s.captured_at AS capturedAt,
      s.total_assets_minor AS totalAssetsMinor,
      s.cash_minor AS cashMinor,
      s.notes,
      s.source,
      COUNT(ps.id) AS positionCount
    FROM account_snapshots s
    LEFT JOIN position_snapshots ps ON ps.snapshot_id = s.id
    WHERE s.account_id = ?
    GROUP BY s.id
    ORDER BY s.business_date ASC
  `).all(DEFAULT_ACCOUNT_ID) as unknown as SnapshotRow[];
}

function getSnapshotByDate(db: DatabaseSync, businessDate: string): SnapshotRow | null {
  return (db.prepare(`
    SELECT
      id,
      business_date AS businessDate,
      captured_at AS capturedAt,
      total_assets_minor AS totalAssetsMinor,
      cash_minor AS cashMinor,
      notes,
      source
    FROM account_snapshots
    WHERE account_id = ? AND business_date = ?
  `).get(DEFAULT_ACCOUNT_ID, businessDate) as unknown as SnapshotRow | undefined) || null;
}

function listPositions(db: DatabaseSync, snapshotId: string): PositionRow[] {
  return db.prepare(`
    SELECT
      i.id AS instrumentId,
      i.code,
      i.name,
      i.asset_type AS assetType,
      s.name AS primarySector,
      ps.quantity_scaled AS quantityScaled,
      ps.unit_price_scaled AS unitPriceScaled,
      ps.market_value_minor AS marketValueMinor,
      ps.cost_basis_minor AS costBasisMinor
    FROM position_snapshots ps
    JOIN instruments i ON i.id = ps.instrument_id
    LEFT JOIN sectors s ON s.id = i.primary_sector_id
    WHERE ps.snapshot_id = ?
    ORDER BY i.asset_type, i.code
  `).all(snapshotId) as unknown as PositionRow[];
}

export function buildAnalytics(db: DatabaseSync, requestedFrom?: string, requestedTo?: string) {
  const snapshots = listSnapshots(db);
  const end = selectSnapshot(snapshots, requestedTo) || snapshots.at(-1) || null;
  const endIndex = end ? snapshots.findIndex((snapshot) => snapshot.id === end.id) : -1;
  const start = requestedFrom
    ? selectSnapshot(snapshots, requestedFrom)
    : endIndex > 0
      ? snapshots[endIndex - 1] || null
      : null;

  if (!start || !end || start.businessDate >= end.businessDate) {
    return {
      status: "insufficient",
      actualFrom: start?.businessDate || null,
      actualTo: end?.businessDate || null,
      snapshots,
      message: "至少需要两个不同日期的资产快照才能计算区间盈亏。",
      overall: null,
      instruments: [],
      sectors: [],
      assetTypes: [],
      cashFlows: {},
    };
  }

  const ledger = db.prepare(`
    SELECT
      le.id,
      le.business_date AS businessDate,
      le.type,
      le.instrument_id AS instrumentId,
      i.code AS instrumentCode,
      i.name AS instrumentName,
      le.amount_minor AS amountMinor,
      le.quantity_scaled AS quantityScaled,
      le.unit_price_scaled AS unitPriceScaled,
      le.fee_minor AS feeMinor,
      le.tax_minor AS taxMinor,
      le.note,
      le.created_at AS createdAt
    FROM ledger_entries le
    LEFT JOIN instruments i ON i.id = le.instrument_id
    WHERE le.account_id = ? AND le.business_date > ? AND le.business_date <= ?
    ORDER BY le.business_date ASC
  `).all(DEFAULT_ACCOUNT_ID, start.businessDate, end.businessDate) as unknown as LedgerRow[];

  const externalFlows = ledger
    .filter((entry) => entry.type === "DEPOSIT" || entry.type === "WITHDRAWAL")
    .map((entry) => ({
      businessDate: entry.businessDate,
      type: entry.type as "DEPOSIT" | "WITHDRAWAL",
      amountMinor: entry.amountMinor,
    }));
  const overall = calculateOverallPerformance(start, end, externalFlows);
  const startPositions = listPositions(db, start.id);
  const endPositions = listPositions(db, end.id);
  const startById = new Map(startPositions.map((position) => [position.instrumentId, position]));
  const endById = new Map(endPositions.map((position) => [position.instrumentId, position]));
  const activities = aggregateInstrumentActivity(ledger);
  const instrumentIds = new Set([...startById.keys(), ...endById.keys(), ...activities.keys()]);

  const instruments = [...instrumentIds].map((instrumentId) => {
    const startPosition = startById.get(instrumentId);
    const endPosition = endById.get(instrumentId);
    const activity = activities.get(instrumentId) || emptyActivity();
    const reference = endPosition || startPosition;
    if (!reference) throw new Error("Instrument reference is missing.");
    const performance = calculatePositionPerformance({
      instrumentId,
      startValueMinor: startPosition?.marketValueMinor || 0,
      endValueMinor: endPosition?.marketValueMinor || 0,
      startQuantityScaled: startPosition?.quantityScaled || 0,
      endQuantityScaled: endPosition?.quantityScaled || 0,
      buysMinor: activity.buysMinor,
      sellsMinor: activity.sellsMinor,
      incomeMinor: activity.incomeMinor,
      feesMinor: activity.feesMinor,
      taxesMinor: activity.taxesMinor,
      hasLinkedTradeEvents: activity.hasLinkedTradeEvents,
      hasStartSnapshot: Boolean(startPosition),
      hasEndSnapshot: Boolean(endPosition),
    });

    return {
      instrumentId,
      code: reference.code,
      name: reference.name,
      assetType: reference.assetType,
      primarySector: reference.primarySector || "未分类",
      startValueMinor: startPosition?.marketValueMinor || 0,
      endValueMinor: endPosition?.marketValueMinor || 0,
      costBasisMinor: endPosition?.costBasisMinor || 0,
      quantityScaled: endPosition?.quantityScaled || 0,
      currentUnrealizedPnlMinor: endPosition
        ? currentUnrealizedPnl(endPosition.marketValueMinor, endPosition.costBasisMinor)
        : 0,
      periodPnlMinor: performance.pnlMinor,
      quality: performance.quality,
      qualityReason: performance.qualityReason,
      accountWeight: end.totalAssetsMinor === 0 ? 0 : (endPosition?.marketValueMinor || 0) / end.totalAssetsMinor,
    };
  }).sort((a, b) => b.endValueMinor - a.endValueMinor);

  const investedMinor = instruments.reduce((total, item) => total + item.endValueMinor, 0);
  const sectors = aggregateGroups(instruments, "primarySector", investedMinor, end.totalAssetsMinor);
  const assetTypes = aggregateGroups(instruments, "assetType", investedMinor, end.totalAssetsMinor);
  assetTypes.push({
    key: "CASH",
    endValueMinor: end.cashMinor,
    costBasisMinor: end.cashMinor,
    currentUnrealizedPnlMinor: 0,
    periodPnlMinor: 0,
    quality: "exact" as CalculationQuality,
    accountWeight: end.totalAssetsMinor === 0 ? 0 : end.cashMinor / end.totalAssetsMinor,
    investedWeight: 0,
    itemCount: 1,
  });

  return {
    status: instruments.some((item) => item.quality === "estimated") ? "estimated" : "exact",
    actualFrom: start.businessDate,
    actualTo: end.businessDate,
    snapshots,
    overall: {
      ...overall,
      startAssetsMinor: start.totalAssetsMinor,
      endAssetsMinor: end.totalAssetsMinor,
      endCashMinor: end.cashMinor,
      investedMinor,
    },
    instruments,
    sectors,
    assetTypes,
    cashFlows: aggregateCashFlows(ledger),
  };
}

function aggregateGroups(
  instruments: Array<{
    [key: string]: unknown;
    endValueMinor: number;
    costBasisMinor: number;
    currentUnrealizedPnlMinor: number;
    periodPnlMinor: number;
    quality: CalculationQuality;
  }>,
  groupKey: "primarySector" | "assetType",
  investedMinor: number,
  accountTotalMinor: number,
) {
  const groups = new Map<string, {
    key: string;
    endValueMinor: number;
    costBasisMinor: number;
    currentUnrealizedPnlMinor: number;
    periodPnlMinor: number;
    quality: CalculationQuality;
    itemCount: number;
  }>();

  for (const item of instruments) {
    const key = String(item[groupKey] || "未分类");
    const current = groups.get(key) || {
      key,
      endValueMinor: 0,
      costBasisMinor: 0,
      currentUnrealizedPnlMinor: 0,
      periodPnlMinor: 0,
      quality: "exact" as CalculationQuality,
      itemCount: 0,
    };
    current.endValueMinor += item.endValueMinor;
    current.costBasisMinor += item.costBasisMinor;
    current.currentUnrealizedPnlMinor += item.currentUnrealizedPnlMinor;
    current.periodPnlMinor += item.periodPnlMinor;
    current.itemCount += 1;
    if (item.quality !== "exact") current.quality = item.quality;
    groups.set(key, current);
  }

  return [...groups.values()]
    .map((group) => ({
      ...group,
      accountWeight: accountTotalMinor === 0 ? 0 : group.endValueMinor / accountTotalMinor,
      investedWeight: investedMinor === 0 ? 0 : group.endValueMinor / investedMinor,
    }))
    .sort((a, b) => b.endValueMinor - a.endValueMinor);
}

function aggregateInstrumentActivity(ledger: LedgerRow[]): Map<string, InstrumentActivity> {
  const result = new Map<string, InstrumentActivity>();
  for (const entry of ledger) {
    if (!entry.instrumentId) continue;
    const activity = result.get(entry.instrumentId) || emptyActivity();
    if (entry.type === "BUY") {
      activity.buysMinor += entry.amountMinor;
      activity.hasLinkedTradeEvents = true;
    }
    if (entry.type === "SELL") {
      activity.sellsMinor += entry.amountMinor;
      activity.hasLinkedTradeEvents = true;
    }
    if (entry.type === "DIVIDEND" || entry.type === "INTEREST") activity.incomeMinor += entry.amountMinor;
    activity.feesMinor += entry.type === "FEE" ? entry.amountMinor : entry.feeMinor;
    activity.taxesMinor += entry.type === "TAX" ? entry.amountMinor : entry.taxMinor;
    result.set(entry.instrumentId, activity);
  }
  return result;
}

function emptyActivity(): InstrumentActivity {
  return {
    buysMinor: 0,
    sellsMinor: 0,
    incomeMinor: 0,
    feesMinor: 0,
    taxesMinor: 0,
    hasLinkedTradeEvents: false,
  };
}

function aggregateCashFlows(ledger: LedgerRow[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const entry of ledger) totals[entry.type] = (totals[entry.type] || 0) + entry.amountMinor;
  return totals;
}

function selectSnapshot(snapshots: SnapshotRow[], target?: string): SnapshotRow | null {
  if (!target) return snapshots.at(-1) || null;
  return snapshots.filter((snapshot) => snapshot.businessDate <= target).at(-1) || null;
}

async function readCsvUpload(request: Parameters<FastifyInstance["post"]>[1] extends never ? never : any) {
  const fields: Record<string, string> = {};
  let file: Buffer | null = null;
  let fileName = "import.csv";
  for await (const part of request.parts()) {
    if (part.type === "file") {
      const chunks: Buffer[] = [];
      for await (const chunk of part.file) chunks.push(chunk);
      file = Buffer.concat(chunks);
      fileName = part.filename || fileName;
    } else {
      fields[part.fieldname] = String(part.value || "");
    }
  }
  return {
    file,
    fileName,
    kind: fields.kind,
    dryRun: fields.dryRun !== "false",
  };
}

function parseCsvUpload(kind: "snapshot" | "ledger", content: string) {
  if (kind === "snapshot") {
    const result = parseSnapshotCsv(content);
    return { ...result, ledgerEntries: [] as LedgerEntryInput[] };
  }
  const result = parseLedgerCsv(content);
  return { ...result, snapshots: [] as SnapshotInput[] };
}

function sendValidationError(reply: any, issues: Array<{ path: PropertyKey[]; message: string }>) {
  return reply.code(400).send({
    error: "输入数据校验失败。",
    issues: issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    })),
  });
}

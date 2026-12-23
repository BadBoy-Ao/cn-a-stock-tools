import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  AssetTypeSchema,
  LedgerEntryInputSchema,
  SnapshotInputSchema,
  parseLedgerCsv,
  parseSnapshotCsv,
  scaledToDecimal,
  stringifyLedgerCsv,
  stringifySnapshotCsv,
  MONEY_SCALE,
  PRICE_SCALE,
  QUANTITY_SCALE,
  type AssetType,
  type BrokerageInstrumentMetadata,
  type LedgerEntryInput,
  type SnapshotInput,
} from "@ayf/domain";
import { saveLedgerEntry, saveSnapshot, upsertInstrumentMetadata } from "./brokerage.js";
import { DEFAULT_ACCOUNT_ID, LATEST_SCHEMA_MIGRATION_ID, openDatabase, withTransaction } from "./db.js";

const FORMAT_VERSION = 1;
const SNAPSHOT_FILE = "snapshots.csv";
const LEDGER_FILE = "ledger.csv";
const MANIFEST_FILE = "manifest.json";

export interface BrokerageBackupManifest {
  formatVersion: number;
  schemaMigrationId: number;
  exportedAt: string;
  files: {
    snapshots: { name: typeof SNAPSHOT_FILE; sha256: string; rowCount: number };
    ledger: { name: typeof LEDGER_FILE; sha256: string; rowCount: number };
  };
  counts: {
    snapshots: number;
    positions: number;
    ledgerEntries: number;
  };
}

export interface VerifiedBrokerageBackup {
  manifest: BrokerageBackupManifest;
  snapshots: SnapshotInput[];
  ledgerEntries: LedgerEntryInput[];
  instruments: BrokerageInstrumentMetadata[];
}

interface SnapshotDatabaseRow {
  businessDate: string;
  totalAssetsMinor: number;
  cashMinor: number;
  notes: string;
  source: string;
  code: string | null;
  name: string | null;
  assetType: AssetType | null;
  primarySector: string | null;
  quantityScaled: number | null;
  unitPriceScaled: number | null;
  marketValueMinor: number | null;
  costBasisMinor: number | null;
}

interface LedgerDatabaseRow {
  businessDate: string;
  type: string;
  instrumentCode: string | null;
  amountMinor: number;
  quantityScaled: number | null;
  unitPriceScaled: number | null;
  feeMinor: number;
  taxMinor: number;
  note: string;
  instrumentName: string | null;
  instrumentAssetType: AssetType | null;
  instrumentPrimarySector: string | null;
}

export async function exportBrokerageBackup(options: {
  dbPath: string;
  backupDir: string;
  ifPresent?: boolean;
}): Promise<{ status: "exported" | "unchanged" | "verified-existing"; manifest: BrokerageBackupManifest }> {
  if (!(await fileExists(options.dbPath))) {
    if (!options.ifPresent) throw new Error(`数据库不存在：${options.dbPath}`);
    const verified = await verifyBrokerageBackup(options.backupDir);
    return { status: "verified-existing", manifest: verified.manifest };
  }

  const db = new DatabaseSync(options.dbPath, { readOnly: true });
  let data: ReturnType<typeof readBrokerageData>;
  try {
    data = withReadTransaction(db, () => readBrokerageData(db));
  } finally {
    db.close();
  }

  const snapshotCsv = stringifySnapshotCsv(data.snapshots);
  const ledgerCsv = stringifyLedgerCsv(data.ledgerEntries);
  const nextState = {
    schemaMigrationId: data.schemaMigrationId,
    snapshotHash: sha256(snapshotCsv),
    ledgerHash: sha256(ledgerCsv),
    snapshotRowCount: data.snapshotRowCount,
    ledgerRowCount: data.ledgerEntries.length,
    snapshotCount: data.snapshots.length,
    positionCount: data.positionCount,
  };

  const existing = await readExistingBackup(options.backupDir);
  if (
    existing
    && existing.snapshotCsv === snapshotCsv
    && existing.ledgerCsv === ledgerCsv
    && manifestMatchesState(existing.manifest, nextState)
  ) {
    return { status: "unchanged", manifest: existing.manifest };
  }

  await fs.mkdir(options.backupDir, { recursive: true });
  await writeAtomicIfChanged(path.join(options.backupDir, SNAPSHOT_FILE), snapshotCsv);
  await writeAtomicIfChanged(path.join(options.backupDir, LEDGER_FILE), ledgerCsv);
  const manifest: BrokerageBackupManifest = {
    formatVersion: FORMAT_VERSION,
    schemaMigrationId: data.schemaMigrationId,
    exportedAt: new Date().toISOString(),
    files: {
      snapshots: { name: SNAPSHOT_FILE, sha256: nextState.snapshotHash, rowCount: nextState.snapshotRowCount },
      ledger: { name: LEDGER_FILE, sha256: nextState.ledgerHash, rowCount: nextState.ledgerRowCount },
    },
    counts: {
      snapshots: nextState.snapshotCount,
      positions: nextState.positionCount,
      ledgerEntries: nextState.ledgerRowCount,
    },
  };
  await writeAtomicIfChanged(path.join(options.backupDir, MANIFEST_FILE), JSON.stringify(manifest, null, 2) + "\n");
  return { status: "exported", manifest };
}

export async function verifyBrokerageBackup(backupDir: string): Promise<VerifiedBrokerageBackup> {
  const [manifestText, snapshotCsv, ledgerCsv] = await Promise.all([
    readRequiredFile(path.join(backupDir, MANIFEST_FILE)),
    readRequiredFile(path.join(backupDir, SNAPSHOT_FILE)),
    readRequiredFile(path.join(backupDir, LEDGER_FILE)),
  ]);
  const manifest = parseManifest(manifestText);
  const snapshotHash = sha256(snapshotCsv);
  const ledgerHash = sha256(ledgerCsv);
  if (snapshotHash !== manifest.files.snapshots.sha256) throw new Error("snapshots.csv 的 SHA-256 与 manifest 不一致。");
  if (ledgerHash !== manifest.files.ledger.sha256) throw new Error("ledger.csv 的 SHA-256 与 manifest 不一致。");

  const snapshots = parseSnapshotCsv(snapshotCsv);
  const ledger = parseLedgerCsv(ledgerCsv);
  const issues = [
    ...snapshots.errors.map((issue) => `snapshots.csv 第 ${issue.row} 行：${issue.message}`),
    ...ledger.errors.map((issue) => `ledger.csv 第 ${issue.row} 行：${issue.message}`),
  ];
  if (issues.length > 0) throw new Error(`备份 CSV 校验失败：\n${issues.join("\n")}`);
  const positionCount = snapshots.snapshots.reduce((total, snapshot) => total + snapshot.positions.length, 0);

  if (snapshots.rowCount !== manifest.files.snapshots.rowCount) throw new Error("snapshots.csv 行数与 manifest 不一致。");
  if (ledger.rowCount !== manifest.files.ledger.rowCount) throw new Error("ledger.csv 行数与 manifest 不一致。");
  if (snapshots.snapshots.length !== manifest.counts.snapshots) throw new Error("快照数量与 manifest 不一致。");
  if (positionCount !== manifest.counts.positions) throw new Error("持仓数量与 manifest 不一致。");
  if (ledger.ledgerEntries.length !== manifest.counts.ledgerEntries) throw new Error("流水数量与 manifest 不一致。");

  return {
    manifest,
    snapshots: snapshots.snapshots,
    ledgerEntries: ledger.ledgerEntries,
    instruments: ledger.instruments,
  };
}

export async function restoreBrokerageBackup(options: {
  dbPath: string;
  backupDir: string;
}): Promise<BrokerageBackupManifest["counts"]> {
  const backup = await verifyBrokerageBackup(options.backupDir);
  if (backup.manifest.schemaMigrationId > LATEST_SCHEMA_MIGRATION_ID) {
    throw new Error(
      `备份需要数据库迁移 ${backup.manifest.schemaMigrationId}，当前代码仅支持 ${LATEST_SCHEMA_MIGRATION_ID}。`,
    );
  }

  const db = await openDatabase(options.dbPath);
  try {
    const existing = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM account_snapshots WHERE account_id = ?) AS snapshots,
        (SELECT COUNT(*) FROM ledger_entries WHERE account_id = ?) AS ledgerEntries
    `).get(DEFAULT_ACCOUNT_ID, DEFAULT_ACCOUNT_ID) as { snapshots: number; ledgerEntries: number };
    if (existing.snapshots > 0 || existing.ledgerEntries > 0) {
      throw new Error("目标数据库已经包含招商证券快照或流水，拒绝覆盖恢复。");
    }

    withTransaction(db, () => {
      for (const snapshot of backup.snapshots) saveSnapshot(db, snapshot);
      for (const instrument of backup.instruments) upsertInstrumentMetadata(db, instrument);
      for (const entry of backup.ledgerEntries) saveLedgerEntry(db, entry);
    });
    return backup.manifest.counts;
  } finally {
    db.close();
  }
}

function readBrokerageData(db: DatabaseSync) {
  const schemaMigrationId = Number(
    (db.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM schema_migrations").get() as { id: number }).id,
  );
  const sectorsByCode = readSectorsByCode(db);
  const rows = db.prepare(`
    SELECT
      s.business_date AS businessDate,
      s.total_assets_minor AS totalAssetsMinor,
      s.cash_minor AS cashMinor,
      s.notes,
      s.source,
      i.code,
      i.name,
      i.asset_type AS assetType,
      primary_sector.name AS primarySector,
      ps.quantity_scaled AS quantityScaled,
      ps.unit_price_scaled AS unitPriceScaled,
      ps.market_value_minor AS marketValueMinor,
      ps.cost_basis_minor AS costBasisMinor
    FROM account_snapshots s
    LEFT JOIN position_snapshots ps ON ps.snapshot_id = s.id
    LEFT JOIN instruments i ON i.id = ps.instrument_id
    LEFT JOIN sectors primary_sector ON primary_sector.id = i.primary_sector_id
    WHERE s.account_id = ?
    ORDER BY s.business_date ASC, COALESCE(i.code, '') ASC
  `).all(DEFAULT_ACCOUNT_ID) as unknown as SnapshotDatabaseRow[];

  const snapshotsByDate = new Map<string, SnapshotInput>();
  for (const row of rows) {
    const snapshot = snapshotsByDate.get(row.businessDate) || SnapshotInputSchema.parse({
      businessDate: row.businessDate,
      totalAssets: scaledToDecimal(row.totalAssetsMinor, MONEY_SCALE),
      cash: scaledToDecimal(row.cashMinor, MONEY_SCALE),
      notes: row.notes,
      source: row.source,
      positions: [],
    });
    if (row.code && row.name && row.assetType && row.quantityScaled !== null && row.unitPriceScaled !== null
      && row.marketValueMinor !== null && row.costBasisMinor !== null) {
      snapshot.positions.push({
        code: row.code,
        name: row.name,
        assetType: AssetTypeSchema.exclude(["CASH"]).parse(row.assetType),
        primarySector: row.primarySector || "未分类",
        sectors: sectorsByCode.get(row.code) || [],
        quantity: scaledToDecimal(row.quantityScaled, QUANTITY_SCALE),
        unitPrice: scaledToDecimal(row.unitPriceScaled, PRICE_SCALE),
        marketValue: scaledToDecimal(row.marketValueMinor, MONEY_SCALE),
        costBasis: scaledToDecimal(row.costBasisMinor, MONEY_SCALE),
      });
    }
    snapshotsByDate.set(row.businessDate, snapshot);
  }

  const ledgerRows = db.prepare(`
    SELECT
      le.business_date AS businessDate,
      le.type,
      i.code AS instrumentCode,
      le.amount_minor AS amountMinor,
      le.quantity_scaled AS quantityScaled,
      le.unit_price_scaled AS unitPriceScaled,
      le.fee_minor AS feeMinor,
      le.tax_minor AS taxMinor,
      le.note,
      i.name AS instrumentName,
      i.asset_type AS instrumentAssetType,
      primary_sector.name AS instrumentPrimarySector
    FROM ledger_entries le
    LEFT JOIN instruments i ON i.id = le.instrument_id
    LEFT JOIN sectors primary_sector ON primary_sector.id = i.primary_sector_id
    WHERE le.account_id = ?
    ORDER BY
      le.business_date ASC,
      le.type ASC,
      COALESCE(i.code, '') ASC,
      le.amount_minor ASC,
      COALESCE(le.quantity_scaled, 0) ASC,
      COALESCE(le.unit_price_scaled, 0) ASC,
      le.fee_minor ASC,
      le.tax_minor ASC,
      le.note ASC,
      le.id ASC
  `).all(DEFAULT_ACCOUNT_ID) as unknown as LedgerDatabaseRow[];
  const ledgerEntries = ledgerRows.map((row) => {
    const input = LedgerEntryInputSchema.parse({
      businessDate: row.businessDate,
      type: row.type,
      instrumentCode: row.instrumentCode || undefined,
      amount: scaledToDecimal(row.amountMinor, MONEY_SCALE),
      quantity: row.quantityScaled === null ? undefined : scaledToDecimal(row.quantityScaled, QUANTITY_SCALE),
      unitPrice: row.unitPriceScaled === null ? undefined : scaledToDecimal(row.unitPriceScaled, PRICE_SCALE),
      fee: scaledToDecimal(row.feeMinor, MONEY_SCALE),
      tax: scaledToDecimal(row.taxMinor, MONEY_SCALE),
      note: row.note,
    });
    const instrument = row.instrumentCode && row.instrumentName && row.instrumentAssetType
      ? {
          code: row.instrumentCode,
          name: row.instrumentName,
          assetType: AssetTypeSchema.exclude(["CASH"]).parse(row.instrumentAssetType),
          primarySector: row.instrumentPrimarySector || "未分类",
          sectors: sectorsByCode.get(row.instrumentCode) || [],
        }
      : undefined;
    return { input, instrument };
  });
  const snapshots = [...snapshotsByDate.values()];
  return {
    schemaMigrationId,
    snapshots,
    ledgerEntries,
    snapshotRowCount: snapshots.reduce((total, snapshot) => total + Math.max(1, snapshot.positions.length), 0),
    positionCount: snapshots.reduce((total, snapshot) => total + snapshot.positions.length, 0),
  };
}

function readSectorsByCode(db: DatabaseSync): Map<string, string[]> {
  const rows = db.prepare(`
    SELECT i.code, s.name
    FROM instrument_sectors instrument_sector
    JOIN instruments i ON i.id = instrument_sector.instrument_id
    JOIN sectors s ON s.id = instrument_sector.sector_id
    ORDER BY i.code ASC, s.name ASC
  `).all() as unknown as Array<{ code: string; name: string }>;
  const result = new Map<string, string[]>();
  for (const row of rows) result.set(row.code, [...(result.get(row.code) || []), row.name]);
  return result;
}

function withReadTransaction<T>(db: DatabaseSync, operation: () => T): T {
  db.exec("BEGIN");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function manifestMatchesState(
  manifest: BrokerageBackupManifest,
  state: {
    schemaMigrationId: number;
    snapshotHash: string;
    ledgerHash: string;
    snapshotRowCount: number;
    ledgerRowCount: number;
    snapshotCount: number;
    positionCount: number;
  },
): boolean {
  return manifest.formatVersion === FORMAT_VERSION
    && manifest.schemaMigrationId === state.schemaMigrationId
    && manifest.files.snapshots.sha256 === state.snapshotHash
    && manifest.files.ledger.sha256 === state.ledgerHash
    && manifest.files.snapshots.rowCount === state.snapshotRowCount
    && manifest.files.ledger.rowCount === state.ledgerRowCount
    && manifest.counts.snapshots === state.snapshotCount
    && manifest.counts.positions === state.positionCount
    && manifest.counts.ledgerEntries === state.ledgerRowCount;
}

async function readExistingBackup(backupDir: string): Promise<{
  manifest: BrokerageBackupManifest;
  snapshotCsv: string;
  ledgerCsv: string;
} | null> {
  try {
    const [manifestText, snapshotCsv, ledgerCsv] = await Promise.all([
      fs.readFile(path.join(backupDir, MANIFEST_FILE), "utf8"),
      fs.readFile(path.join(backupDir, SNAPSHOT_FILE), "utf8"),
      fs.readFile(path.join(backupDir, LEDGER_FILE), "utf8"),
    ]);
    return { manifest: parseManifest(manifestText), snapshotCsv, ledgerCsv };
  } catch {
    return null;
  }
}

function parseManifest(content: string): BrokerageBackupManifest {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    throw new Error("manifest.json 不是有效 JSON。");
  }
  if (!isRecord(value) || value.formatVersion !== FORMAT_VERSION) throw new Error("不支持的备份格式版本。");
  if (!isNonNegativeInteger(value.schemaMigrationId)) throw new Error("manifest 缺少有效的 schemaMigrationId。");
  if (typeof value.exportedAt !== "string" || !Number.isFinite(Date.parse(value.exportedAt))) {
    throw new Error("manifest 缺少有效的 exportedAt。");
  }
  if (!isRecord(value.files) || !isRecord(value.files.snapshots) || !isRecord(value.files.ledger)) {
    throw new Error("manifest 缺少文件信息。");
  }
  if (!isRecord(value.counts)) throw new Error("manifest 缺少数量信息。");
  assertManifestFile(value.files.snapshots, SNAPSHOT_FILE);
  assertManifestFile(value.files.ledger, LEDGER_FILE);
  for (const key of ["snapshots", "positions", "ledgerEntries"] as const) {
    if (!isNonNegativeInteger(value.counts[key])) throw new Error(`manifest 的 ${key} 数量无效。`);
  }
  return value as unknown as BrokerageBackupManifest;
}

function assertManifestFile(value: Record<string, unknown>, name: string): void {
  if (value.name !== name || typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.sha256)) {
    throw new Error(`manifest 中 ${name} 的文件信息无效。`);
  }
  if (!isNonNegativeInteger(value.rowCount)) throw new Error(`manifest 中 ${name} 的行数无效。`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    return (await fs.stat(filePath)).isFile();
  } catch {
    return false;
  }
}

async function readRequiredFile(filePath: string): Promise<string> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch {
    throw new Error(`缺少备份文件：${filePath}`);
  }
}

async function writeAtomicIfChanged(filePath: string, content: string): Promise<void> {
  try {
    if (await fs.readFile(filePath, "utf8") === content) return;
  } catch {
    // Missing files are created below.
  }
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  await fs.writeFile(temporaryPath, content, "utf8");
  await fs.rename(temporaryPath, filePath);
}

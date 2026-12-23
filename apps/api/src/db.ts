import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const DEFAULT_ACCOUNT_ID = "cmb-main";

interface Migration {
  id: number;
  name: string;
  sql: string;
}

const migrations: Migration[] = [
  {
    id: 1,
    name: "platform-and-brokerage",
    sql: `
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        broker TEXT NOT NULL,
        currency TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sectors (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS instruments (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        asset_type TEXT NOT NULL CHECK (asset_type IN ('STOCK', 'ETF', 'FUND', 'CASH')),
        currency TEXT NOT NULL,
        primary_sector_id TEXT REFERENCES sectors(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS instrument_sectors (
        instrument_id TEXT NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
        sector_id TEXT NOT NULL REFERENCES sectors(id) ON DELETE CASCADE,
        is_primary INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (instrument_id, sector_id)
      );

      CREATE TABLE IF NOT EXISTS account_snapshots (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        business_date TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        total_assets_minor INTEGER NOT NULL,
        cash_minor INTEGER NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL,
        UNIQUE (account_id, business_date)
      );

      CREATE TABLE IF NOT EXISTS position_snapshots (
        id TEXT PRIMARY KEY,
        snapshot_id TEXT NOT NULL REFERENCES account_snapshots(id) ON DELETE CASCADE,
        instrument_id TEXT NOT NULL REFERENCES instruments(id),
        quantity_scaled INTEGER NOT NULL,
        unit_price_scaled INTEGER NOT NULL,
        market_value_minor INTEGER NOT NULL,
        cost_basis_minor INTEGER NOT NULL,
        UNIQUE (snapshot_id, instrument_id)
      );

      CREATE TABLE IF NOT EXISTS ledger_entries (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        business_date TEXT NOT NULL,
        type TEXT NOT NULL CHECK (
          type IN ('DEPOSIT', 'WITHDRAWAL', 'BUY', 'SELL', 'DIVIDEND', 'INTEREST', 'FEE', 'TAX', 'ADJUSTMENT')
        ),
        instrument_id TEXT REFERENCES instruments(id),
        amount_minor INTEGER NOT NULL,
        quantity_scaled INTEGER,
        unit_price_scaled INTEGER,
        fee_minor INTEGER NOT NULL DEFAULT 0,
        tax_minor INTEGER NOT NULL DEFAULT 0,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS import_batches (
        id TEXT PRIMARY KEY,
        content_hash TEXT NOT NULL UNIQUE,
        file_name TEXT NOT NULL,
        kind TEXT NOT NULL,
        imported_at TEXT NOT NULL,
        row_count INTEGER NOT NULL,
        status TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_snapshots_account_date
        ON account_snapshots (account_id, business_date);
      CREATE INDEX IF NOT EXISTS idx_positions_snapshot
        ON position_snapshots (snapshot_id);
      CREATE INDEX IF NOT EXISTS idx_ledger_account_date
        ON ledger_entries (account_id, business_date);
      CREATE INDEX IF NOT EXISTS idx_ledger_instrument_date
        ON ledger_entries (instrument_id, business_date);
    `,
  },
  {
    id: 2,
    name: "image-studio",
    sql: `
      CREATE TABLE IF NOT EXISTS image_requests (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        status TEXT NOT NULL,
        prompt TEXT NOT NULL,
        model TEXT NOT NULL,
        size TEXT,
        input_original_name TEXT,
        input_mime_type TEXT NOT NULL,
        input_file_path TEXT NOT NULL,
        input_file_size INTEGER NOT NULL,
        result_mime_type TEXT,
        result_file_path TEXT,
        result_file_size INTEGER,
        error_message TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_image_requests_expires_at
        ON image_requests (expires_at);
    `,
  },
  {
    id: 3,
    name: "image-studio-multiple-inputs",
    sql: `
      CREATE TABLE IF NOT EXISTS image_request_inputs (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL REFERENCES image_requests(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL,
        original_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_path TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        UNIQUE (request_id, sort_order)
      );

      CREATE INDEX IF NOT EXISTS idx_image_request_inputs_request
        ON image_request_inputs (request_id, sort_order);
    `,
  },
];

export const LATEST_SCHEMA_MIGRATION_ID = migrations.at(-1)?.id || 0;

export async function openDatabase(dbPath: string): Promise<DatabaseSync> {
  if (dbPath !== ":memory:") await fs.mkdir(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");
  if (dbPath !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const hasMigration = db.prepare("SELECT 1 FROM schema_migrations WHERE id = ?");
  for (const migration of migrations) {
    if (hasMigration.get(migration.id)) continue;
    withTransaction(db, () => {
      db.exec(migration.sql);
      db.prepare(
        "INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)",
      ).run(migration.id, migration.name, new Date().toISOString());
    });
  }

  db.prepare(`
    INSERT OR IGNORE INTO accounts (id, name, broker, currency, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(DEFAULT_ACCOUNT_ID, "招商证券", "China Merchants Securities", "CNY", new Date().toISOString());

  return db;
}

export function withTransaction<T>(db: DatabaseSync, operation: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

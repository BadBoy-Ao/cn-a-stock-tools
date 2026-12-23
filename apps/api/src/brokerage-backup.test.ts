import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildAnalytics, saveLedgerEntry, saveSnapshot } from "./brokerage.js";
import { exportBrokerageBackup, restoreBrokerageBackup, verifyBrokerageBackup } from "./brokerage-backup.js";
import { DEFAULT_ACCOUNT_ID, openDatabase, withTransaction } from "./db.js";

const execFileAsync = promisify(execFile);
const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
});

describe("brokerage backup", () => {
  it("exports deterministically and restores equivalent analytics into an empty database", async () => {
    const root = await temporaryDirectory("ayf-backup-");
    const sourcePath = path.join(root, "source.sqlite");
    const restoredPath = path.join(root, "restored.sqlite");
    const backupDir = path.join(root, "backup");
    const restoredBackupDir = path.join(root, "restored-backup");
    const source = await openDatabase(sourcePath);
    withTransaction(source, () => {
      saveSnapshot(source, {
        businessDate: "2025-12-01",
        totalAssets: "50000",
        cash: "50000",
        notes: "空仓, 但保留历史证券\n用于流水恢复",
        source: "manual",
        positions: [{
          code: "000001",
          name: "平安银行",
          assetType: "STOCK",
          primarySector: "银行",
          sectors: ["核心仓"],
          quantity: "10",
          unitPrice: "10",
          marketValue: "100",
          costBasis: "90",
        }],
      });
      saveSnapshot(source, {
        businessDate: "2025-12-01",
        totalAssets: "50000",
        cash: "50000",
        notes: "空仓, 但保留历史证券\n用于流水恢复",
        source: "manual",
        positions: [],
      });
      saveSnapshot(source, snapshot("2026-01-01", "100000", "20000", "80000", "70000", "80"));
      saveSnapshot(source, snapshot("2026-01-31", "112000", "22000", "90000", "70000", "90"));
      saveLedgerEntry(source, {
        businessDate: "2026-01-15",
        type: "DEPOSIT",
        amount: "5000",
        quantity: undefined,
        unitPrice: undefined,
        fee: "0",
        tax: "0",
        note: "追加, 资金\n工资结余",
      });
      saveLedgerEntry(source, {
        businessDate: "2025-12-15",
        type: "DIVIDEND",
        instrumentCode: "000001",
        amount: "12.34",
        quantity: undefined,
        unitPrice: undefined,
        fee: "0",
        tax: "0",
        note: "历史分红",
      });
    });
    const sourceAnalytics = buildAnalytics(source, "2026-01-01", "2026-01-31");
    source.close();

    const first = await exportBrokerageBackup({ dbPath: sourcePath, backupDir });
    const manifestBefore = await fs.readFile(path.join(backupDir, "manifest.json"), "utf8");
    const second = await exportBrokerageBackup({ dbPath: sourcePath, backupDir });
    expect(first.status).toBe("exported");
    expect(second.status).toBe("unchanged");
    expect(await fs.readFile(path.join(backupDir, "manifest.json"), "utf8")).toBe(manifestBefore);

    const verified = await verifyBrokerageBackup(backupDir);
    expect(verified.snapshots.find((item) => item.businessDate === "2025-12-01")?.positions).toEqual([]);
    expect(verified.ledgerEntries[1]?.note).toContain("追加, 资金\n工资结余");
    expect(verified.instruments).toEqual(expect.arrayContaining([expect.objectContaining({ code: "000001" })]));

    await restoreBrokerageBackup({ dbPath: restoredPath, backupDir });
    const restored = await openDatabase(restoredPath);
    const restoredAnalytics = buildAnalytics(restored, "2026-01-01", "2026-01-31");
    const counts = restored.prepare(`
      SELECT
        (SELECT COUNT(*) FROM account_snapshots WHERE account_id = ?) AS snapshots,
        (SELECT COUNT(*) FROM position_snapshots) AS positions,
        (SELECT COUNT(*) FROM ledger_entries WHERE account_id = ?) AS ledgerEntries
    `).get(DEFAULT_ACCOUNT_ID, DEFAULT_ACCOUNT_ID);
    restored.close();

    expect(counts).toEqual({ snapshots: 3, positions: 2, ledgerEntries: 2 });
    expect(analyticsProjection(restoredAnalytics)).toEqual(analyticsProjection(sourceAnalytics));

    await exportBrokerageBackup({ dbPath: restoredPath, backupDir: restoredBackupDir });
    expect(await fs.readFile(path.join(restoredBackupDir, "snapshots.csv"), "utf8"))
      .toBe(await fs.readFile(path.join(backupDir, "snapshots.csv"), "utf8"));
    expect(await fs.readFile(path.join(restoredBackupDir, "ledger.csv"), "utf8"))
      .toBe(await fs.readFile(path.join(backupDir, "ledger.csv"), "utf8"));
  });

  it("rejects corrupt hashes and a nonempty restore target", async () => {
    const root = await temporaryDirectory("ayf-backup-reject-");
    const sourcePath = path.join(root, "source.sqlite");
    const targetPath = path.join(root, "target.sqlite");
    const backupDir = path.join(root, "backup");
    const source = await openDatabase(sourcePath);
    withTransaction(source, () => saveSnapshot(source, snapshot("2026-01-01", "100", "100", "0", "0", "0", [])));
    source.close();
    await exportBrokerageBackup({ dbPath: sourcePath, backupDir });

    const target = await openDatabase(targetPath);
    withTransaction(target, () => saveSnapshot(target, snapshot("2026-02-01", "100", "100", "0", "0", "0", [])));
    target.close();
    await expect(restoreBrokerageBackup({ dbPath: targetPath, backupDir })).rejects.toThrow("拒绝覆盖恢复");

    await fs.appendFile(path.join(backupDir, "snapshots.csv"), "\n");
    await expect(verifyBrokerageBackup(backupDir)).rejects.toThrow("SHA-256");
  });

  it("keeps an existing backup untouched when --if-present has no database", async () => {
    const root = await temporaryDirectory("ayf-backup-missing-");
    const sourcePath = path.join(root, "source.sqlite");
    const backupDir = path.join(root, "backup");
    const source = await openDatabase(sourcePath);
    source.close();
    await exportBrokerageBackup({ dbPath: sourcePath, backupDir });
    const before = await Promise.all(["snapshots.csv", "ledger.csv", "manifest.json"].map((name) => (
      fs.readFile(path.join(backupDir, name), "utf8")
    )));

    const result = await exportBrokerageBackup({
      dbPath: path.join(root, "missing.sqlite"),
      backupDir,
      ifPresent: true,
    });
    const after = await Promise.all(["snapshots.csv", "ledger.csv", "manifest.json"].map((name) => (
      fs.readFile(path.join(backupDir, name), "utf8")
    )));
    expect(result.status).toBe("verified-existing");
    expect(after).toEqual(before);
  });

  it("pre-commit runs export and verify before staging backup changes", async () => {
    const root = await temporaryDirectory("ayf-hook-");
    await execFileAsync("git", ["init", "-q"], { cwd: root });
    await fs.mkdir(path.join(root, "backups/brokerage"), { recursive: true });
    await fs.mkdir(path.join(root, "bin"), { recursive: true });
    for (const name of ["snapshots.csv", "ledger.csv", "manifest.json"]) {
      await fs.writeFile(path.join(root, "backups/brokerage", name), `initial ${name}\n`);
    }
    await execFileAsync("git", ["add", "."], { cwd: root });
    await execFileAsync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "initial"], { cwd: root });
    await fs.writeFile(path.join(root, "backups/brokerage/snapshots.csv"), "updated snapshot\n");
    const fakeNpm = path.join(root, "bin/npm");
    await fs.writeFile(fakeNpm, "#!/bin/sh\nprintf '%s\\n' \"$*\" >> hook-commands.log\n");
    await fs.chmod(fakeNpm, 0o755);

    const hookPath = path.resolve(import.meta.dirname, "../../../.githooks/pre-commit");
    await execFileAsync("/bin/sh", [hookPath], {
      cwd: root,
      env: { ...process.env, PATH: `${path.join(root, "bin")}:${process.env.PATH}` },
    });
    const staged = await execFileAsync("git", ["diff", "--cached", "--name-only"], { cwd: root });
    const commands = await fs.readFile(path.join(root, "hook-commands.log"), "utf8");
    expect(staged.stdout.trim()).toBe("backups/brokerage/snapshots.csv");
    expect(commands).toContain("run data:export -- --if-present");
    expect(commands).toContain("run data:verify");
  });
});

async function temporaryDirectory(prefix: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

function snapshot(
  businessDate: string,
  totalAssets: string,
  cash: string,
  marketValue: string,
  costBasis: string,
  unitPrice: string,
  positions = marketValue === "0" ? [] : [{
    code: "600000",
    name: "浦发银行",
    assetType: "STOCK" as const,
    primarySector: "银行",
    sectors: ["核心仓"],
    quantity: "1000",
    unitPrice,
    marketValue,
    costBasis,
  }],
) {
  return { businessDate, totalAssets, cash, notes: "", source: "manual" as const, positions };
}

function analyticsProjection(value: ReturnType<typeof buildAnalytics>) {
  return {
    status: value.status,
    actualFrom: value.actualFrom,
    actualTo: value.actualTo,
    overall: value.overall,
    instruments: value.instruments.map(({ instrumentId: _instrumentId, ...instrument }) => instrument),
    sectors: value.sectors,
    assetTypes: value.assetTypes,
    cashFlows: value.cashFlows,
  };
}

import path from "node:path";
import { exportBrokerageBackup, restoreBrokerageBackup, verifyBrokerageBackup } from "../apps/api/src/brokerage-backup.js";
import { loadConfig } from "../apps/api/src/config.js";

const projectRoot = path.resolve(import.meta.dirname, "..");
const backupDir = path.resolve(process.env.BROKERAGE_BACKUP_DIR || path.join(projectRoot, "backups/brokerage"));
const config = loadConfig();
const command = process.argv[2];
const flags = new Set(process.argv.slice(3));

try {
  if (command === "export") {
    const result = await exportBrokerageBackup({
      dbPath: config.dbPath,
      backupDir,
      ifPresent: flags.has("--if-present"),
    });
    process.stdout.write(`Brokerage backup ${result.status}: ${backupDir}\n`);
  } else if (command === "verify") {
    const result = await verifyBrokerageBackup(backupDir);
    process.stdout.write(
      `Brokerage backup verified: ${result.manifest.counts.snapshots} snapshots, `
      + `${result.manifest.counts.positions} positions, ${result.manifest.counts.ledgerEntries} ledger entries.\n`,
    );
  } else if (command === "restore") {
    const counts = await restoreBrokerageBackup({ dbPath: config.dbPath, backupDir });
    process.stdout.write(
      `Brokerage backup restored: ${counts.snapshots} snapshots, ${counts.positions} positions, `
      + `${counts.ledgerEntries} ledger entries.\n`,
    );
  } else {
    throw new Error("用法：brokerage-data.ts <export|verify|restore> [--if-present]");
  }
} catch (error) {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
  process.exitCode = 1;
}

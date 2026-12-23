import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dirname, "..");
const gitMarker = path.join(projectRoot, ".git");
const hookPath = path.join(projectRoot, ".githooks", "pre-commit");

if (!fs.existsSync(gitMarker)) {
  process.stdout.write("Git hooks not installed: this directory is not a Git worktree.\n");
  process.exit(0);
}

fs.chmodSync(hookPath, 0o755);
execFileSync("git", ["config", "core.hooksPath", ".githooks"], { cwd: projectRoot, stdio: "inherit" });
process.stdout.write("Git hooks installed from .githooks.\n");

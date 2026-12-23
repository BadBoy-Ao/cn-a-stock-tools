import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

describe("API configuration", () => {
  let rootDir: string;

  beforeEach(async () => {
    rootDir = await mkdtemp(path.join(tmpdir(), "ayf-config-"));
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  it("loads the repository root .env and resolves relative data paths from that root", async () => {
    await writeFile(
      path.join(rootDir, ".env"),
      [
        "APP_USERNAME=root-user",
        "APP_PASSWORD=root-password",
        `SESSION_SECRET=${"r".repeat(40)}`,
        "DATA_DIR=./runtime-data",
        "DB_PATH=./runtime-data/custom.sqlite",
        "OPENAI_BASE_URL=https://example.com/v1/",
      ].join("\n"),
    );

    const config = loadConfig({}, { rootDir, environment: {} });

    expect(config.username).toBe("root-user");
    expect(config.password).toBe("root-password");
    expect(config.dataDir).toBe(path.join(rootDir, "runtime-data"));
    expect(config.dbPath).toBe(path.join(rootDir, "runtime-data/custom.sqlite"));
    expect(config.openAiBaseUrl).toBe("https://example.com/v1");
  });

  it("keeps explicit process environment values ahead of .env values", async () => {
    await writeFile(
      path.join(rootDir, ".env"),
      [
        "APP_USERNAME=file-user",
        "APP_PASSWORD=file-password",
        `SESSION_SECRET=${"f".repeat(40)}`,
        "PORT=3017",
      ].join("\n"),
    );
    const environment = {
      APP_USERNAME: "shell-user",
      APP_PASSWORD: "shell-password",
      SESSION_SECRET: "s".repeat(40),
      PORT: "4017",
    };

    const config = loadConfig({}, { rootDir, environment });

    expect(config.username).toBe("shell-user");
    expect(config.password).toBe("shell-password");
    expect(config.port).toBe(4017);
  });

  it("retains production credential validation when no root .env is present", () => {
    expect(() => loadConfig({}, { rootDir, environment: { NODE_ENV: "production" } })).toThrow(
      "APP_PASSWORD is required in production.",
    );
  });
});

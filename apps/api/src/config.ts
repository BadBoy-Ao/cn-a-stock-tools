import { createHash } from "node:crypto";
import path from "node:path";
import dotenv from "dotenv";

const defaultRootDir = path.resolve(import.meta.dirname, "../../..");

export interface AppConfig {
  host: string;
  port: number;
  isProduction: boolean;
  trustProxy: boolean;
  username: string;
  password: string;
  sessionKey: Buffer;
  sessionSecure: boolean;
  dataDir: string;
  dbPath: string;
  webDistDir: string;
  openAiApiKey: string;
  openAiBaseUrl: string;
  openAiImageModel: string;
  retentionDays: number;
  cleanupIntervalMs: number;
}

interface LoadConfigOptions {
  rootDir?: string;
  environment?: NodeJS.ProcessEnv;
}

export function loadConfig(
  overrides: Partial<AppConfig> = {},
  options: LoadConfigOptions = {},
): AppConfig {
  const rootDir = path.resolve(options.rootDir || defaultRootDir);
  const environment = options.environment || process.env;
  dotenv.config({
    path: path.join(rootDir, ".env"),
    processEnv: environment,
    quiet: true,
  });

  const isProduction = environment.NODE_ENV === "production";
  const password = String(environment.APP_PASSWORD || (isProduction ? "" : "change-me-now"));
  const sessionSecret = String(
    environment.SESSION_SECRET || (isProduction ? "" : `development-${password}-session-secret`),
  );

  if (!password) throw new Error("APP_PASSWORD is required in production.");
  if (!sessionSecret || sessionSecret.length < 32) {
    throw new Error("SESSION_SECRET must contain at least 32 characters.");
  }

  const dataDir = resolveFromRoot(rootDir, environment.DATA_DIR || "data");
  const dbPath = environment.DB_PATH
    ? resolveFromRoot(rootDir, environment.DB_PATH)
    : path.join(dataDir, "app.sqlite");
  return {
    host: String(environment.HOST || "0.0.0.0"),
    port: positiveInteger(environment.PORT, 3017),
    isProduction,
    trustProxy: environment.TRUST_PROXY === "true",
    username: String(environment.APP_USERNAME || "ayf"),
    password,
    sessionKey: createHash("sha256").update(sessionSecret).digest(),
    sessionSecure: environment.SESSION_SECURE === "true",
    dataDir,
    dbPath,
    webDistDir: path.resolve(path.join(rootDir, "apps/web/dist")),
    openAiApiKey: String(environment.OPENAI_API_KEY || ""),
    openAiBaseUrl: normalizeBaseUrl(environment.OPENAI_BASE_URL || "https://api.openai.com/v1"),
    openAiImageModel: String(environment.OPENAI_IMAGE_MODEL || "gpt-image-2"),
    retentionDays: positiveInteger(environment.RETENTION_DAYS, 3),
    cleanupIntervalMs: positiveInteger(environment.CLEANUP_INTERVAL_MS, 3_600_000),
    ...overrides,
  };
}

function resolveFromRoot(rootDir: string, value: string): string {
  return path.resolve(rootDir, value);
}

function positiveInteger(raw: string | undefined, fallback: number): number {
  const value = Number(raw || fallback);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

function normalizeBaseUrl(value: string): string {
  return String(value).trim().replace(/\/+$/, "");
}

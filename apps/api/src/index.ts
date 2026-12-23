import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import { getPlatformModules, platformWorkspaces } from "@ayf/platform";
import Fastify, { type FastifyInstance } from "fastify";
import { registerAuth } from "./auth.js";
import { registerBrokerageRoutes } from "./brokerage.js";
import { loadConfig, type AppConfig } from "./config.js";
import { openDatabase } from "./db.js";
import { registerImageStudioRoutes } from "./image-studio.js";

export async function buildApp(overrides: Partial<AppConfig> = {}): Promise<FastifyInstance> {
  const config = loadConfig(overrides);
  const app = Fastify({
    logger: config.isProduction ? true : { level: "info" },
    bodyLimit: 420 * 1024 * 1024,
    trustProxy: config.trustProxy,
  });
  const db = await openDatabase(config.dbPath);

  await app.register(multipart, {
    limits: {
      fileSize: 25 * 1024 * 1024,
      files: 17,
      fields: 24,
    },
  });
  await registerAuth(app, config);

  app.get("/api/health", async () => ({
    ok: true,
    modules: ["brokerage", "image-studio"],
    time: new Date().toISOString(),
  }));
  app.get("/api/v1/modules", async () => ({
    workspaces: platformWorkspaces,
    modules: getPlatformModules(),
  }));

  await registerBrokerageRoutes(app, db);
  const stopImageCleanup = await registerImageStudioRoutes(app, db, config);

  if (await directoryExists(config.webDistDir)) {
    await app.register(fastifyStatic, {
      root: config.webDistDir,
      prefix: "/",
      wildcard: false,
    });
    app.setNotFoundHandler(async (request, reply) => {
      if (request.url.startsWith("/api/")) {
        return reply.code(404).send({ error: "API route not found." });
      }
      return reply.type("text/html").sendFile("index.html");
    });
  }

  app.addHook("onClose", async () => {
    stopImageCleanup();
    db.close();
  });

  return app;
}

async function directoryExists(value: string): Promise<boolean> {
  try {
    return (await fs.stat(value)).isDirectory();
  } catch {
    return false;
  }
}

async function start(): Promise<void> {
  const config = loadConfig();
  const app = await buildApp(config);
  await app.listen({ host: config.host, port: config.port });
  app.log.info("Web Tools Everything listening on http://" + config.host + ":" + config.port);
  if (!config.isProduction && config.password === "change-me-now") {
    app.log.warn("Using development credentials ayf / change-me-now. Set APP_PASSWORD before sharing access.");
  }
}

const entry = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : "";
if (import.meta.url === entry) {
  start().catch((error) => {
    process.stderr.write((error instanceof Error ? error.stack : String(error)) + "\n");
    process.exitCode = 1;
  });
}

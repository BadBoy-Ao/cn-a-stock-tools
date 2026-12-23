import { scryptSync, timingSafeEqual } from "node:crypto";
import secureSession from "@fastify/secure-session";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { AppConfig } from "./config.js";

declare module "@fastify/secure-session" {
  interface SessionData {
    user: string;
  }
}

export async function registerAuth(app: FastifyInstance, config: AppConfig): Promise<void> {
  await app.register(secureSession, {
    key: config.sessionKey,
    cookieName: "ayf_session",
    expiry: 60 * 60 * 24 * 14,
    cookie: {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: config.sessionSecure,
    },
  });

  const passwordHash = hashPassword(config.password);

  app.get("/api/v1/auth/session", async (request) => ({
    authenticated: request.session.get("user") === config.username,
    username: request.session.get("user") || null,
  }));

  app.post<{ Body: { username?: string; password?: string } }>("/api/v1/auth/session", async (request, reply) => {
    const username = String(request.body?.username || "");
    const password = String(request.body?.password || "");
    if (username !== config.username || !verifyPassword(password, passwordHash)) {
      await delay(300);
      return reply.code(401).send({ error: "用户名或密码错误。" });
    }

    request.session.set("user", config.username);
    return { authenticated: true, username: config.username };
  });

  app.delete("/api/v1/auth/session", async (request) => {
    request.session.delete();
    return { authenticated: false };
  });

  app.addHook("onRequest", async (request, reply) => {
    if (isPublicRequest(request)) return;
    if (request.session.get("user") === config.username) return;
    return reply.code(401).send({ error: "Authentication required." });
  });
}

function isPublicRequest(request: FastifyRequest): boolean {
  const path = request.url.split("?")[0] || "/";
  return path === "/api/health" || path === "/api/v1/auth/session" || !path.startsWith("/api/");
}

function hashPassword(password: string): Buffer {
  return scryptSync(password, "web-tools-everything", 64);
}

function verifyPassword(password: string, expected: Buffer): boolean {
  const actual = hashPassword(password);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./index.js";

describe("brokerage API", () => {
  let app: FastifyInstance;
  let dataDir: string;

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "ayf-api-"));
    app = await buildApp({
      username: "tester",
      password: "correct-password",
      sessionKey: Buffer.alloc(32, 7),
      sessionSecure: false,
      dbPath: ":memory:",
      dataDir,
      webDistDir: path.join(dataDir, "missing-web-dist"),
      cleanupIntervalMs: 86_400_000,
      openAiApiKey: "test-key",
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  it("requires login and calculates account and position performance", async () => {
    const blocked = await app.inject({ method: "GET", url: "/api/v1/brokerage/snapshots" });
    expect(blocked.statusCode).toBe(401);

    const cookie = await login(app);
    await saveSnapshot(app, cookie, {
      businessDate: "2026-01-01",
      totalAssets: "100000",
      cash: "20000",
      positions: [position("80000", "70000", "80")],
    });
    await saveSnapshot(app, cookie, {
      businessDate: "2026-01-31",
      totalAssets: "112000",
      cash: "22000",
      positions: [position("90000", "70000", "90")],
    });

    const deposit = await app.inject({
      method: "POST",
      url: "/api/v1/brokerage/ledger",
      headers: { cookie },
      payload: {
        businessDate: "2026-01-15",
        type: "DEPOSIT",
        amount: "5000",
        note: "追加资金",
      },
    });
    expect(deposit.statusCode, deposit.body).toBe(201);

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/brokerage/analytics?from=2026-01-01&to=2026-01-31",
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
    const analytics = response.json();
    expect(analytics.status).toBe("exact");
    expect(analytics.actualFrom).toBe("2026-01-01");
    expect(analytics.actualTo).toBe("2026-01-31");
    expect(analytics.overall.pnlMinor).toBe(700_000);
    expect(analytics.overall.netExternalFlowMinor).toBe(500_000);
    expect(analytics.instruments[0]).toMatchObject({
      code: "600000",
      periodPnlMinor: 1_000_000,
      currentUnrealizedPnlMinor: 2_000_000,
      quality: "exact",
    });
    expect(analytics.cashFlows.DEPOSIT).toBe(500_000);
  });

  it("returns hierarchical workspace and module metadata", async () => {
    const cookie = await login(app);
    const response = await app.inject({ method: "GET", url: "/api/v1/modules", headers: { cookie } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      workspaces: [
        { id: "asset-management", label: "资产管理", modules: [{ id: "brokerage" }] },
        { id: "content-tools", label: "内容工具", modules: [{ id: "image-studio" }] },
      ],
      modules: expect.arrayContaining([
        expect.objectContaining({ id: "brokerage", workspaceId: "asset-management" }),
        expect.objectContaining({ id: "image-studio", workspaceId: "content-tools" }),
      ]),
    });
  });

  it("sends ordered reference images with an explicit image mapping", async () => {
    const cookie = await login(app);
    const upstream = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: [{ b64_json: Buffer.from("generated-image").toString("base64") }],
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", upstream);

    const boundary = "----ayf-image-boundary";
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/image-studio/generate",
      headers: { cookie, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: imageMultipartBody(boundary, 2, "请把 image_2 的配色应用到 image_1。", "custom-image-model"),
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().model).toBe("custom-image-model");
    const body = upstream.mock.calls[0]?.[1]?.body as FormData;
    expect(body.getAll("image[]")).toHaveLength(2);
    expect(String(body.get("prompt"))).toContain("image_1 = uploaded reference image 1");
    expect(String(body.get("prompt"))).toContain("image_2 = uploaded reference image 2");
    expect(String(body.get("prompt"))).toContain("请把 image_2 的配色应用到 image_1");
    vi.unstubAllGlobals();
  });

  it("rejects more than sixteen reference images", async () => {
    const cookie = await login(app);
    const boundary = "----ayf-too-many-images";
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/image-studio/generate",
      headers: { cookie, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: imageMultipartBody(boundary, 17, "批量修改", "gpt-image-2"),
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toContain("16");
  });

  it("does not partially commit a CSV import containing an invalid row", async () => {
    const cookie = await login(app);
    const csv = [
      "business_date,total_assets,cash,code,name,asset_type,primary_sector,quantity,unit_price,market_value,cost_basis",
      "2026-02-01,120000,20000,600000,浦发银行,STOCK,银行,100,1000,100000,70000",
      "2026-02-01,120000,20000,159999,错误数据,BOND,其他,1,1,1,1",
    ].join("\n");
    const boundary = "----ayf-vitest-boundary";
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/brokerage/imports",
      headers: {
        cookie,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: multipartBody(boundary, csv),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ dryRun: true, kind: "snapshot", rowCount: 2 });
    expect(response.json().errors).toHaveLength(1);

    const snapshots = await app.inject({
      method: "GET",
      url: "/api/v1/brokerage/snapshots",
      headers: { cookie },
    });
    expect(snapshots.json().snapshots).toEqual([]);
  });

  it("previews, commits, and rejects a duplicate valid CSV import", async () => {
    const cookie = await login(app);
    const csv = [
      "business_date,total_assets,cash,code,name,asset_type,primary_sector,quantity,unit_price,market_value,cost_basis",
      "2026-03-31,88000,18000,510300,沪深300ETF,ETF,宽基指数,10000,7,70000,65000",
    ].join("\n");

    const previewBoundary = "----ayf-preview-boundary";
    const preview = await app.inject({
      method: "POST",
      url: "/api/v1/brokerage/imports",
      headers: {
        cookie,
        "content-type": `multipart/form-data; boundary=${previewBoundary}`,
      },
      payload: multipartBody(previewBoundary, csv, true),
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({ dryRun: true, kind: "snapshot", rowCount: 1, errors: [] });

    const beforeCommit = await app.inject({
      method: "GET",
      url: "/api/v1/brokerage/snapshots",
      headers: { cookie },
    });
    expect(beforeCommit.json().snapshots).toEqual([]);

    const commitBoundary = "----ayf-commit-boundary";
    const commit = await app.inject({
      method: "POST",
      url: "/api/v1/brokerage/imports",
      headers: {
        cookie,
        "content-type": `multipart/form-data; boundary=${commitBoundary}`,
      },
      payload: multipartBody(commitBoundary, csv, false),
    });
    expect(commit.statusCode).toBe(201);
    expect(commit.json()).toMatchObject({ kind: "snapshot", rowCount: 1, errors: [] });

    const afterCommit = await app.inject({
      method: "GET",
      url: "/api/v1/brokerage/snapshots",
      headers: { cookie },
    });
    expect(afterCommit.json().snapshots).toHaveLength(1);
    expect(afterCommit.json().snapshots[0]).toMatchObject({ businessDate: "2026-03-31", source: "csv" });

    const duplicateBoundary = "----ayf-duplicate-boundary";
    const duplicate = await app.inject({
      method: "POST",
      url: "/api/v1/brokerage/imports",
      headers: {
        cookie,
        "content-type": `multipart/form-data; boundary=${duplicateBoundary}`,
      },
      payload: multipartBody(duplicateBoundary, csv, false),
    });
    expect(duplicate.statusCode).toBe(409);
  });
});

async function login(app: FastifyInstance): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/session",
    payload: { username: "tester", password: "correct-password" },
  });
  expect(response.statusCode).toBe(200);
  const rawCookie = response.headers["set-cookie"];
  const cookie = Array.isArray(rawCookie) ? rawCookie[0] : rawCookie;
  expect(cookie).toBeTruthy();
  return String(cookie).split(";", 1)[0] || "";
}

async function saveSnapshot(
  app: FastifyInstance,
  cookie: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/brokerage/snapshots",
    headers: { cookie },
    payload: { notes: "", source: "manual", ...payload },
  });
  expect(response.statusCode).toBe(201);
}

function position(marketValue: string, costBasis: string, unitPrice: string) {
  return {
    code: "600000",
    name: "浦发银行",
    assetType: "STOCK",
    primarySector: "银行",
    sectors: ["核心仓"],
    quantity: "1000",
    unitPrice,
    marketValue,
    costBasis,
  };
}

function multipartBody(boundary: string, csv: string, dryRun = false): string {
  return [
    `--${boundary}\r\nContent-Disposition: form-data; name="kind"\r\n\r\nsnapshot\r\n`,
    `--${boundary}\r\nContent-Disposition: form-data; name="dryRun"\r\n\r\n${dryRun}\r\n`,
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="snapshots.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n`,
    `--${boundary}--\r\n`,
  ].join("");
}

function imageMultipartBody(boundary: string, count: number, prompt: string, model: string): string {
  const parts = [
    `--${boundary}\r\nContent-Disposition: form-data; name="prompt"\r\n\r\n${prompt}\r\n`,
    `--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\n${model}\r\n`,
  ];
  for (let index = 0; index < count; index += 1) {
    parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="reference-${index + 1}.png"\r\nContent-Type: image/png\r\n\r\nimage-${index + 1}\r\n`);
  }
  parts.push(`--${boundary}--\r\n`);
  return parts.join("");
}

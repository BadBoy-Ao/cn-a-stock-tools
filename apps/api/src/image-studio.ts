import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import type { AppConfig } from "./config.js";

const allowedImageTypes = new Map([
  ["image/png", ".png"],
  ["image/jpeg", ".jpg"],
  ["image/webp", ".webp"],
]);

export async function registerImageStudioRoutes(
  app: FastifyInstance,
  db: DatabaseSync,
  config: AppConfig,
): Promise<() => void> {
  const imageDir = path.resolve(config.dataDir, "images");
  await fs.mkdir(imageDir, { recursive: true });

  app.get<{ Params: { fileName: string } }>("/api/v1/image-studio/files/:fileName", async (request, reply) => {
    const fileName = String(request.params.fileName || "");
    if (!/^[0-9a-f-]+-(reference(?:-\d+)?|result)\.(png|jpe?g|webp)$/i.test(fileName)) {
      return reply.code(404).send({ error: "Image not found." });
    }
    const filePath = path.resolve(imageDir, fileName);
    if (!filePath.startsWith(imageDir + path.sep)) return reply.code(404).send({ error: "Image not found." });
    try {
      await fs.access(filePath);
    } catch {
      return reply.code(404).send({ error: "Image not found." });
    }
    reply.header("Cache-Control", "private, max-age=86400");
    return reply.type(mimeFromFileName(fileName)).send(createReadStream(filePath));
  });

  app.post("/api/v1/image-studio/generate", async (request, reply) => {
    if (!config.openAiApiKey) {
      return reply.code(503).send({ error: "服务端尚未配置 OPENAI_API_KEY。" });
    }

    const fields: Record<string, string> = {};
    const imageFiles: Array<{ buffer: Buffer; filename: string; mimetype: string }> = [];
    for await (const part of request.parts()) {
      if (part.type === "file") {
        const chunks: Buffer[] = [];
        for await (const chunk of part.file) chunks.push(chunk);
        imageFiles.push({
          buffer: Buffer.concat(chunks),
          filename: part.filename || "reference.png",
          mimetype: part.mimetype || "image/png",
        });
      } else {
        fields[part.fieldname] = String(part.value || "");
      }
    }

    const prompt = String(fields.prompt || "").trim();
    const model = String(fields.model || config.openAiImageModel).trim();
    const size = String(fields.size || "auto").trim();
    if (imageFiles.length === 0) return reply.code(400).send({ error: "请至少上传一张参考图片。" });
    if (imageFiles.length > 16) return reply.code(400).send({ error: "最多只能上传 16 张参考图片。" });
    const invalidFile = imageFiles.find((file) => !allowedImageTypes.has(file.mimetype));
    if (invalidFile) {
      return reply.code(400).send({ error: "仅支持 PNG、JPG 和 WebP 图片。" });
    }
    if (!prompt) return reply.code(400).send({ error: "请填写图片修改需求。" });
    const referencedNumbers = [...prompt.matchAll(/(?:[^\w]|^)image_(\d+)(?!\w)/g)].map((match) => Number(match[1]));
    const invalidReference = referencedNumbers.find((number) => number < 1 || number > imageFiles.length);
    if (invalidReference) {
      return reply.code(400).send({ error: `提示词引用了 image_${invalidReference}，但当前没有对应的参考图。` });
    }

    const requestId = randomUUID();
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + config.retentionDays * 86_400_000);
    const inputFiles = imageFiles.map((imageFile, index) => {
      const suffix = index === 0 ? "" : "-" + (index + 1);
      const fileName = requestId + "-reference" + suffix + allowedImageTypes.get(imageFile.mimetype);
      return { ...imageFile, fileName, filePath: path.resolve(imageDir, fileName), sortOrder: index + 1 };
    });
    await Promise.all(inputFiles.map((file) => fs.writeFile(file.filePath, file.buffer)));

    db.prepare(`
      INSERT INTO image_requests (
        id, created_at, expires_at, status, prompt, model, size,
        input_original_name, input_mime_type, input_file_path, input_file_size
      ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)
    `).run(
      requestId,
      createdAt.toISOString(),
      expiresAt.toISOString(),
      prompt,
      model,
      size,
      inputFiles[0]!.filename,
      inputFiles[0]!.mimetype,
      inputFiles[0]!.fileName,
      inputFiles[0]!.buffer.length,
    );

    const insertInput = db.prepare(`
      INSERT INTO image_request_inputs (id, request_id, sort_order, original_name, mime_type, file_path, file_size)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const file of inputFiles) {
      insertInput.run(randomUUID(), requestId, file.sortOrder, file.filename, file.mimetype, file.fileName, file.buffer.length);
    }

    try {
      const form = new FormData();
      form.append("model", model);
      const mapping = inputFiles.map((_, index) => `image_${index + 1} = uploaded reference image ${index + 1}`).join("\n");
      form.append("prompt", `Reference image mapping:\n${mapping}\n\nUser instruction:\n${prompt}`);
      form.append("n", "1");
      if (size && size !== "auto") form.append("size", size);
      for (const file of inputFiles) {
        form.append(
          "image[]",
          new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }),
          file.filename,
        );
      }

      const upstream = await fetch(config.openAiBaseUrl + "/images/edits", {
        method: "POST",
        headers: { Authorization: "Bearer " + config.openAiApiKey },
        body: form,
      });
      const text = await upstream.text();
      let payload: any;
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { raw: text };
      }

      if (!upstream.ok) {
        const error = payload?.error?.message || payload?.message || text || "Image API request failed.";
        markImageFailed(db, requestId, error);
        return reply.code(upstream.status).send({ error, requestId });
      }

      const item = payload?.data?.[0];
      const result = await persistResultImage(imageDir, requestId, item?.b64_json, item?.url);
      if (!result) {
        const error = "图片服务没有返回结果图片。";
        markImageFailed(db, requestId, error);
        return reply.code(502).send({ error, requestId });
      }

      db.prepare(`
        UPDATE image_requests
        SET status = 'succeeded',
            result_mime_type = ?,
            result_file_path = ?,
            result_file_size = ?,
            error_message = NULL
        WHERE id = ?
      `).run(result.mimeType, result.fileName, result.size, requestId);

      return {
        requestId,
        model,
        expiresAt: expiresAt.toISOString(),
        mimeType: result.mimeType,
        imageUrl: "/api/v1/image-studio/files/" + result.fileName,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      markImageFailed(db, requestId, message);
      return reply.code(500).send({ error: message, requestId });
    }
  });

  const cleanup = async () => cleanupExpiredImages(db, imageDir);
  await cleanup();
  const timer = setInterval(() => void cleanup(), config.cleanupIntervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

async function persistResultImage(imageDir: string, requestId: string, b64?: string, url?: string) {
  let buffer: Buffer;
  let mimeType = "image/png";
  if (b64) {
    buffer = Buffer.from(b64, "base64");
  } else if (url) {
    if (String(url).startsWith("data:")) {
      const match = String(url).match(/^data:([^;,]+);base64,(.+)$/);
      if (!match) throw new Error("Unsupported generated data URL.");
      const [, detectedMimeType, encodedImage] = match;
      if (!detectedMimeType || !encodedImage) throw new Error("Unsupported generated data URL.");
      mimeType = normalizeImageMime(detectedMimeType);
      buffer = Buffer.from(encodedImage, "base64");
    } else {
      const response = await fetch(url);
      if (!response.ok) throw new Error("Could not download generated image: " + response.status);
      mimeType = normalizeImageMime(response.headers.get("content-type"));
      buffer = Buffer.from(await response.arrayBuffer());
    }
  } else {
    return null;
  }

  const extension = allowedImageTypes.get(mimeType) || ".png";
  const fileName = requestId + "-result" + extension;
  await fs.writeFile(path.resolve(imageDir, fileName), buffer);
  return { fileName, mimeType, size: buffer.length };
}

async function cleanupExpiredImages(db: DatabaseSync, imageDir: string): Promise<void> {
  const rows = db.prepare(`
    SELECT id, input_file_path AS inputFilePath, result_file_path AS resultFilePath
    FROM image_requests
    WHERE expires_at <= ?
  `).all(new Date().toISOString()) as Array<{
    id: string;
    inputFilePath: string | null;
    resultFilePath: string | null;
  }>;

  for (const row of rows) {
    const inputRows = db.prepare("SELECT file_path AS filePath FROM image_request_inputs WHERE request_id = ?").all(row.id) as Array<{ filePath: string }>;
    for (const fileName of [row.inputFilePath, row.resultFilePath, ...inputRows.map((item) => item.filePath)]) {
      if (!fileName) continue;
      const filePath = path.resolve(imageDir, fileName);
      if (!filePath.startsWith(imageDir + path.sep)) continue;
      await fs.unlink(filePath).catch(() => undefined);
    }
    db.prepare("DELETE FROM image_request_inputs WHERE request_id = ?").run(row.id);
    db.prepare("DELETE FROM image_requests WHERE id = ?").run(row.id);
  }
}

function markImageFailed(db: DatabaseSync, requestId: string, message: string): void {
  db.prepare("UPDATE image_requests SET status = 'failed', error_message = ? WHERE id = ?")
    .run(message.slice(0, 2000), requestId);
}

function normalizeImageMime(raw: string | null | undefined): string {
  const mimeType = String(raw || "").split(";")[0]?.trim().toLowerCase() || "";
  return allowedImageTypes.has(mimeType) ? mimeType : "image/png";
}

function mimeFromFileName(fileName: string): string {
  const extension = path.extname(fileName).toLowerCase();
  if (extension === ".jpg" || extension === ".jpeg") return "image/jpeg";
  if (extension === ".webp") return "image/webp";
  return "image/png";
}

import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { files } from "@/db/schema";
import {
  MAX_FILE_SIZE,
  UPLOAD_DIR,
  clientIp,
  ensureUploadDir,
  generateId,
  generateToken,
  getExt,
  originFromRequest,
  rateLimit,
  resolveMime,
  sanitizeName,
  stripMetadata,
} from "@/lib/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const truthy = (v: FormDataEntryValue | string | null | undefined) =>
  v === "1" || v === "true" || v === "on";

function fail(message: string, status: number) {
  return NextResponse.json({ success: false, error: message }, { status });
}

export async function POST(req: Request) {
  const ip = clientIp(req);
  if (!rateLimit(`upload:${ip}`, 120, 10 * 60 * 1000)) {
    return fail("Слишком много загрузок. Попробуйте позже.", 429);
  }

  const url = new URL(req.url);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail("Некорректный запрос: ожидается multipart/form-data", 400);
  }

  const uploads: File[] = [];
  for (const [, value] of form.entries()) {
    if (typeof value !== "string") uploads.push(value);
  }
  if (uploads.length === 0) return fail("Файл не найден в запросе", 400);
  if (uploads.length > 20) return fail("Не более 20 файлов за раз", 400);

  const opt = (name: string) =>
    form.get(name) ?? url.searchParams.get(name) ?? null;
  const shareName = truthy(opt("shareName"));
  const stripExif = opt("stripExif") === null ? true : truthy(opt("stripExif"));
  const longId = truthy(opt("longId"));
  const appendExt = opt("ext") === null ? true : truthy(opt("ext"));

  ensureUploadDir();
  const origin = originFromRequest(req);
  const result: Array<Record<string, unknown>> = [];

  for (const file of uploads) {
    if (file.size === 0) return fail(`Файл «${file.name}» пустой`, 400);
    if (file.size > MAX_FILE_SIZE) {
      return fail(
        `Файл «${file.name}» превышает лимит ${MAX_FILE_SIZE / 1024 / 1024} МиБ`,
        413,
      );
    }

    const originalName = sanitizeName(file.name || "file");
    const ext = getExt(originalName);
    const mime = resolveMime(ext, file.type);

    // Уникальный id
    let id = generateId(longId);
    // коллизии обрабатываются через insert ... on conflict do nothing
    const storedName = `${generateToken()}${ext ? "." + ext : ""}`;
    const diskPath = path.join(UPLOAD_DIR, storedName);
    const deleteToken = generateToken();

    let size = file.size;
    try {
      if (stripExif && (ext === "jpg" || ext === "jpeg" || ext === "jfif" || ext === "png" || ext === "apng")) {
        const buf = stripMetadata(Buffer.from(await file.arrayBuffer()), ext);
        size = buf.length;
        await fs.promises.writeFile(diskPath, buf);
      } else {
        await pipeline(
          Readable.fromWeb(file.stream() as never),
          fs.createWriteStream(diskPath),
        );
      }
    } catch (e) {
      await fs.promises.rm(diskPath, { force: true });
      console.error("upload write failed", e);
      return fail("Не удалось сохранить файл", 500);
    }

    let inserted = false;
    for (let attempt = 0; attempt < 8 && !inserted; attempt++) {
      const rows = await db
        .insert(files)
        .values({
          id,
          storedName,
          originalName,
          shareName,
          ext,
          mime,
          size,
          deleteToken,
          uploaderIp: ip,
        })
        .onConflictDoNothing()
        .returning({ id: files.id });
      if (rows.length) inserted = true;
      else id = generateId(longId);
    }
    if (!inserted) {
      await fs.promises.rm(diskPath, { force: true });
      return fail("Не удалось сгенерировать ID", 500);
    }

    const publicPath = `/${id}${appendExt && ext ? "." + ext : ""}`;
    result.push({
      id,
      name: originalName,
      ext,
      mime,
      size,
      path: publicPath,
      url: origin + publicPath,
      deleteToken,
      deleteUrl: `${origin}/api/delete/${id}?token=${deleteToken}`,
    });
  }

  if (
    url.searchParams.get("text") === "1" ||
    (req.headers.get("accept") ?? "").startsWith("text/plain")
  ) {
    return new NextResponse(result.map((r) => r.url).join("\n") + "\n", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  return NextResponse.json({ success: true, files: result });
}

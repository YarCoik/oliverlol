import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { files } from "@/db/schema";
import {
  UPLOAD_DIR,
  contentDisposition,
  isInlineMime,
} from "@/lib/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function notFound(): Response {
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Файл не найден — каппа</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f1115;color:#e6e8ee;font-family:system-ui,sans-serif;text-align:center}a{color:#8ab4ff}h1{font-size:64px;margin:0}p{opacity:.7}</style></head>
<body><div><h1>404</h1><p>Файл не найден или был удалён.</p><p><a href="/">← На главную</a></p></div></body></html>`;
  return new Response(html, {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

async function serve(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
  head: boolean,
): Promise<Response> {
  const { id: raw } = await ctx.params;
  const id = decodeURIComponent(raw).split(".")[0];
  if (!/^[A-Za-z0-9]{3,64}$/.test(id)) return notFound();

  const rows = await db.select().from(files).where(eq(files.id, id)).limit(1);
  const file = rows[0];
  if (!file) return notFound();

  const diskPath = path.join(UPLOAD_DIR, file.storedName);
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(diskPath);
  } catch {
    return notFound();
  }

  const size = stat.size;
  const url = new URL(req.url);
  const forceDownload = url.searchParams.has("download");
  const inline = !forceDownload && isInlineMime(file.mime);
  const displayName = file.shareName
    ? file.originalName
    : `${file.id}${file.ext ? "." + file.ext : ""}`;

  const etag = `"${file.id}-${size}"`;
  const headers = new Headers({
    "content-type": file.mime,
    "accept-ranges": "bytes",
    "content-disposition": contentDisposition(
      inline ? "inline" : "attachment",
      displayName,
    ),
    "cache-control": "public, max-age=3600",
    etag,
    "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": "cross-origin",
    "access-control-allow-origin": "*",
  });

  if (file.mime !== "application/pdf") {
    // защита от исполнения скриптов (например, в SVG) на нашем домене
    headers.set(
      "content-security-policy",
      "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src * data:; media-src *",
    );
  }

  if (req.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers });
  }

  // Range
  let start = 0;
  let end = size - 1;
  let status = 200;
  const range = req.headers.get("range");
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m && (m[1] || m[2])) {
      if (m[1] === "") {
        const suffix = Number(m[2]);
        start = Math.max(0, size - suffix);
      } else {
        start = Number(m[1]);
        if (m[2]) end = Math.min(Number(m[2]), size - 1);
      }
      if (start > end || start >= size) {
        headers.set("content-range", `bytes */${size}`);
        return new Response(null, { status: 416, headers });
      }
      status = 206;
      headers.set("content-range", `bytes ${start}-${end}/${size}`);
    }
  }

  headers.set("content-length", String(end - start + 1));

  if (head) return new Response(null, { status, headers });

  if (start === 0) {
    db.update(files)
      .set({ views: sql`${files.views} + 1` })
      .where(eq(files.id, id))
      .catch(() => undefined);
  }

  const stream = Readable.toWeb(
    fs.createReadStream(diskPath, { start, end }),
  ) as unknown as ReadableStream;
  return new Response(stream, { status, headers });
}

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  return serve(req, ctx, false);
}

export async function HEAD(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  return serve(req, ctx, true);
}

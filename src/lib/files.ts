import { randomBytes, randomInt } from "node:crypto";
import path from "node:path";
import fs from "node:fs";

export const MAX_FILE_SIZE = 100 * 1024 * 1024; // 100 MiB

export const UPLOAD_DIR =
  process.env.UPLOAD_DIR || path.join(process.cwd(), "uploads");

export function ensureUploadDir() {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const ALPHABET =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export function generateId(long: boolean): string {
  const len = long ? 32 : 6;
  let out = "";
  for (let i = 0; i < len; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

export function generateToken(): string {
  return randomBytes(18).toString("base64url");
}

const MIME_BY_EXT: Record<string, string> = {
  // images
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jfif: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
  apng: "image/apng",
  heic: "image/heic",
  // video
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  ogv: "video/ogg",
  "3gp": "video/3gpp",
  // audio
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  wav: "audio/wav",
  flac: "audio/flac",
  m4a: "audio/mp4",
  aac: "audio/aac",
  // docs
  pdf: "application/pdf",
  txt: "text/plain; charset=utf-8",
  log: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8",
  json: "application/json",
  csv: "text/plain; charset=utf-8",
  // active content — отдаём как простой текст, чтобы не исполнялось на нашем домене
  html: "text/plain; charset=utf-8",
  htm: "text/plain; charset=utf-8",
  xhtml: "text/plain; charset=utf-8",
  xml: "text/plain; charset=utf-8",
  xsl: "text/plain; charset=utf-8",
  js: "text/plain; charset=utf-8",
  mjs: "text/plain; charset=utf-8",
  css: "text/plain; charset=utf-8",
  // archives
  zip: "application/zip",
  rar: "application/vnd.rar",
  "7z": "application/x-7z-compressed",
  gz: "application/gzip",
  tar: "application/x-tar",
};

export function getExt(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const idx = base.lastIndexOf(".");
  if (idx <= 0 || idx === base.length - 1) return "";
  const ext = base
    .slice(idx + 1)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  return ext.slice(0, 10);
}

export function resolveMime(ext: string, clientType?: string): string {
  if (ext && MIME_BY_EXT[ext]) return MIME_BY_EXT[ext];
  const t = (clientType || "").toLowerCase();
  if (
    /^(image|video|audio)\/[a-z0-9.+-]+$/.test(t) &&
    t !== "image/svg+xml"
  ) {
    return t;
  }
  return "application/octet-stream";
}

export function isInlineMime(mime: string): boolean {
  return (
    mime.startsWith("image/") ||
    mime.startsWith("video/") ||
    mime.startsWith("audio/") ||
    mime.startsWith("text/plain") ||
    mime === "application/pdf" ||
    mime === "application/json"
  );
}

export function sanitizeName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? "file").replace(
    /[\u0000-\u001f\u007f"]/g,
    "",
  );
  return (base.trim() || "file").slice(0, 200);
}

export function contentDisposition(
  type: "inline" | "attachment",
  filename: string,
): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/[\\"]/g, "_");
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(
    filename,
  ).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`;
}

/* ---------------------------- EXIF stripping ---------------------------- */

function readOrientation(seg: Buffer): number {
  // seg: данные APP1 без маркера и длины, начинаются с "Exif\0\0"
  try {
    if (seg.length < 14 || seg.toString("latin1", 0, 4) !== "Exif") return 1;
    const tiff = seg.subarray(6);
    const le = tiff.toString("latin1", 0, 2) === "II";
    const r16 = (o: number) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
    const r32 = (o: number) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
    const ifd = r32(4);
    const count = r16(ifd);
    for (let i = 0; i < count; i++) {
      const e = ifd + 2 + i * 12;
      if (r16(e) === 0x0112) {
        const v = r16(e + 8);
        return v >= 1 && v <= 8 ? v : 1;
      }
    }
  } catch {
    /* ignore */
  }
  return 1;
}

function minimalExif(orientation: number): Buffer {
  const b = Buffer.alloc(6 + 8 + 2 + 12 + 4);
  b.write("Exif\0\0", 0, "latin1");
  b.write("II", 6, "latin1");
  b.writeUInt16LE(42, 8);
  b.writeUInt32LE(8, 10);
  b.writeUInt16LE(1, 14); // кол-во записей
  b.writeUInt16LE(0x0112, 16);
  b.writeUInt16LE(3, 18);
  b.writeUInt32LE(1, 20);
  b.writeUInt16LE(orientation, 24);
  b.writeUInt32LE(0, 30);
  return b;
}

function stripJpeg(buf: Buffer): Buffer {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return buf;
  const out: Buffer[] = [buf.subarray(0, 2)];
  let pos = 2;
  let orientation = 1;
  let orientationInserted = false;

  const insertOrientation = () => {
    if (orientation !== 1 && !orientationInserted) {
      const data = minimalExif(orientation);
      const hdr = Buffer.from([0xff, 0xe1, 0, 0]);
      hdr.writeUInt16BE(data.length + 2, 2);
      out.push(hdr, data);
    }
    orientationInserted = true;
  };

  while (pos + 4 <= buf.length) {
    if (buf[pos] !== 0xff) break;
    const marker = buf[pos + 1];
    if (marker === 0xff) {
      pos++;
      continue;
    }
    // SOS — дальше идут сжатые данные, копируем всё до конца
    if (marker === 0xda) {
      insertOrientation();
      out.push(buf.subarray(pos));
      return Buffer.concat(out);
    }
    if (marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      out.push(buf.subarray(pos, pos + 2));
      pos += 2;
      continue;
    }
    const len = buf.readUInt16BE(pos + 2);
    const end = pos + 2 + len;
    if (end > buf.length) break;
    const seg = buf.subarray(pos, end);
    if (marker === 0xe1) {
      // EXIF / XMP
      const data = buf.subarray(pos + 4, end);
      if (data.toString("latin1", 0, 4) === "Exif") {
        orientation = readOrientation(data);
      }
      // выбрасываем сегмент
    } else if (marker === 0xed || marker === 0xfe) {
      // Photoshop IRB / комментарии — выбрасываем
    } else {
      out.push(seg);
    }
    pos = end;
  }
  insertOrientation();
  out.push(buf.subarray(pos));
  return Buffer.concat(out);
}

function stripPng(buf: Buffer): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(sig)) return buf;
  const drop = new Set(["eXIf", "tEXt", "iTXt", "zTXt", "tIME"]);
  const out: Buffer[] = [sig];
  let pos = 8;
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("latin1", pos + 4, pos + 8);
    const end = pos + 12 + len;
    if (end > buf.length) break;
    if (!drop.has(type)) out.push(buf.subarray(pos, end));
    pos = end;
    if (type === "IEND") break;
  }
  return Buffer.concat(out);
}

export function stripMetadata(buf: Buffer, ext: string): Buffer {
  try {
    if (ext === "jpg" || ext === "jpeg" || ext === "jfif") return stripJpeg(buf);
    if (ext === "png" || ext === "apng") return stripPng(buf);
  } catch {
    /* если что-то пошло не так — отдаём как есть */
  }
  return buf;
}

/* ----------------------------- Rate limiting ---------------------------- */

const hits = new Map<string, number[]>();

export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const arr = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= max) {
    hits.set(key, arr);
    return false;
  }
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 5000) {
    for (const [k, v] of hits) {
      if (v.every((t) => now - t >= windowMs)) hits.delete(k);
    }
  }
  return true;
}

export function clientIp(req: Request): string {
  const xf = req.headers.get("x-forwarded-for");
  if (xf) return xf.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

export function originFromRequest(req: Request): string {
  const host =
    req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "";
  const proto =
    req.headers.get("x-forwarded-proto") ??
    (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return host ? `${proto}://${host}` : new URL(req.url).origin;
}

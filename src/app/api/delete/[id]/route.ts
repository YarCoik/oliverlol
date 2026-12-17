import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { files } from "@/db/schema";
import { UPLOAD_DIR } from "@/lib/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const url = new URL(req.url);
  let token = url.searchParams.get("token") ?? req.headers.get("x-delete-token");
  if (!token) {
    try {
      const body = (await req.json()) as { token?: string };
      token = body.token ?? null;
    } catch {
      /* no body */
    }
  }

  const row = await db.select().from(files).where(eq(files.id, id)).limit(1);
  const file = row[0];
  if (!file) {
    return NextResponse.json(
      { success: false, error: "Файл не найден" },
      { status: 404 },
    );
  }
  if (!token || token !== file.deleteToken) {
    return NextResponse.json(
      { success: false, error: "Неверный токен удаления" },
      { status: 403 },
    );
  }

  await db.delete(files).where(eq(files.id, id));
  await fs.promises
    .rm(path.join(UPLOAD_DIR, file.storedName), { force: true })
    .catch(() => undefined);

  return NextResponse.json({ success: true });
}

export const DELETE = handle;
export const POST = handle;
export const GET = handle;

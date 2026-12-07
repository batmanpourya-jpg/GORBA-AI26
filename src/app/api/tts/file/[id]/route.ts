import { NextRequest } from "next/server";
import { createReadStream } from "fs";
import { stat } from "fs/promises";
import path from "path";
import { Readable } from "stream";
import { db } from "@/lib/db";
import { getUser } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

type Ctx = { params: Promise<{ id: string }> };

/** Streams the finished TTS WAV from local storage. */
async function GET_impl(req: NextRequest, ctx: Ctx) {
  const user = await getUser(req);
  if (!user) return new Response("دسترسی لازم نیست", { status: 401 });

  const { id } = await ctx.params;
  const asset = await db.generatedAsset.findFirst({
    where: { id, kind: "tts", userId: user.id, status: "done" },
  });
  if (!asset) return new Response("یافت نشد", { status: 404 });

  const filePath = path.join(process.cwd(), "db", "media", `tts-${id}.wav`);
  const info = await stat(filePath).catch(() => null);
  if (!info) return new Response("فایل صدا یافت نشد", { status: 404 });

  const stream = createReadStream(filePath);
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    headers: {
      "Content-Type": "audio/wav",
      "Content-Length": String(info.size),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=31536000, immutable",
      "Content-Disposition": "inline; filename=\"gorba-voice.wav\"",
    },
  });
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const GET = safe(GET_impl, "api/tts/file/[id]");

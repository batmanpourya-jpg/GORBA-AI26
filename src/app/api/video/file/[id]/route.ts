import { NextRequest } from "next/server";
import { createReadStream } from "fs";
import { stat } from "fs/promises";
import path from "path";
import { Readable } from "stream";
import { db } from "@/lib/db";
import { getUser } from "@/lib/gorba/auth";

type Ctx = { params: Promise<{ id: string }> };

/** Streams the stitched mp4 from local storage with Range support. */
export async function GET(req: NextRequest, ctx: Ctx) {
  const user = await getUser(req);
  if (!user) return new Response("دسترسی لازم نیست", { status: 401 });

  const { id } = await ctx.params;
  const job = await db.videoJob.findFirst({ where: { id, userId: user.id } });
  if (!job || !job.resultUrl) return new Response("یافت نشد", { status: 404 });

  const filePath = path.join(process.cwd(), "db", "media", `${id}.mp4`);
  const info = await stat(filePath).catch(() => null);
  if (!info) return new Response("فایل ویدیو یافت نشد", { status: 404 });

  const range = req.headers.get("range");
  const size = info.size;

  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m?.[1] ? parseInt(m[1], 10) : 0;
    let end = m?.[2] ? parseInt(m[2], 10) : size - 1;
    if (isNaN(start) || start < 0) start = 0;
    if (isNaN(end) || end >= size) end = size - 1;
    if (start > end) start = Math.max(0, end - 1);
    const chunk = (end - start) + 1;
    const stream = createReadStream(filePath, { start, end });
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: 206,
      headers: {
        "Content-Type": "video/mp4",
        "Content-Length": String(chunk),
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=31536000, immutable",
      },
    });
  }

  const stream = createReadStream(filePath);
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": String(size),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}

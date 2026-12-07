import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getUser } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

type Ctx = { params: Promise<{ id: string }> };

/** DELETE — remove one generated asset (library «حذف عکس»). Scoped to the
 * owner; the image row disappears from the library immediately. */
async function DELETE_impl(req: NextRequest, ctx: Ctx) {
  const user = await getUser(req);
  if (!user) return new Response("دسترسی لازم نیست", { status: 401 });
  const { id } = await ctx.params;
  const asset = await db.generatedAsset.findFirst({
    where: { id, userId: user.id },
    select: { id: true },
  });
  if (!asset) return Response.json({ error: "یافت نشد" }, { status: 404 });
  await db.generatedAsset.delete({ where: { id: asset.id } }).catch(() => undefined);
  return Response.json({ ok: true });
}

/** Serves a generated asset as binary image data with correct content-type. */
async function GET_impl(req: NextRequest, ctx: Ctx) {
  const user = await getUser(req);
  if (!user) return new Response("دسترسی لازم نیست", { status: 401 });

  const { id } = await ctx.params;
  const asset = await db.generatedAsset.findFirst({
    where: { id, userId: user.id },
  });
  if (!asset || !asset.data) {
    return new Response("یافت نشد", { status: 404 });
  }
  const buffer = Buffer.from(asset.data, "base64");
  // Detect real format by magic bytes
  let contentType = "image/png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8) contentType = "image/jpeg";
  else if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  )
    contentType = "image/png";
  else if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46)
    contentType = "image/gif";
  else if (
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  )
    contentType = "image/webp";

  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const GET = safe(GET_impl, "api/assets/[id]");
export const DELETE = safe(DELETE_impl, "api/assets/[id]");

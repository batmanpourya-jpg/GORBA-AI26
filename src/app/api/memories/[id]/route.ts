import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

type Ctx = { params: Promise<{ id: string }> };

async function DELETE_impl(req: NextRequest, ctx: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await ctx.params;
  const item = await db.memoryItem.findFirst({ where: { id, userId: user.id } });
  if (!item) return Response.json({ error: "یافت نشد" }, { status: 404 });
  await db.memoryItem.delete({ where: { id } });
  return Response.json({ ok: true });
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const DELETE = safe(DELETE_impl, "api/memories/[id]");

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

type Ctx = { params: Promise<{ id: string }> };

async function PATCH_impl(req: NextRequest, ctx: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await ctx.params;
  const project = await db.project.findFirst({ where: { id, userId: user.id } });
  if (!project) return Response.json({ error: "یافت نشد" }, { status: 404 });

  const { name, description, color } = (await req.json()) as {
    name?: string;
    description?: string;
    color?: string;
  };
  await db.project.update({
    where: { id },
    data: {
      ...(name !== undefined ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(color !== undefined ? { color } : {}),
    },
  });
  return Response.json({ ok: true, id });
}

async function DELETE_impl(req: NextRequest, ctx: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await ctx.params;
  const project = await db.project.findFirst({ where: { id, userId: user.id } });
  if (!project) return Response.json({ error: "یافت نشد" }, { status: 404 });

  await db.conversation.updateMany({
    where: { projectId: id, userId: user.id },
    data: { projectId: null },
  });
  await db.project.delete({ where: { id } });
  return Response.json({ ok: true });
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const PATCH = safe(PATCH_impl, "api/projects/[id]");
export const DELETE = safe(DELETE_impl, "api/projects/[id]");

import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

type Ctx = { params: Promise<{ id: string }> };

/** Finds the conversation owned by the current user, or null. */
async function findOwned(userId: string, id: string) {
  return db.conversation.findFirst({ where: { id, userId } });
}

async function GET_impl(req: NextRequest, ctx: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await ctx.params;
  const conversation = await findOwned(user.id, id);
  if (!conversation) return Response.json({ error: "یافت نشد" }, { status: 404 });

  const messages = await db.message.findMany({
    where: { conversationId: id },
    orderBy: { createdAt: "asc" },
  });

  return Response.json({
    conversation: {
      id: conversation.id,
      title: conversation.title,
      personality: conversation.personality,
      languageStyle: conversation.languageStyle,
      archived: conversation.archived,
      projectId: conversation.projectId,
      createdAt: conversation.createdAt.toISOString(),
      updatedAt: conversation.updatedAt.toISOString(),
    },
    messages: messages.map((m) => ({
      id: m.id,
      conversationId: m.conversationId,
      role: m.role,
      content: m.content,
      personality: m.personality,
      model: m.model,
      rating: m.rating,
      attachments: m.attachments ? JSON.parse(m.attachments) : null,
      createdAt: m.createdAt.toISOString(),
    })),
  });
}

async function PATCH_impl(req: NextRequest, ctx: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await ctx.params;
  const conversation = await findOwned(user.id, id);
  if (!conversation) return Response.json({ error: "یافت نشد" }, { status: 404 });

  const body = (await req.json()) as {
    title?: string;
    archived?: boolean;
    personality?: string;
    languageStyle?: string;
    projectId?: string | null;
  };
  try {
    await db.conversation.update({
      where: { id },
      data: {
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.archived !== undefined ? { archived: body.archived } : {}),
        ...(body.personality !== undefined ? { personality: body.personality } : {}),
        ...(body.languageStyle !== undefined ? { languageStyle: body.languageStyle } : {}),
        ...(body.projectId !== undefined ? { projectId: body.projectId } : {}),
      },
    });
    return Response.json({ ok: true, id });
  } catch (e) {
    console.error("patch conversation error:", e);
    return Response.json({ error: "خطا در به‌روزرسانی" }, { status: 500 });
  }
}

async function DELETE_impl(req: NextRequest, ctx: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await ctx.params;
  const conversation = await findOwned(user.id, id);
  if (!conversation) return Response.json({ error: "یافت نشد" }, { status: 404 });

  try {
    await db.conversation.delete({ where: { id } });
    return Response.json({ ok: true });
  } catch (e) {
    console.error("delete conversation error:", e);
    return Response.json({ error: "خطا در حذف" }, { status: 500 });
  }
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const GET = safe(GET_impl, "api/conversations/[id]");
export const PATCH = safe(PATCH_impl, "api/conversations/[id]");
export const DELETE = safe(DELETE_impl, "api/conversations/[id]");

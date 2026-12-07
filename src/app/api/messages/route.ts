import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

/** Messages API — all operations verify the parent conversation belongs to the user. */
async function ownedConversation(userId: string, conversationId: string) {
  return db.conversation.findFirst({ where: { id: conversationId, userId } });
}

async function ownedMessage(userId: string, messageId: string) {
  const msg = await db.message.findUnique({ where: { id: messageId } });
  if (!msg) return null;
  const conv = await ownedConversation(userId, msg.conversationId);
  return conv ? msg : null;
}

async function GET_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { searchParams } = new URL(req.url);
  const conversationId = searchParams.get("conversationId");
  if (!conversationId) return Response.json({ error: "conversationId لازم است" }, { status: 400 });
  const conv = await ownedConversation(user.id, conversationId);
  if (!conv) return Response.json({ error: "یافت نشد" }, { status: 404 });

  const messages = await db.message.findMany({
    where: { conversationId },
    orderBy: { createdAt: "asc" },
  });
  return Response.json(
    messages.map((m) => ({
      id: m.id,
      conversationId: m.conversationId,
      role: m.role,
      content: m.content,
      personality: m.personality,
      rating: m.rating,
      attachments: m.attachments ? JSON.parse(m.attachments) : null,
      createdAt: m.createdAt.toISOString(),
    }))
  );
}

async function PATCH_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id, rating } = (await req.json()) as { id: string; rating: number };
  if (!id) return Response.json({ error: "id لازم است" }, { status: 400 });
  const msg = await ownedMessage(user.id, id);
  if (!msg) return Response.json({ error: "یافت نشد" }, { status: 404 });
  await db.message.update({ where: { id }, data: { rating } });
  return Response.json({ ok: true });
}

async function DELETE_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) return Response.json({ error: "id لازم است" }, { status: 400 });
  const msg = await ownedMessage(user.id, id);
  if (!msg) return Response.json({ error: "یافت نشد" }, { status: 404 });
  await db.message.delete({ where: { id } });
  return Response.json({ ok: true });
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const GET = safe(GET_impl, "api/messages");
export const PATCH = safe(PATCH_impl, "api/messages");
export const DELETE = safe(DELETE_impl, "api/messages");

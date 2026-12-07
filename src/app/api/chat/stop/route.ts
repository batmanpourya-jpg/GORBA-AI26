import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

/** Saves a partially-streamed assistant answer when the user stops generation. */
async function POST_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();

  const { conversationId, partial, personality, marker = true } = (await req.json()) as {
    conversationId: string;
    partial: string;
    personality?: string;
    /** false → resume after network failure, don't append the user-stopped note */
    marker?: boolean;
  };
  if (!conversationId || typeof partial !== "string") {
    return Response.json({ error: "پارامترها ناقص است" }, { status: 400 });
  }
  const conv = await db.conversation.findFirst({
    where: { id: conversationId, userId: user.id },
  });
  if (!conv) return Response.json({ error: "یافت نشد" }, { status: 404 });

  try {
    const suffix =
      marker && partial.trim().length > 0 ? "\n\n*(تولید توسط کاربر متوقف شد)*" : "";
    const saved = await db.message.create({
      data: {
        conversationId,
        role: "assistant",
        content: partial + suffix,
        personality: personality ?? "gorba",
      },
    });
    await db.conversation.update({
      where: { id: conversationId },
      data: { updatedAt: new Date() },
    });
    return Response.json({ id: saved.id });
  } catch (e) {
    console.error("stop route error:", e);
    return Response.json({ error: "خطا در ذخیره پاسخ" }, { status: 500 });
  }
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const POST = safe(POST_impl, "api/chat/stop");

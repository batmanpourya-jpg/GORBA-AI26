import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

export const dynamic = "force-dynamic";

async function GET_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();

  const { searchParams } = new URL(req.url);
  const archived = searchParams.get("archived");
  const projectId = searchParams.get("projectId");
  const q = searchParams.get("q");

  const where: Record<string, unknown> = {
    userId: user.id,
    archived: archived === "true" ? true : false,
  };
  if (projectId) where.projectId = projectId;
  if (q) where.OR = [{ title: { contains: q } }];

  const conversations = await db.conversation.findMany({
    where,
    orderBy: { updatedAt: "desc" },
    include: { _count: { select: { messages: true } } },
  });

  return Response.json(
    conversations.map((c) => ({
      id: c.id,
      title: c.title,
      personality: c.personality,
      languageStyle: c.languageStyle,
      archived: c.archived,
      projectId: c.projectId,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
      messageCount: c._count.messages,
    }))
  );
}

async function POST_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();

  const body = (await req.json()) as {
    title?: string;
    personality?: string;
    languageStyle?: string;
    projectId?: string | null;
  };
  try {
    const conversation = await db.conversation.create({
      data: {
        userId: user.id,
        title: body.title ?? "گفتگوی جدید",
        personality: body.personality ?? "gorba",
        languageStyle: body.languageStyle ?? "casual",
        projectId: body.projectId ?? null,
      },
    });
    return Response.json({
      id: conversation.id,
      title: conversation.title,
      personality: conversation.personality,
      languageStyle: conversation.languageStyle,
      archived: conversation.archived,
      projectId: conversation.projectId,
      createdAt: conversation.createdAt.toISOString(),
      updatedAt: conversation.updatedAt.toISOString(),
      messageCount: 0,
    });
  } catch (e) {
    console.error("create conversation error:", e);
    return Response.json({ error: "خطا در ساخت گفتگو" }, { status: 500 });
  }
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const GET = safe(GET_impl, "api/conversations");
export const POST = safe(POST_impl, "api/conversations");

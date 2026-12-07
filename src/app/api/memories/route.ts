import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

export const dynamic = "force-dynamic";

async function GET_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const items = await db.memoryItem.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
  });
  return Response.json(
    items.map((m) => ({
      id: m.id,
      content: m.content,
      source: m.source,
      createdAt: m.createdAt.toISOString(),
    }))
  );
}

async function POST_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { content, source } = (await req.json()) as { content: string; source?: string };
  if (!content?.trim()) return Response.json({ error: "متن خالی است" }, { status: 400 });
  const item = await db.memoryItem.create({
    data: { userId: user.id, content: content.trim(), source: source ?? "manual" },
  });
  return Response.json({
    id: item.id,
    content: item.content,
    source: item.source,
    createdAt: item.createdAt.toISOString(),
  });
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const GET = safe(GET_impl, "api/memories");
export const POST = safe(POST_impl, "api/memories");

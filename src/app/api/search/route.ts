import { NextRequest } from "next/server";
import { getZAI } from "@/lib/gorba/server";
import { WebSource } from "@/lib/gorba/types";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

async function POST_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { query, num = 8 } = (await req.json()) as { query: string; num?: number };
  if (!query?.trim()) return Response.json({ error: "عبارت جستجو لازم است" }, { status: 400 });
  try {
    const zai = await getZAI();
    const results = (await zai.functions.invoke("web_search", {
      query: query.slice(0, 300),
      num: Math.min(Math.max(3, num), 10),
    })) as WebSource[];
    return Response.json({ results: results ?? [] });
  } catch (err) {
    console.error("search route error:", err);
    return Response.json({ error: "جستجو ناموفق بود" }, { status: 502 });
  }
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const POST = safe(POST_impl, "api/search");

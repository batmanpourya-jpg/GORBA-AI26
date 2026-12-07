import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { SESSION_COOKIE, sessionTokenFromReq } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

export const dynamic = "force-dynamic";

async function POST_impl(req: NextRequest) {
  const { token, viaHeader } = sessionTokenFromReq(req);
  if (token) {
    await db.session.deleteMany({ where: { token } }).catch(() => undefined);
  }
  const res = NextResponse.json({ ok: true });
  if (!viaHeader) {
    res.cookies.set({
      name: SESSION_COOKIE,
      value: "",
      httpOnly: true,
      path: "/",
      maxAge: 0,
    });
  }
  return res;
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const POST = safe(POST_impl, "api/auth/logout");

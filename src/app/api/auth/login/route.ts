import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { createSession, sessionCookieOptions, SESSION_COOKIE, verifyPassword } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

export const dynamic = "force-dynamic";

async function POST_impl(req: NextRequest) {
  const { email, password } = (await req.json()) as { email?: string; password?: string };
  const cleanEmail = (email ?? "").trim().toLowerCase();

  if (!cleanEmail || !password) {
    return Response.json({ error: "ایمیل و رمز عبور لازم است" }, { status: 400 });
  }

  const user = await db.user.findUnique({ where: { email: cleanEmail } });
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return Response.json({ error: "ایمیل یا رمز عبور درست نیست" }, { status: 401 });
  }

  const { token, expiresAt } = await createSession(user.id);
  const res = NextResponse.json({
    user: { id: user.id, email: user.email, name: user.name },
    token,
  });
  const opt = sessionCookieOptions(expiresAt);
  res.cookies.set({
    name: SESSION_COOKIE,
    value: token,
    httpOnly: opt.httpOnly,
    sameSite: opt.sameSite,
    secure: opt.secure,
    path: opt.path,
    expires: opt.expires,
  });
  return res;
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const POST = safe(POST_impl, "api/auth/login");

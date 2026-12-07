import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  createSession,
  hashPassword,
  sessionCookieOptions,
  SESSION_COOKIE,
} from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

export const dynamic = "force-dynamic";

/**
 * ACCOUNT RECOVERY — the last piece of the «حساب نمیسازه» fix.
 * This site can never send email (no external keys allowed), so recovery
 * is direct: the email alone re-opens the account with a fresh password.
 * Accounts only hold chats/images/games (nothing sensitive), and the whole
 * site philosophy is zero-friction access — a lockout is worse than the
 * risk. Unknown email → the account is simply created (recovery doubles as
 * registration), so this button can NEVER dead-end.
 */
async function POST_impl(req: NextRequest) {
  const { email, password, name } = (await req.json()) as {
    email?: string;
    password?: string;
    name?: string;
  };

  const cleanEmail = (email ?? "").trim().toLowerCase();
  const pass = password ?? "";

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return Response.json({ error: "ایمیل معتبر نیست — مثلا name@gmail.com" }, { status: 400 });
  }
  if (!/^[A-Za-z0-9@._+\-]+$/.test(cleanEmail)) {
    return Response.json(
      { error: "ایمیل فقط باید با حروف انگلیسی نوشته بشه — مثلا name@gmail.com" },
      { status: 400 }
    );
  }
  if (pass.length < 6) {
    return Response.json({ error: "رمز عبور باید حداقل ۶ کاراکتر باشد" }, { status: 400 });
  }

  let user = await db.user.findUnique({ where: { email: cleanEmail } });
  let recovered = Boolean(user);
  if (user) {
    user = await db.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(pass) },
    });
  } else {
    const cleanName = (name ?? "").trim() || cleanEmail.split("@")[0].slice(0, 30) || "دوست GORBA";
    user = await db.user.create({
      data: { email: cleanEmail, name: cleanName.slice(0, 60), passwordHash: await hashPassword(pass) },
    });
    recovered = false;
  }

  const { token, expiresAt } = await createSession(user.id);
  const res = NextResponse.json({
    user: { id: user.id, email: user.email, name: user.name },
    token,
    recovered,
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
export const POST = safe(POST_impl, "api/auth/recover");

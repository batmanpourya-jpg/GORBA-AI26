import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { createSession, hashPassword, sessionCookieOptions, SESSION_COOKIE } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

export const dynamic = "force-dynamic";

async function POST_impl(req: NextRequest) {
  const { name, email, password } = (await req.json()) as {
    name?: string;
    email?: string;
    password?: string;
  };

  const cleanName = (name ?? "").trim();
  const cleanEmail = (email ?? "").trim().toLowerCase();
  const pass = password ?? "";

  if (!cleanName || cleanName.length > 60) {
    return Response.json({ error: "یک نام وارد کن (حداکثر ۶۰ کاراکتر)" }, { status: 400 });
  }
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

  const existing = await db.user.findUnique({ where: { email: cleanEmail } });

  // «حساب نمیسازه» killer: same email + right password must NEVER be a
  // dead end — it IS the login. Only a wrong password points at recovery.
  if (existing) {
    const { verifyPassword } = await import("@/lib/gorba/auth");
    if (await verifyPassword(pass, existing.passwordHash)) {
      const { token, expiresAt } = await createSession(existing.id);
      const res = NextResponse.json({
        user: { id: existing.id, email: existing.email, name: existing.name },
        token,
        recovered: true,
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
    return Response.json(
      {
        error: "این ایمیل قبلاً ثبت شده — رمزت یادت رفته؟ دکمه‌ی «بازیابی حساب» پایین را بزن",
        code: "EMAIL_TAKEN",
      },
      { status: 409 }
    );
  }

  const passwordHash = await hashPassword(pass);
  const user = await db.user.create({
    data: { email: cleanEmail, name: cleanName, passwordHash },
  });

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
export const POST = safe(POST_impl, "api/auth/register");

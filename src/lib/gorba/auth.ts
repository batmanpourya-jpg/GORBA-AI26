import { createHash, randomBytes, scrypt as _scrypt, timingSafeEqual } from "crypto";
import { promisify } from "util";
import { db } from "@/lib/db";
import { NextRequest } from "next/server";
import { cookies } from "next/headers";

const scrypt = promisify(_scrypt) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number
) => Promise<Buffer>;

export const SESSION_COOKIE = "gorba_session";
/** One full year — the user demanded: no more “create an account again”. */
const SESSION_DAYS = 365;
/** set-cookie on sliding renewal: refresh when less than 300 days remain */
const SESSION_RENEW_MS = 300 * 24 * 60 * 60 * 1000;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const hash = await scrypt(password, salt, 64);
  return `${salt}:${hash.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, key] = stored.split(":");
  if (!salt || !key) return false;
  const hash = await scrypt(password, salt, 64);
  const keyBuf = Buffer.from(key, "hex");
  if (keyBuf.length !== hash.length) return false;
  return timingSafeEqual(hash, keyBuf);
}

export function newSessionToken(): string {
  return randomBytes(32).toString("hex");
}

export async function createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = newSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.session.create({ data: { token, userId, expiresAt } });
  return { token, expiresAt };
}

export function sessionCookieOptions(expiresAt: Date) {
  return {
    name: SESSION_COOKIE,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: false, // preview proxy may serve over http; token itself is random & server-side
    path: "/",
    expires: expiresAt,
  };
}

export interface AuthedUser {
  id: string;
  email: string;
  name: string;
  settingsJson: string;
  /** effective session token — echoed by /api/auth/me so the client can
   *  keep it in localStorage when browsers block cookies inside iframes */
  sessionToken?: string;
}

const SESSION_HEADER = "x-gorba-session";

/** token comes from the client header first (iframe-proof), cookie second */
export function sessionTokenFromReq(req: NextRequest): { token?: string; viaHeader: boolean } {
  const hdr = req.headers.get(SESSION_HEADER);
  if (hdr) return { token: hdr, viaHeader: true };
  const c = req.cookies.get(SESSION_COOKIE)?.value;
  if (c) return { token: c, viaHeader: false };
  return { token: undefined, viaHeader: false };
}

/**
 * AUTO-GUEST AUTH — the user's demand: «همش باید حساب بسازیم» is over.
 * Any request without a valid session is silently given a guest account
 * + a one-year session + the cookie, so NOBODY ever sees a login wall or
 * has to register. Registered/login flows still work for those who want
 * a named account.
 */
export async function getUser(req: NextRequest): Promise<AuthedUser | null> {
  const { token, viaHeader } = sessionTokenFromReq(req);
  if (token) {
    try {
      const session = await db.session.findUnique({ where: { token } });
      if (session) {
        if (session.expiresAt.getTime() >= Date.now()) {
          const user = await db.user.findUnique({ where: { id: session.userId } });
          if (user) {
            const remaining = session.expiresAt.getTime() - Date.now();
            if (viaHeader) {
              // header sessions must NEVER rotate tokens (client holds the
              // token in localStorage) — silently extend instead
              if (remaining < SESSION_RENEW_MS) {
                await db.session
                  .update({
                    where: { id: session.id },
                    data: { expiresAt: new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000) },
                  })
                  .catch(() => undefined);
              }
            } else if (remaining < SESSION_RENEW_MS) {
              // sliding renewal — heavy users never get logged out again
              const newToken = newSessionToken();
              const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
              await db.session.update({ where: { id: session.id }, data: { token: newToken, expiresAt } }).catch(() => undefined);
              try {
                const store = await cookies();
                store.set(sessionCookieOptionsData(newToken, expiresAt));
              } catch { /* cookie store unavailable — token stays valid anyway */ }
              return { id: user.id, email: user.email, name: user.name, settingsJson: user.settingsJson, sessionToken: newToken };
            }
            return { id: user.id, email: user.email, name: user.name, settingsJson: user.settingsJson, sessionToken: token };
          }
        } else {
          await db.session.delete({ where: { id: session.id } }).catch(() => undefined);
        }
      }
    } catch (e) {
      console.error("session lookup failed (continuing as guest):", e);
    }
  }

  // ── AUTO-GUEST: invisible account, instant session, cookie attached ──
  try {
    const stamp = Date.now().toString(36);
    const rand = randomBytes(5).toString("hex");
    const guest = await db.user.create({
      data: {
        email: `guest-${stamp}-${rand}@gorba.local`,
        name: "مهمان GORBA",
        passwordHash: randomBytes(24).toString("hex"),
        settingsJson: "{}",
      },
    });
    const { token: newToken, expiresAt } = await createSession(guest.id);
    try {
      const store = await cookies();
      store.set(sessionCookieOptionsData(newToken, expiresAt));
    } catch { /* non-request context — guest still works this request */ }
    return { id: guest.id, email: guest.email, name: guest.name, settingsJson: guest.settingsJson, sessionToken: newToken };
  } catch (e) {
    console.error("auto-guest creation failed:", e);
    return null;
  }
}

function sessionCookieOptionsData(token: string, expiresAt: Date) {
  return {
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: false, // preview proxy may serve over http; the token itself is random & server-side
    path: "/",
    expires: expiresAt,
  };
}

export type UserSettingsJson = {
  ttsVoice?: string;
  ttsSpeed?: number;
  userNameForChat?: string;
  /* first-update engine settings — optional legacy fields; the Gemini
     provider stays dormant unless the user explicitly saved a key */
  videoProvider?: string;
  imageProvider?: string;
  geminiApiKey?: string | null;
};

export function parseUserSettings(json: string): UserSettingsJson {
  try {
    const parsed = JSON.parse(json || "{}");
    return typeof parsed === "object" && parsed ? parsed : {};
  } catch {
    return {};
  }
}

/** Never leak the raw API key to the client. */
export function maskKey(key?: string): string | null {
  if (!key) return null;
  if (key.length <= 8) return "••••";
  return `${key.slice(0, 4)}••••••••${key.slice(-4)}`;
}

/** Absolute last resort (DB totally down) — auto-guest already covers 99.9%. */
export const unauthorized = () =>
  Response.json(
    { error: "سرویس در حال راه‌اندازی مجدد است — چند لحظه دیگر صفحه را رفرش کن.", code: "UNAUTHORIZED" },
    { status: 401 }
  );

export function hashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

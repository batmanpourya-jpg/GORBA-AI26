import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getUser, parseUserSettings, unauthorized } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

export const dynamic = "force-dynamic";

/**
 * Save user preferences. GORBA is fully key-free: every engine (chat,
 * image, video) runs on the built-in local channel — nothing to configure.
 */
async function PUT_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();

  const body = (await req.json()) as {
    ttsVoice?: string;
    ttsSpeed?: number;
    userNameForChat?: string;
  };

  const settings = parseUserSettings(user.settingsJson);

  if (body.ttsVoice) settings.ttsVoice = body.ttsVoice;
  if (typeof body.ttsSpeed === "number" && body.ttsSpeed >= 0.5 && body.ttsSpeed <= 2) {
    settings.ttsSpeed = body.ttsSpeed;
  }
  if (typeof body.userNameForChat === "string") {
    settings.userNameForChat = body.userNameForChat.slice(0, 60);
  }

  await db.user.update({
    where: { id: user.id },
    data: { settingsJson: JSON.stringify(settings) },
  });

  return Response.json({ ok: true, services: servicesPayload(settings, user.name) });
}

function servicesPayload(settings: ReturnType<typeof parseUserSettings>, fallbackName: string) {
  return {
    ttsVoice: settings.ttsVoice ?? "tongtong",
    ttsSpeed: settings.ttsSpeed ?? 1,
    userNameForChat: settings.userNameForChat ?? fallbackName,
  };
}

/** Current preferences (kept for compatibility with the settings view). */
async function GET_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const settings = parseUserSettings(user.settingsJson);
  return Response.json({ ok: true, services: servicesPayload(settings, user.name) });
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const PUT = safe(PUT_impl, "api/settings");
export const GET = safe(GET_impl, "api/settings");

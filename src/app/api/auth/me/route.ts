import { NextRequest } from "next/server";
import { getUser, parseUserSettings, unauthorized } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

export const dynamic = "force-dynamic";

/** Current session user + preferences. */
async function GET_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();

  const settings = parseUserSettings(user.settingsJson);
  return Response.json({
    user: { id: user.id, email: user.email, name: user.name },
    services: {
      ttsVoice: settings.ttsVoice ?? "tongtong",
      ttsSpeed: settings.ttsSpeed ?? 1,
      userNameForChat: settings.userNameForChat ?? user.name,
    },
    // the client keeps this in localStorage — survives iframe cookie blocking
    token: user.sessionToken ?? null,
  });
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const GET = safe(GET_impl, "api/auth/me");

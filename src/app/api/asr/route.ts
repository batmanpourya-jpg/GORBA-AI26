import { NextRequest } from "next/server";
import { getZAI } from "@/lib/gorba/server";
import { safe } from "@/lib/gorba/safe";

export const maxDuration = 120;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const isRateLimit = (m: string) =>
  m.includes("429") || m.toLowerCase().includes("too many requests");

/** Speech-to-text. Accepts {audioBase64}. Retries on provider throttling. */
async function POST_impl(req: NextRequest) {
  const { audioBase64 } = (await req.json()) as { audioBase64: string };
  if (!audioBase64) return Response.json({ error: "صدا لازم است" }, { status: 400 });

  try {
    const zai = await getZAI();
    let result: { text?: string } | undefined;
    for (let attempt = 1; ; attempt++) {
      try {
        result = (await zai.audio.asr.create({
          file_base64: audioBase64,
        })) as { text?: string };
        break;
      } catch (e) {
        const raw = e instanceof Error ? e.message : String(e);
        if (isRateLimit(raw) && attempt < 3) {
          await sleep(attempt === 1 ? 6_000 : 15_000);
          continue;
        }
        if (isRateLimit(raw)) {
          return Response.json(
            { error: "سرویس تبدیل گفتار شلوغ است؛ چند لحظه بعد دوباره امتحان کن." },
            { status: 429 }
          );
        }
        throw e;
      }
    }
    return Response.json({ text: result?.text ?? "" });
  } catch (err) {
    console.error("asr route error:", err);
    return Response.json(
      { error: err instanceof Error ? err.message : "خطای تبدیل گفتار" },
      { status: 502 }
    );
  }
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const POST = safe(POST_impl, "api/asr");

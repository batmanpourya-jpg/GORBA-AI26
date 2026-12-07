import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getZAI } from "@/lib/gorba/server";
import { getUser, parseUserSettings, unauthorized } from "@/lib/gorba/auth";
import { geminiGenerateImage } from "@/lib/gorba/gemini";

export const maxDuration = 300;

const ASPECT_TO_SIZE: Record<string, string> = {
  "1:1": "1024x1024",
  "4:3": "1152x864",
  "3:4": "864x1152",
  "16:9": "1344x768",
  "9:16": "768x1344",
};

export async function POST(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const userSettings = parseUserSettings(user.settingsJson);

  const { prompt, imageDataUrl, aspect = "1:1" } = (await req.json()) as {
    prompt: string;
    imageDataUrl: string;
    aspect?: string;
  };
  if (!prompt?.trim() || !imageDataUrl) {
    return Response.json({ error: "پرامپت و تصویر مرجع لازم است" }, { status: 400 });
  }
  const size = ASPECT_TO_SIZE[aspect] ?? "1024x1024";

  const save = (b64: string, provider: string) =>
    db.generatedAsset.create({
      data: {
        userId: user.id,
        kind: "image",
        prompt: prompt.trim(),
        config: JSON.stringify({ kind: "edit", aspect, size, provider }),
        status: "done",
        data: b64,
      },
    });

  try {
    const errors: string[] = [];

    // 1) Nano Banana (Gemini) excels at instruction-based image editing
    if (userSettings.geminiApiKey && (userSettings.imageProvider ?? "auto") !== "gorba") {
      try {
        const m = /^data:([^;]+);base64,(.+)$/.exec(imageDataUrl);
        const model = "gemini-2.5-flash-image";
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": userSettings.geminiApiKey,
            },
            body: JSON.stringify({
              contents: [
                {
                  role: "user",
                  parts: [
                    { text: prompt.trim() },
                    ...(m ? [{ inlineData: { mimeType: m[1], data: m[2] } }] : []),
                  ],
                },
              ],
              generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
            }),
            signal: AbortSignal.timeout(120000),
          }
        );
        if (res.ok) {
          const data = (await res.json()) as {
            candidates?: { content?: { parts?: { inlineData?: { data?: string } }[] } }[];
          };
          const img = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)
            ?.inlineData?.data;
          if (img) {
            const asset = await save(img, "gemini");
            return Response.json({ assets: [asset.id], provider: "gemini" });
          }
        } else {
          const txt = await res.text().catch(() => "");
          errors.push(`Gemini: ${txt.slice(0, 140)}`);
        }
      } catch (e) {
        errors.push(`Gemini: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    // 2) Built-in editor fallback (resilient: 429 backoff + filter rescue)
    try {
      const zai = await getZAI();
      const isFilterErr = (s: string) =>
        s.includes("1301") ||
        s.toLowerCase().includes("contentfilter") ||
        s.toLowerCase().includes("content_filter");
      const isRateErr = (s: string) =>
        s.includes("429") || s.toLowerCase().includes("too many requests");

      let currentPrompt = prompt.trim();
      let translated = false;
      let b64 = "";
      for (let attempt = 1; ; attempt++) {
        try {
          const result = (await zai.images.generations.edit({
            prompt: currentPrompt,
            image: imageDataUrl,
            size: size as "1024x1024",
          })) as { data?: { base64: string }[] };
          b64 = result?.data?.[0]?.base64 ?? "";
          if (!b64) throw new Error("ویرایش تصویر نتیجه نداد");
          break;
        } catch (e) {
          const raw = e instanceof Error ? e.message : String(e);
          if (isRateErr(raw) && attempt < 3) {
            await new Promise((r) => setTimeout(r, attempt === 1 ? 5_000 : 12_000));
            continue;
          }
          if (isFilterErr(raw) && !translated) {
            try {
              const tr = (await zai.chat.completions.create({
                messages: [
                  {
                    role: "system",
                    content:
                      "Translate the user's image edit instruction into concise, safe, descriptive English. Keep only the visual instruction. Output the English text only, max 60 words.",
                  },
                  { role: "user", content: prompt.trim() },
                ],
              })) as { choices?: { message?: { content?: string } }[] };
              const en = tr?.choices?.[0]?.message?.content?.trim().replace(/^["']|["']$/g, "");
              if (en) {
                currentPrompt = en;
                translated = true;
                continue;
              }
            } catch (trErr) {
              console.error("edit filter-rescue translate failed:", trErr);
            }
          }
          throw e;
        }
      }

      const asset = await save(b64, "gorba");
      return Response.json({ assets: [asset.id], provider: "gorba" });
    } catch (e) {
      errors.push(`سرویس پیش‌فرض: ${e instanceof Error ? e.message : String(e)}`);
    }

    return Response.json(
      {
        error: `ویرایش تصویر با همه سرویس‌ها ناموفق بود. ${errors[0] ? "جزئیات: " + errors[0] : "پرامپت یا تصویر مرجع را بررسی کن."}`,
      },
      { status: 502 }
    );
  } catch (err) {
    console.error("image edit error:", err);
    return Response.json(
      { error: err instanceof Error ? err.message : "خطای ویرایش تصویر" },
      { status: 500 }
    );
  }
}

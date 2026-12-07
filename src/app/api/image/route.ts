import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getZAI } from "@/lib/gorba/server";
import { getUser, parseUserSettings, unauthorized } from "@/lib/gorba/auth";
import { geminiGenerateImage } from "@/lib/gorba/gemini";

export const maxDuration = 300;

const STYLE_SUFFIX: Record<string, string> = {
  realistic:
    ", ultra realistic photograph, professional photography, 8k, sharp focus, natural lighting",
  cinematic:
    ", cinematic film still, dramatic lighting, anamorphic lens, movie color grading, shallow depth of field",
  anime: ", high quality anime illustration, cel shading, vibrant colors, studio anime style",
  "3d": ", 3d render, octane render, soft studio lighting, high detail CGI, blender style",
  cartoon: ", cartoon illustration, bold clean lines, flat vivid colors, playful style",
  painting: ", digital painting, rich brush strokes, artistic composition, gallery quality",
  artistic: ", fine art, artistic masterpiece, expressive composition, museum quality",
  fantasy: ", fantasy art, magical atmosphere, epic scenery, detailed concept art",
  minimal: ", minimalist design, clean composition, negative space, modern aesthetic",
  persian:
    ", Persian miniature painting style, intricate islamic geometric patterns, rich traditional Iranian art motifs",
};

const ASPECT_TO_SIZE: Record<string, string> = {
  "1:1": "1024x1024",
  "4:3": "1152x864",
  "3:4": "864x1152",
  "16:9": "1344x768",
  "9:16": "768x1344",
  "21:9": "1440x720",
  "1:2": "720x1440",
};

async function saveAsset(
  userId: string,
  prompt: string,
  base64: string,
  meta: Record<string, unknown>
): Promise<string> {
  const asset = await db.generatedAsset.create({
    data: {
      userId,
      kind: "image",
      prompt,
      config: JSON.stringify(meta),
      status: "done",
      data: base64,
    },
  });
  return asset.id;
}

export async function POST(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const userSettings = parseUserSettings(user.settingsJson);

  const {
    prompt,
    style = "realistic",
    aspect = "1:1",
    count = 1,
    enhance = true,
  } = (await req.json()) as {
    prompt: string;
    style?: string;
    aspect?: string;
    count?: number;
    enhance?: boolean;
  };

  if (!prompt?.trim()) {
    return Response.json({ error: "پرامپت لازم است" }, { status: 400 });
  }
  const n = Math.min(Math.max(1, count), 4);
  const size = ASPECT_TO_SIZE[aspect] ?? "1024x1024";

  const provider = userSettings.imageProvider ?? "auto";
  const geminiKey = userSettings.geminiApiKey;

  const isFilterErr = (s: string) =>
    s.includes("1301") ||
    s.toLowerCase().includes("contentfilter") ||
    s.toLowerCase().includes("content_filter");
  const isRateErr = (s: string) =>
    s.includes("429") || s.toLowerCase().includes("too many requests");

  const gorbaGenerate = async (
    styledPrompt: string
  ): Promise<string[]> => {
    const zai = await getZAI();
    const ids: string[] = [];
    const jobs: Promise<string>[] = [];
    for (let i = 0; i < n; i++) {
      jobs.push(
        (async () => {
          // resilience: 429 → polite backoff retries; filter false-positive on
          // Persian text → one clean-English retry
          let currentPrompt = styledPrompt;
          let translated = false;
          for (let attempt = 1; ; attempt++) {
            try {
              const result = (await zai.images.generations.create({
                prompt: currentPrompt,
                size: size as "1024x1024",
              })) as { data?: { base64: string }[] };
              const b64 = result?.data?.[0]?.base64;
              if (!b64) throw new Error("تصویری تولید نشد");
              return saveAsset(user.id, styledPrompt, b64, {
                style,
                aspect,
                size,
                provider: "gorba",
                originalPrompt: prompt,
              });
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
                          "Translate the user's image prompt into concise, safe, descriptive English. Keep only the visual content. Output the English prompt only, max 60 words.",
                      },
                      { role: "user", content: styledPrompt },
                    ],
                  })) as { choices?: { message?: { content?: string } }[] };
                  const en = tr?.choices?.[0]?.message?.content?.trim().replace(/^["']|["']$/g, "");
                  if (en) {
                    currentPrompt = en;
                    translated = true;
                    continue;
                  }
                } catch (trErr) {
                  console.error("image filter-rescue translate failed:", trErr);
                }
              }
              throw e;
            }
          }
        })()
      );
    }
    const settled = await Promise.allSettled(jobs);
    for (const s of settled) {
      if (s.status === "fulfilled") ids.push(s.value);
      else console.error("gorba image job failed:", s.reason);
    }
    if (ids.length === 0) {
      const first = settled.find((s) => s.status === "rejected") as
        | PromiseRejectedResult
        | undefined;
      const rawMsg = first?.reason instanceof Error ? first.reason.message : "";
      const message = rawMsg.includes("1301") || rawMsg.includes("contentFilter")
        ? "سرویس تصویر این درخواست را پس زد (فیلتر محتوا). پرامپت را ملایم‌تر بنویس."
        : rawMsg || "سرویس تولید تصویر پاسخ نداد";
      throw new Error(message);
    }
    return ids;
  };

  const geminiGenerate = async (styledPrompt: string): Promise<string[]> => {
    const { base64List } = await geminiGenerateImage(geminiKey!, styledPrompt, aspect, n);
    const ids: string[] = [];
    for (const b64 of base64List) {
      ids.push(
        await saveAsset(user.id, styledPrompt, b64, {
          style,
          aspect,
          size: "nano-banana",
          provider: "gemini",
          originalPrompt: prompt,
        })
      );
    }
    return ids;
  };

  try {
    let finalPrompt = prompt.trim();

    // Persian → rich English prompt (one quick LLM pass)
    if (enhance) {
      try {
        const zai = await getZAI();
        const enhanced = (await zai.chat.completions.create({
          messages: [
            {
              role: "system",
              content:
                "تو متخصص پرامپت تصویرسازی هستی. پرامپت فارسی کاربر را به یک پرامپت تصویری انگلیسی بسیار جزئی و حرفه‌ای تبدیل کن: سوژه، ترکیب‌بندی، نور، لنز، رنگ، مود، جزئیات بافت. فقط یک پاراگراف پرامپت انگلیسی بده، بدون توضیح اضافه. حداکثر ۹۰ کلمه.",
            },
            { role: "user", content: finalPrompt },
          ],
        })) as { choices?: { message?: { content?: string } }[] };
        const text = enhanced?.choices?.[0]?.message?.content?.trim();
        if (text) finalPrompt = text.replace(/^["']|["']$/g, "");
      } catch (e) {
        console.error("prompt enhance failed, using raw prompt:", e);
      }
    }

    // Persian (Arabic-script) prompts false-positive the upstream content
    // filter — translate once to English before calling the provider.
    if (/[\u0600-\u06FF]/.test(finalPrompt)) {
      try {
        const zaiTr = await getZAI();
        const tr = (await zaiTr.chat.completions.create({
          messages: [
            {
              role: "system",
              content:
                "Translate the user's image prompt into concise, safe, descriptive English. Keep only the visual content: subject, setting, light, colors, mood. Output the English prompt only, max 60 words.",
            },
            { role: "user", content: finalPrompt },
          ],
        })) as { choices?: { message?: { content?: string } }[] };
        const en = tr?.choices?.[0]?.message?.content?.trim().replace(/^["']|["']$/g, "");
        if (en) finalPrompt = en;
      } catch (e) {
        console.error("prompt translate failed, using original:", e);
      }
    }

    const styledPrompt = finalPrompt + (STYLE_SUFFIX[style] ?? "");
    const notices: string[] = [];
    let assets: string[] = [];
    let usedProvider = "";

    const tryOrder: ("gorba" | "gemini")[] =
      provider === "gemini"
        ? ["gemini", "gorba"]
        : ["gorba", ...(geminiKey ? (["gemini"] as const) : [])];

    let lastError: unknown = null;
    for (const p of tryOrder) {
      try {
        if (p === "gemini" && !geminiKey) continue;
        assets = p === "gorba" ? await gorbaGenerate(styledPrompt) : await geminiGenerate(styledPrompt);
        usedProvider = p;
        break;
      } catch (e) {
        lastError = e;
        console.error(`image provider [${p}] failed:`, e);
        if (tryOrder.length > 1) notices.push(String(p));
      }
    }

    if (assets.length === 0) {
      const msg = lastError instanceof Error ? lastError.message : "سرویس تولید تصویر پاسخ نداد";
      return Response.json({ error: msg }, { status: 502 });
    }

    return Response.json({
      assets,
      prompt: styledPrompt,
      provider: usedProvider,
      notice:
        notices.length && usedProvider !== notices[0]
          ? `سرویس اول پاسخ نداد؛ با سرویس جایگزین ساخته شد`
          : undefined,
      failed: Math.max(0, n - assets.length),
    });
  } catch (err) {
    console.error("image route error:", err);
    return Response.json(
      { error: err instanceof Error ? err.message : "خطای تولید تصویر" },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const assets = await db.generatedAsset.findMany({
    where: { kind: "image", userId: user.id },
    orderBy: { createdAt: "desc" },
    take: 60,
    select: { id: true, prompt: true, config: true, createdAt: true },
  });
  return Response.json(
    assets.map((a) => ({
      id: a.id,
      prompt: a.prompt,
      config: a.config ? JSON.parse(a.config) : null,
      createdAt: a.createdAt.toISOString(),
    }))
  );
}

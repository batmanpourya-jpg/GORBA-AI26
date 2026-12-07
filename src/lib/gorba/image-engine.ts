import { db } from "@/lib/db";
import { getZAI } from "@/lib/gorba/server";
import { geminiGenerateImage } from "@/lib/gorba/gemini";
import { parseUserSettings } from "@/lib/gorba/auth";

/**
 * Background image engine — same pattern as video-engine.
 * The HTTP POST only creates the job row and returns instantly
 * (a few hundred ms), so no proxy in front of the site can time it
 * out with 502. The heavy work (prompt enhancement, provider calls,
 * saving assets) happens here, with progress written to the job row
 * that the client polls with short GET requests.
 */

const running = new Set<string>();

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

async function setProgress(
  jobId: string,
  progress: Record<string, unknown>
) {
  try {
    await db.imageJob.update({
      where: { id: jobId },
      data: { progress: JSON.stringify(progress) },
    });
  } catch {
    /* job row may be gone (user deleted) — ignore */
  }
}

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

/** single image call with 429 rate-limit backoff (up to 3 tries)
 *  + content-filter false-positive rescue: translate the prompt to
 *  English with one quick LLM pass and retry (Persian text sometimes
 *  trips the upstream filter even when the content is harmless). */
async function generateOnce(
  zai: Awaited<ReturnType<typeof getZAI>>,
  styledPrompt: string,
  size: string
): Promise<string> {
  const attemptOnce = async (prompt: string): Promise<string> => {
    const result = (await zai.images.generations.create({
      prompt,
      size: size as "1024x1024",
    })) as { data?: { base64: string }[] };
    const b64 = result?.data?.[0]?.base64;
    if (!b64) throw new Error("تصویری تولید نشد");
    return b64;
  };

  const isFilter = (raw: string) =>
    raw.includes("1301") ||
    raw.toLowerCase().includes("contentfilter") ||
    raw.toLowerCase().includes("content_filter");
  const isRateLimited = (raw: string) =>
    raw.includes("429") || raw.toLowerCase().includes("too many requests");

  let currentPrompt = styledPrompt;
  let translated = false;
  for (let attempt = 1; ; attempt++) {
    try {
      return await attemptOnce(currentPrompt);
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      if (isRateLimited(raw) && attempt < 3) {
        // too many requests → wait politely and retry (5s, 12s)
        await new Promise((r) => setTimeout(r, attempt === 1 ? 5_000 : 12_000));
        continue;
      }
      if (isFilter(raw) && !translated) {
        // harmless prompt rejected by filter → try a clean English version once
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
          // translation unavailable → fall through to the original error
          console.error("image filter-rescue translate failed:", trErr);
        }
      }
      throw e;
    }
  }
}

async function friendlyError(e: unknown): Promise<string> {
  const raw = e instanceof Error ? e.message : String(e);
  if (raw.includes("1301") || raw.toLowerCase().includes("contentfilter") || raw.includes("content_filter"))
    return "سرویس تصویر این درخواست را پس زد (فیلتر محتوا). پرامپت را ملایم‌تر بنویس.";
  if (raw.includes("429") || raw.toLowerCase().includes("too many requests"))
    return "سرویس تصویر شلوغ است (محدودیت تعداد درخواست). چند لحظه بعد دوباره تلاش کن.";
  if (raw.toLowerCase().includes("timeout") || raw.toLowerCase().includes("abort"))
    return "سرویس تصویر دیر جواب داد. اینترنت یا سرویس ممکن است کند باشد — دوباره تلاش کن.";
  return raw || "سرویس تولید تصویر پاسخ نداد";
}

async function runGenerate(jobId: string): Promise<void> {
  const job = await db.imageJob.findUnique({ where: { id: jobId } });
  if (!job) return;

  const cfg = (job.config ? JSON.parse(job.config) : {}) as {
    userId: string;
    style?: string;
    aspect?: string;
    count?: number;
    enhance?: boolean;
    imageProvider?: string;
    geminiApiKey?: string | null;
  };

  const style = cfg.style ?? "realistic";
  const aspect = cfg.aspect ?? "1:1";
  const n = Math.min(Math.max(1, cfg.count ?? 1), 4);
  const size = ASPECT_TO_SIZE[aspect] ?? "1024x1024";
  const provider = cfg.imageProvider ?? "auto";
  const geminiKey = cfg.geminiApiKey ?? null;

  try {
    let finalPrompt = job.prompt.trim();

    // Persian → rich English prompt (one quick LLM pass)
    if (cfg.enhance) {
      await setProgress(jobId, { stage: "enhance", done: 0, total: n });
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
        console.error("image prompt enhance failed, using raw prompt:", e);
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
        console.error("image prompt translate failed, using original:", e);
      }
    }

    const styledPrompt = finalPrompt + (STYLE_SUFFIX[style] ?? "");
    const notices: string[] = [];
    const assetIds: string[] = [];
    let usedProvider = "";

    const tryOrder: ("gorba" | "gemini")[] =
      provider === "gemini"
        ? ["gemini", "gorba"]
        : provider === "gorba"
          ? ["gorba"]
          : geminiKey
            ? ["gemini", "gorba"] // auto + saved Gemini key → Nano Banana first
            : ["gorba"];

    let lastError: unknown = null;

    for (const p of tryOrder) {
      if (p === "gemini" && !geminiKey) continue;
      try {
        usedProvider = p;
        if (p === "gorba") {
          const zai = await getZAI();
          // sequential (not parallel) — parallel bursts trigger 429 rate limits
          for (let i = 0; i < n; i++) {
            await setProgress(jobId, {
              stage: "generating",
              done: i,
              total: n,
              provider: p,
            });
            const b64 = await generateOnce(zai, styledPrompt, size);
            assetIds.push(
              await saveAsset(cfg.userId, styledPrompt, b64, {
                style,
                aspect,
                size,
                provider: "gorba",
                originalPrompt: job.prompt,
              })
            );
          }
        } else {
          await setProgress(jobId, {
            stage: "generating",
            done: 0,
            total: n,
            provider: p,
          });
          const { base64List } = await geminiGenerateImage(
            geminiKey!,
            styledPrompt,
            aspect,
            n
          );
          for (const b64 of base64List) {
            assetIds.push(
              await saveAsset(cfg.userId, styledPrompt, b64, {
                style,
                aspect,
                size: "nano-banana",
                provider: "gemini",
                originalPrompt: job.prompt,
              })
            );
          }
        }
        break; // provider succeeded
      } catch (e) {
        lastError = e;
        console.error(`image provider [${p}] failed for job ${jobId}:`, e);
        notices.push(String(p));
        assetIds.length = 0; // start clean with the next provider
      }
    }

    if (assetIds.length === 0) {
      const msg = await friendlyError(lastError);
      await db.imageJob.update({
        where: { id: jobId },
        data: {
          status: "failed",
          error: msg,
          progress: JSON.stringify({ stage: "error", done: 0, total: n }),
        },
      });
      return;
    }

    await db.imageJob.update({
      where: { id: jobId },
      data: {
        status: "done",
        assetIds: JSON.stringify(assetIds),
        progress: JSON.stringify({
          stage: "done",
          done: assetIds.length,
          total: n,
        }),
        error: notices.length
          ? `سرویس اول پاسخ نداد؛ با سرویس جایگزین ساخته شد`
          : null,
      },
    });
  } catch (err) {
    console.error("image job crashed:", jobId, err);
    await db.imageJob
      .update({
        where: { id: jobId },
        data: {
          status: "failed",
          error: await friendlyError(err),
          progress: JSON.stringify({ stage: "error" }),
        },
      })
      .catch(() => undefined);
  }
}

async function runEdit(jobId: string): Promise<void> {
  const job = await db.imageJob.findUnique({ where: { id: jobId } });
  if (!job) return;

  const cfg = (job.config ? JSON.parse(job.config) : {}) as {
    userId: string;
    imageDataUrl?: string;
    aspect?: string;
    imageProvider?: string;
    geminiApiKey?: string | null;
  };

  const aspect = cfg.aspect ?? "1:1";
  const size = ASPECT_TO_SIZE[aspect] ?? "1024x1024";
  const imageDataUrl = cfg.imageDataUrl ?? "";

  try {
    await setProgress(jobId, { stage: "editing", provider: "gemini" });
    const errors: string[] = [];

    // 1) Nano Banana (Gemini) excels at instruction-based image editing
    if (cfg.geminiApiKey && (cfg.imageProvider ?? "auto") !== "gorba") {
      try {
        const { geminiEditImage } = await import("@/lib/gorba/gemini");
        const b64 = await geminiEditImage(
          cfg.geminiApiKey,
          job.prompt.trim(),
          imageDataUrl
        );
        const id = await saveAsset(cfg.userId, job.prompt.trim(), b64, {
          kind: "edit",
          aspect,
          size,
          provider: "gemini",
        });
        await db.imageJob.update({
          where: { id: jobId },
          data: {
            status: "done",
            assetIds: JSON.stringify([id]),
            progress: JSON.stringify({ stage: "done", done: 1, total: 1 }),
          },
        });
        return;
      } catch (e) {
        errors.push(`Gemini: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    // 2) Built-in editor fallback
    await setProgress(jobId, { stage: "editing", provider: "gorba" });
    try {
      const zai = await getZAI();
      const result = (await zai.images.generations.edit({
        prompt: job.prompt.trim(),
        image: imageDataUrl,
        size: size as "1024x1024",
      })) as { data?: { base64: string }[] };

      const b64 = result?.data?.[0]?.base64;
      if (!b64) throw new Error("ویرایش تصویر نتیجه نداد");
      const id = await saveAsset(cfg.userId, job.prompt.trim(), b64, {
        kind: "edit",
        aspect,
        size,
        provider: "gorba",
      });
      await db.imageJob.update({
        where: { id: jobId },
        data: {
          status: "done",
          assetIds: JSON.stringify([id]),
          progress: JSON.stringify({ stage: "done", done: 1, total: 1 }),
        },
      });
      return;
    } catch (e) {
      errors.push(`سرویس پیش‌فرض: ${e instanceof Error ? e.message : String(e)}`);
    }

    await db.imageJob.update({
      where: { id: jobId },
      data: {
        status: "failed",
        error: `ویرایش تصویر با همه سرویس‌ها ناموفق بود. ${
          errors[0] ? "جزئیات: " + errors[0] : "پرامپت یا تصویر مرجع را بررسی کن."
        }`,
        progress: JSON.stringify({ stage: "error" }),
      },
    });
  } catch (err) {
    console.error("image edit job crashed:", jobId, err);
    await db.imageJob
      .update({
        where: { id: jobId },
        data: {
          status: "failed",
          error: await friendlyError(err),
          progress: JSON.stringify({ stage: "error" }),
        },
      })
      .catch(() => undefined);
  }
}

export function runImageJob(jobId: string): void {
  if (running.has(jobId)) return;
  running.add(jobId);
  (async () => {
    const job = await db.imageJob.findUnique({
      where: { id: jobId },
      select: { config: true },
    });
    const kind = job?.config
      ? ((JSON.parse(job.config) as { kind?: string }).kind ?? "generate")
      : "generate";
    if (kind === "edit") await runEdit(jobId);
    else await runGenerate(jobId);
  })()
    .catch((e) => console.error("image job crashed:", jobId, e))
    .finally(() => running.delete(jobId));
}

/** mark jobs that were interrupted by a server restart as failed */
export async function reapStaleImageJobs(): Promise<void> {
  try {
    const cutoff = new Date(Date.now() - 15 * 60 * 1000);
    await db.imageJob.updateMany({
      where: {
        status: { in: ["pending", "processing"] },
        createdAt: { lt: cutoff },
      },
      data: {
        status: "failed",
        error: "پردازش تصویر نیمه‌کاره ماند (سرور ری‌استارت شد). دوباره تلاش کن.",
      },
    });
  } catch {
    /* noop */
  }
}

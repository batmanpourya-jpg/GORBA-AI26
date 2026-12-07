import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getZAI } from "@/lib/gorba/server";
import { getUser, parseUserSettings, unauthorized } from "@/lib/gorba/auth";
import { geminiPollVideo, geminiStartVideo } from "@/lib/gorba/gemini";
import { runVideoJob } from "@/lib/gorba/video-engine";

export const maxDuration = 120;

export async function POST(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const userSettings = parseUserSettings(user.settingsJson);

  const {
    prompt,
    style = "cinematic",
    aspect = "16:9",
    duration = 5,
    quality = "quality",
    withAudio = true,
    enhance = true,
    imageDataUrl,
  } = (await req.json()) as {
    prompt: string;
    style?: string;
    aspect?: string;
    duration?: number;
    quality?: string;
    withAudio?: boolean;
    enhance?: boolean;
    imageDataUrl?: string;
  };

  if (!prompt?.trim()) return Response.json({ error: "پرامپت لازم است" }, { status: 400 });

  // ── segment plan (up to 120s, honest per-provider limits) ──
  const total = Math.min(Math.max(5, Math.round(duration)), 10); // first-update: max 10s
  const provider = userSettings.videoProvider ?? "auto";
  const useGemini = provider === "gemini" && Boolean(userSettings.geminiApiKey);

  // gorba provider: 5s or 10s clips; gemini veo: 8s clips
  const plan: number[] = [];
  if (useGemini) {
    const segs = Math.ceil(total / 8);
    for (let i = 0; i < segs; i++) plan.push(8);
  } else if (total <= 5) {
    plan.push(5);
  } else if (total <= 10) {
    plan.push(10);
  } else {
    let rest = total;
    while (rest > 0) {
      if (rest >= 10) {
        plan.push(10);
        rest -= 10;
      } else if (rest >= 5) {
        plan.push(5);
        rest -= 5;
      } else {
        // 1-4s remainder → merge into previous as longer… not possible; clamp
        plan[plan.length - 1] = Math.min(10, (plan[plan.length - 1] ?? 5) + rest);
        rest = 0;
      }
    }
  }

  try {
    let finalPrompt = prompt.trim();
    const zai = await getZAI();
    if (enhance) {
      try {
        const enhanced = (await zai.chat.completions.create({
          messages: [
            {
              role: "system",
              content:
                "تو کارگردان و متخصص پرامپت ویدیو هستی. پرامپت فارسی کاربر را به یک پرامپت ویدیویی انگلیسی حرفه‌ای تبدیل کن: سوژه و حرکت آن، حرکت دوربین (dolly/pan/zoom)، نور، فضا، رنگ و مود سینمایی. فقط یک پاراگراف انگلیسی بده، حداکثر ۸۰ کلمه.",
            },
            { role: "user", content: finalPrompt },
          ],
        })) as { choices?: { message?: { content?: string } }[] };
        const text = enhanced?.choices?.[0]?.message?.content?.trim();
        if (text) finalPrompt = text.replace(/^["']|["']$/g, "");
      } catch (e) {
        console.error("video prompt enhance failed:", e);
      }
    }

    const sizeMap: Record<string, string> = {
      "16:9": "1280x720",
      "9:16": "720x1280",
      "1:1": "1024x1024",
    };

    const job = await db.videoJob.create({
      data: {
        userId: user.id,
        prompt: finalPrompt,
        config: JSON.stringify({
          style,
          aspect,
          duration: total,
          quality,
          withAudio,
          enhance,
          original: prompt,
          size: sizeMap[aspect] ?? "1280x720",
          imageDataUrl,
          provider: useGemini ? "gemini" : "gorba",
          plan,
        }),
        status: "processing",
        progress: JSON.stringify({
          stage: "queued",
          done: 0,
          total: plan.length,
          provider: useGemini ? "gemini" : "gorba",
          plan,
        }),
      },
    });

    // Fire-and-forget background processing
    void runVideoJob(job.id).catch((e) =>
      console.error("video job crashed:", job.id, e)
    );

    return Response.json({
      id: job.id,
      status: "processing",
      prompt: finalPrompt,
      plan,
      provider: useGemini ? "gemini" : "gorba",
      note:
        plan.length > 1
          ? `ویدیوی ${total} ثانیه‌ای در ${plan.length} نامه ساخته می‌شود و بعد به هم متصل می‌شوند؛ این کار زمان قابل توجهی می‌برد.`
          : undefined,
    });
  } catch (err) {
    console.error("video create error:", err);
    return Response.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "اتصال به سرویس تولید ویدیو برقرار نشد",
      },
      { status: 502 }
    );
  }
}

export async function GET(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const jobs = await db.videoJob.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    take: 40,
  });
  return Response.json(
    jobs.map((j) => ({
      id: j.id,
      prompt: j.prompt,
      config: j.config ? JSON.parse(j.config) : null,
      status: j.status,
      progress: j.progress ? JSON.parse(j.progress) : null,
      resultUrl: j.resultUrl,
      error: j.error,
      createdAt: j.createdAt.toISOString(),
    }))
  );
}

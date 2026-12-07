import { NextRequest } from "next/server";
import { getZAI } from "@/lib/gorba/server";
import { getUser, unauthorized } from "@/lib/gorba/auth";

export const maxDuration = 120;

/** Generates a professional video scenario + storyboard via LLM (text only, real). */
export async function POST(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { idea, duration = 30, platform = "اینستاگرام", style = "سینمایی" } = (await req.json()) as {
    idea: string;
    duration?: number;
    platform?: string;
    style?: string;
  };
  if (!idea?.trim()) return Response.json({ error: "ایده ویدیو لازم است" }, { status: 400 });

  try {
    const zai = await getZAI();
    const result = (await zai.chat.completions.create({
      messages: [
        {
          role: "system",
          content:
            "تو کارگردان و سناریونویس حرفه‌ای هستی. برای ایده کاربر یک سناریوی کامل ویدیو بساز: (۱) خلاصه مفهوم، (۲) جدول استوری‌بورد Markdown با ستون‌های: صحنه، زمان، تصویر، حرکت دوربین، صدا/موسیقی، (۳) پرامپت انگلیسی نهایی برای تولید ویدیو هوش مصنوعی. خروجی کاملاً فارسی به‌جز پرامپت انگلیسی. بدون مقدمه.",
        },
        {
          role: "user",
          content: `ایده: ${idea}\nمدت: ${duration} ثانیه\nپلتفرم: ${platform}\nسبک بصری: ${style}`,
        },
      ],
    })) as { choices?: { message?: { content?: string } }[] };

    const content = result?.choices?.[0]?.message?.content;
    if (!content) return Response.json({ error: "تولید سناریو نتیجه نداد" }, { status: 502 });
    return Response.json({ scenario: content });
  } catch (err) {
    console.error("video scenario error:", err);
    return Response.json(
      { error: err instanceof Error ? err.message : "خطای تولید سناریو" },
      { status: 500 }
    );
  }
}

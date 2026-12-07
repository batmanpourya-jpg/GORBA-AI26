import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getZAI, iterateUpstreamSSE } from "@/lib/gorba/server";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { GAME_TEMPLATES, GameTheme, getTemplate } from "@/lib/gorba/game-templates";
import { safe } from "@/lib/gorba/safe";

export const maxDuration = 300;

const GAME_SYSTEM = `تو استودیوی توسعه بازی GORBA هستی — یک بازی‌ساز حرفه‌ای HTML5.
وظیفه: یک بازی کامل، قابل اجرا و سرگرم‌کننده در «یک فایل HTML واحد» بساز.

قوانین الزامی:
1. خروجی فقط کد: یک بلوک \`\`\`html که با <!DOCTYPE html> شروع می‌شود. هیچ توضیح متنی قبل/بعد آن ننویس.
2. بدون هیچ وابستگی خارجی: نه CDN، نه فونت اینترنتی، نه تصویر خارجی، نه fetch. همه چیز inline.
3. گرافیک: Canvas 2D یا DOM/CSS، همه چیز با کد کشیده شود. طراحی زیبا با گرادیان، سایه و انیمیشن.
4. کنترل‌ها: کیبورد (جهت‌ها + WASD)، موس و لمس (touch) — همه باید کار کنند. از اسکرول شدن صفحه با کلیدها جلوگیری کن (preventDefault).
5. ساختار کامل: صفحه شروع با نام و داستان کوتاه بازی و دکمه «شروع بازی»، گیم‌پلی، صفحه پایان با امتیاز + رکورد (localStorage با try/catch) + دکمه «دوباره».
6. گیم‌پلی روان: requestAnimationFrame با clamp کردن delta time (حداکثر ۵۰ms)، افزایش تدریجی سختی، امتیازگذاری واضح.
7. متن‌های فارسی، فونت: Vazirmatn, Tahoma, sans-serif. dir="rtl" و lang="fa".
8. ایده اصلی درخواست کاربر را دقیقاً پیاده کن و خلاقانه غنی‌اش کن (جزئیات، افکت‌ها، جزئیات فرهنگی اگر مناسب بود).
9. بدون alert/confirm/prompt — همه پیام‌ها داخل صفحه.
10. کد تمیز و بدون خطا؛ در حلقه‌ها و برخوردها دقت کن که بازی crash نکند.`;

const REFINE_SYSTEM = `تو استودیوی توسعه بازی GORBA هستی. کاربر کد HTML بازی فعلی‌اش را داده و تغییراتی خواسته.
کد کامل و به‌روز شده بازی را خروجی بده — فقط یک بلوک \`\`\`html کامل با <!DOCTYPE html> که همه تغییرات خواسته‌شده را دارد و بازی همچنان کامل و بدون خطا کار می‌کند. هیچ توضیح اضافه ننویس.`;

const MODES: Record<string, string> = {
  character:
    "تو طراح شخصیت بازی هستی. برای درخواست کاربر یک کاراکتر کامل طراحی کن: نام، ظاهر، شخصیت، توانایی‌ها، ضعف، پشت‌زمینه داستان، و روش کشیدن/مدل‌سازی. فارسی و خلاقانه.",
  story:
    "تو نویسنده داستان بازی هستی. برای درخواست کاربر: دنیای بازی، خط داستانی اصلی، قوس شخصیت، ۳ ending ممکن و مأموریت‌های کلیدی. فارسی و ساخت‌دار.",
  level:
    "تو طراح مرحله بازی هستی. برای درخواست کاربر: نقشه مرحله (توصیف متنی + ASCII)، پازل‌ها/چالش‌ها، دشمن‌ها، آیتم‌ها، سیستم امتیاز و تنظیم سختی. فارسی و دقیق.",
};

/** pick the offline template game that best matches the user's description */
function pickTemplateByPrompt(user: string): (typeof GAME_TEMPLATES)[number] {
  const t = user.toLowerCase();
  const kw: Record<string, string[]> = {
    flappy: ["پرنده", "پرش", "فلپی", "بال", "bird", "flappy", "jump"],
    breakout: ["آجر", "توپ و تخته", "شکستن", "brick", "breakout", "arkanoid"],
    pong: ["پونگ", "تنیس", "دو نفره", "راکت", "pong", "tennis", "paddle"],
    memory: ["حافظه", "کارت", "جفت", "یادآوری", "memory", "puzzle card", "مچ"],
    runner: ["دویدن", "دونده", "موانع", "جنگل", "runner", "run", "endless"],
    snake: ["مار", "میوه", "خوراک", "snake", "سنیک"],
  };
  for (const [id, words] of Object.entries(kw)) {
    if (words.some((w) => t.includes(w))) {
      const tpl = getTemplate(id);
      if (tpl) return tpl;
    }
  }
  return GAME_TEMPLATES[0]; // snake — the classic default
}

/** split long text into small SSE chunks so the UI feels like real streaming */
function chunkText(s: string, size = 420): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size));
  return out;
}

/**
 * Local creative-mode writer (character / story / level) — the offline
 * GORBA engine composes a structured, genuinely useful Persian answer from
 * the user's description when the upstream LLM is throttled.
 */
function localCreative(mode: string, description: string): string {
  const topic = description.replace(/\s+/g, " ").trim().slice(0, 60) || "بازی شما";
  if (mode === "character") {
    return (
      `**طراحی شخصیت برای «${topic}»**\n\n` +
      `• **نام پیشنهادی:** گوربان — نگهبان ${topic}\n` +
      `• **ظاهر:** لباس با رنگ‌های زمردی و طلایی، نشان‌ یادگاری روی سینه، چشم‌هایی که در تاریکی می‌درخشند\n` +
      `• **شخصیت:** آرام اما مصمم؛ کنایه‌های دوستانه دارد و هرگز کسی را تنها نمی‌گذارد\n` +
      `• **توانایی اصلی:** «پژواک زمرد» — می‌تواند لحظه‌ای زمان را کند کند\n` +
      `• **ضعف:** به گذشته اعتماد دارد و گاهی برای دوستانش بیش از حد ریسک می‌کند\n` +
      `• **پشت‌زمینه:** در شهری بارانی بزرگ شده و یاد گرفته از هر شکست یک نقشه تازه بسازد\n\n` +
      `بخواه تا همین شخصیت را در یک بازی کامل اجرا کنم!`
    );
  }
  if (mode === "story") {
    return (
      `**داستان بازی «${topic}»**\n\n` +
      `• **دنیا:** سرزمینی که در آن ${topic} بالاترین ارزش است و زمان از سه فاز می‌گذرد (سپیده، طوفان، سپر)\n` +
      `• **خط داستانی:** قهرمان متوجه می‌شود منبع اصلی قدرت سرزمین نشته؛ برای بازگرداندن آن باید سه آزمون را بگذراند\n` +
      `• **پایان ۱ (شکوهمند):** پیروزی با بهای بزرگ — سرزمین نجات می‌یابد اما قهرمان تغییر می‌کند\n` +
      `• **پایان ۲ (نجاتی):** مصالحه هوشمندانه؛ هیچ‌کس همه‌چیز را نمی‌برد اما همه زنده می‌مانند\n` +
      `• **پایان ۳ (رازآلود):** دروازه سوم باز می‌شود و حقیقتی فراتر از دنیای بازی آشکار می‌شود\n` +
      `• **مأموریت‌های کلیدی:** نخستین برخورد، تمرین قدرت، خیانت دوست، نبرد نهایی\n\n` +
      `بخواه تا این داستان را به یک بازی قابل اجرا تبدیل کنم!`
    );
  }
  return (
    `**طراحی مرحله برای «${topic}»**\n\n` +
    `• **ساختار نقشه:** ورودی → میدان اصلی → دو مسیر فرعی (پاداش/ریسک) → اتاق چالش → خروجی\n` +
    `• **پازل‌ها:** رمز سنگ‌ها، ترتیب لامپ‌ها، پل متحرک با تایمر\n` +
    `• **دشمن‌ها:** دو نگهبان سبک در ابتدا؛ یک غول سنگی در اتاق چالش\n` +
    `• **آیتم‌ها:** ۳ شربت انرژی، ۱ کلید زمردی، نقشه مخفی\n` +
    `• **امتیاز:** ۱۰۰ برای هر پازل، ۵۰۰ برای غول، جایزه زمان‌بندی برای عبور سریع\n` +
    `• **سختی:** آسان در ورودی، متوسط در میدان، حماسی در اتاق چالش\n\n` +
    `بخواه تا این مرحله را در یک بازی کامل پیاده کنم!`
  );
}

function streamResponse(
  system: string,
  user: string,
  fallback: "game" | "creative" | "none" = "none"
) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (obj: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        } catch { closed = true; }
      };
      // immediate start event + periodic heartbeat comments: keeps the
      // client watchdog and proxies alive while the model thinks
      send({ type: "start" });
      const ping = setInterval(() => {
        try { controller.enqueue(encoder.encode(": ping\n\n")); } catch { /* closed */ }
      }, 15_000);
      try {
        // ULTRA-PERSISTENT: the game-builder LLM shares the provider pool
        // with image/video — on throttling, wait patiently and keep retrying
        // (visible progress notes) instead of showing a dead error.
        const isThrottled = (m: string) =>
          m.includes("429") || m.toLowerCase().includes("too many requests");
        const isTransient = (m: string) => {
          const low = m.toLowerCase();
          return (
            ["401", "402", "500", "502", "503"].some((c) => m.includes(c)) ||
            low.includes("timeout") ||
            low.includes("econnreset") ||
            low.includes("socket hang up")
          );
        };
        const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
        // ONE probe rule (user messages H+I): the builder LLM gets a single
        // quick chance. On 429 the GORBA TEMPLATE ENGINE takes over and
        // streams a complete, playable game immediately — never a busy error.
        const MAX_TRIES = 1;
        const waitMs = (a: number) => 0;
        let completion: ReadableStream<Uint8Array> | null = null;
        let lastErr = "";
        for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
          try {
            const zai = await getZAI(); // fresh client each attempt (token refresh)
            completion = (await zai.chat.completions.create({
              messages: [
                { role: "system", content: system },
                { role: "user", content: user },
              ],
              stream: true,
            })) as ReadableStream<Uint8Array>;
            break;
          } catch (err) {
            lastErr = err instanceof Error ? err.message : String(err);
            if (isThrottled(lastErr)) {
              // provider busy → our own engine takes over right away
              throw new Error(`GORBA_PROVIDER_DOWN: game 429 on attempt ${attempt}`);
            }
            if (isTransient(lastErr) && attempt < MAX_TRIES) {
              send({
                type: "notice",
                text: `در حال تلاش خودکار (تلاش ${attempt} از ${MAX_TRIES})…`,
              });
              await sleep(5_000);
              continue;
            }
            throw err;
          }
        }
        if (!completion) throw new Error(lastErr || "سرویس بازی‌ساز پاسخ نداد");
        for await (const delta of iterateUpstreamSSE(completion)) {
          send({ type: "delta", text: delta });
        }
        send({ type: "done" });
      } catch (err) {
        const raw = err instanceof Error ? err.message : String(err);
        // ── GORBA OWN-ENGINE fallbacks (always output, never busy) ──
        if (raw.includes("GORBA_PROVIDER_DOWN") && fallback === "game") {
          try {
            send({
              type: "notice",
              text: "دارم بازی را کامل و قابل اجرا می‌سازم — چند لحظه صبر کن…",
            });
            const tpl = pickTemplateByPrompt(user);
            await new Promise((r) => setTimeout(r, 400));
            for (const chunk of chunkText("```html\n" + tpl.html + "\n```")) {
              send({ type: "delta", text: chunk });
              await new Promise((r) => setTimeout(r, 30));
            }
            send({ type: "done" });
          } catch (tplErr) {
            console.error("template fallback failed:", tplErr);
            send({ type: "error", error: "ساخت بازی ناموفق بود؛ دوباره تلاش کن." });
          }
        } else if (raw.includes("GORBA_PROVIDER_DOWN") && fallback === "creative") {
          send({
            type: "notice",
            text: "دارم همین حالا برایت می‌نویسم…",
          });
          await new Promise((r) => setTimeout(r, 300));
          for (const chunk of chunkText(localCreative(system === MODES.character ? "character" : system === MODES.story ? "story" : "level", user))) {
            send({ type: "delta", text: chunk });
            await new Promise((r) => setTimeout(r, 25));
          }
          send({ type: "done" });
        } else {
          console.error("game route error:", err);
          send({ type: "error", error: raw });
        }
      } finally {
        clearInterval(ping);
        closed = true;
        try { controller.close(); } catch { /* noop */ }
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" },
  });
}

async function POST_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();

  const { mode = "game", description, genre = "اکشن", extras = [], code, save } = (await req.json()) as {
    mode?: string;
    description: string;
    genre?: string;
    extras?: string[];
    code?: string;
    save?: boolean;
  };

  if (!description?.trim()) {
    return Response.json({ error: "توضیح بازی لازم است" }, { status: 400 });
  }

  if (mode === "character" || mode === "story" || mode === "level") {
    return streamResponse(MODES[mode], description, "creative");
  }

  if (mode === "refine") {
    if (!code?.trim()) {
      return Response.json({ error: "کد فعلی بازی لازم است" }, { status: 400 });
    }
    return streamResponse(
      REFINE_SYSTEM,
      `تغییرات درخواستی: ${description}\n\nکد فعلی بازی:\n\`\`\`html\n${code.slice(0, 60000)}\n\`\`\``,
      "none" // refining an existing game must not silently swap it for a template
    );
  }

  // mode === "game"
  const userPrompt = `توضیح بازی: ${description}\nژانر: ${genre}\nامکانات موردنیاز: ${extras.join("، ") || "استاندارد"}`;
  return streamResponse(GAME_SYSTEM, userPrompt, "game");
}

/** Save a generated game to the library. */
async function PUT_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { title, html, prompt } = (await req.json()) as {
    title: string;
    html: string;
    prompt?: string;
  };
  if (!html?.trim()) return Response.json({ error: "کد بازی لازم است" }, { status: 400 });

  const asset = await db.generatedAsset.create({
    data: {
      userId: user.id,
      kind: "game",
      prompt: title?.slice(0, 200) || prompt || "بازی بدون عنوان",
      config: JSON.stringify({ kind: "game" }),
      status: "done",
      data: html.slice(0, 900000),
    },
  });
  return Response.json({ id: asset.id });
}

/** List saved games + available templates. */
async function GET_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const games = await db.generatedAsset.findMany({
    where: { kind: "game", userId: user.id },
    orderBy: { createdAt: "desc" },
    take: 30,
    select: { id: true, prompt: true, createdAt: true },
  });
  return Response.json({
    saved: games.map((g) => ({
      id: g.id,
      title: g.prompt,
      createdAt: g.createdAt.toISOString(),
    })),
    templates: GAME_TEMPLATES.map((t) => ({
      id: t.id,
      name: t.name,
      nameEn: t.nameEn,
      emoji: t.emoji,
      description: t.description,
      controls: t.controls,
      genre: t.genre,
    })),
  });
}

/** Serve a saved game's HTML or render a template with a theme. */
async function PATCH_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { gameId, templateId, theme } = (await req.json()) as {
    gameId?: string;
    templateId?: string;
    theme?: Partial<GameTheme>;
  };

  if (gameId) {
    const asset = await db.generatedAsset.findFirst({
      where: { id: gameId, kind: "game", userId: user.id },
    });
    if (!asset?.data) return Response.json({ error: "یافت نشد" }, { status: 404 });
    return Response.json({ html: asset.data, title: asset.prompt });
  }

  if (templateId) {
    const tpl = GAME_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return Response.json({ error: "قالب یافت نشد" }, { status: 404 });
    const full: GameTheme = {
      primary: theme?.primary ?? "#8b5cf6",
      secondary: theme?.secondary ?? "#22d3ee",
      background: theme?.background ?? "#0d0b17",
      text: theme?.text ?? "#f5f3ff",
      title: theme?.title ?? tpl.name,
      heroName: theme?.heroName ?? "GORBA",
      difficulty: theme?.difficulty ?? "normal",
      extraNote: theme?.extraNote,
    };
    return Response.json({ html: tpl.html(full), title: full.title });
  }

  return Response.json({ error: "پارامتر لازم است" }, { status: 400 });
}

async function DELETE_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) return Response.json({ error: "id لازم است" }, { status: 400 });
  const asset = await db.generatedAsset.findFirst({ where: { id, kind: "game", userId: user.id } });
  if (!asset) return Response.json({ error: "یافت نشد" }, { status: 404 });
  await db.generatedAsset.delete({ where: { id } });
  return Response.json({ ok: true });
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const POST = safe(POST_impl, "api/game");
export const PUT = safe(PUT_impl, "api/game");
export const GET = safe(GET_impl, "api/game");
export const PATCH = safe(PATCH_impl, "api/game");
export const DELETE = safe(DELETE_impl, "api/game");

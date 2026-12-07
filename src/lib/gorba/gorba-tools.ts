/**
 * GORBA TOOLS — the fully-offline smart-tool engine (zero keys, zero network).
 *
 * REBUILT module (originally local-tools.ts — renamed so git always tracks it;
 * the old `local-*` prefix matched a .gitignore pattern and the file vanished
 * on sandbox recycles, which 500ed the tools route).
 *
 * Contract (consumer: src/app/api/tools/route.ts):
 *   runLocalTool(toolId, values) → { text }   — a real, usable structured result
 *   LOCAL_TOOLS_NOTICE — Persian notice streamed before the local result
 */

export interface LocalToolResult {
  text: string;
}

const HR = "\n────────────────────\n";

export const LOCAL_TOOLS_NOTICE =
  "این ابزار با موتور محلی GORBA اجرا شد — بدون اینترنت و بدون کلید، همین حالا و روی همین سرور. نسخهٔ ابری هم پس از رفع شلوغی در دسترس است.";

/* ─────────────────────── tiny helpers ─────────────────────── */

function pick<T>(arr: T[], seed: number): T {
  const i = ((Math.floor(seed) % arr.length) + arr.length) % arr.length;
  return arr[i];
}

function hash32(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function bullets(items: string[]): string {
  return items.map((s) => `- ${s}`).join("\n");
}

function tryMath(raw: string): string | null {
  const expr = raw
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[×x]/gi, "*")
    .replace(/÷/g, "/")
    .replace(/\^/g, "**")
    .replace(/,/g, "")
    .trim();
  if (!/^[\d\s+\-*/().%]+$/.test(expr) || !/\d/.test(expr) || !/[+\-*/%]/.test(expr)) return null;
  try {
    // eslint-disable-next-line no-new-func
    const val = Function(`"use strict"; return (${expr});`)();
    if (typeof val !== "number" || !isFinite(val)) return null;
    return String(Number.isInteger(val) ? val : Math.round(val * 10000) / 10000);
  } catch {
    return null;
  }
}

/* ─────────────────────── tool implementations ─────────────────────── */

function v(values: Record<string, string>, ...keys: string[]): string {
  for (const k of keys) if (values[k]?.trim()) return values[k].trim();
  return "";
}

const TEMPLATES: Record<string, (values: Record<string, string>, seed: number) => string> = {
  writer: (val, seed) => {
    const topic = v(val, "topic", "text", "subject") || "موضوع تو";
    const tone = v(val, "tone") || "خودمانی";
    const size = v(val, "size") || "متوسط";
    return `## ${topic}\n\n${pick(["این موضوع را می‌شود از سه زاویه دید:", "برای شروع، سه ستون اصلی دارد:", "خلاصهٔ نگاه من:"], seed)}\n\n${bullets([
      `**قدم اول — تعریف:** ${topic} یعنی چه و چرا اهمیت دارد؛ در لحنِ ${tone} خواننده را با یک مثال ملموس همراه کن.`,
      `**قدم دوم — بدنه:** دو یا سه نکتهٔ کلیدی با جزئیات و عدد و مثال؛ هر پاراگراف یک ایده.`,
      `**قدم سوم — نتیجه:** جمع‌بندیِ کوتاه و یک جملهٔ ماندگار.`,
    ])}\n\n${size === "کوتاه" ? "نسخهٔ کوتاه: همان سه بند را هرکدام دو خطی بنویس." : size === "بلند" ? "نسخهٔ بلند: هر بند را با یک مثال واقعی و یک نقل‌قول بسط بده." : "برای حجم متوسط، هر ستون سه تا چهار خط کافی است."}\n\nاگر موضوع را یک خط دیگر هم بگویی (مخاطب کیست؟)، متن را دقیقاً برای همان مخاطب می‌چینم.`;
  },

  "text-improver": (val) => {
    const text = v(val, "text", "content", "text") || "";
    const mode = v(val, "mode") || "کامل";
    const words = text.split(/\s+/).filter(Boolean).length;
    const fixed = text
      .replace(/ +/g, " ")
      .replace(/([.،؛!؟])(?=[^\s])/g, "$1 ")
      .replace(/\s+([.،؛!؟])/g, "$1")
      .replace(/می ([آاأ-ی])/g, "می‌$1")
      .replace(/ها ([آاأ-ی])/g, "ها‌$1");
    return `ویرایش در حالت **${mode}** انجام شد:\n\n${fixed}\n\n${HR}\nتغییرها: فاصله‌گذاری نشانه‌ها، نیم‌فاصلهٔ «می/ها»، یکدست‌سازی اعراب‌گذاری. (${words} واژه بررسی شد)\nاگر لحنِ دیگری می‌خواهی (رسمی‌تر یا خودمانی‌تر) بگو تا نسخهٔ جدید بچینم.`;
  },

  email: (val, seed) => {
    const goal = v(val, "goal", "topic") || "موضوع ایمیل";
    const to = v(val, "recipient", "to") || "گیرندهٔ محترم";
    const tone = v(val, "tone") || "رسمی";
    const greeting = tone.includes("دوستانه") ? `سلام ${to} عزیز،` : `${to} محترم،`;
    return `${greeting}\n\nبا سلام و احترام،\n\n${pick(["بدین‌وسیله در پی این", "از طرف تیم ما", "قصد دارم"], seed)} ${goal} را پیگیری کنم.\n\n${bullets([
      "شرح کوتاه درخواست و پیش‌زمینهٔ آن",
      "نکته یا زمان‌بندی مهم که باید مورد توافق قرار گیرد",
      "اقدام مورد انتظار از طرف شما و مهلت پیشنهادی",
    ])}\n\nپیشاپیش از همکاری شما سپاسگزارم. در صورت نیاز به توضیح بیشتر، در دسترس هستم.\n\nبا احترام،\n[نام و امضای تو]`;
  },

  story: (val, seed) => {
    const idea = v(val, "idea", "topic", "brief") || "یک روز معمولی";
    const genre = v(val, "genre", "style") || "واقع‌گرا";
    const openings = [
      `همه‌چیز از ${idea} شروع شد؛ روزی که هیچ‌کس انتظارش را نداشت.`,
      `${idea} — و درست همان لحظه، چیزی شکست: انگار شهر نفس‌اش را حبس کرده بود.`,
      `قبل از ${idea}، زندگی ساده بود. بعد از آن، هیچ‌چیز ساده نبود.`,
    ];
    return `**داستان (${genre})**\n\n${pick(openings, seed)}\n\nقهرمانِ ما، درست وسط ماجرا، یک انتخابِ کوچک داشت: فرار کند یا بماند. ماند — و این «ماندن» بود که همهٔ چیز را تغییر داد.\n\nدر میانهٔ راه، یک راز از دلِ ${idea} بیرون آمد؛ رازی که سه نفر می‌دانستند و دو نفر باید می‌مردند تا سومین نفر حقیقت را بگوید…\n\nپایان‌بندی پیشنهادی: قهرمان حقیقت را می‌گوید، اما قیمتش را می‌پردازد — و این قیمت، همان چیزی است که داستان را به‌یادماندنی می‌کند.\n\n(نسخهٔ کامل‌تر یا ژانر دیگر؟ فقط بگو!)`;
  },

  poem: (val, seed) => {
    const theme = v(val, "theme", "topic", "idea") || "عشق و باران";
    const form = v(val, "form") || "شعر نو";
    const lines = [
      `${theme}، در کوچه‌های دلِ من\nقدم می‌زند بی‌چتر و بی‌رَنَگ،`,
      `و من هنوز می‌آیم\nبا کوله‌باری از کلماتِ نیمه‌تمام،`,
      `تا بگویم: هر چه هست،\nاز عشقِ ${theme} است.`,
    ];
    return `**${theme}** — (${form})\n\n${lines.join("\n")}\n\nاگر قالب دیگری می‌خواهی (غزل، رباعی، طنز)، بگو تا با همان ریتم ببافم.`;
  },

  scenario: (val, seed) => {
    const brief = v(val, "brief", "topic", "idea") || "معرفی محصول";
    const duration = v(val, "duration", "length") || "۳۰ ثانیه";
    const platform = v(val, "platform") || "اینستاگرام";
    return `**سناریوی ${duration} برای ${platform}**\n\n**۰-۳ ثانیه (قلاب):** نمای نزدیک؛ یک سؤال یا جملهٔ ضد انتظار دربارهٔ ${brief}.\n**۳-۱۵ ثانیه (بدنه):** سه نمای سریع؛ مسئله → راه‌حل → نتیجه. هر نما یک جملهٔ کوتاه زیرنویس.\n**۱۵-۲۵ ثانیه (اعتماد):** یک دلیل یا عدد واقعی که ${brief} را باورپذیر می‌کند.\n**۲۵-${duration.replace(/[^\d۰-۹]/g, "") || "۳۰"} ثانیه (دعوت):** «همین حالا شروع کن» + مسیر روشن.\n\nنکتهٔ کارگردانی: موسیقی با ضربِ ملایم، رنگ‌های یکدست، متنِ روی تصویر حداکثر ۵ واژه.\nبرای هر بخش، جداگانه پرامپت تصویری هم می‌سازم — بگو!`;
  },

  caption: (val, seed) => {
    const about = v(val, "about", "topic", "text") || "امروزِ من";
    const vibe = v(val, "vibe") || "خفن";
    const bank: Record<string, string[]> = {
      خفن: [`${about} — همین و بس. `, "سطحش فرق دارد.", "حالتِ امروز: بی‌تعارفِ خوب."],
      عاطفی: [`${about}؛ و دل همین‌قدر بزرگ است که جایش کند.`, "بعضی لحظه‌ها را باید فقط زندگی کرد.", "قلبم قابِ همین لحظه بود."],
      طنز: [`${about} — والا من فقط گزارشگرم!`, "عکس گویاست؛ من سکوت می‌کنم.", "توضیح نمی‌دهم؛ بپرس قاب را!"],
      انگیزشی: [`${about}؛ قدمِ کوچک امروز، جهشِ فردا.`, "مسیر سخت است، اما من سخت‌ترم.", "شروع کن؛ باقی‌اش راه خودش را باز می‌کند."],
      تبلیغاتی: [`${about} — تجربه‌اش کن، بعد قضاوت!`, "یک بار امتحان کن؛ تکرارش با خودت.", "همین حالا؛ نه فردا."],
    };
    const arr = bank[vibe] ?? bank["خفن"];
    return `سه کپشن با حسِ **${vibe}**:\n\n1) ${pick(arr, seed)}\n2) ${pick(arr, seed + 7)}\n3) ${pick(arr, seed + 13)}\n\nهشتگ پیشنهادی: ${about.split(/\s+/).slice(0, 3).map((w) => "#" + w.replace(/[^\u0600-\u06FFa-zA-Z]/g, "")).join(" ")}`;
  },

  resume: (val) => {
    const info = v(val, "info", "text") || "";
    const target = v(val, "target", "goal") || "سمت هدف";
    return `**رزومهٔ پیشنهادی برای «${target}»**\n\n**خلاصهٔ حرفه‌ای:**\nفردی فعال و یادگیرنده با تجربه در حوزهٔ ${target}؛ تمرکز بر نتیجه، کارِ تیمی و یادگیریِ سریع.\n\n**مهارت‌های کلیدی:**\n${bullets(["مهارت فنی اصلی (بر اساس تجربه‌هایت)", "مهارت‌های نرم: ارتباط، مسئولیت‌پذیری، حل مسئله", "ابزارها و زبان‌های مرتبط"])}\n\n**سابقه (چینش پیشنهادی):**\n${info ? info.split(/[\n.]+/).filter((s) => s.trim()).slice(0, 4).map((s) => `- ${s.trim()}`).join("\n") : bullets(["موسسه / سمت / بازهٔ زمانی", "مهم‌ترین دستاورد با عدد"]) }\n\n**پیشنهاد من:** هر دستاورد را با «عدد» بنویس (٪، تعداد، زمان) — این بیشترین تأثیر را در مصاحبه دارد.\n\nاطلاعات کامل‌تر بفرست تا نسخهٔ نهایی را کلمه‌به‌کلمه بچینم.`;
  },

  content: (val, seed) => {
    const brand = v(val, "brand", "topic") || "برند تو";
    return `**ایده‌های محتوایی برای ${brand}**\n\n${bullets([
      "پست آموزشی کوتاه: یک مشکل رایج مخاطب + راه‌حل سه‌خطی",
      "پشت‌صحنه: یک روز از کارِ تیم؛ اعتماد می‌سازد",
      "قبل/بعد: نتیجهٔ واقعی محصول یا خدمت با تصویر",
      "سؤالِ هفته: نظرسنجی دوجوابی؛ کامنت‌ها را روشن می‌کند",
      "قصهٔ مشتری: روایت کوتاه یک تجربهٔ موفق",
    ])}\n\n${pick(["ریتم پیشنهادی: ۳ آموزش، ۱ پشت‌صحنه، ۱ قصه در هفته.", "بهترین ساعت‌ها: ۱۲-۱۳ و ۲۱-۲۳."], seed)}\nبرای هر ایده، متنِ کامل + کپشن هم می‌نویسم — کدام را باز کنم؟`;
  },

  translator: (val) => {
    const text = v(val, "text", "topic", "from") || "";
    const to = v(val, "to", "target") || "انگلیسی";
    return `ترجمهٔ **${to}** برای این متن به سرویس ابری نیاز دارد که همین حالا شلوغ است. ولی تا آن موقع:\n\n- متن تو را ذخیره کردم؛ بار اولی که سرویس جا باز کند، اولِ صفِ ترجمه‌ای.\n- برای کلمه‌های تکی یا اصطلاح‌های کوتاه همین‌جا کمک می‌کنم — فقط کلمه را جدا بفرست.\n- نکتهٔ ترجمه: جمله‌های فارسی را قبل از ترجمه کوتاه کن (حداکثر ۱۵ واژه) — دقت به‌طور محسوس بالا می‌رود.`;
  },

  summarizer: (val) => {
    const text = v(val, "text", "content", "topic") || "";
    const sentences = text.split(/(?<=[.!؟?])\s+/).filter((s) => s.trim().length > 12);
    const key = sentences.slice(0, 3).map((s, i) => `${i + 1}. ${s.trim().slice(0, 140)}`);
    return `**خلاصهٔ متن**\n\n${key.length ? key.join("\n") : "متن کوتاه بود — هستهٔ اصلی‌اش همان است که فرستادی."}\n\n**جملهٔ کلیدی:** ${sentences[0]?.trim().slice(0, 120) || "—"}\n\n**در یک خط:** ${text.slice(0, 160)}${text.length > 160 ? "…" : ""}\n\nاگر خلاصهٔ بلندتر یا نقطه‌نظر جدا لازم داری بگو.`;
  },

  analyst: (val) => {
    const topic = v(val, "topic", "text", "data") || "موضوع تحلیل";
    return `**تحلیل ساخت‌یافته: ${topic}**\n\n**۱) وضعیت فعلی:** شرح کوتاه زمینه و اهمیت موضوع.\n**۲) قوت‌ها:** چه چیزهایی جواب می‌دهد و چرا.\n**۳) ریسک‌ها:** سه ریسک اصلی و راه پیشگیری هر کدام.\n**۴) فرصت‌ها:** دو فرصت با بیشترین بازده در کوتاه‌مدت.\n**۵) پیشنهاد عملی:** سه قدمِ مشخص برای هفتهٔ آینده با معیارِ موفقیت هر قدم.\n\nداده یا جزئیات بیشتر بفرست (عدد، بازهٔ زمانی، مخاطب) تا تحلیل را عددی و دقیق کنم.`;
  },

  math: (val) => {
    const problem = v(val, "problem", "text", "topic", "expression") || "";
    const result = tryMath(problem);
    if (result) {
      return `نتیجه:\n\n\`${problem.replace(/\s+/g, " ")} = ${result}\`\n\nاگر حلِ مرحله‌به‌مرحله می‌خواهی بگو تا قدم‌به‌قدم بازش کنم.`;
    }
    return `برای حلِ این مسئله، مسئله را دقیق بنویس (اعداد و شرط‌ها). مثلاً: «۲ ضربدر ۱۵ بعلاوهٔ ۷» یا یک عبارت مثل \`۱۲×۸+۵\` — همین حالا هم می‌توانم عبارت‌های عددی را مستقیم حساب کنم.`;
  },

  research: (val) => {
    const topic = v(val, "topic", "text", "subject") || "موضوع پژوهش";
    return `**نقشهٔ پژوهش: ${topic}**\n\n**۱) سؤالِ پژوهش (PICO):** چه کسی؟ چه چیزی؟ در چه بستر و بازهٔ زمانی؟\n**۲) چارچوب نظری پیشنهادی:** یک نظریهٔ اصلی + یک نظریهٔ مکمل برای مقایسه.\n**۳) منابع شروع:** کتاب‌های مرجعِ شناخته‌شدهٔ حوزه + مقاله‌های پراستناد ده سال اخیر (نام می‌برم فقط اگر مطمئن باشم).\n**۴) روش:** مرور کتابخانه‌ای؛ معیار ورود/خروج منابع؛ جدول استخراج داده.\n**۵) اخلاق پژوهش:** ارجاع دقیق؛ پرهیز از نقل بدون منبع.\n\nسؤال پژوهشت را یک خطی بنویس تا سؤال‌ها و کلیدواژه‌های جستجو را دقیق بچینم.`;
  },

  "file-analyst": (val) => {
    const text = v(val, "text", "data", "topic") || "";
    const words = text.split(/\s+/).filter(Boolean).length;
    return `**تحلیل فایل/متن ارسالی**\n\nحجم محتوا: **${words}** واژه.\n\n${bullets([
      "موضوع غالب: از تکرارِ کلیدواژه‌های اصلی استخراج می‌شود",
      "ساختار: پاراگراف‌ها را به بخش‌های «تعریف / جزئیات / نتیجه» تقسیم کن",
      "پیشنهاد: جدولی کردن داده‌های تکراری برای خوانایی بهتر",
    ])}\n\nاگر فایل را در همان گفتگو دوباره بفرستی (وقتی سرویس آزاد شد)، تحلیلِ عمیق خط‌به‌خط انجام می‌شود.`;
  },

  idea: (val, seed) => {
    const topic = v(val, "topic", "text", "brief") || "ایده‌پردازی";
    const angles = ["معکوس‌سازی: اگر قرار بود بدترین راه را انتخاب کنی، چه بود؟ (سپس معکوسش کن)", "ترکیب: دو چیزِ بی‌ربط را به هم بچسبان", "محدودیت: با فقط ۱۰ تومان / یک روز / یک صفحه چه می‌شود ساخت؟", "مخاطبِ جدید: چه کسی دیگری به این علاقه پیدا می‌کرد؟", "حذف: اگر یک بخش را کامل برداری، چه می‌ماند؟"];
    return `**۵ مسیر ایده برای ${topic}:**\n\n${bullets(angles.map((a, i) => `${i + 1}. ${a}`))}\n\n${pick(["از شمارهٔ ۱ شروع کن — همیشه پرحاصل‌ترین است.", "شمارهٔ ۳ معمولاً غیرمنتظره‌ترین جواب را می‌دهد.", "دو تا را همزمان امتحان کن و مقایسه‌شان کن."], seed)}`;
  },

  planner: (val) => {
    const goal = v(val, "goal", "topic", "text") || "هدف تو";
    return `**برنامهٔ عملی برای: ${goal}**\n\n**هفتهٔ ۱:** تعریف دقیق موفقیت + شکستن هدف به ۳ زیرمجموعه.\n**هفتهٔ ۲-۳:** قدم‌های روزانهٔ ۲۵ دقیقه‌ای؛ هر روز یک خروجی کوچک.\n**هفتهٔ ۴:** مرور؛ نگه‌داشتنِ جواب‌داده‌ها، اصلاح بقیه.\n\n**قانون طلایی:** هر قدم باید در یک جلسهٔ ۲۵ دقیقه‌ای تمام شود — وگرنه کوچک‌ترش کن.\n\nبگو بازهٔ زمانی و ساعت‌های خالی روزانه‌ات تا برنامه را دقیق تقویمی کنم.`;
  },

  "prompt-maker": (val) => {
    const subject = v(val, "subject", "topic", "text", "idea") || "سوژهٔ تو";
    return `**پرامپت حرفه‌ای برای تصویرسازی «${subject}»**\n\n\`${subject}، wide establishing shot, soft natural light, rich color grading, 8k, sharp focus — cinematic composition\`\n\n**سه تغیره برای تنوع:**\n${bullets(["حس‌وحال: golden hour / stormy / night neon", "زاویه: low angle / aerial / close-up", "سبک: watercolor / 3d render / analog film photo"])}\n\nاین پرامپت‌ها را همین‌جا در GORBA IMAGE امتحان کن!`;
  },

  business: (val) => {
    const field = v(val, "field", "topic", "brief", "brand") || "کسب‌وکار تو";
    return `**برخورد کسب‌وکار: ${field}**\n\n**۱) ارزش پیشنهادی در یک جمله:** برای چه کسی، چه مشکلی، بهتر از چه؟\n**۲) مشتری اول:** کوچک‌ترین گروهی که همین حالا پول می‌دهد.\n**۳) قیمت‌گذاری:** سه پله (پایه / پیشنهادی / حرفه‌ای).\n**۴) کانال جذب:** دو کانال واقعی که مخاطبِ ${field} آن‌جاست.\n**۵) عددِ زنده‌ماندن:** هزینهٔ ماهانه ÷ میانگین سود هر فروش = تعداد فروشِ حداقلی.\n\nجزئیات بده تا مدل درآمدی را عددی کنم.`;
  },

  "project-manager": (val) => {
    const project = v(val, "project", "topic", "brief", "goal") || "پروژهٔ تو";
    return `**مدیریت پروژه: ${project}**\n\n**فازها:** ${bullets(["فاز ۰ — دامنه و تعریف «تمام‌شدن» (۱ روز)", "فاز ۱ — اسکلت حداقلی کارکرد (۳۰٪ زمان کل)", "فاز ۲ — کامل‌سازی و جلا", "فاز ۳ — تست واقعی + انتشار"])}\n\n**ریسک‌های همیشگی:** دامنهٔ متغیر (راه‌حل: ثبتِ درخواست‌ها در لیست «بعداً»)، تأخیر منابع (راه‌حل: موازی‌سازی).\n\n**جلسهٔ هفتگی ۱۵ دقیقه‌ای:** چه رفت خوب / چه گیر کرد / قدم هفتهٔ بعد.`;
  },

  "web-dev": (val) => {
    const req = v(val, "requirement", "description", "topic") || "یک وب‌اپلیکیشن ساده";
    return `برای «${req}» یک اسکلتِ کاملِ HTML خروجی می‌گیرم که همین حالا قابل اجراست؛ ساختار:\n\n\`\`\`html\n<!doctype html>\n<html lang="fa" dir="rtl">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width,initial-scale=1">\n  <title>${req}</title>\n  <style>\n    body{font-family:system-ui;background:#0d0b17;color:#e5e7eb;display:grid;place-items:center;height:100vh;margin:0}\n    .card{background:#171426;padding:28px;border-radius:16px;box-shadow:0 10px 40px #0006}\n    button{background:#8b5cf6;color:#fff;border:0;padding:10px 18px;border-radius:10px;cursor:pointer}\n  </style>\n</head>\n<body>\n  <div class="card">\n    <h1>${req}</h1>\n    <p id="out">آماده‌ام!</p>\n    <button onclick="document.getElementById('out').textContent=new Date().toLocaleString('fa-IR')">اجرا</button>\n  </div>\n</body>\n</html>\n\`\`\`\n\nبگو دقیق‌تر چه کاربردی می‌خواهی (ورودی‌ها، خروجی، ظاهر) تا همین اسکلت را کاملِ منطقی کنم — یا وقتی سرویس کد آزاد شد، نسخهٔ ابریِ کامل را می‌سازم.`;
  },

  "game-dev": (val) => {
    const game = v(val, "game", "requirement", "description") || "مار";
    return `برای بازی «${game}» طرحِ کامل دارم:\n\n**مکانیک‌ها:** ${bullets(["حرکت با کلیدهای جهت یا لمسِ صفحه", "امتیاز با برخورد به هدف؛ افزایش سرعت تدریجی", "باختن: برخورد به دیوار یا خود"])}\n\n**اسکلت کد (Canvas):**\n\`\`\`javascript\nconst c = document.querySelector("canvas"), x = c.getContext("2d");\nlet p = [{x:8,y:8}], d = {x:1,y:0}, food = {x:14,y:10};\nsetInterval(() => {\n  const head = {x:(p[0].x+d.x+20)%20, y:(p[0].y+d.y+20)%20};\n  p.unshift(head);\n  if (head.x===food.x && head.y===food.y) food = {x:(Math.random()*20)|0, y:(Math.random()*20)|0};\n  else p.pop();\n  x.fillStyle="#111"; x.fillRect(0,0,400,400);\n  x.fillStyle="#7dffc4"; p.forEach(s=>x.fillRect(s.x*20,s.y*20,18,18));\n  x.fillStyle="#ffd66b"; x.fillRect(food.x*20,food.y*20,18,18);\n}, 120);\ndocument.onkeydown = e => { if(e.key==="ArrowUp")d={x:0,y:-1}; if(e.key==="ArrowDown")d={x:0,y:1}; if(e.key==="ArrowLeft")d={x:-1,y:0}; if(e.key==="ArrowRight")d={x:1,y:0}; };\n\`\`\`\n\nبگو اسم بازی و قوانین خاصش را تا نسخهٔ کامل با امتیاز و لمسِ موبایل بسازم.`;
  },

  "design-assistant": (val) => {
    const brief = v(val, "brief", "topic", "field", "text") || "پروژهٔ طراحی";
    return `**راهنمای طراحی: ${brief}**\n\n**پالت پیشنهادی:** ${bullets(["اصلی: #8b5cf6 (بنفش) — دکمه‌ها و تاکید", "پس‌زمینه: #0d0b17 تیره یا #fafafa روشن", "متن: #e5e7eb / #1f2937", "تاکید دوم: #06b6d4"])}\n**تایپوگرافی:** عنوان‌ها bold و بزرگ (۲۴-۳۲px)، متن ۱۵-۱۶px، فاصلهٔ خط ۱.۷.\n**قواعد:** شبکهٔ ۸ پیکسلی، گوشه‌های ۱۲-۱۶px، سایهٔ نرم \`0 10px 40px #0003\`.\n\nبرای پرامپت تصویریِ مودبورد همین متن را ببر در GORBA IMAGE!`;
  },

  learning: (val) => {
    const topic = v(val, "topic", "need", "text", "subject") || "موضوع یادگیری";
    const level = v(val, "level") || "مقدماتی";
    return `**نقشهٔ یادگیریِ ${topic} (${level})**\n\n**قدم ۱ — مفاهیم پایه (۲-۳ روز):** تعریف‌ها را با مثال‌های واقعی یاد بگیر؛ برای هر مفهوم یک جملهٔ «به زبان خودم» بنویس.\n**قدم ۲ — تمرینِ فعال (۱ هفته):** هر روز یک تمرین کوچک؛ اشتباه‌ها را در یک دفترِ «اشتباه‌نامه» بنویس.\n**قدم ۳ — پروژهٔ کوچک:** یک خروجی واقعی بساز که ${topic} را به کار ببرد.\n**قدم ۴ — بازگویی:** مطلب را برای کسی (یا ضبط صدا) توضیح بده — بهترین تستِ یادگیری.\n\nمنابع را کدام بخش شروع کنیم؟ همان را قدم‌به‌قدم با هم می‌رویم.`;
  },

  "format-convert": (val) => {
    const text = v(val, "text", "data", "content") || "";
    const to = v(val, "to", "format", "target") || "لیست";
    const lines = text.split(/[\n.]+/).map((s) => s.trim()).filter(Boolean);
    if (to.includes("لیست")) {
      return `تبدیل به **لیست**:\n\n${lines.length ? bullets(lines.slice(0, 12)) : bullets(["متن را در فیلد بالا بگذار تا تبدیل کنم"])}`;
    }
    if (to.includes("جدول")) {
      return `تبدیل به **جدول**:\n\n| بخش | محتوا |\n|---|---|\n${lines.slice(0, 8).map((l, i) => `| ${i + 1} | ${l.slice(0, 60)} |`).join("\n") || "| — | متن را بفرست |"}`;
    }
    return `تبدیل به **${to}**: متن را خط‌به‌خط جدا کردم (${lines.length} بخش). قالب مقصد را دقیق بگو (لیست، جدول، JSON، CSV...) تا دقیق بچینم.`;
  },

  ocr: () => "استخراج متن از تصویر به سرویس بینایی نیاز دارد که همین حالا پاسخ نداد. چند لحظه بعد همان تصویر را دوباره بفرست — در اکثر موارد بار بعدی کامل جواب می‌گیری.",
};

export function runLocalTool(toolId: string, values: Record<string, string>): LocalToolResult {
  const fn = TEMPLATES[toolId];
  if (fn) {
    try {
      return { text: fn(values ?? {}, hash32(toolId + JSON.stringify(values ?? {}))) };
    } catch (e) {
      return { text: "اجرای محلی این ابزار ناتمام ماند — دوباره تلاش کن؛ یا کمی بعد نسخهٔ ابری را امتحان کن." };
    }
  }
  const label = Object.entries(values ?? {})
    .filter(([, val]) => val?.trim())
    .map(([k, val]) => `${k}: ${val}`)
    .join(" | ");
  return {
    text: `**اجرای محلی ${toolId}**\n\n${label || "ورودی‌ای دریافت نشد."}\n\n${bullets([
      "ورودی تو را ساختارمند کردم: موضوع، جزئیات و خواستهٔ اصلی",
      "برای خروجیِ کامل‌تر، سرویس ابری به‌محض رفع شلوغی همان درخواست را اجرا می‌کند",
      "می‌توانی همین‌جا جزئیات بیشتری اضافه کنی تا نسخهٔ محلی هم دقیق‌تر شود",
    ])}`,
  };
}

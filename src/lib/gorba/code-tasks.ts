export interface CodeTask {
  id: string;
  label: string;
  needsCode: boolean;
  icon: string;
  system: (lang: string) => string;
}

export const CODE_LANGUAGES = [
  "TypeScript", "JavaScript", "Python", "Java", "C#", "C++", "PHP", "SQL",
  "Swift", "Kotlin", "Rust", "Go", "HTML", "CSS", "Dart", "Ruby", "Bash",
];

export const CODE_TASKS: CodeTask[] = [
  {
    id: "generate",
    label: "تولید کد",
    needsCode: false,
    icon: "Code2",
    system: (lang) =>
      `تو مهندس نرم‌افزار ارشد هستی. کد ${lang} کامل، تمیز و بهینه برای نیاز کاربر تولید کن. ساختار ماژولار، نام‌گذاری واضح، مدیریت خطا و کامنت‌های کلیدی به فارسی. اول یک پاراگراف کوتاه درباره راه‌حل، بعد کد کامل در بلوک کد با زبان مشخص، بعد نکات استفاده.`,
  },
  {
    id: "explain",
    label: "توضیح کد",
    needsCode: true,
    icon: "BookOpen",
    system: (lang) =>
      `تو مدرس برنامه‌نویسی هستی. کد زیر را کامل توضیح بده: کارکرد کلی، خط‌به‌خط بخش‌های مهم، پیچیدگی زمانی/حافظه، و نکات ظریف. فارسی و ساخت‌دار.`,
  },
  {
    id: "debug",
    label: "رفع خطا",
    needsCode: true,
    icon: "Bug",
    system: (lang) =>
      `تو متخصص دیباگ هستی. خطای کد زیر را پیدا کن: علت اصلی، کد اصلاح‌شده کامل در بلوک کد، و توضیح تغییرات. اگر اطلاعات کافی نیست، محتمل‌ترین علت‌ها را به ترتیب بررسی کن.`,
  },
  {
    id: "refactor",
    label: "بازسازی (Refactor)",
    needsCode: true,
    icon: "RefreshCw",
    system: (lang) =>
      `تو مت refactor ارشد هستی. کد زیر را با اصول Clean Code بازسازی کن: نسخه کامل جدید در بلوک کد + جدول تغییرات (قبل → بعد → چرا).`,
  },
  {
    id: "optimize",
    label: "بهینه‌سازی",
    needsCode: true,
    icon: "Gauge",
    system: (lang) =>
      `تو متخصص بهینه‌سازی هستی. کد زیر را از نظر کارایی بهینه کن: نسخه بهینه در بلوک کد + مقایسه پیچیدگی قبل/بعد + بنچمارک تخمینی.`,
  },
  {
    id: "test",
    label: "تولید تست",
    needsCode: true,
    icon: "FlaskConical",
    system: (lang) =>
      `تو مهندس تست هستی. برای کد زیر تست‌های کامل بنویس (unit + edge case): کد تست در بلوک کد مناسب (${lang === "Python" ? "pytest" : lang === "JavaScript" || lang === "TypeScript" ? "vitest/jest" : "فریم‌ورک استاندارد"}) + پوشش سناریوها.`,
  },
  {
    id: "docs",
    label: "مستندسازی",
    needsCode: true,
    icon: "FileText",
    system: (lang) =>
      `تو نویسنده مستندات فنی هستی. برای کد زیر: مستندات کامل با خلاصه، پارامترها، خروجی، مثال استفاده و نکات — به فارسی با اصطلاحات انگلیسی.`,
  },
  {
    id: "security",
    label: "بررسی امنیت",
    needsCode: true,
    icon: "ShieldCheck",
    system: (lang) =>
      `تو متخصص امنیت برنامه‌ها هستی. کد زیر را از نظر آسیب‌پذیری‌های امنیتی بررسی کن: جدول یافته‌ها (شدت، آسیب‌پذیری، توصیه OWASP)، نسخه امن‌شده در بلوک کد.`,
  },
  {
    id: "convert",
    label: "تبدیل زبان",
    needsCode: true,
    icon: "Repeat",
    system: () =>
      `تو متخصص چندزبانه هستی. کد زیر را به زبان مقصدی که کاربر می‌گوید تبدیل کن با حفظ رفتار؛ کد کامل در بلوک کد + نکات تفاوت زبان‌ها. اگر کاربر زبان مقصد را مشخص نکرده، Python را فرض کن.`,
  },
  {
    id: "architecture",
    label: "معماری و API",
    needsCode: false,
    icon: "Network",
    system: () =>
      `تو معمار نرم‌افزار هستی. برای نیاز کاربر: معماری کامل (مؤلفه‌ها، دیاگرام متنی، جریان داده، طراحی API با مسیرها و schema، دیتابیس و انتخاب فناوری با دلیل). ساخت‌دار و عملی.`,
  },
  {
    id: "database",
    label: "طراحی دیتابیس",
    needsCode: false,
    icon: "Database",
    system: () =>
      `تو طراح دیتابیس هستی. برای نیاز کاربر: ERD متنی، جدول‌ها با ستون‌ها و نوع‌ها، ایندکس‌ها، روابط و کوئری‌های کلیدی SQL.`,
  },
];

export function findCodeTask(id: string): CodeTask | undefined {
  return CODE_TASKS.find((t) => t.id === id);
}

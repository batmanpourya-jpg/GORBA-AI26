"use client";

import { useEffect, useState } from "react";
import {
  Settings2,
  RotateCcw,
  Trash2,
  LogOut,
  Wifi,
  WifiOff,
  Loader2,
  CloudCog,
  UserCircle2,
} from "lucide-react";
import { Button } from "@/components/ui/all";
import { Input } from "@/components/ui/all";
import { Label } from "@/components/ui/all";
import { Slider } from "@/components/ui/all";
import { Switch } from "@/components/ui/all";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/all";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/all";
import { useGORBA } from "@/lib/gorba/store";
import { uiLabels } from "@/lib/gorba/localize";
import { personalityList } from "@/lib/gorba/personalities";
import { CODE_LANGUAGES } from "@/lib/gorba/code-tasks";
import { AccentColor, GORBASettings, LanguageStyle, LayoutMode, MenuStyle, ResponseLength } from "@/lib/gorba/types";
import { api, apiAuth, apiSettings } from "@/lib/gorba/api-client";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const ACCENTS: { id: AccentColor; label: string; color: string }[] = [
  { id: "violet", label: "بنفش کهکشانی", color: "#8b5cf6" },
  { id: "blue", label: "آبی اقیانوس", color: "#3b82f6" },
  { id: "emerald", label: "سبز زمرد", color: "#10b981" },
  { id: "rose", label: "سرخ گل محمدی", color: "#f43f5e" },
  { id: "amber", label: "طلایی زعفران", color: "#f59e0b" },
  { id: "cyan", label: "فیروزه‌ای اصفهان", color: "#06b6d4" },
];

const VOICES = [
  { id: "tongtong", label: "بانوی فارسی‌گو (پیشنهادی)" },
  { id: "xiaochen", label: "صدای دوم — ملایم" },
  { id: "jam", label: "صدای سوم" },
  { id: "kazi", label: "صدای چهارم" },
];

function Section({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border bg-card p-5 space-y-4">
      <h3 className="text-sm font-black flex items-center gap-2">
        {icon}
        {title}
      </h3>
      {children}
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="text-[13px] font-bold">{label}</div>
        {hint && <div className="text-[11px] text-muted-foreground mt-0.5">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function SettingsView() {
  const { settings, setSettings, resetSettings, conversations, setConversations, services, setServices } = useGORBA();
  const t = uiLabels(settings.uiLang);
  const [checking, setChecking] = useState(false);
  const [connected, setConnected] = useState<boolean | null>(null);

  useEffect(() => {
    if (!services) {
      apiSettings
        .get()
        .then((r) => setServices(r.services))
        .catch(() => undefined);
    }
  }, [services, setServices]);

  const checkConnection = async () => {
    setChecking(true);
    try {
      await api.search("gorba connection test");
      setConnected(true);
      toast.success("اتصال به سرویس هوش مصنوعی برقرار است");
    } catch {
      setConnected(false);
      toast.error("اتصال برقرار نشد");
    } finally {
      setChecking(false);
    }
  };

  const clearAllConversations = async () => {
    try {
      await Promise.all(conversations.map((c) => api.deleteConversation(c.id)));
      setConversations([]);
      toast.success("همه گفتگوها حذف شدند");
    } catch {
      toast.error("خطا در حذف گفتگوها");
    }
  };

  const logout = async () => {
    try {
      await apiAuth.logout();
    } catch { /* ignore */ }
    localStorage.removeItem("gorba-ai-state");
    location.reload();
  };

  const update = (patch: Partial<GORBASettings>) => setSettings(patch);
  const updateService = async (patch: Parameters<typeof apiSettings.save>[0]) => {
    try {
      const res = await apiSettings.save(patch);
      setServices(res.services);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "ذخیره تنظیمات ناموفق بود");
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div
        className={cn(
          "mx-auto px-4 py-6 space-y-4 pb-16",
          settings.layoutMode === "compact" ? "max-w-2xl" : settings.layoutMode === "wide" ? "max-w-4xl" : "max-w-3xl"
        )}
      >
        <div className="flex items-center gap-3 mb-2">
          <div className="size-12 rounded-2xl gorba-grad-bg flex items-center justify-center gorba-btn-glow">
            <Settings2 className="size-6 text-white" />
          </div>
          <div className="flex-1">
            <h2 className="text-xl font-black gorba-grad-text">تنظیمات</h2>
            <p className="text-xs text-muted-foreground">هر تغییری بلافاصله اعمال و ذخیره می‌شود</p>
          </div>
          <Button variant="outline" size="sm" onClick={resetSettings} className="gap-1.5">
            <RotateCcw className="size-3.5" />
            بازنشانی
          </Button>
        </div>

        <Section title="حساب کاربری" icon={<UserCircle2 className="size-4 text-primary" />}>
          <Row label="نام نمایشی" hint={useGORBA.getState().user?.name ?? ""}>
            <span className="text-xs text-muted-foreground" dir="ltr">
              {useGORBA.getState().user?.email ?? ""}
            </span>
          </Row>
          <Row
            label="اسمی که GORBA صدایت می‌زند"
            hint="در گفتگوها با این اسم صدا زده می‌شوی"
          >
            <Input
              defaultValue={services?.userNameForChat ?? ""}
              placeholder="اسمت..."
              className="w-40 h-9"
              onBlur={(e) => updateService({ userNameForChat: e.target.value.trim() })}
            />
          </Row>
          <Row label="خروج از حساب" hint="داده‌هایت روی سرور می‌ماند؛ با ورود دوباره برمی‌گردند">
            <Button variant="destructive" size="sm" onClick={logout} className="gap-1.5">
              <LogOut className="size-3.5" />
              خروج
            </Button>
          </Row>
        </Section>

        <Section title="سرویس‌ها" icon={<CloudCog className="size-4 text-primary" />}>
          <div className="rounded-xl border bg-secondary/30 p-3.5 space-y-2">
            <div className="flex items-center gap-2">
              <CloudCog className="size-4 text-emerald-500" />
              <div className="text-[13px] font-bold">کانال اختصاصی GORBA</div>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500 mr-auto">همیشه رایگان</span>
            </div>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              گفتگو، تصویرسازی، ویدیو، استودیو صدا و بازی‌ساز همه با کانال اختصاصی خود GORBA کار می‌کنند —
              بدون کلید، بدون هزینه. اگر مسیر اصلی موقتاً در دسترس نباشد، GORBA خودش فوراً خروجی را می‌سازد؛ همیشه آنلاین، همیشه رایگان.
            </p>
          </div>
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[13px] font-bold">وضعیت سرویس</div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                {connected === true && "متصل — سرویس چت و ابزارها فعال است"}
                {connected === false && "اتصال برقرار نشد"}
                {connected === null && "برای بررسی وضعیت سرویس ابری کلیک کن"}
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={checkConnection} disabled={checking} className="gap-1.5">
              {checking ? <Loader2 className="size-3.5 animate-spin" /> : connected ? <Wifi className="size-3.5 text-emerald-500" /> : <WifiOff className="size-3.5" />}
              بررسی اتصال
            </Button>
          </div>
        </Section>

        <Section title="عمومی">
          <Row label="زبان رابط" hint="برچسب‌های محیط برنامه">
            <Select value={settings.uiLang} onValueChange={(v) => update({ uiLang: v as "fa" | "en" })}>
              <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="fa">فارسی</SelectItem>
                <SelectItem value="en">English</SelectItem>
              </SelectContent>
            </Select>
          </Row>
          <Row label="شخصیت پیش‌فرض" hint="شخصیت شروع هر گفتگوی جدید">
            <Select value={settings.defaultPersonality} onValueChange={(v) => update({ defaultPersonality: v as never })}>
              <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                {personalityList.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.emoji} {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
        </Section>

        <Section title="مکالمه">
          <Row label="سبک مکالمه" hint="لحن پاسخ‌ها: خودمانی، رسمی، انگلیسی یا دو زبانه">
            <Select value={settings.languageStyle} onValueChange={(v) => update({ languageStyle: v as LanguageStyle })}>
              <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="casual">محاوره‌ای</SelectItem>
                <SelectItem value="formal">رسمی و کتابی</SelectItem>
                <SelectItem value="english">English</SelectItem>
                <SelectItem value="bilingual">دو زبانه</SelectItem>
              </SelectContent>
            </Select>
          </Row>
          <Row label="طول پاسخ">
            <div className="flex gap-1.5">
              {(["short", "medium", "long"] as ResponseLength[]).map((l) => (
                <button
                  key={l}
                  onClick={() => update({ responseLength: l })}
                  className={cn(
                    "text-xs px-3 py-1.5 rounded-lg border transition-all",
                    settings.responseLength === l ? "bg-primary text-primary-foreground border-transparent" : "border-border"
                  )}
                >
                  {l === "short" ? "کوتاه" : l === "medium" ? "متوسط" : "مفصل"}
                </button>
              ))}
            </div>
          </Row>
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="text-[13px] font-bold">میزان طنز</div>
              <span className="text-xs text-primary">
                {settings.humorLevel <= 15 ? "جدی" : settings.humorLevel <= 40 ? "کم" : settings.humorLevel <= 70 ? "متعادل" : "بالا"}
              </span>
            </div>
            <Slider
              value={[settings.humorLevel]}
              onValueChange={(v) => update({ humorLevel: v[0] })}
              min={0}
              max={100}
              step={5}
            />
          </div>
        </Section>

        <Section title="ظاهر و تم">
          {/* ── سبک منو — پیش‌نمایش زنده سه سبک (جمنای = پیش‌فرض) ── */}
          <div>
            <div className="text-[13px] font-bold">{t.menuStyleTitle}</div>
            <div className="text-[11px] text-muted-foreground mt-0.5 mb-2.5">{t.menuStyleHint}</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  { id: "gemini", label: t.menuGemini, def: true },
                  { id: "chatgpt", label: t.menuChatgpt, def: false },
                  { id: "classic", label: t.menuClassic, def: false },
                ] as { id: MenuStyle; label: string; def: boolean }[]
              ).map((m) => (
                <button
                  key={m.id}
                  onClick={() => update({ menuStyle: m.id })}
                  className={cn(
                    "rounded-2xl border-2 p-3 text-start transition-all hover:border-primary/50",
                    settings.menuStyle === m.id
                      ? "border-primary bg-primary/10"
                      : "border-border bg-background/50"
                  )}
                >
                  {/* mini preview */}
                  <div className="rounded-xl border border-border/60 overflow-hidden mb-2.5 pointer-events-none">
                    {m.id === "gemini" && (
                      <div className="bg-background p-2.5 space-y-1.5">
                        <div className="h-5 w-5 rounded-full gorba-grad-bg" />
                        <div className="h-3.5 rounded-full border border-primary/50 bg-primary/15 w-4/5" />
                        <div className="h-3.5 rounded-full bg-accent w-full" />
                        <div className="h-3.5 rounded-full bg-accent w-3/4" />
                        <div className="h-3.5 rounded-full bg-accent w-2/3" />
                      </div>
                    )}
                    {m.id === "chatgpt" && (
                      <div className="bg-[#171717] p-2.5 space-y-1">
                        <div className="h-3 w-3 rounded-sm bg-neutral-500" />
                        <div className="h-3 rounded-md bg-neutral-700 w-4/5" />
                        <div className="h-3 rounded-md bg-neutral-800 w-full" />
                        <div className="h-3 rounded-md bg-neutral-800 w-2/3" />
                        <div className="h-3 rounded-md bg-neutral-800 w-3/4" />
                      </div>
                    )}
                    {m.id === "classic" && (
                      <div className="bg-background p-2.5">
                        <div className="grid grid-cols-4 gap-1">
                          {Array.from({ length: 8 }).map((_, i) => (
                            <div key={i} className={cn("h-3 rounded-md", i === 0 ? "bg-primary/40" : "bg-accent")} />
                          ))}
                        </div>
                        <div className="mt-1.5 h-3 rounded-md bg-accent w-2/3" />
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13px] font-bold">{m.label}</span>
                    {m.def && (
                      <span className="text-[9px] rounded-full bg-primary/15 text-primary px-1.5 py-0.5 font-bold">پیش‌فرض</span>
                    )}
                    {settings.menuStyle === m.id && (
                      <span className="ms-auto size-2 rounded-full bg-primary" />
                    )}
                  </div>
                </button>
              ))}
            </div>
          </div>
          <Row
            label="حالت نمایش صفحه"
            hint="پهنای ستون گفتگو — میانه برای مطالعه راحت‌ترین است"
          >
            <div className="flex gap-1.5">
              {(["compact", "medium", "wide"] as LayoutMode[]).map((m) => (
                <button
                  key={m}
                  onClick={() => update({ layoutMode: m })}
                  className={cn(
                    "text-xs px-3 py-1.5 rounded-lg border transition-all",
                    (settings.layoutMode ?? "medium") === m
                      ? "bg-primary text-primary-foreground border-transparent"
                      : "border-border"
                  )}
                >
                  {m === "compact" ? "جمع‌وجور" : m === "medium" ? "میانه" : "پهنا"}
                </button>
              ))}
            </div>
          </Row>
          <Row label="حالت تم">
            <div className="flex gap-1.5">
              {(["light", "dark", "system"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => update({ themeMode: t })}
                  className={cn(
                    "text-xs px-3 py-1.5 rounded-lg border transition-all",
                    settings.themeMode === t ? "bg-primary text-primary-foreground border-transparent" : "border-border"
                  )}
                >
                  {t === "light" ? "روشن" : t === "dark" ? "تاریک" : "خودکار"}
                </button>
              ))}
            </div>
          </Row>
          <div>
            <div className="text-[13px] font-bold mb-2">رنگ تاکیدی</div>
            <div className="flex flex-wrap gap-2">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  onClick={() => update({ accent: a.id })}
                  title={a.label}
                  className={cn(
                    "size-9 rounded-full border-2 transition-all hover:scale-110",
                    settings.accent === a.id ? "border-foreground scale-110" : "border-transparent"
                  )}
                  style={{ background: a.color }}
                  aria-label={a.label}
                />
              ))}
            </div>
          </div>
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="text-[13px] font-bold">اندازه فونت</div>
              <span className="text-xs text-muted-foreground">{settings.fontSize}px</span>
            </div>
            <Slider
              value={[settings.fontSize]}
              onValueChange={(v) => update({ fontSize: v[0] })}
              min={13}
              max={19}
              step={1}
            />
          </div>
        </Section>

        <Section title="فرهنگ ایرانی">
          <Row label="تقویم شمسی" hint="نمایش تاریخ جلالی در بالای صفحه">
            <Switch checked={settings.jalaliCalendar} onCheckedChange={(v) => update({ jalaliCalendar: v })} />
          </Row>
          <Row label="اعداد فارسی" hint="نمایش اعداد با ارقام فارسی (۱۲۳)">
            <Switch checked={settings.persianDigits} onCheckedChange={(v) => update({ persianDigits: v })} />
          </Row>
        </Section>

        <Section title="صدا">
          <Row label="خواندن خودکار پاسخ‌ها" hint="پس از اتمام پاسخ، متن با صدا خوانده می‌شود">
            <Switch checked={settings.voiceAutoRead} onCheckedChange={(v) => update({ voiceAutoRead: v })} />
          </Row>
          <Row label="صدای گوربا" hint="صدای استفاده‌شده در خواندن متن‌ها">
            <Select value={services?.ttsVoice ?? "tongtong"} onValueChange={(v) => updateService({ ttsVoice: v })}>
              <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
              <SelectContent>
                {VOICES.map((v) => (
                  <SelectItem key={v.id} value={v.id}>{v.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          <Row label="افکت‌های صوتی" hint="صدای کوتاه هنگام ارسال و دریافت پیام">
            <Switch checked={settings.soundEnabled} onCheckedChange={(v) => update({ soundEnabled: v })} />
          </Row>
        </Section>

        <Section title="دسترسی‌پذیری">
          <Row label="کاهش انیمیشن‌ها" hint="برای کاربران حساس به حرکت">
            <Switch checked={settings.reduceMotion} onCheckedChange={(v) => update({ reduceMotion: v })} />
          </Row>
        </Section>

        <Section title="حریم خصوصی">
          <Row
            label="حالت حریم خصوصی"
            hint="ذخیره محلی ترجیحات در مرورگر محدود می‌شود؛ سرویس ابری همچنان برای تولید پاسخ استفاده می‌شود"
          >
            <Switch checked={settings.privacyMode} onCheckedChange={(v) => update({ privacyMode: v })} />
          </Row>
          <Row label="مدیریت گفتگوها" hint={`${settings.persianDigits ? faN(conversations.length) : conversations.length} گفتگو ذخیره شده`}>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="destructive" size="sm" className="gap-1.5">
                  <Trash2 className="size-3.5" />
                  پاک‌سازی همه
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>حذف همه گفتگوها؟</AlertDialogTitle>
                  <AlertDialogDescription>
                    همه گفتگوها و پیام‌هایشان برای همیشه حذف می‌شود.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>انصراف</AlertDialogCancel>
                  <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={clearAllConversations}>
                    حذف همه
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </Row>
        </Section>

        <Section title="اعلان‌ها">
          <Row label="اعلان‌های وضعیت" hint="نمایش پیام‌های موفقیت مثل «کپی شد»">
            <Switch checked={settings.notifications} onCheckedChange={(v) => update({ notifications: v })} />
          </Row>
        </Section>

        <Section title="تولید تصویر">
          <Row label="تعداد پیش‌فرض تصاویر">
            <Select value={String(settings.imageDefaultCount)} onValueChange={(v) => update({ imageDefaultCount: +v })}>
              <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
              <SelectContent>
                {[1, 2, 3, 4].map((n) => (
                  <SelectItem key={n} value={String(n)}>{faN(n)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
        </Section>

        <Section title="تولید ویدیو">
          <Row label="مدت پیش‌فرض (ثانیه)">
            <Select value={String(settings.videoDefaultDuration)} onValueChange={(v) => update({ videoDefaultDuration: +v })}>
              <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
              <SelectContent>
                {[5, 10].map((n) => (
                  <SelectItem key={n} value={String(n)}>{faN(n)} ثانیه</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
        </Section>

        <Section title="برنامه‌نویسی">
          <Row label="زبان پیش‌فرض GORBA CODE">
            <Select value={settings.codeDefaultLanguage} onValueChange={(v) => update({ codeDefaultLanguage: v })}>
              <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                {CODE_LANGUAGES.map((l) => (
                  <SelectItem key={l} value={l}>{l}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
        </Section>
      </div>
    </div>
  );
}

function faN(n: number): string {
  return String(n).replace(/[0-9]/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[+d]);
}

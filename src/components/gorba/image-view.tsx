"use client";

import { useEffect, useRef, useState } from "react";
import {
  Sparkles,
  Wand2,
  Download,
  RefreshCw,
  ImageIcon,
  Loader2,
  Pencil,
  Upload,
  X,
  History,
} from "lucide-react";
import { Button } from "@/components/ui/all";
import { Textarea } from "@/components/ui/all";
import { Switch } from "@/components/ui/all";
import { Label } from "@/components/ui/all";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/all";
import { useGORBA } from "@/lib/gorba/store";
import { api } from "@/lib/gorba/api-client";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const STYLES = [
  { id: "realistic", label: "واقع‌گرایانه" },
  { id: "cinematic", label: "سینمایی" },
  { id: "anime", label: "انیمه" },
  { id: "3d", label: "سه‌بعدی" },
  { id: "cartoon", label: "کارتونی" },
  { id: "painting", label: "نقاشی" },
  { id: "artistic", label: "هنری" },
  { id: "fantasy", label: "فانتزی" },
  { id: "minimal", label: "مینیمال" },
  { id: "persian", label: "نگارگری ایرانی" },
];

const ASPECTS = [
  { id: "1:1", label: "۱:۱" },
  { id: "4:3", label: "۴:۳" },
  { id: "3:4", label: "۳:۴" },
  { id: "16:9", label: "۱۶:۹" },
  { id: "9:16", label: "۹:۱۶" },
  { id: "21:9", label: "۲۱:۹" },
  { id: "1:2", label: "۱:۲" },
];

interface GeneratedItem {
  id: string;
  prompt: string;
  createdAt?: string;
  local?: boolean;
}

export function ImageView() {
  const { settings } = useGORBA();
  const [prompt, setPrompt] = useState("");
  const [style, setStyle] = useState("realistic");
  const [aspect, setAspect] = useState("1:1");
  const [count, setCount] = useState(settings.imageDefaultCount);
  const [enhance, setEnhance] = useState(true);
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [results, setResults] = useState<GeneratedItem[]>([]);
  const [gallery, setGallery] = useState<GeneratedItem[]>([]);
  const [lightbox, setLightbox] = useState<string | null>(null);

  // edit mode
  const [editMode, setEditMode] = useState(false);
  const [editImage, setEditImage] = useState<string | null>(null);
  const [editPrompt, setEditPrompt] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api
      .listImages()
      .then(setGallery)
      .catch(() => undefined);
  }, []);

  const generate = async () => {
    if (!prompt.trim()) {
      toast.error("پرامپت را بنویس");
      return;
    }
    setBusy(true);
    setElapsed(0);
    const t0 = Date.now();
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    try {
      const res = await api.generateImage({ prompt, style, aspect, count, enhance });
      setResults((prev) => [...res.assets.map((id) => ({ id, prompt: res.prompt, local: true })), ...prev]);
      setGallery((prev) => [...res.assets.map((id) => ({ id, prompt: res.prompt })), ...prev].slice(0, 60));
      toast.success(
        `${res.assets.length} تصویر ساخته شد${res.provider ? " با " + (res.provider === "gemini" ? "Gemini" : "سرویس پیش‌فرض") : ""}`
      );
      if ((res as { notice?: string }).notice) toast.info((res as { notice?: string }).notice);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "تولید تصویر ناموفق بود");
    } finally {
      clearInterval(timer);
      setBusy(false);
    }
  };

  const runEdit = async () => {
    if (!editImage || !editPrompt.trim()) {
      toast.error("تصویر مرجع و دستور ویرایش لازم است");
      return;
    }
    setBusy(true);
    try {
      const res = await api.editImage({ prompt: editPrompt, imageDataUrl: editImage, aspect });
      setResults((prev) => [...res.assets.map((id) => ({ id, prompt: editPrompt, local: true })), ...prev]);
      setGallery((prev) => [...res.assets.map((id) => ({ id, prompt: editPrompt })), ...prev].slice(0, 60));
      toast.success("تصویر ویرایش شد");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "ویرایش تصویر ناموفق بود");
    } finally {
      setBusy(false);
    }
  };

  const pickRefImage = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("فقط تصویر آپلود کن");
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      toast.error("تصویر باید کمتر از ۶ مگابایت باشد");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setEditImage(reader.result as string);
    reader.readAsDataURL(file);
  };

  const downloadAsset = async (id: string) => {
    try {
      const res = await fetch(`/api/assets/${id}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `gorba-image-${id}.png`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error("دانلود ناموفق بود");
    }
  };

  const presets = [
    "لوگوی مینیمال برای کافه با تم گربه و رنگ بنفش",
    "پوستر تبلیغاتی چای ایرانی با سبک نگارگری",
    "پرتره سینمایی از یک گربه فضانورد، نور نئون",
    "کاراکتر بازی: جنگجوی پارسی سه‌بعدی",
    "دکور محیط بازی: بازار تهران در سال ۲۰۹۰",
  ];

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto px-4 py-6">
        {/* Header */}
        <div className="flex items-center gap-3 mb-5">
          <div className="size-12 rounded-2xl gorba-grad-bg flex items-center justify-center gorba-btn-glow">
            <ImageIcon className="size-6 text-white" />
          </div>
          <div>
            <h2 className="text-xl font-black gorba-grad-text">GORBA IMAGE</h2>
            <p className="text-xs text-muted-foreground">
              تولید تصویر واقعی از متن — فارسی یا انگلیسی، با ویرایش و سبک‌های متنوع
            </p>
          </div>
          <div className="flex-1" />
          <Button
            variant={editMode ? "default" : "outline"}
            size="sm"
            onClick={() => setEditMode(!editMode)}
            className="gap-1.5"
          >
            <Pencil className="size-4" />
            ویرایش تصویر
          </Button>
        </div>

        {/* Edit mode */}
        {editMode && (
          <div className="rounded-2xl border bg-card p-4 mb-4 gorba-anim-in">
            <div className="flex gap-4 flex-col md:flex-row">
              <div
                className="w-full md:w-44 h-32 rounded-xl border-2 border-dashed flex items-center justify-center cursor-pointer overflow-hidden bg-secondary/40 hover:border-primary/50 transition-colors"
                onClick={() => fileRef.current?.click()}
              >
                {editImage ? (
                   
                  <img src={editImage} alt="مرجع" className="w-full h-full object-cover" />
                ) : (
                  <div className="text-center text-xs text-muted-foreground">
                    <Upload className="size-6 mx-auto mb-1" />
                    تصویر مرجع
                  </div>
                )}
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="gorba-hidden-input"
                  onChange={(e) => pickRefImage(e.target.files?.[0])}
                />
              </div>
              <div className="flex-1 flex flex-col gap-2">
                <Textarea
                  value={editPrompt}
                  onChange={(e) => setEditPrompt(e.target.value)}
                  placeholder="چه تغییری بدهم؟ مثلاً: پس‌زمینه را شب بریز، رنگ لباس را قرمز کن، پس‌زمینه را حذف کن..."
                  className="min-h-[70px]"
                />
                <Button
                  onClick={runEdit}
                  disabled={busy}
                  className="gorba-grad-bg text-white border-0 gap-1.5 w-fit"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />}
                  ویرایش کن
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Prompt panel */}
        <div className="rounded-2xl border bg-card p-4 mb-5 space-y-4">
          <Textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="تصویری که می‌خواهی را توصیف کن... مثلاً: یک گربه فضانورد روی ماه با پس‌زمینه زمین، نور سینمایی"
            className="min-h-[92px] text-[15px]"
          />

          <div className="flex flex-wrap gap-1.5">
            {presets.map((p) => (
              <button
                key={p}
                onClick={() => setPrompt(p)}
                className="text-[11px] px-2.5 py-1.5 rounded-full border bg-secondary/50 hover:border-primary/50 transition-colors"
              >
                {p}
              </button>
            ))}
          </div>

          <div>
            <Label className="text-xs text-muted-foreground">سبک تصویر</Label>
            <div className="flex flex-wrap gap-1.5 mt-1.5">
              {STYLES.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setStyle(s.id)}
                  className={cn(
                    "text-xs px-3 py-1.5 rounded-full border transition-all",
                    style === s.id
                      ? "gorba-grad-bg text-white border-transparent gorba-btn-glow"
                      : "border-border hover:border-primary/50"
                  )}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-5">
            <div>
              <Label className="text-xs text-muted-foreground">نسبت تصویر</Label>
              <div className="flex gap-1.5 mt-1.5">
                {ASPECTS.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => setAspect(a.id)}
                    className={cn(
                      "text-xs px-2.5 py-1.5 rounded-lg border transition-all",
                      aspect === a.id ? "bg-primary text-primary-foreground border-transparent" : "border-border hover:border-primary/50"
                    )}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <Label className="text-xs text-muted-foreground">تعداد</Label>
              <div className="flex gap-1.5 mt-1.5">
                {[1, 2, 3, 4].map((c) => (
                  <button
                    key={c}
                    onClick={() => setCount(c)}
                    className={cn(
                      "size-9 rounded-lg border text-sm transition-all",
                      count === c ? "bg-primary text-primary-foreground border-transparent" : "border-border hover:border-primary/50"
                    )}
                  >
                    {settings.persianDigits ? ["۱", "۲", "۳", "۴"][c - 1] : c}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 pb-1">
              <Switch checked={enhance} onCheckedChange={setEnhance} id="enhance" />
              <Label htmlFor="enhance" className="text-xs cursor-pointer">
                ارتقای هوشمند پرامپت <span className="text-muted-foreground">(فارسی → پرامپت حرفه‌ای)</span>
              </Label>
            </div>

            <div className="flex-1" />

            <Button
              onClick={generate}
              disabled={busy}
              size="lg"
              className="gorba-grad-bg text-white border-0 gorba-btn-glow gap-2 font-bold"
            >
              {busy ? <Loader2 className="size-5 animate-spin" /> : <Sparkles className="size-5" />}
              {busy ? `در حال ساخت... ${faNum(elapsed)} ثانیه` : "ساخت تصویر"}
            </Button>
          </div>
        </div>

        {/* Results */}
        {results.length > 0 && (
          <section className="mb-6">
            <h3 className="text-sm font-bold mb-3 flex items-center gap-1.5">
              <Sparkles className="size-4 text-primary" />
              آخرین خروجی‌ها
            </h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {results.map((r) => (
                <div key={r.id} className="group relative rounded-xl overflow-hidden border bg-card gorba-anim-in">
                  { }
                  <img
                    src={`/api/assets/${r.id}`}
                    alt={r.prompt.slice(0, 60)}
                    className="w-full aspect-square object-cover cursor-pointer"
                    onClick={() => setLightbox(`/api/assets/${r.id}`)}
                  />
                  <div className="absolute inset-x-0 bottom-0 p-2 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-end gap-1.5">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7 text-white hover:text-white"
                      onClick={() => downloadAsset(r.id)}
                      aria-label="دانلود"
                    >
                      <Download className="size-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Gallery */}
        <section>
          <h3 className="text-sm font-bold mb-3 flex items-center gap-1.5">
            <History className="size-4 text-muted-foreground" />
            گالری
          </h3>
          {gallery.length === 0 ? (
            <p className="text-xs text-muted-foreground py-6 text-center border rounded-xl border-dashed">
              هنوز تصویری ساخته نشده — اولین تصویرت را بساز!
            </p>
          ) : (
            <div className="grid grid-cols-3 md:grid-cols-6 gap-2">
              {gallery.map((g) => (
                 
                <img
                  key={g.id}
                  src={`/api/assets/${g.id}`}
                  alt={g.prompt.slice(0, 50)}
                  title={g.prompt}
                  className="w-full aspect-square object-cover rounded-lg border cursor-pointer hover:opacity-85 transition-opacity"
                  onClick={() => setLightbox(`/api/assets/${g.id}`)}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Lightbox */}
      <Dialog open={!!lightbox} onOpenChange={(open) => !open && setLightbox(null)}>
        <DialogContent className="max-w-2xl p-2">
          <DialogHeader className="sr-only">
            <DialogTitle>نمایش تصویر</DialogTitle>
          </DialogHeader>
          {lightbox && (
             
            <img src={lightbox} alt="خروجی GORBA" className="w-full rounded-xl" />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function faNum(n: number): string {
  return String(n).replace(/[0-9]/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[+d]);
}

"use client";

import { useEffect, useRef, useState } from "react";
import {
  Video,
  Sparkles,
  Loader2,
  Film,
  Upload,
  X,
  Clapperboard,
  Download,
  AlertTriangle,
  CircleDot,
  Layers,
} from "lucide-react";
import { Button } from "@/components/ui/all";
import { Textarea } from "@/components/ui/all";
import { Label } from "@/components/ui/all";
import { Switch } from "@/components/ui/all";
import { MarkdownRenderer } from "./markdown";
import { useGORBA } from "@/lib/gorba/store";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const STYLES = ["سینمایی", "تبلیغاتی", "انیمه", "سه‌بعدی", "مستند", "رترو", "فانتزی"];
const ASPECTS = [
  { id: "16:9", label: "۱۶:۹" },
  { id: "9:16", label: "۹:۱۶" },
  { id: "1:1", label: "۱:۱" },
];
const DURATIONS = [5, 10]; // first-update behavior: max 10 seconds

interface JobProgress {
  stage?: string;
  done?: number;
  total?: number;
  note?: string;
  provider?: string;
  plan?: number[];
}

interface VideoJob {
  id: string;
  prompt: string;
  status: string;
  progress: JobProgress | null;
  resultUrl: string | null;
  error: string | null;
  createdAt: string;
}

export function VideoView() {
  const { settings } = useGORBA();
  const [prompt, setPrompt] = useState("");
  const [style, setStyle] = useState("سینمایی");
  const [aspect, setAspect] = useState("16:9");
  const [duration, setDuration] = useState(Math.min(10, Math.max(5, settings.videoDefaultDuration)));
  const [quality, setQuality] = useState<"speed" | "quality">("quality");
  const [withAudio, setWithAudio] = useState(true);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scenarioBusy, setScenarioBusy] = useState(false);
  const [scenario, setScenario] = useState("");
  const [jobs, setJobs] = useState<VideoJob[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch("/api/video")
      .then((r) => r.json())
      .then((list: VideoJob[]) => setJobs(list.filter((j) => j.status !== "failed" || j.error)))
      .catch(() => undefined);
  }, []);

  // Poll processing jobs
  useEffect(() => {
    const hasProcessing = jobs.some((j) => j.status === "processing" || j.status === "pending");
    if (!hasProcessing) return;
    const t = setInterval(async () => {
      const processing = jobs.filter((j) => j.status === "processing" || j.status === "pending");
      for (const job of processing) {
        try {
          const res = await fetch(`/api/video/${job.id}`);
          const data = await res.json();
          setJobs((prev) =>
            prev.map((p) =>
              p.id === job.id
                ? {
                    ...p,
                    status: data.status ?? p.status,
                    resultUrl: data.resultUrl ?? null,
                    error: data.error ?? null,
                    progress: data.progress ?? p.progress,
                  }
                : p
            )
          );
          if (data.status === "done" && data.status !== job.status) toast.success("ویدیو آماده شد!");
          if (data.status === "failed" && data.status !== job.status)
            toast.error(data.error ?? "تولید ویدیو ناموفق بود");
        } catch {
          /* keep polling */
        }
      }
    }, 7000);
    return () => clearInterval(t);
  }, [jobs]);

  const segCount = (() => {
    if (duration <= 5) return 1;
    if (duration <= 10) return 1;
    let rest = duration;
    let n = 0;
    while (rest > 0) {
      if (rest >= 10) { rest -= 10; n++; } else if (rest >= 5) { rest -= 5; n++; }
      else { n++; rest = 0; }
    }
    return n;
  })();

  const createVideo = async () => {
    if (!prompt.trim()) {
      toast.error("پرامپت ویدیو را بنویس");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          style,
          aspect,
          duration,
          quality,
          withAudio,
          enhance: true,
          imageDataUrl: imageDataUrl ?? undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "سرویس ویدیو پاسخ نداد");
      setJobs((prev) => [
        {
          id: data.id,
          prompt: data.prompt ?? prompt,
          status: data.status ?? "processing",
          progress: { done: 0, total: segCount, provider: data.provider },
          resultUrl: null,
          error: null,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      toast.success(
        segCount > 1
          ? `تسک ساخته شد؛ ${segCount} نامه پشت‌سرهم ساخته و متصل می‌شوند (چند دقیقه تا چند ده دقیقه)`
          : "تسک ویدیو ساخته شد؛ در حال تولید... (چند دقیقه طول می‌کشد)"
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "اتصال به سرویس ویدیو برقرار نشد");
    } finally {
      setBusy(false);
    }
  };

  const makeScenario = async () => {
    if (!prompt.trim()) {
      toast.error("اول ایده ویدیو را بنویس");
      return;
    }
    setScenarioBusy(true);
    try {
      const res = await fetch("/api/video/scenario", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idea: prompt, duration, platform: aspect === "9:16" ? "اینستاگرام" : "یوتیوب", style }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "تولید سناریو ناموفق بود");
      setScenario(data.scenario);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "تولید سناریو ناموفق بود");
    } finally {
      setScenarioBusy(false);
    }
  };

  const pickImage = (file: File | undefined) => {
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
    reader.onload = () => setImageDataUrl(reader.result as string);
    reader.readAsDataURL(file);
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-4xl mx-auto px-4 py-6">
        <div className="flex items-center gap-3 mb-5">
          <div className="size-12 rounded-2xl gorba-grad-bg flex items-center justify-center gorba-btn-glow">
            <Video className="size-6 text-white" />
          </div>
          <div>
            <h2 className="text-xl font-black gorba-grad-text">GORBA VIDEO</h2>
            <p className="text-xs text-muted-foreground">
              تبدیل متن یا تصویر به ویدیو — تا ۲ دقیقه! نامه‌ها ساخته و به هم متصل می‌شوند
            </p>
          </div>
        </div>

        {/* Config */}
        <div className="rounded-2xl border bg-card p-4 space-y-4 mb-5">
          <Textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="ویدیو را توصیف کن... مثلاً: نمای هوایی از تخت جمشید هنگام غروب با پرنده‌های در حال پرواز، نور طلایی"
            className="min-h-[90px] text-[15px]"
          />

          {imageDataUrl && (
            <div className="flex items-center gap-2 text-xs bg-secondary rounded-lg p-2 w-fit">
              <img src={imageDataUrl} alt="تصویر مرجع" className="size-10 rounded object-cover" />
              تصویر مرجع آپلود شد
              <button onClick={() => setImageDataUrl(null)} aria-label="حذف تصویر">
                <X className="size-4" />
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-end gap-4">
            <div>
              <Label className="text-xs text-muted-foreground">سبک بصری</Label>
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {STYLES.map((s) => (
                  <button
                    key={s}
                    onClick={() => setStyle(s)}
                    className={cn(
                      "text-xs px-3 py-1.5 rounded-full border transition-all",
                      style === s ? "gorba-grad-bg text-white border-transparent" : "border-border hover:border-primary/50"
                    )}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <Label className="text-xs text-muted-foreground">نسبت</Label>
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
              <Label className="text-xs text-muted-foreground">مدت (ثانیه)</Label>
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {DURATIONS.map((d) => (
                  <button
                    key={d}
                    onClick={() => setDuration(d)}
                    className={cn(
                      "text-xs px-3 py-2 rounded-lg border transition-all font-bold",
                      duration === d ? "bg-primary text-primary-foreground border-transparent" : "border-border hover:border-primary/50"
                    )}
                  >
                    {settings.persianDigits ? fa(d) : d}
                  </button>
                ))}
              </div>
              {segCount > 1 && (
                <p className="text-[11px] text-amber-500 mt-2 flex items-center gap-1.5">
                  <Layers className="size-3.5" />
                  این ویدیو در {fa(segCount)} نامهٔ پشت‌سرهم ساخته می‌شود؛ هر نامه با فریم پایانی نامهٔ قبل ادامه پیدا می‌کند و در پایان همه به هم متصل می‌شوند.
                </p>
              )}
            </div>

            <div>
              <Label className="text-xs text-muted-foreground">کیفیت</Label>
              <div className="flex gap-1.5 mt-1.5">
                {(["quality", "speed"] as const).map((q) => (
                  <button
                    key={q}
                    onClick={() => setQuality(q)}
                    className={cn(
                      "text-xs px-3 py-1.5 rounded-lg border transition-all",
                      quality === q ? "bg-primary text-primary-foreground border-transparent" : "border-border hover:border-primary/50"
                    )}
                  >
                    {q === "quality" ? "کیفیت بالا" : "سرعت"}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 pb-1">
              <Switch checked={withAudio} onCheckedChange={setWithAudio} id="audio" />
              <Label htmlFor="audio" className="text-xs cursor-pointer">صدا</Label>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              onClick={createVideo}
              disabled={busy}
              className="gorba-grad-bg text-white border-0 gorba-btn-glow gap-2 font-bold"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              {busy ? "در حال ارسال..." : "ساخت ویدیو"}
            </Button>
            <Button variant="outline" onClick={() => fileRef.current?.click()} className="gap-1.5">
              <Upload className="size-4" />
              تصویر → ویدیو
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="gorba-hidden-input"
              onChange={(e) => pickImage(e.target.files?.[0])}
            />
            <Button variant="outline" onClick={makeScenario} disabled={scenarioBusy} className="gap-1.5">
              {scenarioBusy ? <Loader2 className="size-4 animate-spin" /> : <Clapperboard className="size-4" />}
              سناریو و استوری‌بورد
            </Button>
          </div>

          <p className="text-[11px] text-muted-foreground flex items-start gap-1.5">
            <AlertTriangle className="size-3.5 shrink-0 mt-0.5 text-amber-500" />
            ویدیوها روی سرویس ابری واقعی ساخته می‌شوند؛ هر نامه چند دقیقه زمان می‌برد. پیشرفت دقیق زیر همان تسک نمایش داده می‌شود و می‌توانی صفحه را ببندی — کار در پس‌زمینه ادامه پیدا می‌کند.
          </p>
        </div>

        {/* Scenario */}
        {scenario && (
          <div className="rounded-2xl border bg-card p-4 mb-5 gorba-anim-in">
            <h3 className="text-sm font-bold mb-2 flex items-center gap-1.5">
              <Film className="size-4 text-primary" />
              سناریو و استوری‌بورد
            </h3>
            <MarkdownRenderer content={scenario} />
          </div>
        )}

        {/* Jobs */}
        <section>
          <h3 className="text-sm font-bold mb-3 flex items-center gap-1.5">
            <CircleDot className="size-4 text-muted-foreground" />
            پروژه‌های ویدیو
          </h3>
          {jobs.length === 0 ? (
            <p className="text-xs text-muted-foreground py-6 text-center border rounded-xl border-dashed">
              هنوز ویدیویی نساخته‌ای.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {jobs.map((j) => {
                const prog = j.progress;
                const done = prog?.done ?? 0;
                const total = prog?.total ?? 1;
                const pct = j.status === "done" ? 100 : Math.round((done / Math.max(1, total)) * 100);
                return (
                  <div key={j.id} className="rounded-xl border bg-card p-3">
                    <div className="flex items-center gap-2 mb-2">
                      <span
                        className={cn(
                          "text-[11px] px-2 py-0.5 rounded-full flex items-center gap-1",
                          j.status === "done"
                            ? "bg-emerald-500/15 text-emerald-500"
                            : j.status === "failed"
                              ? "bg-rose-500/15 text-rose-500"
                              : "bg-amber-500/15 text-amber-500"
                        )}
                      >
                        {j.status === "done" ? "آماده" : j.status === "failed" ? "ناموفق" : "در حال تولید"}
                      </span>
                      <span className="text-xs text-muted-foreground flex-1 truncate" title={j.prompt}>
                        {j.prompt}
                      </span>
                      {j.status === "done" && j.resultUrl && (
                        <a
                          href={j.resultUrl}
                          download
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-primary text-xs flex items-center gap-1 hover:underline"
                        >
                          <Download className="size-3.5" />
                          دانلود
                        </a>
                      )}
                    </div>
                    {j.status === "processing" && (
                      <div className="mb-2">
                        <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-1">
                          <span>{prog?.note ?? "در صف تولید..."}</span>
                          <span dir="ltr">{pct}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-secondary overflow-hidden">
                          <div className="h-full gorba-grad-bg gorba-shimmer rounded-full transition-all" style={{ width: `${Math.max(8, pct)}%` }} />
                        </div>
                      </div>
                    )}
                    {j.status === "done" && j.resultUrl && (
                      <video
                        src={j.resultUrl}
                        controls
                        className="w-full max-w-md rounded-lg bg-black"
                      />
                    )}
                    {j.status === "failed" && j.error && (
                      <p className="text-xs text-rose-500">{j.error}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function fa(n: number) {
  return ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"][n] ?? String(n);
}

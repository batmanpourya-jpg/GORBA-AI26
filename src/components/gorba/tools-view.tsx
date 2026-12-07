"use client";

import { useEffect, useRef, useState } from "react";
import {
  Loader2,
  Wand2,
  Copy,
  Download,
  Square,
  Search,
  LayoutGrid,
  PenLine,
  ChartBarBig,
  Zap,
  Code2,
  GraduationCap,
  Image as ImageIcon,
  Upload,
  TrendingUp,
  TrendingDown,
  RefreshCw,
  Banknote,
} from "lucide-react";
import { Button } from "@/components/ui/all";
import { Input } from "@/components/ui/all";
import { Textarea } from "@/components/ui/all";
import { Label } from "@/components/ui/all";
import { MarkdownRenderer } from "./markdown";
import { TOOLS, TOOL_CATEGORIES } from "@/lib/gorba/tools";
import { ToolDef } from "@/lib/gorba/types";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const CATEGORY_ICONS: Record<string, typeof LayoutGrid> = {
  all: LayoutGrid,
  writing: PenLine,
  analysis: ChartBarBig,
  productivity: Zap,
  dev: Code2,
  learning: GraduationCap,
  media: ImageIcon,
};

function ToolIcon({ name, className }: { name: string; className?: string }) {
  const Icon = (Wand2 as unknown as Record<string, typeof Wand2>)[name] ?? Wand2;
  return <Icon className={className} />;
}

/** Live Iranian market prices (tgju.org) — the user's explicit request. */
interface PriceItem {
  key: string;
  label: string;
  en: string;
  unit: string;
  priceToman: number | null;
  priceRaw: number | null;
  changePercent: number;
  time?: string;
  available?: boolean;
}

function PricesPanel() {
  const [prices, setPrices] = useState<PriceItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch("/api/prices", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data?.error ?? "خطا در دریافت قیمت‌ها");
      setPrices(data.prices);
      setUpdatedAt(data.updatedAt);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "خطا در دریافت قیمت‌ها");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const faNum = (n: number | null | undefined) =>
    typeof n === "number"
      ? Math.round(n).toLocaleString("fa-IR")
      : "—";

  return (
    <div className="rounded-2xl border bg-card p-4 mb-5">
      <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <div className="size-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
            <Banknote className="size-5" />
          </div>
          <div>
            <h3 className="text-[14px] font-black">قیمت لحظه‌ای بازار</h3>
            <p className="text-[10px] text-muted-foreground">
              منبع: tgju.org{updatedAt ? ` · ${new Date(updatedAt).toLocaleTimeString("fa-IR")}` : ""}
            </p>
          </div>
        </div>
        <Button variant="secondary" size="sm" className="h-8 text-xs gap-1.5" onClick={() => void load()} disabled={loading}>
          {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          به‌روزرسانی
        </Button>
      </div>

      {err && (
        <p className="text-[12px] text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
          {err}
        </p>
      )}

      {!err && prices && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          {prices.map((p) => {
            const up = p.changePercent > 0;
            const down = p.changePercent < 0;
            return (
              <div key={p.key} className="rounded-xl border bg-background px-3 py-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-muted-foreground">{p.label}</span>
                  <span className={cn("flex items-center gap-0.5 text-[10px] font-bold", up && "text-emerald-500", down && "text-rose-500")}>
                    {up ? <TrendingUp className="size-3" /> : down ? <TrendingDown className="size-3" /> : null}
                    {Math.abs(p.changePercent).toFixed(2)}٪
                  </span>
                </div>
                <p className="text-[15px] font-black mt-1 tabular-nums">
                  {faNum(p.priceToman ?? p.priceRaw)}
                  <span className="text-[9px] font-bold text-muted-foreground ms-1">{p.unit}</span>
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ToolsView() {
  const [category, setCategory] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [activeTool, setActiveTool] = useState<ToolDef | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [output, setOutput] = useState("");
  const [busy, setBusy] = useState(false);
  const [ocrPreview, setOcrPreview] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const filtered = TOOLS.filter((t) => category === "all" || t.category === category).filter((t) =>
    query.trim() ? (t.title + t.titleEn + t.description).toLowerCase().includes(query.toLowerCase()) : true
  );

  const openTool = (tool: ToolDef) => {
    setActiveTool(tool);
    setOutput("");
    setValues({});
    setOcrPreview(null);
    const defaults: Record<string, string> = {};
    tool.fields.forEach((f) => {
      if (f.default) defaults[f.id] = f.default;
    });
    setValues(defaults);
  };

  const runTool = async () => {
    if (!activeTool) return;
    const missing = activeTool.fields.filter(
      (f) => f.required && f.id !== "imageUrl" && !values[f.id]?.trim()
    );
    if (missing.length > 0) {
      toast.error(`تکمیل کن: ${missing.map((m) => m.label).join("، ")}`);
      return;
    }
    setBusy(true);
    setOutput("");
    const controller = new AbortController();
    abortRef.current = controller;
    let full = "";
    try {
      const res = await fetch("/api/tools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolId: activeTool.id, values }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error ?? `خطای ${res.status}`);
      }
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() ?? "";
        for (const part of parts) {
          for (const line of part.split("\n")) {
            const t = line.trim();
            if (!t.startsWith("data:")) continue;
            const payload = t.slice(5).trim();
            if (!payload || payload === "[DONE]") continue;
            try {
              const ev = JSON.parse(payload);
              if (ev.type === "delta") {
                full += ev.text;
                setOutput(full);
              } else if (ev.type === "error") {
                toast.error(ev.error);
              }
            } catch { /* ignore */ }
          }
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        toast.error(e instanceof Error ? e.message : "خطا در اجرای ابزار");
      }
    } finally {
      setBusy(false);
    }
  };

  const pickOcrImage = (file: File | undefined) => {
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
    reader.onload = () => {
      const dataUrl = reader.result as string;
      setOcrPreview(dataUrl);
      setValues((v) => ({ ...v, imageUrl: dataUrl }));
    };
    reader.readAsDataURL(file);
  };

  const downloadOutput = () => {
    const blob = new Blob([output], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gorba-tool-${activeTool?.id ?? "output"}-${Date.now()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto px-4 py-6">
        <div className="flex items-center gap-3 mb-5">
          <div className="size-12 rounded-2xl gorba-grad-bg flex items-center justify-center gorba-btn-glow">
            <Wand2 className="size-6 text-white" />
          </div>
          <div>
            <h2 className="text-xl font-black gorba-grad-text">ابزارهای هوشمند</h2>
            <p className="text-xs text-muted-foreground">
              {TOOLS.length} ابزار آماده برای نوشتن، تحلیل، برنامه‌ریزی، توسعه و رسانه
            </p>
          </div>
        </div>

        {/* live market prices — tgju.org */}
        <PricesPanel />

        {/* Category + search */}
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <div className="flex flex-wrap gap-1.5">
            {TOOL_CATEGORIES.map((c) => {
              const Icon = CATEGORY_ICONS[c.id];
              return (
                <button
                  key={c.id}
                  onClick={() => setCategory(c.id)}
                  className={cn(
                    "text-xs px-3 py-1.5 rounded-full border flex items-center gap-1.5 transition-all",
                    category === c.id
                      ? "gorba-grad-bg text-white border-transparent"
                      : "border-border bg-card hover:border-primary/50"
                  )}
                >
                  <Icon className="size-3.5" />
                  {c.label}
                </button>
              );
            })}
          </div>
          <div className="flex-1 min-w-[160px] relative">
            <Search className="size-4 absolute top-1/2 -translate-y-1/2 end-3 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="جستجوی ابزار..."
              className="h-9 text-sm bg-card"
            />
          </div>
        </div>

        {/* Tool grid */}
        {!activeTool && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {filtered.map((tool) => (
              <button
                key={tool.id}
                onClick={() => openTool(tool)}
                className="text-start rounded-xl border bg-card p-4 hover:border-primary/50 hover:-translate-y-0.5 transition-all group"
              >
                <div className="flex items-center gap-2.5 mb-1.5">
                  <span className="size-9 rounded-lg bg-primary/15 text-primary flex items-center justify-center group-hover:gorba-grad-bg group-hover:text-white transition-all">
                    <ToolIcon name={tool.icon} className="size-4.5" />
                  </span>
                  <div>
                    <div className="text-sm font-bold">{tool.title}</div>
                    <div className="text-[10px] text-muted-foreground">{tool.titleEn}</div>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">{tool.description}</p>
              </button>
            ))}
          </div>
        )}

        {/* Tool runner */}
        {activeTool && (
          <div className="gorba-anim-in space-y-4">
            <div className="flex items-center gap-3">
              <Button variant="ghost" size="sm" onClick={() => setActiveTool(null)}>
                ← همه ابزارها
              </Button>
              <div>
                <h3 className="font-bold">{activeTool.title}</h3>
                <p className="text-[11px] text-muted-foreground">{activeTool.description}</p>
              </div>
            </div>

            <div className="rounded-2xl border bg-card p-4 space-y-3">
              {activeTool.fields
                .filter((f) => f.id !== "imageUrl")
                .map((field) => (
                  <div key={field.id}>
                    <Label className="text-xs text-muted-foreground mb-1.5 block">
                      {field.label}
                      {field.required && <span className="text-rose-500"> *</span>}
                    </Label>
                    {field.type === "textarea" ? (
                      <Textarea
                        value={values[field.id] ?? ""}
                        onChange={(e) => setValues({ ...values, [field.id]: e.target.value })}
                        placeholder={field.placeholder}
                        className="min-h-[90px]"
                      />
                    ) : field.type === "select" ? (
                      <div className="flex flex-wrap gap-1.5">
                        {field.options?.map((opt) => (
                          <button
                            key={opt.value}
                            onClick={() => setValues({ ...values, [field.id]: opt.value })}
                            className={cn(
                              "text-xs px-2.5 py-1.5 rounded-lg border transition-all",
                              values[field.id] === opt.value
                                ? "bg-primary text-primary-foreground border-transparent"
                                : "border-border hover:border-primary/50"
                            )}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <Input
                        value={values[field.id] ?? ""}
                        onChange={(e) => setValues({ ...values, [field.id]: e.target.value })}
                        placeholder={field.placeholder}
                      />
                    )}
                  </div>
                ))}

              {activeTool.id === "ocr" && (
                <div>
                  <Label className="text-xs text-muted-foreground mb-1.5 block">تصویر متن *</Label>
                  <button
                    onClick={() => fileRef.current?.click()}
                    className="w-full h-24 rounded-xl border-2 border-dashed flex items-center justify-center overflow-hidden bg-secondary/40 hover:border-primary/50 transition-colors"
                  >
                    {ocrPreview ? (
                       
                      <img src={ocrPreview} alt="OCR" className="h-full object-contain" />
                    ) : (
                      <span className="text-xs text-muted-foreground flex items-center gap-1.5">
                        <Upload className="size-4" />
                        عکس متن را آپلود کن
                      </span>
                    )}
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    className="gorba-hidden-input"
                    onChange={(e) => pickOcrImage(e.target.files?.[0])}
                  />
                </div>
              )}

              <div className="flex gap-2">
                <Button
                  onClick={runTool}
                  disabled={busy}
                  className="gorba-grad-bg text-white border-0 gorba-btn-glow gap-2 font-bold"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />}
                  {busy ? "در حال اجرا..." : "اجرا"}
                </Button>
                {busy && (
                  <Button variant="destructive" onClick={() => abortRef.current?.abort()} className="gap-1.5">
                    <Square className="size-4" />
                    توقف
                  </Button>
                )}
                {output && (
                  <>
                    <Button
                      variant="outline"
                      onClick={async () => {
                        await navigator.clipboard.writeText(output);
                        toast.success("کپی شد");
                      }}
                      className="gap-1.5"
                    >
                      <Copy className="size-4" />
                      کپی
                    </Button>
                    <Button variant="outline" onClick={downloadOutput} className="gap-1.5">
                      <Download className="size-4" />
                      ذخیره
                    </Button>
                  </>
                )}
              </div>
            </div>

            {output && (
              <div className="rounded-2xl border bg-card p-4">
                <MarkdownRenderer content={output} />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

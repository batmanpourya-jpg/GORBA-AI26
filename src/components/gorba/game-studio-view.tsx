"use client";

import { useEffect, useRef, useState } from "react";
import {
  Gamepad2,
  Loader2,
  Play,
  Download,
  User,
  BookOpen,
  Map,
  Sparkles,
  Layers,
  Maximize2,
  Wand2,
  RotateCcw,
} from "lucide-react";
import { Button } from "@/components/ui/all";
import { Textarea } from "@/components/ui/all";
import { Input } from "@/components/ui/all";
import { Label } from "@/components/ui/all";
import { Checkbox } from "@/components/ui/all";
import { MarkdownRenderer } from "./markdown";
import { apiGame, consumeSSE } from "@/lib/gorba/api-client";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const GENRES = ["اکشن", "پازل", "دویدن بی‌پایان", "سکوبازی", "مسابقه", "RPG", "ترسناک", "استراتژی"];
const EXTRAS = ["سیستم امتیاز", "مرحله‌بندی", "هوش مصنوعی دشمن", "داستان", "جدول رکوردها", "کنترل لمسی"];

interface TemplateMeta {
  id: string;
  name: string;
  nameEn: string;
  emoji: string;
  description: string;
  controls: string;
  genre: string;
}

function extractHtml(text: string): string | null {
  const match = /```html\s*\n([\s\S]*?)```/i.exec(text);
  if (match?.[1]?.trim()) return match[1].trim();
  // Fallback: raw HTML in the output
  if (/<!DOCTYPE html>/i.test(text)) {
    const start = text.search(/<!DOCTYPE html>/i);
    return text.slice(start).trim();
  }
  return null;
}

type Mode = "game" | "character" | "story" | "level";
type Tab = "ai" | "templates";

export function GameStudioView() {
  const [tab, setTab] = useState<Tab>("ai");
  const [mode, setMode] = useState<Mode>("game");
  const [description, setDescription] = useState("");
  const [genre, setGenre] = useState("اکشن");
  const [extras, setExtras] = useState<string[]>(["سیستم امتیاز", "کنترل لمسی"]);
  const [output, setOutput] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // current playable game (html + title)
  const [gameHtml, setGameHtml] = useState<string | null>(null);
  const [gameTitle, setGameTitle] = useState("بازی گوربا");
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // templates
  const [templates, setTemplates] = useState<TemplateMeta[]>([]);
  const [themeTitle, setThemeTitle] = useState("");
  const [themeHero, setThemeHero] = useState("GORBA");
  const [difficulty, setDifficulty] = useState<"easy" | "normal" | "hard">("normal");
  const [tplBusy, setTplBusy] = useState<string | null>(null);

  // refine
  const [refine, setRefine] = useState("");
  const [refining, setRefining] = useState(false);

  // creative text modes output
  const [creativeOut, setCreativeOut] = useState("");

  useEffect(() => {
    apiGame
      .meta()
      .then((m) => {
        setTemplates(m.templates);
      })
      .catch(() => undefined);
  }, []);

  const loadTemplate = async (id: string) => {
    setTplBusy(id);
    try {
      const res = await apiGame.serve({
        templateId: id,
        theme: {
          title: themeTitle.trim() || undefined,
          heroName: themeHero.trim() || undefined,
          difficulty,
          primary: "#8b5cf6",
          secondary: "#22d3ee",
          background: "#0d0b17",
          text: "#f5f3ff",
        },
      });
      setGameHtml(res.html);
      setGameTitle(res.title);
      setTab("ai");
      toast.success(`«${res.title}» آماده است! دکمه شروع را بزن`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "ساخت بازی ناموفق بود");
    } finally {
      setTplBusy(null);
    }
  };

  const run = async (m: Mode) => {
    setMode(m);
    if (!description.trim()) {
      toast.error("توضیح را بنویس");
      return;
    }
    setBusy(true);
    setStatusNote("");
    setOutput("");
    setGameHtml(null);
    setCreativeOut("");
    const controller = new AbortController();
    abortRef.current = controller;
    let full = "";
    try {
      await consumeSSE(
        "/api/game",
        { mode: m, description, genre, extras },
        (ev) => {
          if (ev.type === "delta") {
            full += ev.text as string;
            setOutput(full);
            setStatusNote("");
          } else if (ev.type === "notice") {
            setStatusNote((ev.text as string) ?? "");
          } else if (ev.type === "error") {
            toast.error((ev.error as string) ?? "خطا در ساخت");
          }
        },
        controller.signal,
        { connectTimeoutMs: 90_000, stallMs: 90_000 }
      );
      const html = extractHtml(full);
      if (m === "game" && html) {
        setGameHtml(html);
        setGameTitle(description.slice(0, 40) || "بازی گوربا");
        toast.success("بازی ساخته شد!");
      } else if (m !== "game") {
        setCreativeOut(full);
      } else {
        toast.error("کد قابل اجرایی در خروجی نبود؛ دوباره تلاش کن");
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        toast.error(e instanceof Error ? e.message : "خطا در ساخت بازی");
      }
    } finally {
      setBusy(false);
    }
  };

  const runRefine = async () => {
    if (!gameHtml || !refine.trim()) return;
    setRefining(true);
    let full = "";
    try {
      await consumeSSE(
        "/api/game",
        { mode: "refine", description: refine, code: gameHtml },
        (ev) => {
          if (ev.type === "delta") {
            full += ev.text as string;
          } else if (ev.type === "error") {
            toast.error((ev.error as string) ?? "خطا در بهبود بازی");
          }
        },
        undefined,
        { connectTimeoutMs: 90_000, stallMs: 120_000 }
      );
      const html = extractHtml(full);
      if (html) {
        setGameHtml(html);
        setRefine("");
        toast.success("بازی به‌روز شد!");
      } else {
        toast.error("خروجی قابل اجرا نبود؛ دوباره تلاش کن");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "خطا در بهبود بازی");
    } finally {
      setRefining(false);
    }
  };

  const downloadGame = () => {
    if (!gameHtml) return;
    const blob = new Blob([gameHtml], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${gameTitle.replace(/[\\/:*?"<>|]/g, "-").trim() || "gorba-game"}.html`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("فایل بازی ذخیره شد");
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto px-4 py-6">
        <div className="flex items-center gap-3 mb-5">
          <div className="size-12 rounded-2xl gorba-grad-bg flex items-center justify-center gorba-btn-glow">
            <Gamepad2 className="size-6 text-white" />
          </div>
          <div>
            <h2 className="text-xl font-black gorba-grad-text">GORBA GAME STUDIO</h2>
            <p className="text-xs text-muted-foreground">
              بازی‌های آماده فوری + ساخت بازی با هوش مصنوعی + بهبود مرحله‌به‌مرحله
            </p>
          </div>
        </div>

        {/* Tabs */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-secondary/60 mb-5">
          {(
            [
              ["ai", "🎮 ساخت و بازی"],
              ["templates", "⚡ بازی‌های آماده"],
            ] as [Tab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={cn(
                "text-[13px] font-bold py-2 rounded-lg transition-all",
                tab === id ? "gorba-grad-bg text-white shadow" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {/* ── AI tab ── */}
        {tab === "ai" && (
          <div className="space-y-4">
            {!gameHtml && (
              <div className="rounded-2xl border bg-card p-4 space-y-4">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ["game", "🎮 ساخت بازی"],
                      ["character", "👤 شخصیت"],
                      ["story", "📖 داستان"],
                      ["level", "🗺 مرحله"],
                    ] as [Mode, string][]
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      onClick={() => setMode(m)}
                      className={cn(
                        "text-xs px-3 py-1.5 rounded-full border transition-all",
                        mode === m ? "gorba-grad-bg text-white border-transparent" : "border-border hover:border-primary/50"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <Textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={
                    mode === "game"
                      ? "بازی موردنظرت را توصیف کن... مثلاً: بازی نبرد فضایی با سفینه پارسی، دشمن‌های نئون، امتیاز و جانی‌ها"
                      : mode === "character"
                        ? "شخصیت موردنظرت را توصیف کن..."
                        : mode === "story"
                          ? "دنیای بازی‌ات را توصیف کن..."
                          : "مرحله‌ای که می‌خواهی طراحی شود را توصیف کن..."
                  }
                  className="min-h-[80px] text-[15px]"
                />

                {mode === "game" && (
                  <>
                    <div>
                      <Label className="text-xs text-muted-foreground">ژانر</Label>
                      <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {GENRES.map((g) => (
                          <button
                            key={g}
                            onClick={() => setGenre(g)}
                            className={cn(
                              "text-xs px-2.5 py-1.5 rounded-full border transition-all",
                              genre === g ? "bg-primary text-primary-foreground border-transparent" : "border-border hover:border-primary/50"
                            )}
                          >
                            {g}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">امکانات</Label>
                      <div className="flex flex-wrap gap-2 mt-1.5">
                        {EXTRAS.map((x) => (
                          <label key={x} className="flex items-center gap-1.5 text-xs cursor-pointer">
                            <Checkbox
                              checked={extras.includes(x)}
                              onCheckedChange={(v) =>
                                setExtras(v ? [...extras, x] : extras.filter((e) => e !== x))
                              }
                            />
                            {x}
                          </label>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                <Button
                  onClick={() => run(mode)}
                  disabled={busy}
                  className="gorba-grad-bg text-white border-0 gorba-btn-glow gap-2 font-bold"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                  {busy ? "در حال ساخت... (حدود یک دقیقه)" : "بسازش!"}
                </Button>
              </div>
            )}

            {busy && statusNote && (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-[13px] font-bold text-amber-500 flex items-center gap-2">
                <Loader2 className="size-4 animate-spin shrink-0" />
                {statusNote}
              </div>
            )}

            {busy && output && !gameHtml && (
              <div className="rounded-2xl border bg-card p-4">
                <MarkdownRenderer content={output.slice(-1200)} />
              </div>
            )}

            {gameHtml && (
              <div className="rounded-2xl border bg-card p-3 gorba-anim-in">
                <div className="flex items-center gap-2 mb-2 flex-wrap">
                  <span className="text-sm font-bold flex-1 truncate">{gameTitle}</span>
                  <Button size="sm" variant="outline" onClick={downloadGame} className="gap-1.5">
                    <Download className="size-3.5" /> دانلود HTML
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (iframeRef.current) iframeRef.current.srcdoc = gameHtml;
                    }}
                    className="gap-1.5"
                    title="ری‌استارت بازی"
                  >
                    <RotateCcw className="size-3.5" />
                  </Button>
                </div>
                <div className="rounded-xl overflow-hidden border bg-black relative">
                  <iframe
                    ref={iframeRef}
                    srcDoc={gameHtml}
                    sandbox="allow-scripts allow-same-origin"
                    className="w-full h-[520px] bg-black"
                    title={gameTitle}
                  />
                </div>
                <div className="mt-3 flex gap-1.5">
                  <Input
                    value={refine}
                    onChange={(e) => setRefine(e.target.value)}
                    placeholder="چه چیزی را بهبود بدهم؟ مثلاً: سختی را کمتر کن، صدای پرش اضافه کن، دوگانه کن..."
                    className="h-10"
                    onKeyDown={(e) => e.key === "Enter" && runRefine()}
                  />
                  <Button onClick={runRefine} disabled={refining} className="gorba-grad-bg text-white border-0 gap-1.5 shrink-0">
                    {refining ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />}
                    بهبود بده
                  </Button>
                </div>
              </div>
            )}

            {creativeOut && (
              <div className="rounded-2xl border bg-card p-4 gorba-anim-in">
                <MarkdownRenderer content={creativeOut} />
              </div>
            )}
          </div>
        )}

        {/* ── Templates tab ── */}
        {tab === "templates" && (
          <div className="space-y-4">
            <div className="rounded-2xl border bg-card p-4 space-y-3">
              <Label className="text-xs text-muted-foreground">سفارشی‌سازی تم (روی همه بازی‌ها اعمال می‌شود)</Label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Input value={themeTitle} onChange={(e) => setThemeTitle(e.target.value)} placeholder="عنوان بازی (اختیاری)" />
                <Input value={themeHero} onChange={(e) => setThemeHero(e.target.value)} placeholder="نام قهرمان" />
                <div className="flex gap-1.5">
                  {(
                    [
                      ["easy", "آسان"],
                      ["normal", "معمولی"],
                      ["hard", "سخت"],
                    ] as ["easy" | "normal" | "hard", string][]
                  ).map(([d, l]) => (
                    <button
                      key={d}
                      onClick={() => setDifficulty(d)}
                      className={cn(
                        "flex-1 text-xs px-2 py-2 rounded-lg border transition-all",
                        difficulty === d ? "bg-primary text-primary-foreground border-transparent" : "border-border"
                      )}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {templates.map((t) => (
                <div key={t.id} className="rounded-2xl border bg-card p-4 flex flex-col gap-2 gorba-anim-in">
                  <div className="flex items-center gap-2">
                    <span className="text-2xl">{t.emoji}</span>
                    <div className="min-w-0">
                      <div className="text-[14px] font-bold truncate">{t.name}</div>
                      <div className="text-[10px] text-muted-foreground">{t.genre} · {t.nameEn}</div>
                    </div>
                  </div>
                  <p className="text-[12px] text-muted-foreground leading-relaxed flex-1">{t.description}</p>
                  <p className="text-[10px] text-muted-foreground/70">{t.controls}</p>
                  <Button
                    onClick={() => loadTemplate(t.id)}
                    disabled={tplBusy === t.id}
                    size="sm"
                    className="gorba-grad-bg text-white border-0 gap-1.5 w-full"
                  >
                    {tplBusy === t.id ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
                    بزن بریم!
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}


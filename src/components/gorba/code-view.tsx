"use client";

import { useRef, useState } from "react";
import { Code2, Play, Loader2, Eye, History, Trash2, Download } from "lucide-react";
import { Button } from "@/components/ui/all";
import { Textarea } from "@/components/ui/all";
import { Label } from "@/components/ui/all";
import { MarkdownRenderer } from "./markdown";
import { useGORBA } from "@/lib/gorba/store";
import { consumeSSE } from "@/lib/gorba/api-client";
import { CODE_LANGUAGES, CODE_TASKS } from "@/lib/gorba/code-tasks";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

interface CodeHistoryItem {
  id: string;
  task: string;
  language: string;
  input: string;
  output: string;
  ts: number;
}

function extractHtml(output: string): string | null {
  const match = /```html\s*\n([\s\S]*?)```/.exec(output);
  return match?.[1]?.trim() ?? null;
}

export function CodeView() {
  const { settings } = useGORBA();
  const [task, setTask] = useState("generate");
  const [language, setLanguage] = useState(settings.codeDefaultLanguage);
  const [requirement, setRequirement] = useState("");
  const [code, setCode] = useState("");
  const [output, setOutput] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [history, setHistory] = useState<CodeHistoryItem[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const activeTask = CODE_TASKS.find((t) => t.id === task)!;

  const run = async () => {
    if (activeTask.needsCode && !code.trim()) {
      toast.error("کد را وارد کن");
      return;
    }
    if (!activeTask.needsCode && !requirement.trim()) {
      toast.error("نیازت را توضیح بده");
      return;
    }
    setBusy(true);
    setOutput("");
    setPreview(false);
    const controller = new AbortController();
    abortRef.current = controller;
    let full = "";
    try {
      await consumeSSE(
        "/api/code",
        { task, language, requirement, code },
        (ev) => {
          if (ev.type === "delta") {
            full += ev.text as string;
            setOutput(full);
          } else if (ev.type === "error") {
            toast.error((ev.error as string) ?? "خطا");
          }
        },
        controller.signal,
        { connectTimeoutMs: 90_000, stallMs: 90_000 }
      );
      if (full.trim()) {
        const item: CodeHistoryItem = {
          id: `code-${Date.now()}`,
          task,
          language,
          input: activeTask.needsCode ? code : requirement,
          output: full,
          ts: Date.now(),
        };
        setHistory((prev) => [item, ...prev].slice(0, 20));
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        toast.error(e instanceof Error ? e.message : "خطا در ارتباط");
      }
    } finally {
      setBusy(false);
    }
  };

  const loadHistory = (item: CodeHistoryItem) => {
    setTask(item.task);
    setLanguage(item.language);
    if (CODE_TASKS.find((t) => t.id === item.task)?.needsCode) {
      setCode(item.input);
    } else {
      setRequirement(item.input);
    }
    setOutput(item.output);
  };

  const downloadOutput = () => {
    const html = extractHtml(output);
    const ext = html ? "html" : language.toLowerCase().replace(/typescript/, "ts").replace(/javascript/, "js");
    const content = html ?? output;
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gorba-code-${Date.now()}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const htmlPreview = extractHtml(output);

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto px-4 py-6">
        <div className="flex items-center gap-3 mb-5">
          <div className="size-12 rounded-2xl gorba-grad-bg flex items-center justify-center gorba-btn-glow">
            <Code2 className="size-6 text-white" />
          </div>
          <div>
            <h2 className="text-xl font-black gorba-grad-text">GORBA CODE</h2>
            <p className="text-xs text-muted-foreground">
              تولید، دیباگ، بازسازی، تست، مستندسازی و امنیت کد در زبان‌های مختلف
            </p>
          </div>
        </div>

        {/* Task selector */}
        <div className="flex flex-wrap gap-1.5 mb-4">
          {CODE_TASKS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTask(t.id)}
              className={cn(
                "text-xs px-3 py-1.5 rounded-full border transition-all",
                task === t.id
                  ? "gorba-grad-bg text-white border-transparent gorba-btn-glow"
                  : "border-border bg-card hover:border-primary/50"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Inputs */}
        <div className="rounded-2xl border bg-card p-4 space-y-3 mb-4">
          <div>
            <Label className="text-xs text-muted-foreground mb-1.5 block">زبان</Label>
            <div className="flex flex-wrap gap-1.5">
              {CODE_LANGUAGES.map((l) => (
                <button
                  key={l}
                  onClick={() => setLanguage(l)}
                  className={cn(
                    "text-xs px-2.5 py-1 rounded-lg border transition-all",
                    language === l ? "bg-primary text-primary-foreground border-transparent" : "border-border"
                  )}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>

          {activeTask.needsCode ? (
            <div>
              <Label className="text-xs text-muted-foreground mb-1.5 block">
                کد ورودی {task === "convert" && "(در بخش نیاز، زبان مقصد را بنویس)"}
              </Label>
              <Textarea
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="کد را اینجا بچسبان..."
                className="min-h-[160px] font-mono text-[13px] text-left"
                dir="ltr"
              />
            </div>
          ) : (
            <div>
              <Label className="text-xs text-muted-foreground mb-1.5 block">
                {task === "convert" ? "زبان مقصد و توضیح" : "نیاز یا شرح پروژه"}
              </Label>
              <Textarea
                value={requirement}
                onChange={(e) => setRequirement(e.target.value)}
                placeholder={
                  task === "convert"
                    ? "مثلاً: این کد را به Rust تبدیل کن"
                    : task === "architecture"
                      ? "مثلاً: معماری یک فروشگاه‌ساز با ۱۰هزار کاربر همزمان"
                      : "مثلاً: یک API بقچه‌فروشی با احراز هویت JWT بنویس"
                }
                className="min-h-[90px]"
              />
            </div>
          )}

          <div className="flex gap-2">
            <Button
              onClick={run}
              disabled={busy}
              className="gorba-grad-bg text-white border-0 gorba-btn-glow gap-2 font-bold"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
              {busy ? "در حال اجرا..." : "اجرا"}
            </Button>
            {busy && (
              <Button variant="destructive" onClick={() => abortRef.current?.abort()}>
                توقف
              </Button>
            )}
            {output && (
              <>
                {htmlPreview && (
                  <Button variant="outline" onClick={() => setPreview(!preview)} className="gap-1.5">
                    <Eye className="size-4" />
                    {preview ? "بستن پیش‌نمایش" : "پیش‌نمایش HTML"}
                  </Button>
                )}
                <Button variant="outline" onClick={downloadOutput} className="gap-1.5">
                  <Download className="size-4" />
                  دانلود
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Preview */}
        {preview && htmlPreview && (
          <div className="rounded-2xl border overflow-hidden mb-4">
            <div className="bg-secondary px-3 py-2 text-xs font-bold">پیش‌نمایش زنده</div>
            <iframe
              srcDoc={htmlPreview}
              sandbox="allow-scripts allow-modals"
              className="w-full h-[420px] bg-white"
              title="پیش‌نمایش کد"
            />
          </div>
        )}

        {/* Output */}
        {output && (
          <div className="rounded-2xl border bg-card p-4 mb-4">
            <MarkdownRenderer content={output} />
          </div>
        )}

        {/* History */}
        {history.length > 0 && (
          <section>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-bold flex items-center gap-1.5">
                <History className="size-4 text-muted-foreground" />
                تاریخچه این نشست
              </h3>
              <Button variant="ghost" size="sm" onClick={() => setHistory([])} className="text-destructive gap-1">
                <Trash2 className="size-3.5" />
                پاک‌سازی
              </Button>
            </div>
            <div className="flex flex-col gap-2">
              {history.map((h) => (
                <button
                  key={h.id}
                  onClick={() => loadHistory(h)}
                  className="text-start rounded-xl border bg-card px-3 py-2.5 hover:border-primary/50 transition-colors"
                >
                  <div className="text-xs font-bold">
                    {CODE_TASKS.find((t) => t.id === h.task)?.label} — {h.language}
                  </div>
                  <div className="text-[11px] text-muted-foreground truncate">{h.input.slice(0, 100)}</div>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

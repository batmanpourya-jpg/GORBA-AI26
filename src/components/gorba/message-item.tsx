"use client";

import { useState } from "react";
import { ThumbsUp, ThumbsDown, Copy, RefreshCw, ArrowRightLeft, Volume2, FileDown } from "lucide-react";
import { MarkdownRenderer } from "./markdown";
import { ChatMessageDTO, WebSource } from "@/lib/gorba/types";
import { speakReply, stopSpeaking } from "@/lib/gorba/av";
import { personalityList } from "@/lib/gorba/personalities";
import { api } from "@/lib/gorba/api-client";
import { notify } from "@/lib/gorba/feedback";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/all";

interface Props {
  message: ChatMessageDTO;
  isLast: boolean;
  onRegenerate: () => void;
  onContinue: () => void;
  onEditUser: (content: string) => void;
  streaming: boolean;
}

function SourcesRow({ sources }: { sources: WebSource[] }) {
  return (
    <div className="mt-2 pt-2 border-t border-dashed border-border/70">
      <div className="text-[11px] font-bold text-muted-foreground mb-1.5">منابع وب:</div>
      <div className="flex flex-wrap gap-1.5">
        {sources.map((s, i) => (
          <a
            key={s.url}
            href={s.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] px-2 py-1 rounded-full bg-primary/10 hover:bg-primary/20 text-primary transition-colors max-w-[240px] truncate"
            title={s.name}
          >
            [{i + 1}] {s.host_name || s.name}
          </a>
        ))}
      </div>
    </div>
  );
}

export function MessageItem({ message, isLast, onRegenerate, onContinue, onEditUser, streaming }: Props) {
  const [rating, setRating] = useState<number | null>(message.rating ?? null);
  const [speaking, setSpeaking] = useState(false);
  const isUser = message.role === "user";
  const personality = personalityList.find((p) => p.id === message.personality) ?? personalityList[0];

  const speak = async () => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    try {
      // markdown-stripped, stop-safe playback via the shared voice player
      await speakReply(message.content);
    } catch {
      toast.error("پخش صدا ناموفق بود");
    } finally {
      setSpeaking(false);
    }
  };

  const download = () => {
    const blob = new Blob([message.content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gorba-answer-${Date.now()}.md`;
    a.click();
    URL.revokeObjectURL(url);
    notify.success("فایل پاسخ ذخیره شد");
  };

  const rate = async (value: number) => {
    const next = rating === value ? 0 : value;
    setRating(next);
    try {
      await api.rateMessage(message.id, next);
    } catch {
      /* offline rating, keep UI state */
    }
    notify.success(next === 1 ? "بازخورد ثبت شد: عالی بود" : next === -1 ? "بازخورد ثبت شد" : "بازخورد حذف شد");
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      notify.success("کپی شد");
    } catch {
      notify.error("کپی ناموفق بود");
    }
  };

  if (isUser) {
    return (
      <div className="gorba-anim-in flex flex-col items-end gap-1">
        <div className="max-w-[85%] md:max-w-[70%] rounded-2xl rounded-se-sm gorba-grad-bg text-white px-4 py-3 shadow-lg">
          <div className="whitespace-pre-wrap text-[15px] leading-relaxed break-words">
            {message.content}
          </div>
          {message.attachments && message.attachments.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {message.attachments.map((a) => (
                <span
                  key={a.id}
                  className="text-[11px] bg-white/20 rounded-md px-2 py-0.5 flex items-center gap-1"
                >
                  {a.kind === "image" ? "🖼" : "📄"} {a.name}
                </span>
              ))}
            </div>
          )}
        </div>
        {!streaming && (
          <button
            onClick={() => onEditUser(message.content)}
            className="text-[11px] text-muted-foreground hover:text-foreground opacity-60 hover:opacity-100 transition-all"
          >
            ویرایش
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="gorba-anim-in flex gap-2.5 max-w-full">
      <div className="shrink-0 size-9 rounded-xl gorba-grad-bg flex items-center justify-center text-base mt-0.5 gorba-btn-glow">
        {personality.emoji}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <span className="text-[13px] font-bold">
            {personality.name}
            <span className="text-muted-foreground font-normal text-[11px] ms-1">
              ({personality.nameEn})
            </span>
          </span>
        </div>

        <div className="rounded-2xl rounded-ss-sm bg-card border px-4 py-3 shadow-sm">
          {message.content ? (
            <MarkdownRenderer content={message.content} />
          ) : (
            <div className="flex items-center gap-1 py-2">
              <span className="gorba-typing-dot size-2 rounded-full bg-primary inline-block" />
              <span
                className="gorba-typing-dot size-2 rounded-full bg-primary inline-block"
                style={{ animationDelay: "0.15s" }}
              />
              <span
                className="gorba-typing-dot size-2 rounded-full bg-primary inline-block"
                style={{ animationDelay: "0.3s" }}
              />
            </div>
          )}

          {message.webSources && message.webSources.length > 0 && (
            <SourcesRow sources={message.webSources} />
          )}
        </div>

        {!message.streaming && message.content && (
          <div className="flex items-center gap-0.5 mt-1.5 flex-wrap">
            <Button variant="ghost" size="icon" className="size-7" onClick={copy} aria-label="کپی">
              <Copy className="size-3.5" />
            </Button>
            {isLast && (
              <>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  onClick={onRegenerate}
                  aria-label="بازسازی پاسخ"
                  disabled={streaming}
                >
                  <RefreshCw className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  onClick={onContinue}
                  aria-label="ادامه پاسخ"
                  disabled={streaming}
                >
                  <ArrowRightLeft className="size-3.5" />
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              size="icon"
              className={cn("size-7", speaking && "text-primary animate-pulse")}
              onClick={speak}
              aria-label="خواندن با صدا"
            >
              <Volume2 className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon" className="size-7" onClick={download} aria-label="ذخیره فایل">
              <FileDown className="size-3.5" />
            </Button>
            <span className="w-px h-4 bg-border mx-1" />
            <Button
              variant="ghost"
              size="icon"
              className={cn("size-7", rating === 1 && "text-emerald-500")}
              onClick={() => rate(1)}
              aria-label="پاسخ خوب بود"
            >
              <ThumbsUp className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className={cn("size-7", rating === -1 && "text-rose-500")}
              onClick={() => rate(-1)}
              aria-label="پاسخ ضعیف بود"
            >
              <ThumbsDown className="size-3.5" />
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

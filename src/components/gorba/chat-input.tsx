"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Send, Paperclip, Globe, Square, Mic, X, ImageIcon, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/all";
import { useGORBA } from "@/lib/gorba/store";
import { api } from "@/lib/gorba/api-client";
import { ChatAttachment } from "@/lib/gorba/types";
import { uiLabels } from "@/lib/gorba/localize";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const MAX_IMAGE = 25 * 1024 * 1024; // heavy images are downscaled server-side
const MAX_FILE = 15 * 1024 * 1024;

/** formats the browser can decode itself — anything else goes through the server */
const CLIENT_DECODABLE = /^image\/(jpeg|jpg|png|webp|gif|bmp)$/i;

async function compressImage(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  if (file.size < 1.2 * 1024 * 1024) return dataUrl;
  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 1400 / Math.max(img.width, img.height));
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return resolve(dataUrl);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

interface Props {
  attachments: ChatAttachment[];
  setAttachments: (a: ChatAttachment[]) => void;
  useWebSearch: boolean;
  setUseWebSearch: (v: boolean) => void;
  onSend: (text: string) => void;
  onStop: () => void;
  streaming: boolean;
  injected?: { text: string; ts: number } | null;
}

export function ChatInput({ attachments, setAttachments, useWebSearch, setUseWebSearch, onSend, onStop, streaming, injected }: Props) {
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [hasText, setHasText] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const lastAppliedInjected = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const textMirror = useRef("");
  const { settings } = useGORBA();
  const t = uiLabels(settings.uiLang);

  const grow = (el: HTMLTextAreaElement) => {
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 200) + "px";
  };

  // Apply externally injected text (edit user message)
  useEffect(() => {
    const incoming = injected?.text ? injected : null;
    if (!incoming || incoming.ts === lastAppliedInjected.current) return;
    const { ts, text } = incoming;
    const id = requestAnimationFrame(() => {
      lastAppliedInjected.current = ts;
      setInputValue(text);
      textMirror.current = text;
      setHasText(true);
      const el = textareaRef.current;
      if (el) {
        el.focus();
        grow(el);
      }
    });
    return () => cancelAnimationFrame(id);
  }, [injected]);

  const handleFiles = useCallback(
    async (files: FileList | null) => {
      if (!files?.length) return;
      setUploading(true);
      const next: ChatAttachment[] = [];
      for (const file of Array.from(files).slice(0, 5)) {
        const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        try {
          if (file.type.startsWith("image/")) {
            if (file.size > MAX_IMAGE) {
              toast.error(`«${file.name}» بزرگ‌تر از ۲۵ مگابایت است`);
              continue;
            }
            let dataUrl: string;
            if (file.size <= 1.2 * 1024 * 1024 || (CLIENT_DECODABLE.test(file.type) && file.size <= 4 * 1024 * 1024)) {
              // small / browser-decodable → compress locally (fast, works offline-ish)
              dataUrl = await compressImage(file);
            } else {
              // huge photo or iPhone HEIC → server normalizes with sharp
              const parsed = await api.analyzeFile(file);
              if (parsed.kind !== "image" || !parsed.dataUrl) {
                throw new Error(parsed.note ?? "این فرمت عکس پشتیبانی نمی‌شود");
              }
              dataUrl = parsed.dataUrl;
              if (parsed.note) toast.info(parsed.note);
            }
            next.push({ id, name: file.name, mime: file.type, size: file.size, kind: "image", dataUrl });
          } else {
            if (file.size > MAX_FILE) {
              toast.error(`«${file.name}» بزرگ‌تر از ۱۵ مگابایت است`);
              continue;
            }
            const parsed = await api.analyzeFile(file);
            next.push({
              id,
              name: file.name,
              mime: file.type || "application/octet-stream",
              size: file.size,
              kind: parsed.kind === "image" ? "image" : parsed.extractedText ? "text" : "binary",
              extractedText: parsed.extractedText ?? undefined,
              dataUrl: parsed.dataUrl,
              truncated: parsed.truncated,
            });
            if (parsed.note) toast(parsed.note);
          }
        } catch (e) {
          toast.error(e instanceof Error ? e.message : `پردازش «${file.name}» ناموفق بود`);
        }
      }
      setAttachments([...attachments, ...next]);
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
    [attachments, setAttachments]
  );

  const toggleRecording = async () => {
    if (recording) {
      recorderRef.current?.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = async () => {
        setRecording(false);
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: "audio/webm" });
        const base64 = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve((reader.result as string).split(",")[1]);
          reader.readAsDataURL(blob);
        });
        toast("در حال تبدیل گفتار به متن...");
        try {
          const res = await fetch("/api/asr", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ audioBase64: base64 }),
          });
          const data = await res.json();
          if (data.text) {
            setInputValue((v) => {
              const next = (v ? v + " " : "") + data.text;
              textMirror.current = next;
              setHasText(next.trim().length > 0);
              return next;
            });
            toast.success("متن گفتار اضافه شد");
          } else {
            toast.error(data.error ?? "متنی شناسایی نشد");
          }
        } catch {
          toast.error("تبدیل گفتار ناموفق بود");
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      toast.error("دسترسی به میکروفون داده نشد");
    }
  };

  const submit = () => {
    const text = textMirror.current.trim();
    if (!text && attachments.length === 0) return;
    onSend(text);
    textMirror.current = "";
    setHasText(false);
    setInputValue("");
    const el = textareaRef.current;
    if (el) {
      el.style.height = "auto";
    }
  };

  return (
    <div className="shrink-0 px-3 lg:px-6 pb-3 lg:pb-5 pt-2">
      <div
        className={cn(
          "mx-auto",
          settings.layoutMode === "compact" ? "max-w-2xl" : settings.layoutMode === "wide" ? "max-w-4xl" : "max-w-3xl"
        )}
      >
        {/* Attachment chips */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-2">
            {attachments.map((a) => (
              <span
                key={a.id}
                className="text-xs flex items-center gap-1.5 bg-secondary rounded-lg px-2.5 py-1.5 border"
              >
                {a.kind === "image" ? (
                  a.dataUrl ? (
                     
                    <img src={a.dataUrl} alt={a.name} className="size-5 rounded object-cover" />
                  ) : (
                    <ImageIcon className="size-4" />
                  )
                ) : (
                  <Paperclip className="size-3.5" />
                )}
                <span className="max-w-[140px] truncate">{a.name}</span>
                <button
                  onClick={() => setAttachments(attachments.filter((x) => x.id !== a.id))}
                  className="opacity-60 hover:opacity-100"
                  aria-label="حذف پیوست"
                >
                  <X className="size-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Input box */}
        <div className="rounded-2xl border bg-card shadow-lg overflow-hidden focus-within:border-primary/60 transition-colors">
          <textarea
            ref={textareaRef}
            value={inputValue}
            onChange={(e) => {
              textMirror.current = e.target.value;
              setInputValue(e.target.value);
              setHasText(e.target.value.trim().length > 0);
              grow(e.target);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (!streaming) submit();
              }
            }}
            rows={1}
            placeholder={t.chatPlaceholder}
            className="w-full bg-transparent px-4 pt-3.5 pb-2 outline-none resize-none text-[15px] leading-relaxed min-h-[46px]"
            aria-label="متن پیام"
          />

          <div className="flex items-center gap-1 px-2.5 pb-2.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="gorba-hidden-input"
              accept="image/*,.pdf,.doc,.docx,.xlsx,.xls,.csv,.txt,.md,.json,.py,.js,.ts,.tsx,.html,.css"
              onChange={(e) => handleFiles(e.target.files)}
            />
            <Button
              variant="ghost"
              size="icon"
              className="size-9"
              onClick={() => fileInputRef.current?.click()}
              aria-label="پیوست فایل"
              disabled={uploading}
            >
              {uploading ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-[18px]" />}
            </Button>

            <Button
              variant={useWebSearch ? "secondary" : "ghost"}
              size="sm"
              className={cn(
                "h-9 text-xs gap-1.5 rounded-lg",
                useWebSearch && "bg-primary/20 text-primary hover:bg-primary/30"
              )}
              onClick={() => setUseWebSearch(!useWebSearch)}
              aria-pressed={useWebSearch}
            >
              <Globe className="size-4" />
              {t.webSearch}
            </Button>

            <Button
              variant="ghost"
              size="icon"
              className={cn("size-9", recording && "text-rose-500 animate-pulse")}
              onClick={toggleRecording}
              aria-label="ورودی صوتی"
            >
              <Mic className="size-[18px]" />
            </Button>

            <div className="flex-1" />

            {streaming ? (
              <Button
                size="sm"
                variant="destructive"
                className="h-9 rounded-lg gap-1.5"
                onClick={onStop}
              >
                <Square className="size-4 fill-current" />
                {t.stop}
              </Button>
            ) : (
              <Button
                size="icon"
                className={cn(
                  "size-10 rounded-xl gorba-grad-bg text-white border-0 gorba-btn-glow",
                  (!hasText && attachments.length === 0) && "opacity-50"
                )}
                onClick={submit}
                aria-label="ارسال"
                disabled={!hasText && attachments.length === 0}
              >
                <Send className="size-5 -scale-x-100" />
              </Button>
            )}
          </div>
        </div>

        <p className="text-center text-[10px] text-muted-foreground mt-2">
          {t.disclaimer}
          {settings.privacyMode && " · حالت حریم خصوصی فعال است"}
        </p>
      </div>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ImageIcon, Video, Code2, Gamepad2, Sparkles, Inbox } from "lucide-react";
import { useGORBA } from "@/lib/gorba/store";
import {
  api,
  consumeSSE,
  fetchRetry,
  getNetState,
  SSEConnectionError,
  SSEStallError,
} from "@/lib/gorba/api-client";
import { personalityList, getPersonality } from "@/lib/gorba/personalities";
import { uiLabels } from "@/lib/gorba/localize";
import { ChatAttachment, ChatMessageDTO, PersonalityId, WebSource } from "@/lib/gorba/types";
import { todayInfo } from "@/lib/gorba/localize";
import { GorbaLogo } from "./logo";
import { MessageItem } from "./message-item";
import { ChatInput } from "./chat-input";
import { toast } from "sonner";
import { Radio } from "lucide-react";
import { VoiceMode } from "@/components/gorba/voice-mode";
import { speakReply, stopSpeaking } from "@/lib/gorba/av";
import { blip } from "@/lib/gorba/feedback";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/all";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const OUTBOX_KEY = "gorba-outbox";

function readOutbox(): string[] {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
}

function writeOutbox(items: string[]) {
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(items.slice(0, 20)));
  } catch { /* quota */ }
}

/** عرض ستون گفتگو بر اساس «حالت نمایش صفحه» — میانه پیش‌فرض است */
function layoutWidthClass(mode?: string): string {
  if (mode === "compact") return "max-w-2xl";
  if (mode === "wide") return "max-w-4xl";
  return "max-w-3xl";
}

export function ChatView() {
  const {
    conversations,
    setConversations,
    activeConversationId,
    setActiveConversation,
    messages,
    setMessages,
    moveMessages,
    appendMessage,
    updateMessage,
    removeMessage,
    streaming,
    setStreaming,
    activePersonality,
    activeLanguageStyle,
    setLanguageStyle,
    settings,
    setView,
  } = useGORBA();

  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [useWebSearch, setUseWebSearch] = useState(false);
  const [injected, setInjected] = useState<{ text: string; ts: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const handleSendRef = useRef<(text: string) => Promise<void>>(async () => undefined);
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [outboxCount, setOutboxCount] = useState(0);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const flushingRef = useRef(false);
  const widthClass = layoutWidthClass(settings.layoutMode);

  useEffect(() => {
    setMounted(true);
  }, []);

  // ── offline outbox: queue messages while offline, auto-send on reconnect ──
  const flushOutbox = useCallback(async () => {
    if (flushingRef.current) return;
    flushingRef.current = true;
    try {
      const queue = readOutbox();
      if (!queue.length) return;
      writeOutbox([]);
      setOutboxCount(0);
      toast.info(`${queue.length} پیام در صف بود — در حال ارسال…`);
      for (const text of queue) {
        if (getNetState() === "offline") {
          // went offline again mid-flush → put the rest back
          writeOutbox([text, ...readOutbox()]);
          setOutboxCount(readOutbox().length);
          return;
        }
        await handleSendRef.current(text);
      }
    } finally {
      flushingRef.current = false;
    }
  }, []);

  useEffect(() => {
    const onOnline = () => void flushOutbox();
    window.addEventListener("online", onOnline);
    // flush anything queued from a previous session once we can
    const timer = setTimeout(() => {
      const n = readOutbox().length;
      setOutboxCount(n);
      if (n > 0 && navigator.onLine) void flushOutbox();
    }, 2500);
    return () => {
      window.removeEventListener("online", onOnline);
      clearTimeout(timer);
    };
  }, [flushOutbox]);

  const convId = activeConversationId;
  const msgs = convId ? messages[convId] ?? [] : [];
  const personality = getPersonality(activePersonality);

  // Scroll handling — at-bottom detection on the live container
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
      setShowScrollBtn(!atBottomRef.current);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [msgs.length > 0]);

  // ── mobile keyboard fix: when the on-screen keyboard opens/closes, the
  // visual viewport resizes WITHOUT changing the inner content height, so
  // the ResizeObserver below never fires and the view stays stuck. Pin the
  // view to the bottom on every visual-viewport resize while at bottom.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onVV = () => {
      if (atBottomRef.current && scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    };
    vv.addEventListener("resize", onVV);
    vv.addEventListener("scroll", onVV);
    return () => {
      vv.removeEventListener("resize", onVV);
      vv.removeEventListener("scroll", onVV);
    };
  }, []);

  // ── rock-solid follow-scroll (the user's repeated complaint): content
  // height can grow for MANY reasons the msgs-dependency never sees —
  // stream deltas batched into one state update, images/markdown finishing
  // layout, fonts, keyboard resize. A ResizeObserver on the inner container
  // pins the view to the bottom for every one of them while the user is
  // "at bottom", and scrolling up simply unpins it.
  const innerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    const inner = innerRef.current;
    if (!el || !inner) return;
    const ro = new ResizeObserver(() => {
      if (atBottomRef.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, [msgs.length > 0]);

  // switching conversation → always jump to the bottom
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      atBottomRef.current = true;
      setShowScrollBtn(false);
    }
  }, [convId]);

  // new/changed messages → follow (keeps behavior when ResizeObserver is unavailable)
  useEffect(() => {
    if (atBottomRef.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [msgs, convId]);

  const scrollToBottom = () => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      atBottomRef.current = true;
      setShowScrollBtn(false);
    }
  };

  // ── core send flow — resilient to Iranian-network drops ──
  const runStream = useCallback(
    async (
      conversationId: string,
      content: string,
      atts: ChatAttachment[],
      mode: "send" | "regenerate" | "continue",
      assistantTempId: string
    ) => {
      const controller = new AbortController();
      abortRef.current = controller;
      setStreaming(true);
      let partial = "";
      let finalAssistantId = "";
      let usedProvider = "";

      const baseBody = () => ({
        conversationId,
        content,
        attachments: atts,
        useWebSearch,
        personality: activePersonality,
        languageStyle: activeLanguageStyle,
        responseLength: settings.responseLength,
        humorLevel: settings.humorLevel,
      });

      const finishOk = (assistantId: string, contentOverride?: string) => {
        finalAssistantId = assistantId;
        updateMessage(conversationId, assistantTempId, {
          id: assistantId,
          ...(contentOverride !== undefined ? { content: contentOverride } : {}),
          streaming: false,
          model: usedProvider || undefined,
        });
        blip("receive");
        const text = contentOverride ?? partial;
        // auto-read: the user wants the هم‌صحبت experience — every reply is
        // spoken in GORBA's voice (markdown-stripped, stop-safe, never errors)
        if (useGORBA.getState().settings.voiceAutoRead && text.trim()) {
          void speakReply(text);
        }
      };

      /** self-heal: rebind to the real conversation id the server created */
      const rebindConv = (realId: string) => {
        if (!realId || realId === conversationId) return;
        moveMessages(conversationId, realId);
        const st = useGORBA.getState();
        if (!st.conversations.some((c) => c.id === realId)) {
          setConversations([
            {
              id: realId,
              title: content.slice(0, 34) || "گفتگوی جدید",
              personality: activePersonality,
              languageStyle: activeLanguageStyle,
              archived: false,
              projectId: null,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
            ...st.conversations,
          ]);
        }
        setActiveConversation(realId);
        conversationId = realId;
      };

      /** save partial server-side (no marker) so a "continue" can resume */
      const savePartial = async () => {
        try {
          const res = await fetchRetry("/api/chat/stop", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            bodyFactory: () =>
              JSON.stringify({
                conversationId,
                partial,
                personality: activePersonality,
                marker: false,
              }),
            cautious: true,
            retries: 2,
            timeoutMs: 15_000,
          });
          const data = await res.json();
          if (data.id) {
            updateMessage(conversationId, assistantTempId, { id: data.id });
          }
        } catch { /* resume in-memory anyway */ }
      };

      /**
       * one SSE attempt.
       * returns null on success, else the failure phase:
       *  - "connect": stream never opened (request likely never processed)
       *  - "stall":   opened but died mid-way (NAT/proxy timeout)
       *  - "server":  server reported a provider failure
       */
      const sseAttempt = async (
        streamMode: "send" | "regenerate" | "continue"
      ): Promise<"connect" | "stall" | "server" | null> => {
        let phase: "connect" | "stall" | "server" | null = null;
        let serverError: string | null = null;
        try {
          await consumeSSE(
            "/api/chat",
            { ...baseBody(), mode: streamMode },
            (ev) => {
              const type = ev.type as string;
              if (type === "provider") {
                usedProvider = (ev.provider as string) ?? "";
              } else if (type === "meta") {
                // self-heal: server may have auto-created a conversation
                // (stale/deleted local id) — rebind everything to the real id
                const realConv = ev.conversationId as string | undefined;
                if (realConv) rebindConv(realConv);
                const sources = (ev.sources as WebSource[]) ?? [];
                updateMessage(conversationId, assistantTempId, {
                  webSources: sources.length ? sources : undefined,
                });
                const userMessageId = ev.userMessageId as string;
                if (userMessageId && mode === "send") {
                  updateMessage(conversationId, `temp-user-${assistantTempId}`, {
                    id: userMessageId,
                  });
                }
              } else if (type === "delta") {
                partial += ev.text as string;
                updateMessage(conversationId, assistantTempId, { content: partial });
              } else if (type === "done") {
                const title = ev.title as string | null;
                if (title) {
                  setConversations(
                    useGORBA.getState().conversations.map((c) =>
                      c.id === conversationId ? { ...c, title } : c
                    )
                  );
                }
                finishOk(ev.assistantId as string);
              } else if (type === "error") {
                serverError = (ev.error as string) ?? "خطا در تولید پاسخ";
              }
            },
            controller.signal
          );
        } catch (e) {
          if ((e as Error).name === "AbortError") throw e;
          if (e instanceof SSEConnectionError) phase = "connect";
          else if (e instanceof SSEStallError) phase = "stall";
          else phase = "server";
        }
        if (phase === null && finalAssistantId) return null;
        if (phase === null && serverError) {
          lastServerError = serverError;
          phase = "server";
        }
        return phase;
      };

      let lastServerError: string | null = null;

      try {
        let streamMode = mode;
        let resumedOnce = false;
        let throttleRetries = 0;
        const isThrottle = (m: string | null) =>
          !!m && (/429/.test(m) || /too many requests/i.test(m) || /شلوغ/.test(m));

        for (let attempt = 1; attempt <= 8; attempt++) {
          if (controller.signal.aborted) break;

          const phase = await sseAttempt(streamMode);
          if (phase === null) break; // completed (or aborted cleanly)
          if (controller.signal.aborted) break;

          // provider quota throttled and nothing streamed yet → the server's
          // local brain will answer; a single short client retry is enough
          if (phase === "server" && !partial && isThrottle(lastServerError) && throttleRetries < 1) {
            throttleRetries++;
            toast.info("در حال تلاش دوباره به‌صورت خودکار…");
            await sleep(3_000);
            continue;
          }

          // connection never opened → server almost certainly never got the
          // request, so retrying with the same mode is safe
          if (phase === "connect" && !partial) {
            if (attempt <= 2) {
              toast.info(`اتصال ضعیف شد — تلاش مجدد (${attempt} از ۲)…`);
              await sleep(1200 * attempt);
              continue;
            }
            // last resort: single-shot non-stream request (SSE-hostile proxies)
            try {
              toast.info("دریافت پاسخ بدون استریم (مناسب اینترنت ضعیف)…");
              const r = await api.chatNonStream({ ...baseBody(), mode: streamMode });
              usedProvider = r.provider ?? usedProvider;
              // self-heal: bind to the real conversation id if server created one
              if (r.conversationId) rebindConv(r.conversationId);
              if (mode === "send" && r.userMessageId) {
                updateMessage(conversationId, `temp-user-${assistantTempId}`, {
                  id: r.userMessageId,
                });
              }
              if (r.sources && (r.sources as WebSource[]).length) {
                updateMessage(conversationId, assistantTempId, {
                  webSources: r.sources as WebSource[],
                });
              }
              if (r.title) {
                setConversations(
                  useGORBA.getState().conversations.map((c) =>
                    c.id === conversationId ? { ...c, title: r.title as string } : c
                  )
                );
              }
              finishOk(r.assistantId, r.content);
              break;
            } catch (e2) {
              toast.error(
                e2 instanceof Error ? e2.message : "ارتباط با سرور برقرار نشد"
              );
              updateMessage(conversationId, assistantTempId, {
                content: "⚠️ اتصال برقرار نشد. اینترنت را بررسی کن و دوباره تلاش کن.",
                streaming: false,
              });
              break;
            }
          }

          // mid-stream drop (or provider failure) with partial text →
          // save what we have, then resume seamlessly with "continue"
          if ((phase === "stall" || phase === "server") && partial.trim()) {
            if (!resumedOnce) {
              resumedOnce = true;
              toast.warning("ارتباط در میانه پاسخ قطع شد — ادامه از همان‌جا…");
              await savePartial();
              streamMode = "continue";
              continue;
            }
          }

          // unrecoverable
          toast.error(lastServerError ?? "⚠️ خطا در ارتباط با سرور.");
          updateMessage(conversationId, assistantTempId, {
            content: partial || "⚠️ خطا در تولید پاسخ. دوباره تلاش کن.",
            streaming: false,
          });
          break;
        }

        // user pressed stop mid-way → persist the partial (with note)
        if (controller.signal.aborted && partial && !finalAssistantId) {
          try {
            const res = await fetchRetry("/api/chat/stop", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              bodyFactory: () =>
                JSON.stringify({
                  conversationId,
                  partial,
                  personality: activePersonality,
                }),
              cautious: true,
              retries: 2,
              timeoutMs: 15_000,
            });
            const data = await res.json();
            updateMessage(conversationId, assistantTempId, {
              id: data.id,
              streaming: false,
            });
          } catch {
            updateMessage(conversationId, assistantTempId, { streaming: false });
          }
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") {
          toast.error(e instanceof Error ? e.message : "خطا در ارتباط با سرور");
          updateMessage(conversationId, assistantTempId, {
            content: partial || "⚠️ خطا در ارتباط با سرور.",
            streaming: false,
          });
        }
      } finally {
        setStreaming(false);
        abortRef.current = null;
        // refresh conversation order (best effort — never blocks UI)
        api
          .listConversations()
          .then((list) => setConversations(list))
          .catch(() => undefined);
      }
    },
    [
      useWebSearch,
      activePersonality,
      activeLanguageStyle,
      settings.responseLength,
      settings.humorLevel,
      setConversations,
      setStreaming,
      updateMessage,
      moveMessages,
    ]
  );

  const handleSend = useCallback(
    async (text: string) => {
      // ── offline: queue the message instead of failing ──
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        const queue = readOutbox();
        queue.push(text);
        writeOutbox(queue);
        setOutboxCount(queue.length);
        toast.info("اینترنت قطعه! پیام ذخیره شد و به‌محض وصل شدن خودکار ارسال می‌شه.");
        return;
      }

      const atts = attachments;
      setAttachments([]);
      let conversationId = convId;

      if (!conversationId) {
        try {
          const conv = await api.createConversation({
            personality: activePersonality,
            languageStyle: activeLanguageStyle,
          });
          setConversations([conv, ...conversations]);
          setActiveConversation(conv.id);
          setMessages(conv.id, []);
          conversationId = conv.id;
        } catch {
          // worst-case path: can't create a conversation right now (flaky
          // network) — DON'T abort the message. Send with a local id and
          // let the server auto-create; the meta event rebinds everything.
          conversationId = `local-${Date.now()}`;
        }
      }

      const tempUserId = `temp-user-tmp-${Date.now()}`;
      const assistantTempId = `tmp-assistant-${Date.now()}`;

      const userMsg: ChatMessageDTO = {
        id: tempUserId,
        conversationId,
        role: "user",
        content: text,
        attachments: atts,
        streaming: false,
      };
      const assistantMsg: ChatMessageDTO = {
        id: assistantTempId,
        conversationId,
        role: "assistant",
        content: "",
        personality: activePersonality,
        streaming: true,
      };

      blip("send");
      appendMessage(conversationId, userMsg);
      appendMessage(conversationId, assistantMsg);
      await runStream(conversationId, text, atts, "send", assistantTempId);
    },
    [
      attachments,
      convId,
      activePersonality,
      activeLanguageStyle,
      conversations,
      setConversations,
      setActiveConversation,
      setMessages,
      appendMessage,
      updateMessage,
      runStream,
    ]
  );

  // keep the ref fresh so the offline-outbox flusher can always send
  handleSendRef.current = handleSend;

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleRegenerate = useCallback(async () => {
    if (!convId || streaming) return;
    const list = messages[convId] ?? [];
    const lastAssistant = [...list].reverse().find((m) => m.role === "assistant");
    const lastUser = [...list].reverse().find((m) => m.role === "user");
    if (!lastUser) return;

    // remove last assistant from UI + DB
    if (lastAssistant && !lastAssistant.id.startsWith("tmp")) {
      removeMessage(convId, lastAssistant.id);
      fetch(`/api/messages?id=${lastAssistant.id}`, { method: "DELETE" }).catch(() => undefined);
    } else if (lastAssistant) {
      removeMessage(convId, lastAssistant.id);
    }

    const assistantTempId = `tmp-assistant-${Date.now()}`;
    appendMessage(convId, {
      id: assistantTempId,
      conversationId: convId,
      role: "assistant",
      content: "",
      personality: activePersonality,
      streaming: true,
    });
    await runStream(convId, lastUser.content, lastUser.attachments ?? [], "regenerate", assistantTempId);
  }, [convId, streaming, messages, activePersonality, removeMessage, appendMessage, runStream]);

  const handleContinue = useCallback(async () => {
    if (!convId || streaming) return;
    const assistantTempId = `tmp-assistant-${Date.now()}`;
    appendMessage(convId, {
      id: assistantTempId,
      conversationId: convId,
      role: "assistant",
      content: "",
      personality: activePersonality,
      streaming: true,
    });
    await runStream(convId, "", [], "continue", assistantTempId);
  }, [convId, streaming, activePersonality, appendMessage, runStream]);

  const handleEditUser = (content: string) => {
    setInjected({ text: content, ts: Date.now() });
  };

  // ── empty state ──
  if (msgs.length === 0) {
    const today = mounted ? todayInfo(settings.persianDigits) : null;
    const greeting =
      mounted
        ? personality.greetings[Math.floor(Math.random() * personality.greetings.length)]
        : personality.greetings[0];
    return (
      <div className="flex flex-col h-full">
        <div className="flex-1 overflow-y-auto">
          <div className={cn(widthClass, "mx-auto px-4 py-10 lg:py-14 flex flex-col items-center text-center")}>
            <GorbaLogo size={92} glow className="gorba-pulse rounded-full" />
            <h2 className="mt-6 text-2xl lg:text-3xl font-black gorba-grad-text">
              GORBA AI
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">هوشمندی به سبک خودمون!</p>

            <div className="mt-6 rounded-2xl bg-card border px-5 py-4 max-w-xl text-[15px] leading-relaxed gorba-anim-in">
              <span className="me-1">{personality.emoji}</span>
              {greeting}
            </div>

            {/* personality switcher */}
            <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-2 w-full">
              {personalityList.map((p) => (
                <PersonalityCard key={p.id} id={p.id} />
              ))}
            </div>

            {/* suggestions */}
            <div className="mt-6 w-full">
              <div className="text-xs font-bold text-muted-foreground mb-2">پیشنهاد شروع:</div>
              <div className="flex flex-wrap gap-2 justify-center">
                {personality.suggestions.map((s) => (
                  <button
                    key={s}
                    onClick={() => handleSend(s)}
                    className="text-[13px] px-3.5 py-2 rounded-full border bg-card hover:border-primary/60 hover:bg-primary/10 transition-all gorba-anim-in"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            {/* quick features */}
            <div className="mt-8 grid grid-cols-2 lg:grid-cols-4 gap-2 w-full text-[12px]">
              {[
                { id: "image", label: "ساخت تصویر", icon: ImageIcon },
                { id: "video", label: "ساخت ویدیو", icon: Video },
                { id: "code", label: "کد بنویس", icon: Code2 },
                { id: "game", label: "بازی‌سازی", icon: Gamepad2 },
              ].map((f) => (
                <button
                  key={f.id}
                  onClick={() => setView(f.id as never)}
                  className="flex items-center justify-center gap-1.5 rounded-xl border bg-card py-3 hover:border-primary/50 hover:bg-primary/10 transition-all"
                >
                  <f.icon className="size-4 text-primary" />
                  {f.label}
                </button>
              ))}
            </div>

            {today && (
              <p className="mt-8 text-[11px] text-muted-foreground flex items-center gap-1">
                <Sparkles className="size-3" />
                امروز {today.faLong} — آماده‌ای شروع کنیم؟
              </p>
            )}
          </div>
        </div>
        {outboxCount > 0 && (
          <div className={cn(widthClass, "mx-auto px-4 pb-2")}>
            <div className="flex items-center gap-2 text-[12px] rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400 px-3 py-2 gorba-anim-in">
              <Inbox className="size-3.5 shrink-0" />
              <span className="font-bold">
                {outboxCount} پیام در صف ارسال — به‌محض وصل شدن اینترنت خودکار ارسال می‌شود.
              </span>
            </div>
          </div>
        )}
        <ChatInput
          attachments={attachments}
          setAttachments={setAttachments}
          useWebSearch={useWebSearch}
          setUseWebSearch={setUseWebSearch}
          onSend={handleSend}
          onStop={handleStop}
          streaming={streaming}
          injected={injected}
        />
      </div>
    );
  }

  return (
    <div className="relative flex flex-col h-full">
      <div ref={scrollRef} className="flex-1 overflow-y-auto overscroll-contain">
        <div ref={innerRef} className={cn(widthClass, "mx-auto px-4 py-6 flex flex-col gap-5")}>
          {msgs.map((m, i) => (
            <MessageItem
              key={m.id}
              message={m}
              isLast={i === msgs.length - 1 && m.role === "assistant"}
              onRegenerate={handleRegenerate}
              onContinue={handleContinue}
              onEditUser={handleEditUser}
              streaming={streaming}
            />
          ))}
          <div className="h-2" />
        </div>
      </div>

      {showScrollBtn && (
        <Button
          size="icon"
          className="absolute bottom-32 right-1/2 translate-x-1/2 rounded-full gorba-grad-bg text-white border-0 shadow-xl size-9"
          onClick={scrollToBottom}
          aria-label="رفتن به پایین"
        >
          <ArrowDown className="size-4" />
        </Button>
      )}

      {outboxCount > 0 && (
        <div className={cn(widthClass, "mx-auto w-full px-4 pb-2")}>
          <div className="flex items-center gap-2 text-[12px] rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400 px-3 py-2 gorba-anim-in">
            <Inbox className="size-3.5 shrink-0" />
            <span className="font-bold">
              {outboxCount} پیام در صف ارسال — به‌محض وصل شدن اینترنت خودکار ارسال می‌شود.
            </span>
          </div>
        </div>
      )}

      {/* live voice conversation — the هم‌صحبت-style experience with GORBA's identity */}
      <div className={cn(widthClass, "mx-auto w-full px-4 pb-1 flex justify-center")}>
        <button
          onClick={() => {
            stopSpeaking();
            setVoiceOpen(true);
          }}
          className="flex items-center gap-2 text-[12px] font-black rounded-full border border-primary/40 bg-primary/10 text-primary px-4 py-1.5 hover:bg-primary/20 transition-colors gorba-btn-glow"
          aria-label={uiLabels(settings.uiLang).voiceModeStart}
        >
          <Radio className="size-4" />
          {uiLabels(settings.uiLang).voiceModeStart}
        </button>
      </div>

      <ChatInput
        attachments={attachments}
        setAttachments={setAttachments}
        useWebSearch={useWebSearch}
        setUseWebSearch={setUseWebSearch}
        onSend={handleSend}
        onStop={handleStop}
        streaming={streaming}
        injected={injected}
      />

      <VoiceMode open={voiceOpen} onClose={() => setVoiceOpen(false)} />
    </div>
  );
}

function PersonalityCard({ id }: { id: string }) {
  const { activePersonality, setPersonality } = useGORBA();
  const p = getPersonality(id);
  const active = activePersonality === id;
  return (
    <button
      onClick={() => setPersonality(id as PersonalityId)}
      className={cn(
        "rounded-xl border p-3 text-start transition-all hover:-translate-y-0.5",
        active
          ? "border-primary/60 bg-primary/10 gorba-btn-glow"
          : "border-border bg-card hover:border-primary/40"
      )}
    >
      <div className="flex items-center gap-2">
        <span className="text-xl">{p.emoji}</span>
        <div>
          <div className="text-[13px] font-bold">{p.name}</div>
          <div className="text-[10px] text-muted-foreground">{p.tagline}</div>
        </div>
      </div>
    </button>
  );
}

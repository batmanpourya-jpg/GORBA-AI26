"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, X, Volume2, Loader2, Sparkles, PhoneOff, Radio } from "lucide-react";
import { Button } from "@/components/ui/all";
import { useGORBA } from "@/lib/gorba/store";
import { uiLabels } from "@/lib/gorba/localize";
import { api } from "@/lib/gorba/api-client";
import { speakReply, playUrl, stopSpeaking, speechText } from "@/lib/gorba/av";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/**
 * GORBA Live Voice Mode — full-screen two-way voice conversation
 * (the «هم‌صحبت» experience the user asked for, with GORBA's own identity):
 *   tap → listen (MediaRecorder) → ASR → chat → auto-TTS playback
 * Hands-free loop keeps listening after every answer. Transcript scrolls.
 */

type VState = "idle" | "listening" | "thinking" | "speaking";

interface Turn {
  role: "user" | "assistant";
  text: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
}

export function VoiceMode({ open, onClose }: Props) {
  const { settings, activePersonality, activeConversationId } = useGORBA();
  const t = uiLabels(settings.uiLang);

  const [vstate, setVstate] = useState<VState>("idle");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [handsfree, setHandsfree] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const [textInput, setTextInput] = useState("");

  const recorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const stopFlag = useRef(false); // user pressed hang-up — nothing may restart
  const startedAt = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<VState>("idle");

  stateRef.current = vstate;

  useEffect(() => {
    if (!open) {
      // full teardown — nothing may keep running after the call ends
      stopFlag.current = true;
      stopSpeaking();
      try { recorderRef.current?.stop(); } catch { /* noop */ }
      recorderRef.current = null;
      try { micStreamRef.current?.getTracks().forEach((tr) => tr.stop()); } catch { /* noop */ }
      micStreamRef.current = null;
      setVstate("idle");
      setTurns([]);
      setElapsed(0);
    } else {
      stopFlag.current = false; // fresh call — clear any previous hang-up
    }
  }, [open]);

  // listening timer
  useEffect(() => {
    if (vstate !== "listening") return;
    startedAt.current = Date.now();
    setElapsed(0);
    const iv = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt.current) / 1000)), 500);
    return () => clearInterval(iv);
  }, [vstate]);

  // auto-scroll transcript
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns]);

  const converse = useCallback(
    async (userText: string) => {
      // hang-up during any phase kills the turn instantly (the user must
      // ALWAYS be able to end the call — their explicit complaint)
      if (stopFlag.current) return;
      setTurns((p) => [...p, { role: "user", text: userText }]);
      setVstate("thinking");
      let reply = "";
      try {
        const res = await api.chatNonStream({
          conversationId: activeConversationId ?? "",
          content: userText,
          personality: activePersonality,
        });
        reply = (res?.content ?? "").trim();
      } catch {
        reply = "";
      }
      if (!reply) {
        // even if the network died mid-turn, GORBA never leaves the user hanging
        try {
          const { generateLocalReply } = await import("@/lib/gorba/gorba-brain");
          const local = generateLocalReply({
            content: userText,
            persona: activePersonality,
            userName: "",
            history: turns.slice(-10).map((tr) => ({
              role: tr.role === "user" ? ("user" as const) : ("assistant" as const),
              content: tr.text,
            })),
          });
          reply = local.text;
        } catch {
          reply = "الان نمی‌تونم جواب بدم — چند لحظه بعد دوباره بگو.";
        }
      }
      if (stopFlag.current) return; // hung up while thinking
      setTurns((p) => [...p, { role: "assistant", text: reply }]);
      setVstate("speaking");
      await speakReply(reply, undefined, undefined);
      if (stopFlag.current) return; // hung up while speaking
      setVstate("idle");
      if (handsfree) {
        setTimeout(() => {
          if (!stopFlag.current && stateRef.current === "idle") void startListening();
        }, 700);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeConversationId, activePersonality, handsfree, turns.length]
  );

  const startListening = useCallback(async () => {
    if (stateRef.current === "listening") return;
    stopSpeaking();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach((tr) => tr.stop());
        micStreamRef.current = null;
        // CRITICAL: if the user hung up, this stop is the hang-up itself —
        // never process the audio or restart anything after exit
        if (stopFlag.current) {
          recorderRef.current = null;
          return;
        }
        setVstate("thinking");
        const blob = new Blob(chunks, { type: "audio/webm" });
        const base64 = await new Promise<string>((resolve) => {
          const r = new FileReader();
          r.onloadend = () => resolve((r.result as string).split(",")[1]);
          r.readAsDataURL(blob);
        });
        let text = "";
        try {
          const res = await fetch("/api/asr", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ audioBase64: base64 }),
          });
          const data = await res.json();
          text = (data.text ?? "").trim();
        } catch { /* handled below */ }
        if (!text) {
          toast.error(t.voiceNoSpeech);
          setVstate("idle");
          if (handsfree && !stopFlag.current) {
            setTimeout(() => {
              if (!stopFlag.current && stateRef.current === "idle") void startListening();
            }, 1200);
          }
          return;
        }
        void converse(text);
      };
      recorderRef.current = recorder;
      recorder.start();
      setVstate("listening");
    } catch {
      toast.error(t.voiceNoMic);
      setVstate("idle");
    }
  }, [converse, handsfree, t]);

  const stopListening = useCallback(() => {
    try {
      recorderRef.current?.stop();
    } catch { /* noop */ }
  }, []);

  const toggleMic = () => {
    if (vstate === "listening") {
      stopListening();
    } else if (vstate === "speaking") {
      stopSpeaking();
      setVstate("idle");
    } else if (vstate === "idle") {
      stopFlag.current = false;
      void startListening();
    }
  };

  const exit = () => {
    // phone-call hang-up: flag goes FIRST so the recorder's onstop (and any
    // in-flight turn) aborts instead of restarting the conversation — the
    // user's complaint was exactly that the session couldn't be ended
    stopFlag.current = true;
    stopSpeaking();
    try { recorderRef.current?.stop(); } catch { /* noop */ }
    recorderRef.current = null;
    try { micStreamRef.current?.getTracks().forEach((tr) => tr.stop()); } catch { /* noop */ }
    micStreamRef.current = null;
    onClose();
  };

  if (!open) return null;

  const stateLabel =
    vstate === "listening"
      ? t.voiceListen
      : vstate === "thinking"
        ? t.voiceThinking
        : vstate === "speaking"
          ? t.voiceSpeaking
          : t.voiceTapToTalk;

  const orbClass =
    vstate === "listening"
      ? "gorba-orb-listening"
      : vstate === "speaking"
        ? "gorba-orb-speaking"
        : vstate === "thinking"
          ? "gorba-orb-thinking"
          : "gorba-orb-idle";

  return (
    <div className="fixed inset-0 z-50 bg-background/97 text-foreground flex flex-col justify-between overflow-hidden gorba-voice-overlay">
      <style>{`
        @keyframes gorba-ring { 0% {transform:scale(.72);opacity:.75} 100% {transform:scale(1.5);opacity:0} }
        .gorba-orb { position:relative; border-radius:9999px; }
        .gorba-orb-core { transition: all .35s ease; }
        .gorba-orb-ring { position:absolute; inset:0; border-radius:9999px; border:2px solid hsl(var(--primary)); opacity:0; }
        .gorba-orb-listening .gorba-orb-core { background:linear-gradient(135deg,#ff6b6b,#c0392b); transform:scale(1.12); }
        .gorba-orb-listening .gorba-orb-ring { animation: gorba-ring 1.6s ease-out infinite; }
        .gorba-orb-thinking .gorba-orb-core { background:linear-gradient(135deg,#8b5cf6,#3b82f6); animation: gorba-breathe 1.2s ease-in-out infinite alternate; }
        .gorba-orb-speaking .gorba-orb-core { background:linear-gradient(135deg,#22c55e,#0d9488); transform:scale(1.18); }
        .gorba-orb-speaking .gorba-orb-ring { animation: gorba-ring 1.1s ease-out infinite; }
        .gorba-orb-speaking .gorba-orb-ring:nth-child(3) { animation-delay:.35s; }
        .gorba-orb-idle .gorba-orb-core { background:linear-gradient(135deg,var(--accent-gradient-start,var(--primary)),var(--accent-gradient-end,var(--primary))); }
        @keyframes gorba-breathe { from {transform:scale(1);} to {transform:scale(1.1);} }
        .gorba-wave span { display:inline-block; width:4px; margin:0 2px; border-radius:2px; background:hsl(var(--primary)); animation: gorba-wave 1s ease-in-out infinite; }
        @keyframes gorba-wave { 0%,100% {height:8px} 50% {height:26px} }
      `}</style>

      {/* top bar */}
      <div className="flex items-center justify-between px-4 py-3">
        <span className="text-sm font-black flex items-center gap-2">
          <Radio className="size-4 text-primary" />
          {t.voiceMode}
        </span>
        <Button variant="ghost" size="icon" onClick={exit} aria-label={t.voiceExit}>
          <X className="size-5" />
        </Button>
      </div>

      {/* transcript — scrollable, the user asked to scroll and see outputs */}
      <div ref={listRef} className="flex-1 overflow-y-auto px-4 space-y-3">
        {turns.length === 0 ? (
          <div className="h-full flex items-center justify-center text-center px-8">
            <p className="text-sm text-muted-foreground leading-relaxed">
              {settings.uiLang === "fa"
                ? "دکمهٔ میکروفون را بزن و حرفت را بگو — گوربا گوش می‌دهد، فکر می‌کند و با صدای خودش جواب می‌دهد. در حالت بدون دست، مکالمه خودکار ادامه پیدا می‌کند."
                : "Tap the microphone and just talk — GORBA listens, thinks and answers in its own voice. In hands-free mode the conversation continues automatically."}
            </p>
          </div>
        ) : (
          turns.map((turn, i) => (
            <div key={i} className={cn("flex", turn.role === "user" ? "justify-start" : "justify-end")}>
              <div
                className={cn(
                  "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed border",
                  turn.role === "user"
                    ? "bg-secondary border-border"
                    : "bg-primary/10 border-primary/40"
                )}
              >
                <p className="whitespace-pre-wrap">{speechText(turn.text)}</p>
                {turn.role === "assistant" && (
                  <button
                    onClick={() => void speakReply(turn.text)}
                    className="mt-1.5 text-[11px] font-bold text-primary flex items-center gap-1"
                  >
                    <Volume2 className="size-3.5" />
                    {t.listen}
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* orb + controls */}
      <div className="px-4 pb-6 pt-2 flex flex-col items-center gap-4">
        <div className={cn("gorba-orb relative flex items-center justify-center", orbClass)}>
          <span className="gorba-orb-ring" />
          <span className="gorba-orb-ring" style={{ animationDelay: "0.5s" }} />
          <button
            onClick={toggleMic}
            aria-label={stateLabel}
            className="gorba-orb-core size-32 rounded-full flex items-center justify-center text-white shadow-2xl"
          >
            {vstate === "listening" ? (
              <MicOff className="size-10" />
            ) : vstate === "thinking" ? (
              <Loader2 className="size-10 animate-spin" />
            ) : vstate === "speaking" ? (
              <Volume2 className="size-10" />
            ) : (
              <Mic className="size-10" />
            )}
          </button>
        </div>

        <p className="text-[13px] font-bold">{stateLabel}</p>

        {/* phone-call hang-up — always reachable, kills everything instantly */}
        <button
          onClick={exit}
          className="size-14 rounded-full bg-rose-600 hover:bg-rose-500 active:scale-95 text-white flex items-center justify-center shadow-xl transition-all"
          aria-label={t.voiceExit}
          title={t.voiceExit}
        >
          <PhoneOff className="size-6" />
        </button>
        {vstate === "listening" && (
          <div className="gorba-wave h-8 flex items-end" dir="ltr">
            {[0.9, 0.5, 1, 0.7, 0.85, 0.55, 0.95, 0.6].map((d, i) => (
              <span key={i} style={{ animationDuration: `${d}s`, animationDelay: `${i * 0.08}s` }} />
            ))}
          </div>
        )}
        {vstate === "listening" && elapsed > 0 && (
          <p className="text-[11px] text-muted-foreground tabular-nums">
            {String(Math.floor(elapsed / 60)).padStart(2, "0")}:{String(elapsed % 60).padStart(2, "0")}
          </p>
        )}

        <label className="flex items-center gap-2 text-[12px] font-bold cursor-pointer select-none">
          <input
            type="checkbox"
            checked={handsfree}
            onChange={(e) => setHandsfree(e.target.checked)}
            className="size-4 accent-[var(--primary)]"
          />
          <Sparkles className="size-3.5 text-primary" />
          {t.voiceHandsfree}
        </label>

        {/* type into the live conversation (weak-mic fallback) */}
        <form
          className="flex w-full max-w-md gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const text = textInput.trim();
            if (!text) return;
            setTextInput("");
            stopFlag.current = false;
            void converse(text);
          }}
        >
          <input
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder={t.chatPlaceholder}
            className="flex-1 px-3.5 py-2 rounded-xl bg-secondary border border-border text-sm outline-none focus:border-primary/60"
          />
          <Button type="submit" size="sm" className="h-9 rounded-xl gorba-grad-bg text-white border-0" disabled={!textInput.trim()}>
            {t.send}
          </Button>
        </form>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Loader2,
  Download,
  Music,
  Play,
  RefreshCw,
  Mic2,
  Volume2,
  VolumeX,
  X,
  History,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/all";
import { Textarea } from "@/components/ui/all";
import { Label } from "@/components/ui/all";
import { useGORBA } from "@/lib/gorba/store";
import { api, getNetState } from "@/lib/gorba/api-client";
import { uiLabels } from "@/lib/gorba/localize";
import { saveVoiceOut, listVoiceOuts, deleteVoiceOut, VoiceOut, fmtDuration } from "@/lib/gorba/av";
import { WaveformPlayer } from "@/components/gorba/waveform-player";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const VOICES = [
  { id: "tongtong", label: "طوطی — طبیعی و گرم", emoji: "🦜" },
  { id: "chuichui", label: "چوی‌چوی — شاد و کودکانه", emoji: "🐣" },
  { id: "xiaochen", label: "ژیائوچن — آرام و مهربان", emoji: "🌙" },
  { id: "jam", label: "جام — جدی و رسمی", emoji: "🎙️" },
  { id: "kazi", label: "کازی — پرانرژی", emoji: "⚡" },
  { id: "douji", label: "دوجی — بامزه", emoji: "🎨" },
  { id: "luodo", label: "لودو — نرم و آروم", emoji: "🍃" },
];

const MAX_MUSIC = 10 * 1024 * 1024;

interface MixResult {
  url: string;
  createdAt: number;
}

export function VoiceStudioView() {
  const { settings } = useGORBA();
  const fa = settings.persianDigits
    ? (n: number | string) => String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)])
    : (n: number | string) => String(n);
  const t = uiLabels(settings.uiLang);

  const [text, setText] = useState("");
  const [voice, setVoice] = useState("tongtong");
  const [speed, setSpeed] = useState(1);
  const [music, setMusic] = useState<{ name: string; dataUrl: string } | null>(null);
  const [musicVolume, setMusicVolume] = useState(0.25);
  const [voiceVolume, setVoiceVolume] = useState(1);
  const [fadeOut, setFadeOut] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<MixResult | null>(null);
  const [history, setHistory] = useState<VoiceOut[]>([]);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [nowPlaying, setNowPlaying] = useState<{ url: string; title: string } | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const musicInputRef = useRef<HTMLInputElement>(null);

  // load the scrollable output history on mount
  useEffect(() => {
    void listVoiceOuts().then(setHistory);
    return () => {
      if (audioRef.current) {
        try { audioRef.current.pause(); } catch { /* noop */ }
      }
    };
  }, []);

  const pickMusic = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (!file.type.startsWith("audio/") && !/\.(mp3|m4a|ogg|wav|flac|aac|opus)$/i.test(file.name)) {
      toast.error("فقط فایل صوتی انتخاب کن (mp3، m4a، ogg، wav و…)");
      return;
    }
    if (file.size > MAX_MUSIC) {
      toast.error(`«${file.name}» بزرگ‌تر از ۱۰ مگابایت است`);
      return;
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.onerror = reject;
      r.readAsDataURL(file);
    });
    setMusic({ name: file.name, dataUrl });
    if (musicInputRef.current) musicInputRef.current.value = "";
  };

  const generate = async () => {
    if (!text.trim()) {
      toast.error(t.vsNeedText);
      return;
    }
    if (getNetState() === "offline") {
      toast.error(t.vsOffline);
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      const url = await api.ttsMusic({
        text,
        voice,
        speed,
        musicDataUrl: music?.dataUrl,
        musicVolume,
        voiceVolume,
        fadeOut,
      });
      setResult({ url, createdAt: Date.now() });
      setNowPlaying({ url, title: text.slice(0, 60) });
      toast.success(t.vsDone);
      // persist into the scrollable history (survives reloads)
      try {
        const blob = await fetch(url).then((r) => r.blob());
        const item: VoiceOut = {
          id: `vo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          text: text.slice(0, 200),
          voice,
          speed,
          createdAt: Date.now(),
          blob,
        };
        await saveVoiceOut(item);
        setHistory((h) => [item, ...h]);
      } catch { /* history is a bonus */ }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "ساخت فایل صوتی ناموفق بود");
    } finally {
      setBusy(false);
    }
  };

  const playItem = (item: VoiceOut) => {
    // load the item into the scrub player — visible output + draggable waveform
    const url = URL.createObjectURL(item.blob);
    if (nowPlaying?.url === url) {
      setNowPlaying(null);
      return;
    }
    setNowPlaying({ url, title: item.text });
    setPlayingId(item.id);
  };

  const removeItem = async (id: string) => {
    await deleteVoiceOut(id);
    setHistory((h) => h.filter((x) => x.id !== id));
    if (playingId === id) setPlayingId(null);
  };

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-3xl mx-auto px-4 py-6 lg:py-8">
        {/* header */}
        <div className="flex items-center gap-3 mb-5">
          <div className="size-11 rounded-2xl gorba-grad-bg text-white flex items-center justify-center gorba-btn-glow">
            <AudioLines className="size-6" />
          </div>
          <div>
            <h2 className="text-lg font-black">{t.titleVoice}</h2>
            <p className="text-[12px] text-muted-foreground">
              صدای تو روی آهنگ خودت — خروجی mp3 قابل دانلود و همیشه در تاریخچه
            </p>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 lg:p-5 flex flex-col gap-5">
          {/* text */}
          <div>
            <Label className="text-xs text-muted-foreground flex items-center gap-1.5">
              <Mic2 className="size-3.5" /> {t.vsText}
            </Label>
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="مثلاً: سلام! این صدای من روی آهنگ مورد علاقه‌ام است…"
              className="mt-1.5 min-h-[110px] text-[15px] leading-relaxed"
            />
            <p className="text-[10px] text-muted-foreground mt-1">
              {t.vsCharsMax} — {fa(text.length)} {t.vsChars}
            </p>
          </div>

          {/* voice picker */}
          <div>
            <Label className="text-xs text-muted-foreground">{t.vsVoice}</Label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-1.5">
              {VOICES.map((v) => (
                <button
                  key={v.id}
                  onClick={() => setVoice(v.id)}
                  className={cn(
                    "text-start rounded-xl border p-2.5 transition-all hover:-translate-y-0.5",
                    voice === v.id
                      ? "border-primary/60 bg-primary/10 gorba-btn-glow"
                      : "border-border bg-background hover:border-primary/40"
                  )}
                >
                  <div className="flex items-center gap-1.5">
                    <span>{v.emoji}</span>
                    <span className="text-[12px] font-bold">{v.label.split(" — ")[0]}</span>
                  </div>
                  <div className="text-[10px] text-muted-foreground mt-0.5">{v.label.split(" — ")[1]}</div>
                </button>
              ))}
            </div>
          </div>

          {/* speed */}
          <div>
            <div className="flex items-center justify-between">
              <Label className="text-xs text-muted-foreground">{t.vsSpeed}</Label>
              <span className="text-xs font-bold text-primary">{fa(speed.toFixed(1))}×</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={2}
              step={0.1}
              value={speed}
              onChange={(e) => setSpeed(parseFloat(e.target.value))}
              className="w-full mt-2 accent-[var(--primary)]"
              dir="ltr"
            />
          </div>

          {/* music upload */}
          <div className="rounded-xl border border-dashed p-3.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <Label className="text-xs text-muted-foreground flex items-center gap-1.5">
                <Music className="size-3.5" /> {t.vsMusic}
              </Label>
              <input
                ref={musicInputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => pickMusic(e.target.files)}
              />
              <Button
                variant="secondary"
                size="sm"
                className="h-8 text-xs gap-1.5"
                onClick={() => musicInputRef.current?.click()}
              >
                <Music className="size-3.5" />
                {t.vsMusicPick}
              </Button>
            </div>

            {music ? (
              <div className="mt-2.5 flex items-center gap-2 rounded-lg bg-secondary px-3 py-2">
                <Music className="size-4 text-primary shrink-0" />
                <span className="text-[12px] font-bold truncate flex-1" dir="ltr">
                  {music.name}
                </span>
                <button
                  onClick={() => setMusic(null)}
                  className="opacity-60 hover:opacity-100"
                  aria-label="حذف آهنگ"
                >
                  <X className="size-4" />
                </button>
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground mt-2">
                {t.vsNoMusic}
              </p>
            )}

            {music && (
              <div className="grid sm:grid-cols-2 gap-4 mt-3">
                <div>
                  <div className="flex items-center justify-between">
                    <Label className="text-[11px] text-muted-foreground flex items-center gap-1">
                      <Music className="size-3" /> {t.vsMusicVol}
                    </Label>
                    <span className="text-[11px] font-bold text-primary">{fa(Math.round(musicVolume * 100))}٪</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={musicVolume}
                    onChange={(e) => setMusicVolume(parseFloat(e.target.value))}
                    className="w-full mt-1.5 accent-[var(--primary)]"
                    dir="ltr"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <Label className="text-[11px] text-muted-foreground flex items-center gap-1">
                      {voiceVolume === 0 ? <VolumeX className="size-3" /> : <Volume2 className="size-3" />} {t.vsVoiceVol}
                    </Label>
                    <span className="text-[11px] font-bold text-primary">{fa(Math.round(voiceVolume * 100))}٪</span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={2}
                    step={0.05}
                    value={voiceVolume}
                    onChange={(e) => setVoiceVolume(parseFloat(e.target.value))}
                    className="w-full mt-1.5 accent-[var(--primary)]"
                    dir="ltr"
                  />
                </div>
                <label className="flex items-center gap-2 text-[12px] font-bold cursor-pointer sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={fadeOut}
                    onChange={(e) => setFadeOut(e.target.checked)}
                    className="size-4 accent-[var(--primary)]"
                  />
                  {t.vsFade} (fade out)
                </label>
              </div>
            )}
          </div>

          {/* generate */}
          <Button
            onClick={generate}
            disabled={busy || !text.trim()}
            className="gorba-grad-bg text-white border-0 gorba-btn-glow h-11 rounded-xl gap-2 text-[15px] font-black"
          >
            {busy ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                {t.vsGenerating}
              </>
            ) : (
              <>
                <Play className="size-4" />
                {t.vsGenerate}
              </>
            )}
          </Button>

          {/* result — waveform player: drag anywhere to scrub */}
          {result && (
            <div className="rounded-xl border bg-background p-3.5 flex flex-col gap-3 gorba-anim-in">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-bold flex items-center gap-1.5">
                  <AudioLines className="size-4 text-primary" />
                  {t.vsOutput}
                </span>
                <a
                  href={result.url}
                  download={`gorba-voice-${new Date(result.createdAt).getTime()}.mp3`}
                  className="text-[12px] font-bold text-primary flex items-center gap-1 hover:underline"
                >
                  <Download className="size-3.5" />
                  {t.vsDownload}
                </a>
              </div>
              <WaveformPlayer src={result.url} title={nowPlaying?.title} />
            </div>
          )}
        </div>

        {/* scrollable output history — the user asked to scroll and review */}
        <div className="rounded-2xl border bg-card p-4 mt-4">
          <div className="flex items-center gap-2 mb-3">
            <History className="size-4 text-primary" />
            <h3 className="text-[13px] font-black">{t.vsHistory}</h3>
            <span className="text-[11px] text-muted-foreground">({fa(history.length)})</span>
          </div>
          {history.length === 0 ? (
            <p className="text-[12px] text-muted-foreground py-3 text-center">{t.vsHistoryEmpty}</p>
          ) : (
            <div className="max-h-[340px] overflow-y-auto pr-1 space-y-2 gorba-scroll-thin">
              {history.map((item) => (
                <div
                  key={item.id}
                  className={cn(
                    "flex items-center gap-2.5 rounded-xl border bg-background px-3 py-2.5",
                    playingId === item.id && "border-primary/60"
                  )}
                >
                  <button
                    onClick={() => playItem(item)}
                    className={cn(
                      "size-9 shrink-0 rounded-full flex items-center justify-center text-white gorba-grad-bg",
                      playingId === item.id && "animate-pulse"
                    )}
                    aria-label={t.play}
                  >
                    {playingId === item.id ? (
                      <VolumeX className="size-4" />
                    ) : (
                      <Play className="size-4" />
                    )}
                  </button>
                  <div className="flex-1 min-w-0">
                    <p className="text-[12px] font-bold truncate">{item.text}</p>
                    <p className="text-[10px] text-muted-foreground">
                      {new Date(item.createdAt).toLocaleString(settings.uiLang === "fa" ? "fa-IR" : "en-US")} · {fmtDuration(item.blob.size)}
                    </p>
                  </div>
                  <a
                    href={URL.createObjectURL(item.blob)}
                    download={`gorba-voice-${item.id}.mp3`}
                    className="p-1.5 rounded-md text-primary hover:bg-primary/10"
                    aria-label={t.vsDownload}
                  >
                    <Download className="size-4" />
                  </a>
                  <button
                    onClick={() => void removeItem(item.id)}
                    className="p-1.5 rounded-md text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10"
                    aria-label={t.vsDelete}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* now playing — full waveform scrub player for the picked history item */}
        {nowPlaying && !result && (
          <div className="rounded-2xl border bg-card p-4 mt-4 gorba-anim-in">
            <div className="flex items-center gap-2 mb-3">
              <AudioLines className="size-4 text-primary" />
              <h3 className="text-[13px] font-black">در حال پخش — بکش تا جابه‌جا شوی</h3>
            </div>
            <WaveformPlayer src={nowPlaying.url} title={nowPlaying.title} onEnded={() => setPlayingId(null)} />
          </div>
        )}

        <p className="text-[11px] text-muted-foreground mt-4 flex items-center gap-1.5">
          <RefreshCw className="size-3" />
          {t.vsTip}
        </p>
      </div>
    </div>
  );
}

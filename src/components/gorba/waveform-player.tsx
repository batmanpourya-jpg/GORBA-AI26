"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Pause, Play } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * GORBA WaveformPlayer — a real waveform with drag-to-scrub.
 * The user asked: "بشه برای صوت را اسکرول کرد و خروجی رو دید"
 * → the whole audio output is drawn as bars, you drag anywhere on it to
 * scrub, and a moving playhead shows where you are. Works with WAV/MP3/OGG.
 */

interface WaveformPlayerProps {
  src: string;
  /** aria/visible title shown above the waveform */
  title?: string;
  /** compact = thinner bars for history lists */
  compact?: boolean;
  className?: string;
  /** fired when playback ends */
  onEnded?: () => void;
}

/** decode audio → mono peak array */
async function computePeaks(url: string, buckets: number): Promise<{ peaks: number[]; duration: number }> {
  const res = await fetch(url);
  const buf = await res.arrayBuffer();
  const Ctx: typeof AudioContext =
    window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  try {
    const audio = await ctx.decodeAudioData(buf);
    const ch = audio.getChannelData(0);
    const step = Math.max(1, Math.floor(ch.length / buckets));
    const peaks: number[] = [];
    for (let i = 0; i < buckets; i++) {
      let max = 0;
      const start = i * step;
      for (let j = start; j < Math.min(start + step, ch.length); j += 8) {
        const v = Math.abs(ch[j]);
        if (v > max) max = v;
      }
      peaks.push(max);
    }
    const norm = Math.max(...peaks, 0.01);
    return { peaks: peaks.map((p) => p / norm), duration: audio.duration };
  } finally {
    void ctx.close();
  }
}

const fmt = (s: number): string => {
  if (!Number.isFinite(s)) return "۰:۰۰";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const fa = (n: string) => n.replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
  return fa(`${m}:${String(sec).padStart(2, "0")}`);
};

export function WaveformPlayer({ src, title, compact, className, onEnded }: WaveformPlayerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number>(0);
  const peaksRef = useRef<number[]>([]);
  const durRef = useRef(0);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0); // 0..1
  const [dur, setDur] = useState(0);
  const [cur, setCur] = useState(0);
  const [rate, setRate] = useState(1);

  // build audio element + decode peaks
  useEffect(() => {
    setReady(false);
    setError(false);
    setProgress(0);
    setCur(0);
    const a = new Audio(src);
    a.preload = "auto";
    audioRef.current = a;
    const onMeta = () => {
      setDur(a.duration || durRef.current);
    };
    const onEnd = () => {
      setPlaying(false);
      setProgress(1);
      setCur(durRef.current);
      onEnded?.();
    };
    a.addEventListener("loadedmetadata", onMeta);
    a.addEventListener("ended", onEnd);
    let alive = true;
    const BARS = compact ? 96 : 160;
    computePeaks(src, BARS)
      .then(({ peaks, duration }) => {
        if (!alive) return;
        peaksRef.current = peaks;
        durRef.current = duration;
        setDur(duration);
        setReady(true);
      })
      .catch(() => {
        if (!alive) return;
        setError(true);
      });
    return () => {
      alive = false;
      a.pause();
      a.removeEventListener("loadedmetadata", onMeta);
      a.removeEventListener("ended", onEnd);
      cancelAnimationFrame(rafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  // draw loop
  const draw = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (cv.width !== w * dpr || cv.height !== h * dpr) {
      cv.width = w * dpr;
      cv.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const peaks = peaksRef.current;
    const n = peaks.length;
    if (n === 0) return;
    const barW = w / n;
    const played = progress;
    for (let i = 0; i < n; i++) {
      const ph = Math.max(2, peaks[i] * (h * 0.82));
      const x = i * barW;
      const isPlayed = i / n <= played;
      // gradient fill for played bars
      ctx.fillStyle = isPlayed ? "#4ade80" : "rgba(148,163,184,0.55)";
      ctx.beginPath();
      ctx.roundRect(x + barW * 0.18, (h - ph) / 2, Math.max(1, barW * 0.64), ph, 2);
      ctx.fill();
    }
    // playhead
    const px = played * w;
    ctx.fillStyle = playing ? "rgba(74,222,128,0.9)" : "rgba(255,255,255,0.75)";
    ctx.fillRect(px - 1, 2, 2, h - 4);
    rafRef.current = requestAnimationFrame(draw);
  }, [progress, playing]);

  useEffect(() => {
    rafRef.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafRef.current);
  }, [draw]);

  // paint immediately when peaks land (RAF may be throttled in background tabs)
  useEffect(() => {
    if (ready) draw();
  }, [ready, draw]);

  // audio time updates
  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    let alive = true;
    const tick = () => {
      if (!alive) return;
      if (durRef.current > 0) {
        setProgress(Math.min(1, a.currentTime / durRef.current));
        setCur(a.currentTime);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    if (playing) {
      rafRef.current = requestAnimationFrame(tick);
    }
    return () => {
      alive = false;
      cancelAnimationFrame(rafRef.current);
    };
  }, [playing]);

  const toggle = () => {
    const a = audioRef.current;
    if (!a) return;
    if (playing) {
      a.pause();
      setPlaying(false);
    } else {
      a.playbackRate = rate;
      void a.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    }
  };

  // drag/click to scrub
  const seekTo = (clientX: number, el: HTMLCanvasElement) => {
    const rect = el.getBoundingClientRect();
    // RTL pages still treat audio LTR inside the canvas
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const a = audioRef.current;
    if (a && durRef.current > 0) {
      a.currentTime = ratio * durRef.current;
      setProgress(ratio);
      setCur(ratio * durRef.current);
    }
  };

  const dragging = useRef(false);
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragging.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekTo(e.clientX, e.currentTarget);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragging.current) seekTo(e.clientX, e.currentTarget);
  };
  const onPointerUp = () => {
    dragging.current = false;
  };

  const cycleRate = () => {
    const next = rate === 1 ? 1.5 : rate === 1.5 ? 2 : rate === 2 ? 0.5 : 1;
    setRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  };

  return (
    <div className={cn("flex flex-col gap-2", className)} dir="ltr">
      {(title || !compact) && (
        <div className="flex items-center justify-between text-[11px] text-muted-foreground" dir="rtl">
          <span className="font-bold flex items-center gap-1">{title}</span>
          <button
            onClick={cycleRate}
            className="rounded-md px-2 py-0.5 font-black text-primary hover:bg-primary/10 transition-colors"
            aria-label="تغییر سرعت پخش"
          >
            {rate}×
          </button>
        </div>
      )}
      <div className="flex items-center gap-2.5">
        <button
          onClick={toggle}
          disabled={!ready || error}
          className={cn(
            "shrink-0 size-9 rounded-full flex items-center justify-center text-white gorba-grad-bg transition-transform active:scale-95",
            (!ready || error) && "opacity-40"
          )}
          aria-label={playing ? "مکث" : "پخش"}
        >
          {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
        </button>
        <div className="relative flex-1 h-14 rounded-xl border bg-background/60 overflow-hidden">
          {error ? (
            <div className="absolute inset-0 flex items-center justify-center text-[11px] text-muted-foreground">
              نمایش شکل موج ممکن نشد — پخش‌کنندهٔ معمولی فعال است
              <audio src={src} controls className="hidden" />
            </div>
          ) : !ready ? (
            <div className="absolute inset-0 flex items-center justify-center">
              <Loader2 className="size-4 animate-spin text-primary" />
            </div>
          ) : (
            <canvas
              ref={canvasRef}
              className="w-full h-full cursor-pointer touch-none"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              aria-label="نمودار صوت — برای جابه‌جایی بکش"
            />
          )}
        </div>
        <span className="shrink-0 text-[11px] font-bold tabular-nums text-muted-foreground w-16 text-center" dir="ltr">
          {fmt(cur)} / {fmt(dur)}
        </span>
      </div>
      {/* hidden fallback audio for browsers without decodeAudioData support */}
      {error && <audio src={src} controls className="w-full" />}
    </div>
  );
}

"use client";

import { useGORBA } from "./store";
import { toast } from "sonner";

/** Notification helpers that respect the settings.notifications preference. */
export const notify = {
  success(message: string) {
    if (useGORBA.getState().settings.notifications) toast.success(message);
  },
  info(message: string) {
    if (useGORBA.getState().settings.notifications) toast(message);
  },
  error(message: string) {
    // Errors always show — they are actionable, not noise
    toast.error(message);
  },
};

let audioCtx: AudioContext | null = null;

/** Tiny UI blip; respects settings.soundEnabled. */
export function blip(kind: "send" | "receive" = "send") {
  const { soundEnabled } = useGORBA.getState().settings;
  if (!soundEnabled) return;
  try {
    audioCtx = audioCtx ?? new AudioContext();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.value = kind === "send" ? 660 : 520;
    gain.gain.setValueAtTime(0.06, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.16);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.18);
  } catch {
    /* audio not available */
  }
}

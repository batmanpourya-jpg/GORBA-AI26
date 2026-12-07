import { NextRequest } from "next/server";
import { execFile, spawn } from "child_process";
import { promisify } from "util";
import { mkdtemp, rm, writeFile, readFile, unlink } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { withZAI } from "@/lib/gorba/server";
import { getUser, parseUserSettings, unauthorized } from "@/lib/gorba/auth";
import { pcmToWav, parseDataUrl, TTS_VOICES } from "@/lib/gorba/av";
import { safe } from "@/lib/gorba/safe";

export const maxDuration = 300;
const execFileAsync = promisify(execFile);

async function ffprobeDuration(path: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1",
      path,
    ]);
    return parseFloat(stdout.trim()) || 0;
  } catch {
    return 0;
  }
}

/**
 * Text-to-speech mixed over the user's own music → downloadable mp3.
 * Body: {text, voice?, speed?, musicDataUrl?, musicVolume?, voiceVolume?, fadeOut?}
 */
async function POST_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();

  const {
    text,
    voice,
    speed,
    musicDataUrl,
    musicVolume = 0.25,
    voiceVolume = 1,
    fadeOut = true,
  } = (await req.json()) as {
    text: string;
    voice?: string;
    speed?: number;
    musicDataUrl?: string;
    musicVolume?: number;
    voiceVolume?: number;
    fadeOut?: boolean;
  };

  if (!text?.trim()) return Response.json({ error: "متن لازم است" }, { status: 400 });

  const chosenVoice =
    voice && (TTS_VOICES as readonly string[]).includes(voice) ? voice : undefined;

  let dir: string | null = null;
  try {
    // ── 1. generate TTS (raw pcm → wav) — with patient auto-retry through
    // provider throttling (the studio must produce output, not errors) ──
    const isThrottled = (m: string) =>
      m.includes("429") || m.toLowerCase().includes("too many requests");
    const isTransient = (m: string) => {
      const low = m.toLowerCase();
      return (
        ["401", "402", "500", "502", "503"].some((c) => m.includes(c)) ||
        low.includes("timeout") ||
        low.includes("econnreset") ||
        low.includes("socket hang up")
      );
    };
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    const MAX_TTS_TRIES = 2; // ≈ 1 min — then the local voice engine takes over
    let response: Response | null = null;
    let ttsErr = "";
    for (let attempt = 1; attempt <= MAX_TTS_TRIES; attempt++) {
      try {
        response = (await withZAI((zai) =>
          zai.audio.tts.create({
            input: text.slice(0, 1500),
            ...(chosenVoice ? { voice: chosenVoice } : {}),
            ...(speed && speed >= 0.5 && speed <= 2 ? { speed } : {}),
          })
        )) as unknown as Response;
        if (response && typeof response.ok === "boolean" && response.ok) break;
        ttsErr = `TTS API error ${response?.status ?? "?"}`;
        if (response && typeof response.ok === "boolean" && response.status === 429 && attempt < MAX_TTS_TRIES) {
          await sleep(30_000);
          continue;
        }
        break;
      } catch (e) {
        ttsErr = e instanceof Error ? e.message : String(e);
        if ((isThrottled(ttsErr) || isTransient(ttsErr)) && attempt < MAX_TTS_TRIES) {
          await sleep(30_000);
          continue;
        }
        break;
      }
    }

    if (!response || typeof response.ok !== "boolean") {
      ttsErr = "پاسخ نامعتبر از سرویس صدا";
      response = null;
    }
    if (response && !response.ok) {
      const errText = await response.text().catch(() => "");
      const raw = `TTS API error ${response.status}: ${errText.slice(0, 200)}`;
      ttsErr = isThrottled(raw)
        ? "سرویس صدا شلوغ بود — با موتور صدای محلی ادامه می‌دهم"
        : raw;
      response = null;
    }

    dir = await mkdtemp(join(tmpdir(), "gorba-audio-"));
    const voicePath = join(dir, "voice.wav");

    if (response && response.ok) {
      const raw = Buffer.from(await response.arrayBuffer());
      const isWav = raw.length > 44 && raw.toString("ascii", 0, 4) === "RIFF";
      const voiceWav = isWav ? raw : pcmToWav(raw);
      await writeFile(voicePath, voiceWav);
    } else {
      // ── LOCAL VOICE ENGINE — the studio must ALWAYS produce audio ──
      // espeak-ng has Persian support; ffmpeg softens it into a warm voice.
      console.error("tts-music provider unavailable → local voice:", ttsErr);
      const rawPath = join(dir, "voice-raw.wav");
      const wpm = Math.round(150 * (typeof speed === "number" ? speed : 1));
      await new Promise<void>((resolve, reject) => {
        const child = spawn(
          "espeak-ng",
          ["-v", "fa", "-s", String(wpm), "-p", "42", "-a", "185", "-w", rawPath, text.slice(0, 1500)],
          { timeout: 60_000 }
        );
        child.on("error", reject);
        child.on("close", (c) => (c === 0 ? resolve() : reject(new Error(`espeak exit ${c}`))));
      });
      await new Promise<void>((resolve, reject) => {
        const child = spawn(
          "ffmpeg",
          [
            "-hide_banner", "-loglevel", "error", "-y",
            "-i", rawPath,
            "-af", "aecho=0.7:0.72:55:0.22,bass=g=3,treble=g=-1.5",
            "-ar", "24000", "-ac", "1",
            voicePath,
          ],
          { timeout: 60_000 }
        );
        child.on("error", reject);
        child.on("close", (c) => (c === 0 ? resolve() : reject(new Error(`ffmpeg exit ${c}`))));
      });
      await unlink(rawPath).catch(() => undefined);
    }

    const voiceDur = await ffprobeDuration(voicePath);
    const vv = Math.min(2, Math.max(0.2, voiceVolume || 1));

    // ── 2. no music → compact mp3 only (smaller download on slow networks) ──
    const music = musicDataUrl ? parseDataUrl(musicDataUrl) : null;
    if (!music || music.buffer.length < 1000) {
      const outPath = join(dir, "out.mp3");
      await execFileAsync("ffmpeg", [
        "-y", "-hide_banner", "-loglevel", "error",
        "-i", voicePath,
        "-codec:a", "libmp3lame", "-b:a", "128k",
        outPath,
      ]);
      const mp3 = await readFile(outPath);
      return new Response(new Uint8Array(mp3), {
        headers: {
          "Content-Type": "audio/mpeg",
          "Cache-Control": "no-store",
          "Content-Disposition": 'inline; filename="gorba-voice.mp3"',
        },
      });
    }

    // ── 3. loop the user's music under the voice, mix, fade out ──
    const ext = (music.mime.split("/")[1] || "mp3").replace(/[^a-z0-9]/gi, "").slice(0, 8) || "mp3";
    const musicPath = join(dir, `music.${ext}`);
    await writeFile(musicPath, music.buffer);

    const mv = Math.min(1, Math.max(0, musicVolume || 0));
    let musicChain = `[0:a]volume=${mv.toFixed(2)}`;
    if (fadeOut && voiceDur > 4) {
      const fadeStart = Math.max(0.5, voiceDur - 2.5);
      musicChain += `,afade=t=out:st=${fadeStart.toFixed(2)}:d=2.5`;
    }
    musicChain += "[m]";

    const outPath = join(dir, "out.mp3");
    await execFileAsync("ffmpeg", [
      "-y", "-hide_banner", "-loglevel", "error",
      "-stream_loop", "-1", "-i", musicPath,   // input 0: looped music
      "-i", voicePath,                          // input 1: voice
      "-filter_complex",
      `${musicChain};[1:a]volume=${vv.toFixed(2)}[v];[v][m]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[mx]`,
      "-map", "[mx]",
      "-codec:a", "libmp3lame", "-b:a", "128k",
      outPath,
    ]);

    const mp3 = await readFile(outPath);
    return new Response(new Uint8Array(mp3), {
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "no-store",
        "Content-Disposition": 'inline; filename="gorba-voice-music.mp3"',
      },
    });
  } catch (err) {
    console.error("tts-music route error:", err);
    return Response.json(
      { error: err instanceof Error ? err.message : "خطای ساخت فایل صوتی" },
      { status: 502 }
    );
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const POST = safe(POST_impl, "api/tts-music");

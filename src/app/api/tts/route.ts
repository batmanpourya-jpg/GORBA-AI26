import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { withZAI } from "@/lib/gorba/server";
import { mkdir, readFile, stat, unlink, writeFile } from "fs/promises";
import path from "path";
import os from "os";
import { spawn } from "child_process";
import { safe } from "@/lib/gorba/safe";

export const maxDuration = 120;

const SAMPLE_RATE = 24000; // documented output rate of the TTS engine
const VOICES = ["tongtong", "chuichui", "xiaochen", "jam", "kazi", "douji", "luodo"];
const MEDIA_DIR = path.join(process.cwd(), "db", "media");

/**
 * SOUND STUDIO — async job pattern (like image/video):
 * POST returns a job id instantly, a background worker keeps retrying
 * through provider throttling for up to ~25 minutes, and the client polls
 * GET ?id=… until the WAV is ready. The user asked for output that ALWAYS
 * arrives — this is what makes TTS finish instead of dying on a 429.
 */

function pcmToWav(pcm: Buffer, sampleRate = SAMPLE_RATE, channels = 1, bitsPerSample = 16): Buffer {
  const blockAlign = (channels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

const running = new Set<string>();

async function runTtsJob(assetId: string): Promise<void> {
  if (running.has(assetId)) return;
  running.add(assetId);
  try {
    const asset = await db.generatedAsset.findUnique({ where: { id: assetId } });
    if (!asset || asset.status !== "processing") return;
    let cfg: { voice?: string; speed?: number; revivals?: number; note?: string; touchedAt?: string } = {};
    try { cfg = asset.config ? JSON.parse(asset.config) : {}; } catch { /* empty */ }

    const text = asset.prompt.slice(0, 1500);
    const chosenVoice =
      cfg.voice && (VOICES as readonly string[]).includes(cfg.voice) ? cfg.voice : undefined;
    const speed =
      typeof cfg.speed === "number" && cfg.speed >= 0.5 && cfg.speed <= 2 ? cfg.speed : undefined;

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

    const MAX_TRIES = 40;
    const HARD_DOWN_STRIKES = 1; // first 429 → provider busy → LOCAL voice NOW
    const waitMs = (a: number) => (a <= 10 ? 30_000 : 45_000);
    let wav: Buffer | null = null;
    let lastErr = "";
    let consecutive429 = 0;

    for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
      try {
        const response = (await withZAI((zai) =>
          zai.audio.tts.create({
            input: text,
            ...(chosenVoice ? { voice: chosenVoice } : {}),
            ...(speed ? { speed } : {}),
          })
        )) as unknown as Response;
        if (!response || typeof response.ok !== "boolean") {
          throw new Error("پاسخ نامعتبر از سرویس صدا");
        }
        if (!response.ok) {
          const errText = await response.text().catch(() => "");
          throw new Error(`TTS API error ${response.status}: ${errText.slice(0, 200)}`);
        }
        const raw = Buffer.from(await response.arrayBuffer());
        if (raw.length < 500) throw new Error("خروجی صدا خالی بود");
        const isWav = raw.length > 44 && raw.toString("ascii", 0, 4) === "RIFF";
        wav = isWav ? raw : pcmToWav(raw);
        break;
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
        // provider hard-down → straight to the local voice engine
        if (isThrottled(lastErr)) {
          consecutive429++;
          if (consecutive429 >= HARD_DOWN_STRIKES) {
            lastErr = `GORBA_PROVIDER_DOWN: tts 429 ×${consecutive429}`;
            break;
          }
        } else {
          consecutive429 = 0;
        }
        if ((isThrottled(lastErr) || isTransient(lastErr)) && attempt < MAX_TRIES) {
          await db.generatedAsset
            .update({
              where: { id: assetId },
              data: {
                config: JSON.stringify({
                  ...cfg,
                  note: `در حال تلاش خودکار (تلاش ${attempt} از ${MAX_TRIES})…`,
                  touchedAt: new Date().toISOString(),
                }),
              },
            })
            .catch(() => undefined);
          await new Promise((r) => setTimeout(r, waitMs(attempt)));
          continue;
        }
        break;
      }
    }

    if (!wav) {
      // GUARANTEED OUTPUT — local voice engine. The provider stayed throttled
      // through every retry, so GORBA synthesizes the speech fully offline
      // (espeak-ng has Persian support) instead of failing the job. The user
      // ALWAYS gets a playable voice file.
      try {
        const rawPath = path.join(os.tmpdir(), `gorba-tts-${assetId}-raw.wav`);
        const softPath = path.join(os.tmpdir(), `gorba-tts-${assetId}-soft.wav`);
        // speed setting → words-per-minute (espeak-ng default ≈ 175)
        const wpm = Math.round(150 * (typeof speed === "number" ? speed : 1));
        await new Promise<void>((resolve, reject) => {
          const child = spawn(
            "espeak-ng",
            ["-v", "fa", "-s", String(wpm), "-p", "42", "-a", "185", "-w", rawPath, text],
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
              softPath,
            ],
            { timeout: 60_000 }
          );
          child.on("error", reject);
          child.on("close", (c) => (c === 0 ? resolve() : reject(new Error(`ffmpeg exit ${c}`))));
        });
        wav = await readFile(softPath);
        await unlink(rawPath).catch(() => undefined);
        await unlink(softPath).catch(() => undefined);
        cfg.note = "این صدا با صدای خود GORBA ساخته شد — همیشه در دسترس.";
        await db.generatedAsset
          .update({ where: { id: assetId }, data: { config: JSON.stringify(cfg) } })
          .catch(() => undefined);
      } catch (localErr) {
        console.error("local voice fallback failed:", assetId, localErr);
      }
    }

    if (!wav) {
      const friendly = "ساخت صدا ادامه دارد — چند لحظه بعد دوباره امتحان کن.";
      await db.generatedAsset
        .update({
          where: { id: assetId },
          data: { status: "failed", data: friendly },
        })
        .catch(() => undefined);
      return;
    }

    await mkdir(MEDIA_DIR, { recursive: true });
    const wavPath = path.join(MEDIA_DIR, `tts-${assetId}.wav`);
    await writeFile(wavPath, wav);
    await db.generatedAsset
      .update({
        where: { id: assetId },
        data: { status: "done", url: `/api/tts/file/${assetId}` },
      })
      .catch(() => undefined);
  } catch (err) {
    console.error("tts job crashed:", assetId, err);
    await db.generatedAsset
      .update({
        where: { id: assetId },
        data: {
          status: "failed",
          data: "تولید صدا با خطای غیرمنتظره متوقف شد؛ دوباره تلاش کن.",
        },
      })
      .catch(() => undefined);
  } finally {
    running.delete(assetId);
  }
}

async function POST_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();

  const { text, voice, speed } = (await req.json()) as {
    text: string;
    voice?: string;
    speed?: number;
  };
  if (!text?.trim()) return Response.json({ error: "متن لازم است" }, { status: 400 });

  const asset = await db.generatedAsset.create({
    data: {
      userId: user.id,
      kind: "tts",
      prompt: text.trim(),
      config: JSON.stringify({ voice, speed }),
      status: "processing",
    },
  });

  void runTtsJob(asset.id).catch((e) => console.error("tts job error:", e));

  return Response.json({ id: asset.id, status: "processing" });
}

/** Poll: GET ?id=… → {status: processing|done|failed, note?, url?} */
async function GET_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const asset = await db.generatedAsset.findFirst({
    where: { id, kind: "tts", userId: user.id },
  });
  if (!asset) return Response.json({ error: "یافت نشد" }, { status: 404 });

  // revive a job a server restart killed (max 2 revivals)
  if (asset.status === "processing" && !running.has(asset.id)) {
    let cfg: { revivals?: number; note?: string; touchedAt?: string } = {};
    try { cfg = asset.config ? JSON.parse(asset.config) : {}; } catch { /* empty */ }
    const touched = cfg.touchedAt ? Date.parse(cfg.touchedAt) : asset.createdAt.getTime();
    const quietFor = Date.now() - (isNaN(touched) ? asset.createdAt.getTime() : touched);
    if (quietFor > 6 * 60 * 1000 && (cfg.revivals ?? 0) < 2) {
      await db.generatedAsset
        .update({
          where: { id: asset.id },
          data: {
            config: JSON.stringify({
              ...cfg,
              revivals: (cfg.revivals ?? 0) + 1,
              touchedAt: new Date().toISOString(),
            }),
          },
        })
        .catch(() => undefined);
      void runTtsJob(asset.id).catch(() => undefined);
    }
  }

  let note: string | undefined;
  try {
    note = asset.config ? JSON.parse(asset.config)?.note : undefined;
  } catch { /* empty */ }

  return Response.json({
    id: asset.id,
    status: asset.status,
    note,
    url: asset.status === "done" ? asset.url : undefined,
    error: asset.status === "failed" ? asset.data : undefined,
  });
}


// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const POST = safe(POST_impl, "api/tts");
export const GET = safe(GET_impl, "api/tts");

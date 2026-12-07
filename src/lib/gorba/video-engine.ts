import { spawn } from "child_process";
import { mkdir, readFile, readdir, unlink, writeFile } from "fs/promises";
import path from "path";
import { db } from "@/lib/db";
import { getZAI } from "@/lib/gorba/server";
import { geminiPollVideo, geminiStartVideo } from "@/lib/gorba/gemini";

/**
 * Background video engine:
 *  - generates clips sequentially (10s/5s for the built-in provider, 8s for Veo)
 *  - keeps continuity by feeding the last frame of each clip as the reference
 *    image for the next clip (image-to-video)
 *  - stitches all clips into one mp4 with ffmpeg and stores it under db/media
 */

const MEDIA_DIR = path.join(process.cwd(), "db", "media");
const running = new Set<string>();

async function ensureMediaDir() {
  await mkdir(MEDIA_DIR, { recursive: true });
}

function ffmpeg(args: string[], timeoutMs = 120000): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], {
      timeout: timeoutMs,
    });
    let stderr = "";
    child.stderr?.on("data", (d) => {
      stderr += String(d);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exit ${code}: ${stderr.slice(0, 300)}`));
    });
  });
}

async function extractLastFrame(videoPath: string, outPng: string): Promise<boolean> {
  try {
    await ffmpeg(["-sseof", "-0.5", "-i", videoPath, "-update", "1", "-frames:v", "1", outPng], 30000);
    return true;
  } catch {
    return false;
  }
}

/** does this file contain an audio stream? (provider clips sometimes don't) */
function hasAudioStream(file: string): Promise<boolean> {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(
      "ffprobe",
      ["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_type", "-of", "csv=p=0", file],
      { timeout: 15000 }
    );
    child.stdout?.on("data", (d) => (out += String(d)));
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0 && out.includes("audio")));
  });
}

/**
 * Bring every clip to identical codec parameters (h264 1280x720@30 + aac
 * 44100 stereo) so the concat demuxer can merge them with -c copy.
 * Clips without an audio track get silent audio injected — this is what
 * previously made long-video stitching fail with filter errors.
 */
async function normalizeClip(
  src: string,
  dst: string,
  withAudio: boolean,
  hasAudio: boolean
): Promise<void> {
  const vf = "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30";
  const vEnc = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p"];
  let args: string[];
  if (withAudio && hasAudio) {
    args = ["-i", src, "-vf", vf, ...vEnc, "-c:a", "aac", "-ar", "44100", "-ac", "2", "-b:a", "128k", "-shortest", dst];
  } else if (withAudio) {
    // no audio in source → inject silence so every segment has the same layout
    args = [
      "-i", src,
      "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
      "-vf", vf,
      "-map", "0:v:0", "-map", "1:a:0",
      ...vEnc,
      "-c:a", "aac", "-ar", "44100", "-ac", "2", "-b:a", "128k",
      "-shortest",
      dst,
    ];
  } else {
    args = ["-i", src, "-vf", vf, "-an", ...vEnc, dst];
  }
  await ffmpeg(args, 180000);
}

async function stitchClips(clips: string[], outPath: string, withAudio: boolean): Promise<void> {
  // 1) normalize every clip to identical parameters (fixes missing-audio,
  //    resolution and fps mismatches that broke long videos)
  const norms: string[] = [];
  for (let i = 0; i < clips.length; i++) {
    const dst = clips[i].replace(/\.mp4$/, `-norm.mp4`);
    const audio = withAudio ? await hasAudioStream(clips[i]) : false;
    await normalizeClip(clips[i], dst, withAudio, audio);
    norms.push(dst);
  }

  // 2) lossless concat of the normalized segments
  const listFile = outPath.replace(/\.mp4$/, "-list.txt");
  const listBody = norms.map((n) => `file '${n.replace(/'/g, "'\\''")}'`).join("\n");
  await writeFile(listFile, listBody, "utf8");
  try {
    await ffmpeg(["-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", "-movflags", "+faststart", outPath], 120000);
  } catch {
    // extremely defensive fallback: re-encode the concat
    await ffmpeg(
      ["-f", "concat", "-safe", "0", "-i", listFile, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
       ...(withAudio ? ["-c:a", "aac", "-b:a", "128k"] : ["-an"]), "-movflags", "+faststart", outPath],
      300000
    );
  } finally {
    for (const n of norms) await unlink(n).catch(() => undefined);
    await unlink(listFile).catch(() => undefined);
  }
}

interface JobConfig {
  style?: string;
  aspect?: string;
  duration?: number;
  quality?: string;
  withAudio?: boolean;
  original?: string;
  size?: string;
  imageDataUrl?: string;
  provider?: "gorba" | "gemini";
  plan?: number[];
}

async function setProgress(
  jobId: string,
  stage: string,
  done: number,
  total: number,
  extra?: Record<string, unknown>
) {
  await db.videoJob
    .update({
      where: { id: jobId },
      data: {
        progress: JSON.stringify({ stage, done, total, ...extra }),
        updatedAt: new Date(),
      },
    })
    .catch(() => undefined);
}

async function generateOneClip(opts: {
  provider: "gorba" | "gemini";
  apiKey?: string;
  prompt: string;
  segLen: number;
  size: string;
  quality: string;
  withAudio: boolean;
  imageDataUrl?: string;
  outPath: string;
}): Promise<void> {
  if (opts.provider === "gemini" && opts.apiKey) {
    const { operationName } = await geminiStartVideo(
      opts.apiKey,
      opts.prompt,
      opts.size === "720x1280" ? "9:16" : "16:9",
      opts.segLen,
      opts.imageDataUrl
    );
    const deadline = Date.now() + 12 * 60 * 1000;
    while (Date.now() < deadline) {
      const poll = await geminiPollVideo(opts.apiKey, operationName);
      if (poll.done) {
        if (poll.error) throw new Error(poll.error);
        if (!poll.videoBase64) throw new Error("خروجی ویدیو خالی بود");
        await writeFile(opts.outPath, Buffer.from(poll.videoBase64, "base64"));
        return;
      }
      await new Promise((r) => setTimeout(r, 10000));
    }
    throw new Error("مدت انتظار تولید ویدیوی Gemini به پایان رسید");
  }

  // built-in provider
  const zai = await getZAI();
  // create with resilience: 429 → polite backoff retries;
  // content-filter false positive on Persian text → one English retry
  const isRateLimited = (s: string) =>
    s.includes("429") || s.toLowerCase().includes("too many requests");
  const isFilter = (s: string) =>
    s.includes("1301") ||
    s.toLowerCase().includes("contentfilter") ||
    s.toLowerCase().includes("content_filter");

  let createPrompt = opts.prompt;
  let translated = false;
  const create = await (async (): Promise<{ id?: string; task_status?: string }> => {
    for (let attempt = 1; ; attempt++) {
      try {
        return (await zai.video.generations.create({
          prompt: createPrompt,
          quality: opts.quality === "speed" ? "speed" : "quality",
          with_audio: Boolean(opts.withAudio),
          duration: opts.segLen === 10 ? 10 : 5,
          size: opts.size,
          ...(opts.imageDataUrl ? { image_url: opts.imageDataUrl } : {}),
        })) as { id?: string; task_status?: string };
      } catch (e) {
        const raw = e instanceof Error ? e.message : String(e);
        if (isRateLimited(raw) && attempt < 5) {
          // too many requests → wait politely and retry (8s, 20s, 40s, 60s)
          await new Promise((r) =>
            setTimeout(r, attempt === 1 ? 8_000 : attempt === 2 ? 20_000 : attempt === 3 ? 40_000 : 60_000)
          );
          continue;
        }
        if (isFilter(raw) && !translated) {
          try {
            const tr = (await zai.chat.completions.create({
              messages: [
                {
                  role: "system",
                  content:
                    "Translate the user's video scene prompt into concise, safe, descriptive English. Keep only the visual content. Output the English prompt only, max 60 words.",
                },
                { role: "user", content: opts.prompt },
              ],
            })) as { choices?: { message?: { content?: string } }[] };
            const en = tr?.choices?.[0]?.message?.content?.trim().replace(/^["']|["']$/g, "");
            if (en) {
              createPrompt = en;
              translated = true;
              continue;
            }
          } catch {
            // translation unavailable → fall through to the original error
          }
        }
        throw e;
      }
    }
  })();
  if (!create?.id) throw new Error("سرویس ویدیو شناسه تسک برنگرداند");

  const deadline = Date.now() + 12 * 60 * 1000;
  while (Date.now() < deadline) {
    const result = (await zai.async.result.query(create.id)) as {
      task_status?: string;
      video_result?: { url: string }[];
      video_url?: string;
      url?: string;
      fail_reason?: string;
    };
    if (result.task_status === "SUCCESS") {
      const url = result.video_result?.[0]?.url ?? result.video_url ?? result.url;
      if (!url) throw new Error("خروجی ویدیو یافت نشد");
      const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
      if (!res.ok) throw new Error(`دانلود کلیپ ناموفق بود (${res.status})`);
      const buf = Buffer.from(await res.arrayBuffer());
      await writeFile(opts.outPath, buf);
      return;
    }
    if (result.task_status === "FAIL") {
      throw new Error(result.fail_reason ?? "تولید کلیپ ناموفق بود");
    }
    await new Promise((r) => setTimeout(r, 8000));
  }
  throw new Error("مدت انتظار تولید ویدیو به پایان رسید (تایم‌اوت)");
}

export async function runVideoJob(jobId: string): Promise<void> {
  if (running.has(jobId)) return;
  running.add(jobId);
  await ensureMediaDir();

  const job = await db.videoJob.findUnique({ where: { id: jobId } });
  if (!job || job.status !== "processing") {
    running.delete(jobId);
    return;
  }

  let config: JobConfig = {};
  try {
    config = job.config ? JSON.parse(job.config) : {};
  } catch { /* empty */ }

  const provider = config.provider === "gemini" ? "gemini" : "gorba";
  const plan = config.plan?.length ? config.plan : [5];
  const withAudio = config.withAudio !== false;
  const size = config.size ?? "1280x720";
  const quality = config.quality ?? "quality";
  // Persian prompts can false-positive the upstream content filter and video
  // models follow English better — translate once per job (Arabic-script check).
  let basePrompt = job.prompt;
  if (/[\u0600-\u06FF]/.test(basePrompt)) {
    try {
      const zaiTr = await getZAI();
      const tr = (await zaiTr.chat.completions.create({
        messages: [
          {
            role: "system",
            content:
              "Translate the user's video scene description into concise, vivid, safe English. Keep only the visual content: subject, action, setting, light, mood. Output the English prompt only, max 60 words.",
          },
          { role: "user", content: basePrompt },
        ],
      })) as { choices?: { message?: { content?: string } }[] };
      const en = tr?.choices?.[0]?.message?.content?.trim().replace(/^["']|["']$/g, "");
      if (en) basePrompt = en;
    } catch (e) {
      console.error("video prompt translate failed, using original:", e);
    }
  }

  // per-user Gemini key
  let geminiKey: string | undefined;
  if (provider === "gemini" && job.userId) {
    const owner = await db.user.findUnique({ where: { id: job.userId } });
    try {
      geminiKey = owner ? JSON.parse(owner.settingsJson || "{}")?.geminiApiKey : undefined;
    } catch { /* no key */ }
  }
  if (provider === "gemini" && !geminiKey) {
    await db.videoJob.update({
      where: { id: jobId },
      data: { status: "failed", error: "کلید Gemini یافت نشد؛ آن را در تنظیمات ذخیره کن." },
    });
    running.delete(jobId);
    return;
  }

  const clips: string[] = [];
  try {
    for (let i = 0; i < plan.length; i++) {
      const segLen = plan[i];
      const outPath = path.join(MEDIA_DIR, `${jobId}-seg${i}.mp4`);

      // continuity: use last frame of previous clip as image reference
      let imageDataUrl: string | undefined = i === 0 ? config.imageDataUrl : undefined;
      if (i > 0 && clips[i - 1]) {
        const framePath = path.join(MEDIA_DIR, `${jobId}-lastframe.png`);
        const ok = await extractLastFrame(clips[i - 1], framePath);
        if (ok) {
          const buf = await readFile(framePath);
          imageDataUrl = `data:image/png;base64,${buf.toString("base64")}`;
        }
        await unlink(framePath).catch(() => undefined);
      }

      const segPrompt =
        i === 0
          ? basePrompt
          : `${basePrompt} — direct continuation of the previous scene, same style, same lighting, same characters; smooth motion starting from the previous final frame.`;

      await setProgress(jobId, `segment-${i}`, i, plan.length, {
        note: `در حال ساخت نامه ${i + 1} از ${plan.length} (${segLen} ثانیه)`,
      });

      await generateOneClip({
        provider,
        apiKey: geminiKey,
        prompt: segPrompt,
        segLen,
        size,
        quality,
        withAudio,
        imageDataUrl,
        outPath,
      });
      clips.push(outPath);
    }
  } catch (err) {
    // Gemini needs the key per-clip; re-run only if we crashed for that reason
    const msg = err instanceof Error ? err.message : String(err);
    await db.videoJob.update({
      where: { id: jobId },
      data: { status: "failed", error: msg, updatedAt: new Date() },
    });
    for (const c of clips) await unlink(c).catch(() => undefined);
    running.delete(jobId);
    return;
  }

  try {
    await setProgress(jobId, "stitching", plan.length, plan.length, {
      note: `متصل کردن ${plan.length} نامه به یکدیگر…`,
    });
    const outPath = path.join(MEDIA_DIR, `${jobId}.mp4`);
    await stitchClips(clips, outPath, withAudio);
    for (const c of clips) await unlink(c).catch(() => undefined);

    await db.videoJob.update({
      where: { id: jobId },
      data: {
        status: "done",
        resultUrl: `/api/video/file/${jobId}`,
        progress: JSON.stringify({
          stage: "done",
          done: plan.length,
          total: plan.length,
        }),
        updatedAt: new Date(),
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // If stitching fails but at least one clip exists, keep the first clip
    if (clips.length > 0) {
      const fallback = clips[0];
      await db.videoJob.update({
        where: { id: jobId },
        data: {
          status: "done",
          resultUrl: `/api/video/file/${jobId}`,
          error: `اتصال نامه‌ها ناموفق بود (${msg.slice(0, 120)}); فقط نامه اول نگه داشته شد.`,
          progress: JSON.stringify({ stage: "done-partial", done: 1, total: plan.length }),
          updatedAt: new Date(),
        },
      });
      await stitchFallbackSingle(fallback, path.join(MEDIA_DIR, `${jobId}.mp4`));
      for (const c of clips) await unlink(c).catch(() => undefined);
    } else {
      await db.videoJob.update({
        where: { id: jobId },
        data: { status: "failed", error: msg, updatedAt: new Date() },
      });
    }
  }
  running.delete(jobId);
}

async function stitchFallbackSingle(src: string, dest: string) {
  try {
    await ffmpeg(["-i", src, "-c", "copy", dest], 60000);
  } catch {
    await ffmpeg(
      ["-i", src, "-c:v", "libx264", "-preset", "veryfast", "-c:a", "aac", dest],
      120000
    ).catch(() => undefined);
  }
}

/** Marks abandoned processing jobs as failed (server restarted mid-job). */
export async function reapStaleJobs() {
  try {
    const stale = await db.videoJob.findMany({
      where: { status: "processing" },
    });
    const now = Date.now();
    for (const j of stale) {
      if (now - j.updatedAt.getTime() > 20 * 60 * 1000 && !running.has(j.id)) {
        await db.videoJob.update({
          where: { id: j.id },
          data: {
            status: "failed",
            error: "پردازش متوقف شد (ری‌استارت سرور). دوباره تلاش کن.",
          },
        });
      }
    }
  } catch { /* ignore */ }
}

export async function listMediaFiles(): Promise<string[]> {
  try {
    return await readdir(MEDIA_DIR);
  } catch {
    return [];
  }
}

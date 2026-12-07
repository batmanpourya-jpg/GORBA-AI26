import { mkdir, rename, unlink, writeFile } from "fs/promises";
import path from "path";
import { spawn } from "child_process";
import sharp from "sharp";
import { getZAI } from "@/lib/gorba/server";
import { renderLocalArt, paletteKeyOf } from "@/lib/gorba/gorba-art";
import { buildMotionVideo, renderMotionStill } from "@/lib/gorba/motion-scenes";
import { buildAICinema } from "@/lib/gorba/ai-cinema";

/**
 * GORBA Cinematic engine — the guaranteed-output video path.
 *
 * When the true video provider stays throttled (429), this engine builds a
 * real, watchable mp4 anyway. Tier order follows the USER'S OWN VERDICT:
 *   1. VECTOR MOTION ENGINE first (motion-scenes.ts) — genuinely animated
 *      worlds (walking cat, racing car, falling rain…) with camera moves,
 *      foreground parallax, light FX and a per-prompt score. The user
 *      called this output «عکسی نیست» — good — while the photographic
 *      parallax film was called «عکسیه». Real motion beats photo.
 *   2. AI CINEMA second (ai-cinema.ts) — photographic AI keyframes with
 *      BOOSTED differential parallax + particles; only if tier 1 crashed.
 *   3. KEYFRAME + Ken Burns last resort (LLM-planned scenes, image engine,
 *      camera moves, crossfade, ambient score) so output is guaranteed.
 */

export interface CinemaOpts {
  prompt: string;
  aspect: string; // "16:9" | "9:16" | "1:1"
  keyframes: number; // scales with the requested duration
  secondsPerKf?: number; // Ken Burns seconds per keyframe (default 3.2)
  /** exact film length for the motion engine — duration-honest output */
  motionSeconds?: number;
  outPath: string;
  /** add the ambient soundtrack (default true) */
  withAudio?: boolean;
  onProgress?: (note: string, done?: number, total?: number) => void;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function ffmpeg(args: string[], timeoutMs = 300000): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], {
      timeout: timeoutMs,
    });
    let stderr = "";
    child.stderr?.on("data", (d) => (stderr += String(d)));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exit ${code}: ${stderr.slice(0, 300)}`));
    });
  });
}

const CANVAS: Record<string, { w: number; h: number; img: string }> = {
  "16:9": { w: 1280, h: 720, img: "1344x768" },
  "9:16": { w: 720, h: 1280, img: "768x1344" },
  "1:1": { w: 1024, h: 1024, img: "1024x1024" },
  "4:3": { w: 1024, h: 768, img: "1152x864" },
  "21:9": { w: 1280, h: 548, img: "1440x720" },
};

/** Plan N short cinematic scene captions (English) from the user's prompt. */
async function planScenes(prompt: string, n: number): Promise<string[]> {
  try {
    const zai = await getZAI();
    const res = (await Promise.race([
      zai.chat.completions.create({
        max_tokens: 400,
        messages: [
          {
            role: "system",
            content: `تو کارگردان سینمایی هستی. برای ایده ویدیویی کاربر، دقیقاً ${n} صحنه کلیدی به انگلیسی بنویس که روایت یک قصه کوتاه سینمایی را می‌سازند (opening → development → climax → closing). هر صحنه یک جمله ۱۲-۲۵ کلمه‌ای با جزئیات نور، رنگ، حرکت دوربین و حال‌وهوا. خروجی: فقط یک آرایه JSON از رشته‌ها، بدون هیچ متن دیگر.`,
          },
          { role: "user", content: prompt },
        ],
      }),
      new Promise((_, rej) => setTimeout(() => rej(new Error("scene plan timeout")), 20_000)),
    ])) as { choices?: { message?: { content?: string } }[] };
    const text = res?.choices?.[0]?.message?.content?.trim() ?? "";
    const m = text.match(/\[[\s\S]*\]/);
    if (m) {
      const arr = JSON.parse(m[0]) as unknown[];
      const scenes = arr
        .filter((s): s is string => typeof s === "string" && s.trim().length > 10)
        .slice(0, n)
        .map((s) => s.trim());
      if (scenes.length >= 3) {
        while (scenes.length < n) scenes.push(scenes[scenes.length - 1]);
        return scenes;
      }
    }
  } catch {
    /* fall through to template scenes */
  }
  // deterministic fallback beats — still a coherent cinematic arc, and now
  // PROMPT-AWARE: each beat carries a different scene/light keywords set
  // (rotated from the prompt's own palette family), so two different prompts
  // (or two keyframes of one prompt) never render into the same picture —
  // the user's verdict «هر پرامپتی بنویسی همینه» is exactly what this kills.
  const base = paletteKeyOf(prompt);
  const rot: string[] = base
    ? COMPAT_PALETTES[base] ?? ["sunset", "night", "aurora", "abstract"]
    : ["sunset", "night", "city", "aurora", "forest", "abstract"];
  const subject = prompt.trim().replace(/\s+/g, " ").slice(0, 110);
  const shots = [
    (pk: string) => `${subject} — wide establishing shot, slow dolly in, ${SCENE_LIGHT[pk] ?? "golden hour light"}, cinematic color grading`,
    (pk: string) => `${subject} — medium shot following the subject, dynamic camera, ${SCENE_LIGHT[pk] ?? "rich atmosphere"}, depth of field`,
    (pk: string) => `${subject} — dramatic close-up detail with rim light, ${SCENE_LIGHT[pk] ?? "shallow depth of field"}`,
    (pk: string) => `${subject} — high-energy climactic wide angle, dramatic sky, ${SCENE_LIGHT[pk] ?? "dramatic motion"}`,
    (pk: string) => `${subject} — final wide pull-back shot, calm majestic ending, ${SCENE_LIGHT[pk] ?? "sunset glow"}`,
    (pk: string) => `${subject} — lingering closing shot, soft emotional fade, ${SCENE_LIGHT[pk] ?? "twilight atmosphere"}`,
  ];
  return Array.from({ length: n }, (_, i) => shots[i % shots.length](rot[i % rot.length]));
}

/** One keyframe image with the same ultra-persistent retry as the image engine. */
async function generateKeyframe(
  scenePrompt: string,
  size: string,
  onWait?: (attempt: number, waitedSec: number) => void
): Promise<Buffer> {
  const isRateLimit = (m: string) =>
    m.includes("429") || m.toLowerCase().includes("too many requests");
  const isTransient = (m: string) => {
    const low = m.toLowerCase();
    return (
      m.includes("401") ||
      low.includes("x-token") ||
      m.includes("402") ||
      m.includes("500") ||
      m.includes("502") ||
      m.includes("503") ||
      low.includes("timeout") ||
      low.includes("econnreset") ||
      low.includes("socket hang up")
    );
  };
  const MAX_TRIES = 12; // transient-only patience per keyframe
  const HARD_DOWN_STRIKES = 1; // first 429 → provider busy → LOCAL keyframe NOW
  const waitMs = (a: number) => (a <= 10 ? 12_000 : a <= 30 ? 20_000 : 30_000);
  let waitedTotal = 0;
  let transientMisses = 0;
  let consecutive429 = 0;
  for (let attempt = 1; ; attempt++) {
    try {
      const zai = await getZAI(); // fresh client each attempt (refreshes token)
      const result = (await zai.images.generations.create({
        prompt: scenePrompt.slice(0, 1800),
        size: size as "1024x1024",
      })) as { data?: { base64: string }[] };
      const b64 = result?.data?.[0]?.base64;
      if (!b64) throw new Error("تصویری تولید نشد");
      return Buffer.from(b64, "base64");
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      const rateLimited = raw.includes("429") || raw.toLowerCase().includes("too many requests");
      if ((isRateLimit(raw) || isTransient(raw)) && attempt < MAX_TRIES) {
        consecutive429 = rateLimited ? consecutive429 + 1 : 0;
        if (consecutive429 >= HARD_DOWN_STRIKES) {
          // provider hard-down — bail fast so the local keyframe engine
          // renders this scene immediately (video stays on schedule)
          throw new Error(`GORBA_PROVIDER_DOWN: keyframe 429 ×${consecutive429}`);
        }
        if (isTransient(raw) && !isRateLimit(raw)) {
          transientMisses++;
          if (transientMisses > 4) throw e;
        }
        const w = waitMs(attempt);
        waitedTotal += Math.round(w / 1000);
        onWait?.(attempt, waitedTotal);
        await sleep(w);
        continue;
      }
      throw e;
    }
  }
}

/** Compatible palette rotation per shot — colors shift (sunset → night →
 *  golden) while staying loosely faithful to the prompt, so consecutive
 *  shots read as coverage of the same story at different hours. Extended
 *  with an `abstract` beat per cycle (the user's verdict on v1: «همش یه
 *  چیزه» — same-looking frames) for real structural variety. */
const COMPAT_PALETTES: Record<string, string[]> = {
  sea: ["sea", "sunset", "night", "aurora", "sea", "abstract"],
  sunset: ["sunset", "night", "desert", "winter", "abstract", "sunset"],
  night: ["night", "aurora", "sea", "city", "abstract", "night"],
  forest: ["forest", "night", "flowers", "abstract", "forest", "sunset"],
  desert: ["desert", "sunset", "night", "abstract", "desert", "aurora"],
  city: ["city", "night", "flowers", "abstract", "city", "sunset"],
  flowers: ["flowers", "forest", "sunset", "abstract", "flowers", "night"],
  winter: ["winter", "sunset", "night", "abstract", "winter", "aurora"],
  aurora: ["aurora", "night", "winter", "abstract", "aurora", "sea"],
  dawn: ["dawn", "flowers", "sunset", "abstract", "dawn", "forest"],
  abstract: ["aurora", "night", "sunset", "abstract", "dawn", "sea"],
};

/** light/mood words per palette — makes template scene captions carry the
 *  scene type so BOTH the upstream image provider AND paletteKeyOf (local
 *  art) see a DIFFERENT world per keyframe. */
const SCENE_LIGHT: Record<string, string> = {
  sea: "sparkling daylight over the water, sparkling waves",
  sunset: "warm golden hour glow, long shadows",
  night: "deep blue moonlit night, starry sky",
  aurora: "dancing aurora borealis lights across the sky",
  forest: "misty green forest morning, soft light through trees",
  desert: "vast desert dunes under harsh amber sun",
  city: "neon-lit city skyline at dusk, glowing windows",
  flowers: "fresh spring meadow full of blooming flowers",
  winter: "cold blue winter light over snow-covered peaks",
  dawn: "fresh early morning sunrise light, soft golden mist",
  abstract: "abstract dreamlike atmosphere, rich cinematic color",
};

/**
 * LOCAL keyframe with CAMERA SHOT VARIETY — the anti-slideshow fix.
 * Renders one procedural artwork (no caption) then crops it like a real
 * camera setup would: wide establishing → medium → close-up → sky →
 * ground detail → macro. Consecutive frames now look like EDITED COVERAGE
 * of the same world, not copies of one poster.
 */
export async function localKeyframe(prompt: string, size: string, variant: number): Promise<Buffer> {
  // MOTION STILL first: the animated scene engine renders this beat with
  // its subject at a per-variant phase — far more prompt-specific than the
  // pure landscape art. Falls back to the classic local art on any error.
  const still = await renderMotionStill(prompt, size, variant, 0.3 + (Math.abs(variant) % 5) * 0.12).catch(() => null);
  const art = still ?? (await renderLocalArt({
    prompt,
    size,
    style: "cinematic",
    variant,
    caption: false,
  }));
  const meta = await sharp(art).metadata();
  const W = meta.width ?? 1024;
  const H = meta.height ?? 1024;
  // [zoom fraction, focus-x, focus-y] — cycle through six camera setups
  const shots = [
    { z: 1.0, cx: 0.5, cy: 0.5 }, // wide establishing
    { z: 0.66, cx: 0.5, cy: 0.52 }, // medium
    { z: 0.42, cx: 0.5, cy: 0.62 }, // close-up, low
    { z: 0.52, cx: 0.5, cy: 0.22 }, // sky focus
    { z: 0.5, cx: variant % 2 ? 0.72 : 0.28, cy: 0.72 }, // ground detail L/R
    { z: 0.3, cx: 0.6, cy: 0.45 }, // macro detail
  ];
  const s = shots[Math.abs(variant) % shots.length];
  const cw = Math.min(W, Math.round(W * s.z));
  const ch = Math.min(H, Math.round(H * s.z));
  const left = Math.min(W - cw, Math.max(0, Math.round(W * s.cx - cw / 2)));
  const top = Math.min(H - ch, Math.max(0, Math.round(H * s.cy - ch / 2)));
  return sharp(art)
    .extract({ left, top, width: cw, height: ch })
    .resize(W, H)
    .png()
    .toBuffer();
}

/** Animate one keyframe into a Ken Burns clip — six cinematic motion
 *  presets (zoom + pan + diagonal + push), so the film reads as CAMERA
 *  WORK, not a still slideshow (the user's explicit complaint).
 *  v2: + vignette + live film grain baked into every shot. */
async function animateKeyframe(
  imgPath: string,
  outPath: string,
  canvas: { w: number; h: number },
  variant: number,
  seconds = 3.2
): Promise<void> {
  const frames = Math.round(seconds * 30);
  // upscale the source first so zoompan never jitters
  const upW = Math.round(canvas.w * 1.6);
  const upH = Math.round(canvas.h * 1.6);
  const kind = ((variant % 6) + 6) % 6;
  // eased motion: sin-based curve makes accelerate/decelerate feel human
  const ease = `sin(on/${frames}*PI/2)`;
  // per-kind zoom/pan expressions (zoompan coords are in upscaled px)
  const kinds = [
    // 0: strong push-in to the center
    { z: `1+0.85*(${ease})`, x: `iw/2-(iw/zoom)/2`, y: `ih/2-(ih/zoom)/2` },
    // 1: dramatic pull-back reveal from a tight crop
    { z: `1.85-0.85*(${ease})`, x: `iw/2-(iw/zoom)/2`, y: `ih/2-(ih/zoom)/2` },
    // 2: fast lateral drift left→right with a gentle zoom
    { z: `1.35+0.25*on/${frames}`, x: `(iw-iw/zoom)*on/${frames}`, y: `ih/2-(ih/zoom)/2` },
    // 3: fast lateral drift right→left
    { z: `1.35+0.25*on/${frames}`, x: `(iw-iw/zoom)*(1-on/${frames})`, y: `ih/2-(ih/zoom)/2` },
    // 4: diagonal push-in (corner focus)
    { z: `1+0.75*(${ease})`, x: `(iw-iw/zoom)*(0.10+0.65*on/${frames})`, y: `(ih-ih/zoom)*(0.10+0.6*on/${frames})` },
    // 5: vertical crane rise with zoom
    { z: `1.45+0.30*on/${frames}`, x: `iw/2-(iw/zoom)/2`, y: `(ih-ih/zoom)*(1-on/${frames})` },
  ];
  const k = kinds[kind];
  // NOTE: zoompan is fed a SINGLE-frame image input (no -loop) — it holds
  // that frame for `frames` output frames; feeding a looped video stream
  // would multiply every input frame by `d` and balloon the clip.
  await ffmpeg(
    [
      "-i", imgPath,
      "-vf",
      `scale=${upW}:${upH}:force_original_aspect_ratio=increase,crop=${upW}:${upH},` +
        `zoompan=z='${k.z}':x='${k.x}':y='${k.y}':d=${frames}:s=${canvas.w}x${canvas.h}:fps=30,` +
        `unsharp=5:5:0.6:5:5:0.0,vignette=PI/4.6,noise=alls=5:allf=t,format=yuv420p`,
      "-frames:v", String(frames),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
      "-movflags", "+faststart",
      outPath,
    ],
    120000
  );
}

/** Crossfade all Ken Burns clips into the final cinematic mp4. */
async function crossfadeClips(clips: string[], outPath: string, canvas: { w: number; h: number }, seg = 3.2): Promise<void> {
  // longer, softer transitions between scenes — reads as editing, not slideshow
  const XF = Math.max(0.5, Math.min(0.9, seg * 0.16));
  const SEG = seg;
  const inputs = clips.flatMap((c) => ["-i", c]);
  const n = clips.length;
  const chains: string[] = [];
  let last = "[0:v]";
  for (let i = 1; i < n; i++) {
    const offset = (i * (SEG - XF)).toFixed(2);
    const out = i === n - 1 ? "[vx]" : `[v${i}x]`;
    chains.push(`${last}[${i}:v]xfade=transition=fade:duration=${XF}:offset=${offset}${out}`);
    last = out;
  }
  const total = n * SEG - (n - 1) * XF;
  const filter =
    chains.join(";") +
    `;[vx]fade=t=in:st=0:d=0.5,fade=t=out:st=${(total - 0.7).toFixed(2)}:d=0.7,format=yuv420p[vout]`;
  await ffmpeg(
    [
      ...inputs,
      "-filter_complex", filter,
      "-map", "[vout]",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
      "-r", "30", "-movflags", "+faststart",
      outPath,
    ],
    300000
  );
}

/** Gentle ambient soundtrack, fully offline: three detuned sines, slow
 *  tremolo, warm lowpass, fades — a cinematic drone that makes the film
 *  feel scored instead of silent. */
async function ambientTrack(seconds: number, outPath: string): Promise<void> {
  const dur = Math.max(6, Math.ceil(seconds));
  const fadeOutSt = Math.max(0, dur - 3).toFixed(1);
  const filter =
    `sine=frequency=110:sample_rate=44100:duration=${dur}[a1];` +
    `sine=frequency=164.8:sample_rate=44100:duration=${dur}[b1];` +
    `sine=frequency=220.5:sample_rate=44100:duration=${dur}[c1];` +
    `[a1]volume=0.85[a];[b1]volume=0.6[b];[c1]volume=0.45[c];` +
    `[a][b][c]amix=inputs=3:duration=longest:normalize=0,tremolo=f=0.16:d=0.5,` +
    `lowpass=f=850,afade=t=in:st=0:d=2.5,afade=t=out:st=${fadeOutSt}:d=3,volume=0.9[out]`;
  await ffmpeg(
    ["-filter_complex", filter, "-map", "[out]", "-c:a", "aac", "-b:a", "160k", outPath],
    60000
  );
}

/** Mux the ambient track onto the finished film (video stream copied). */
async function muxAmbient(videoPath: string, totalSec: number): Promise<void> {
  const audioPath = videoPath.replace(/\.mp4$/, "-amb.m4a");
  const tmpPath = videoPath.replace(/\.mp4$/, "-scored.mp4");
  try {
    await ambientTrack(totalSec, audioPath);
    await ffmpeg(
      ["-i", videoPath, "-i", audioPath, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", tmpPath],
      120000
    );
    await unlink(videoPath).catch(() => undefined);
    await rename(tmpPath, videoPath);
  } catch {
    // soundtrack is a bonus — the silent film still ships
  } finally {
    await unlink(audioPath).catch(() => undefined);
    await unlink(tmpPath).catch(() => undefined);
  }
}

/**
 * One LOCAL segment — used when segment i>0 of a long video hits a
 * throttled provider: the job keeps going instead of dying. One keyframe
 * (provider quick-probe → local art, always succeeds) + Ken Burns motion.
 */
export async function buildSegmentLocal(opts: {
  prompt: string;
  seconds: number;
  aspect: string;
  outPath: string;
  variant?: number;
}): Promise<void> {
  const canvas = CANVAS[opts.aspect] ?? CANVAS["16:9"];
  // MOTION ENGINE for this segment too (animated, prompt-specific) — the
  // still+Ken Burns path below only runs if the motion renderer failed.
  try {
    await buildMotionVideo({
      prompt: opts.prompt,
      aspect: opts.aspect,
      totalSeconds: Math.max(3, opts.seconds),
      outPath: opts.outPath,
      withAudio: false,
      seedExtra: (opts.variant ?? 0) + 1,
    });
    return;
  } catch (me) {
    console.error(
      "segment motion engine failed → still+KenBurns:",
      me instanceof Error ? me.message : me
    );
  }
  let buf: Buffer | null = null;
  try {
    buf = await generateKeyframe(opts.prompt.slice(0, 1800), canvas.img);
  } catch {
  // provider hard-down → offline art WITH shot variety; cannot fail.
  // The motion scene engine comes first: a frozen frame of the animated
  // world (subject included) at a per-variant phase.
  buf = await renderMotionStill(opts.prompt, canvas.img, (opts.variant ?? 0) + 1, 0.3 + ((opts.variant ?? 0) % 5) * 0.12).catch(() => null);
  if (!buf) buf = await localKeyframe(opts.prompt, canvas.img, (opts.variant ?? 0) + 2).catch(
    () => renderLocalArt({ prompt: opts.prompt, size: canvas.img, style: "cinematic", variant: opts.variant ?? 0, caption: false })
  );
  }
  const kfPath = opts.outPath.replace(/\.mp4$/, "-localkf.png");
  await writeFile(kfPath, buf);
  try {
    await animateKeyframe(
      kfPath,
      opts.outPath,
      canvas,
      opts.variant ?? 0,
      Math.max(2, Math.min(20, opts.seconds))
    );
  } finally {
    await unlink(kfPath).catch(() => undefined);
  }
}

/** Build the whole cinematic video. Returns nothing — writes outPath. */
export async function buildCinematicVideo(opts: CinemaOpts): Promise<void> {
  const canvas = CANVAS[opts.aspect] ?? CANVAS["16:9"];

  // ── TIER 1: VECTOR MOTION ENGINE — REAL animated film (the user's own
  // verdict decides the order: the animated «گربه روی ماه» film was called
  // NOT photo-like («این عکسی نیست خب؟») while the AI-photo parallax film
  // was called a still photo («عکسیه»). So the vector engine — walking cat,
  // racing car, falling rain, camera pushes, per-prompt world — is now the
  // FIRST fallback tier. Idea from PixVerse, 100% local, zero keys. ──
  const motionSec = Math.round(
    opts.motionSeconds ?? opts.keyframes * (opts.secondsPerKf ?? 3.2)
  );
  try {
    opts.onProgress?.("ساخت ویدیو با موتور متحرک GORBA…", 0, opts.keyframes);
    await buildMotionVideo({
      prompt: opts.prompt,
      aspect: opts.aspect,
      totalSeconds: motionSec,
      outPath: opts.outPath,
      withAudio: opts.withAudio !== false,
      onProgress: opts.onProgress,
    });
    return; // done — animated film written to outPath
  } catch (me) {
    console.error(
      "motion engine failed → ai-cinema engine:",
      me instanceof Error ? me.message : me
    );
  }

  // ── TIER 2: AI CINEMA — photographic AI keyframes (the built-in IMAGE
  // engine) with 2.5D depth parallax + prompt-matched particles + film
  // grade. Only reached when the vector engine itself failed (a painter
  // bug / sharp crash) AND the image provider is healthy. Its camera
  // presets are boosted hard so even this path never reads as a still. ──
  try {
    opts.onProgress?.("ساخت ویدیوی سینمایی GORBA…", 0, opts.keyframes);
    await buildAICinema({
      prompt: opts.prompt,
      aspect: opts.aspect,
      totalSeconds: motionSec,
      outPath: opts.outPath,
      withAudio: opts.withAudio !== false,
      onProgress: opts.onProgress,
    });
    return; // done — photographic animated film written to outPath
  } catch (ae) {
    console.error(
      "ai-cinema failed → keyframe engine:",
      ae instanceof Error ? ae.message : ae
    );
  }

  // per-keyframe seconds scale with the requested duration so a 120s
  // request really yields ~120s of finished film, not 17s
  const segSec = Math.max(3.2, Math.min(8, opts.secondsPerKf ?? 3.2));
  const kfDir = path.dirname(opts.outPath);
  const base = path.basename(opts.outPath, ".mp4");
  const kfPaths: string[] = [];
  const clipPaths: string[] = [];
  try {
    opts.onProgress?.("طراحی صحنه‌های سینمایی…", 0, opts.keyframes);
    const scenes = await planScenes(opts.prompt, opts.keyframes);

    for (let i = 0; i < scenes.length; i++) {
      opts.onProgress?.(
        `ساخت تصویر کلیدی ${i + 1} از ${scenes.length}…`,
        i,
        scenes.length
      );
      const kfPath = path.join(kfDir, `${base}-kf${i}.png`);
      let buf: Buffer | null = null;
      let lastWaitNote = "";
      try {
        buf = await generateKeyframe(scenes[i], canvas.img, (attempt, waited) => {
          lastWaitNote = `در حال تلاش خودکار (تلاش ${attempt}، ${waited} ثانیه)…`;
          opts.onProgress?.(
            `تصویر کلیدی ${i + 1}/${scenes.length}: ${lastWaitNote}`,
            i,
            scenes.length
          );
        });
      } catch (e) {
        // provider hard-down (GORBA_PROVIDER_DOWN) → EVERY keyframe gets its
        // own local render with shot+palette variety. Reusing the previous
        // frame here was the root cause of «ویدیو فقط عکسی می‌سازد»: the
        // whole film was one artwork panning. Only a non-provider failure
        // (sharp crash, disk…) falls back to the previous-frame reuse.
        const providerDown =
          e instanceof Error && e.message.includes("GORBA_PROVIDER_DOWN");
        if (kfPaths.length > 0 && !providerDown) {
          buf = null; // one stubborn keyframe → reuse the previous frame
        } else {
          try {
            buf = await localKeyframe(scenes[i], canvas.img, i);
          } catch {
            buf = null;
          }
          if (!buf && kfPaths.length === 0) {
            // absolute last resort for the FIRST frame: simple local art
            buf = await renderLocalArt({
              prompt: scenes[i],
              size: canvas.img,
              style: "cinematic",
              variant: i,
              caption: false,
            }).catch(() => null);
          }
          if (!buf && kfPaths.length === 0) throw e; // effectively unreachable — sharp is local
        }
      }
      if (buf) {
        await writeFile(kfPath, buf);
        kfPaths.push(kfPath);
      } else if (kfPaths.length > 0) {
        kfPaths.push(kfPaths[kfPaths.length - 1]); // repeat previous frame
      }
    }
    if (kfPaths.length === 0) throw new Error("هیچ تصویر کلیدی ساخته نشد");

    opts.onProgress?.("انیمیت کردن صحنه‌ها (حرکت دوربین)…", scenes.length, scenes.length);
    for (let i = 0; i < kfPaths.length; i++) {
      const clip = path.join(kfDir, `${base}-c${i}.mp4`);
      await animateKeyframe(kfPaths[i], clip, canvas, i, segSec);
      clipPaths.push(clip);
    }

    opts.onProgress?.("متصل کردن صحنه‌ها با محو تدریجی…", scenes.length, scenes.length);
    if (clipPaths.length === 1) {
      await ffmpeg(["-i", clipPaths[0], "-c", "copy", "-movflags", "+faststart", opts.outPath], 60000);
    } else {
      await crossfadeClips(clipPaths, opts.outPath, canvas, segSec);
    }

    // ambient score — the difference between a slideshow and a FILM
    if (opts.withAudio !== false) {
      opts.onProgress?.("ساختن موسیقی متن ملایم…", scenes.length, scenes.length);
      const xf = Math.max(0.5, Math.min(0.9, segSec * 0.16));
      const total = kfPaths.length * segSec - (kfPaths.length - 1) * xf;
      await muxAmbient(opts.outPath, total);
    }
  } finally {
    for (const p of [...clipPaths]) await unlink(p).catch(() => undefined);
    for (const p of kfPaths) await unlink(p).catch(() => undefined);
  }
}

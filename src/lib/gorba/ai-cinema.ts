/**
 * GORBA AI CINEMA — Tier-1 video engine (the «ویدیو همش یه چیز دو بعدی و
 * عکسی میاد» killer).
 *
 * Idea taken from PixVerse (every prompt → a DIFFERENT, alive film) and the
 * Gemini look (photographic frames), implemented with ZERO new keys: the
 * keyframes come from the SAME built-in image engine the IMAGE studio uses
 * (which works, ~35s/frame), and every motion trick is pure local ffmpeg.
 *
 * Per shot:
 *   1. AI keyframe (photographic, prompt-driven — 429 → hard bail, Tier-2
 *      vector motion engine takes over)
 *   2. 2.5D DEPTH PARALLAX: sharp splits the frame into
 *        - far layer  (whole frame, slightly soft)
 *        - near layer (feather-masked center crop, crisp)
 *      then ffmpeg zoompans the near layer FASTER than the far layer —
 *      differential motion = real depth, the frame stops being a photo
 *   3. prompt-matched PARTICLE layer (rain streaks / snow / embers / dust /
 *      petals / sparkles / bubbles) screen-blended on top — the air itself
 *      moves, the single biggest «عکس نیست، فیلمه» cue
 *   4. film grade (saturation/contrast lift, vignette, live grain, fades)
 * Shots crossfade into one film + a per-scene ambient score.
 */

import { spawn } from "child_process";
import { mkdir, unlink, writeFile } from "fs/promises";
import path from "path";
import sharp from "sharp";
import { getZAI } from "@/lib/gorba/server";
import { planMotionScene, normFa } from "@/lib/gorba/motion-scenes";

/* ───────────────────────────── canvas ───────────────────────────── */

const CANVAS: Record<string, { w: number; h: number; img: string }> = {
  "16:9": { w: 1280, h: 720, img: "1344x768" },
  "9:16": { w: 720, h: 1280, img: "768x1344" },
  "1:1": { w: 1024, h: 1024, img: "1024x1024" },
  "4:3": { w: 1024, h: 768, img: "1152x864" },
  "21:9": { w: 1280, h: 548, img: "1440x720" },
};

export interface AICinemaOpts {
  prompt: string;
  aspect: string;
  totalSeconds: number;
  outPath: string;
  withAudio?: boolean;
  seedExtra?: number;
  onProgress?: (note: string, done?: number, total?: number) => void;
}

const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function ffmpeg(args: string[], timeoutMs = 300000): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { timeout: timeoutMs });
    let stderr = "";
    child.stderr?.on("data", (d) => (stderr += String(d)));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exit ${code}: ${stderr.slice(0, 300)}`));
    });
  });
}

/* ───────────────────── shot planning (prompt-aware) ───────────────────── */

/** parsed scene → English subject (the image engine's filter rejects raw
 *  user text — e.g. city names trigger code 1301 — so captions are built
 *  from OUR parse of the prompt, never an echo of it) */
const KIND_SUBJECT_EN: Record<string, string> = {
  cat: "a fluffy grey-and-white cat",
  dog: "a happy golden retriever dog",
  horse: "a majestic brown horse",
  camel: "a camel walking across the sand",
  bird: "small birds flying over the landscape",
  fish: "colorful tropical fish swimming underwater",
  butterfly: "a vivid blue butterfly in flight",
  car: "a sleek sports car speeding",
  moto: "a motorcycle rider leaning into a turn",
  bicycle: "a cyclist riding fast on a bicycle",
  train: "a powerful locomotive train in motion",
  plane: "a passenger airplane flying above the clouds",
  rocket: "a rocket lifting off through space",
  boat: "a sailboat cutting through the waves",
  rain: "heavy rain falling over city streets",
  snow: "gentle snowfall over a quiet winter scene",
  fire: "a crackling campfire with rising sparks",
  waterfall: "a majestic waterfall crashing into mist",
  flowers: "a blooming meadow full of colorful flowers",
  football: "a soccer player striking the ball in a big stadium",
  dancer: "a graceful dancer mid-motion",
  person: "a person walking down the street",
  coffee: "a steaming cup of coffee on a wooden table",
  balloon: "colorful hot-air balloons floating in the sky",
  kite: "a bright kite soaring high in the wind",
  robot: "a futuristic humanoid robot in motion",
  dragon: "a dragon soaring through dramatic clouds",
  heart: "glowing heart shapes floating in the air",
  city: "a vibrant city street with moving traffic",
  sea: "ocean waves rolling onto a sandy beach",
  forest: "a lush green forest with tall trees",
  desert: "golden desert dunes under the sun",
  mountain: "snow-capped mountain peaks under dramatic sky",
  moon: "a huge full moon over a calm night landscape",
  aurora: "aurora borealis dancing across the night sky",
  landscape: "a breathtaking cinematic landscape",
};

function worldEn(kind: string, ground: string, time: string, rain: boolean, snow: boolean, prompt?: string): string {
  const n = prompt ? normFa(prompt) : "";
  const has = (...ws: string[]) => ws.some((w) => n.includes(w));
  // environment overrides first — «دوچرخه در جنگل» must be a forest trail,
  // not a neon street (the generic road default otherwise wins)
  const place =
    has("جنگل", "درخت", "مه", "forest", "tree", "woods", "jungle", "fog", "mist") ? "on a misty forest trail"
    : has("کویر", "بیابان", "شن", "desert", "dune", "sahara") ? "in golden desert dunes"
    : has("دریا", "ساحل", "موج", "سورف", "sea", "ocean", "beach", "surf") ? "on a coastal road by the turquoise sea"
    : has("کوه", "قله", "mountain", "alps", "peak") ? "on a winding mountain road"
    : has("برف", "زمستان", "snow", "winter", "ice") ? "on a snowy winter road"
    : ground === "space" ? "in deep space among the stars"
    : ground === "road" ? (has("شهر", "خیابان", "نئون", "تهران", "city", "street", "neon", "downtown") ? "on a neon-lit city street" : "on an open countryside road")
    : ground === "grass" ? "in a green meadow"
    : ground === "sand" ? "in golden desert dunes"
    : ground === "water" ? "on the open sea"
    : ground === "snow" ? "in a snowy winter landscape"
    : ground === "stage" ? "on a stage under spotlights"
    : ground === "interior" ? "in a cozy cafe by the window"
    : ground === "sky" ? "high in the sky among the clouds"
    : "in the open countryside";
  const hour = time === "night" ? ", night" : time === "sunset" ? ", golden hour" : ", bright daylight";
  const wx = rain ? ", heavy rain and wet reflections" : snow ? ", falling snow" : "";
  const sparkle = ground === "road" && has("شهر", "خیابان", "نئون", "city", "street", "neon") && time === "night" ? ", glowing neon lights" : "";
  return `${place}${hour}${sparkle}${wx}`;
}

/** light/mood rotation per shot — every keyframe a different hour/coverage */
const BEAT_SHOT = [
  "wide establishing shot, epic depth",
  "medium shot, subject centered, cinematic composition",
  "dramatic close-up detail, shallow depth of field",
  "low-angle heroic wide shot, dramatic sky",
  "slow pull-back reveal, vast scenery",
  "intimate detail shot, soft rim light",
];

const BEAT_LIGHT = [
  "ultra detailed, photorealistic, cinematic film still, 35mm",
  "volumetric light, rich atmosphere, photorealistic movie frame",
  "dramatic rim lighting, film color grade, photorealistic",
];

/** English keyframe caption built ONLY from our parsed scene — shot i
 *  gets a different framing + light so one prompt = edited coverage */
function sceneCaption(prompt: string, shotIdx: number): string {
  const pl = planMotionScene(prompt, 0, 8, 8);
  const subject = KIND_SUBJECT_EN[pl.kind] ?? KIND_SUBJECT_EN.landscape;
  const world = worldEn(pl.kind, pl.ground, pl.time, pl.weatherRain, pl.weatherSnow, prompt);
  return `${subject} ${world} — ${BEAT_SHOT[shotIdx % BEAT_SHOT.length]}, ${BEAT_LIGHT[shotIdx % BEAT_LIGHT.length]}`;
}

/* ───────────────────── AI keyframes (one quick probe) ───────────────────── */

const PROVIDER_DOWN = "GORBA_PROVIDER_DOWN: image provider busy";

/** content-filter ladder: full caption → stripped caption → generic scene.
 *  Each rung is a fresh provider call; 429 at ANY rung bails instantly. */
async function generateKeyframe(scenePrompt: string, size: string, fallbackPrompt: string): Promise<Buffer> {
  const ladders = [
    scenePrompt,
    // rung 2: only the first sentence, no fancy keywords
    scenePrompt.split("—")[0].replace(/,\s*ultra detailed.*$/, "").trim(),
    // rung 3: safest generic caption that still matches the parsed world
    `cinematic ${fallbackPrompt}, photorealistic, film still`,
  ];
  for (let rung = 0; rung < ladders.length; rung++) {
    try {
      const res = (await Promise.race([
        (async () => {
          const zai = await getZAI();
          return zai.images.generations.create({
            prompt: ladders[rung].slice(0, 1500),
            size: size as "1024x1024",
          });
        })(),
        new Promise((_, rej) => setTimeout(() => rej(new Error("keyframe timeout")), 90_000)),
      ])) as { data?: { base64?: string }[] };
      const b64 = res?.data?.[0]?.base64;
      if (!b64) throw new Error("empty keyframe");
      return Buffer.from(b64, "base64");
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      if (raw.includes("429") || raw.toLowerCase().includes("too many requests")) {
        throw new Error(PROVIDER_DOWN); // busy → Tier-2 takes over now
      }
      const filtered = raw.includes("1301") || raw.includes("contentFilter");
      if (!filtered && rung === 0) continue; // transient → next rung is the retry
      if (rung === ladders.length - 1) {
        if (filtered) throw new Error(PROVIDER_DOWN + " (content filter)");
        throw new Error(PROVIDER_DOWN);
      }
    }
  }
  throw new Error(PROVIDER_DOWN); // unreachable
}

/* ───────────────────── 2.5D layer prep (sharp) ───────────────────── */

/** far layer: whole frame with gentle headroom for the camera pan */
async function farLayer(kf: Buffer, W: number, H: number): Promise<Buffer> {
  return sharp(kf)
    .resize(Math.round(W * 1.22), Math.round(H * 1.22), { fit: "cover" })
    .blur(1.1) // subtle — the far plane reads softer → depth of field
    .modulate({ saturation: 1.04 })
    .png()
    .toBuffer();
}

/** near layer: crisp feathered center crop — this layer moves FASTER */
async function nearLayer(kf: Buffer, W: number, H: number, shotIdx: number): Promise<Buffer> {
  const meta = await sharp(kf).metadata();
  const iw = meta.width ?? W;
  const ih = meta.height ?? H;
  const frac = 0.6 + (shotIdx % 3) * 0.06; // 60 / 66 / 72 %
  const cw = Math.round(iw * frac);
  const ch = Math.round(ih * frac);
  const cxs = [0.5, 0.42, 0.58];
  const cys = [0.52, 0.45, 0.6];
  const cx = cxs[shotIdx % cxs.length];
  const cy = cys[shotIdx % cys.length];
  const left = Math.min(iw - cw, Math.max(0, Math.round(iw * cx - cw / 2)));
  const top = Math.min(ih - ch, Math.max(0, Math.round(ih * cy - ch / 2)));
  return sharp(kf)
    .extract({ left, top, width: cw, height: ch })
    .resize(Math.round(W * 1.34), Math.round(H * 1.34), { fit: "cover" })
    .sharpen({ sigma: 0.8 })
    .png()
    .toBuffer();
}

/** feather mask (luminance alpha for alphamerge) — soft elliptical window */
async function featherMask(W: number, H: number): Promise<Buffer> {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W * 1.34)}" height="${Math.round(H * 1.34)}">` +
    `<defs><radialGradient id="g" cx="0.5" cy="0.5" r="0.72">` +
    `<stop offset="0.52" stop-color="#ffffff"/>` +
    `<stop offset="0.78" stop-color="#8a8a8a"/>` +
    `<stop offset="1" stop-color="#000000"/>` +
    `</radialGradient></defs>` +
    `<rect width="100%" height="100%" fill="url(#g)"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/* ───────────────────── particle layer (screen blend) ───────────────────── */

type ParticleTheme = "rain" | "snow" | "embers" | "dust" | "petals" | "sparkle" | "bubbles";

function themeForPrompt(prompt: string): ParticleTheme {
  const pl = planMotionScene(prompt, 0, 8, 8);
  if (pl.weatherRain) return "rain";
  if (pl.weatherSnow) return "snow";
  switch (pl.kind) {
    case "fire": return "embers";
    case "fish": return "bubbles";
    case "flowers": case "butterfly": return "petals";
    case "rocket": case "moon": case "aurora": return "sparkle";
    default: return pl.time === "night" ? "sparkle" : "dust";
  }
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** one particle frame — TRANSPARENT background (RGBA); composited with
 *  ffmpeg `overlay` (alpha). The old black-bg + `blend=screen` approach
 *  turned every frame MAGENTA on this ffmpeg build (opacity-dependent
 *  blend bug, confirmed by sandbox bisect) — alpha overlay is bulletproof. */
function particleFrameSvg(theme: ParticleTheme, W: number, H: number, t: number, seed: number): string {
  const rng = mulberry32(seed);
  const TAU = Math.PI * 2;
  let body = "";
  if (theme === "rain") {
    for (let i = 0; i < 120; i++) {
      const sp = 0.9 + rng() * 1.1;
      const len = 14 + rng() * 26;
      const x = rng() * (W + 120) - 60;
      const drift = -60 - rng() * 60;
      const y = (((t * sp + rng()) % 1) * (H + 120)) - 60;
      body += `<line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x + drift * 0.16).toFixed(1)}" y2="${(y + len).toFixed(1)}" stroke="rgba(210,228,255,${(0.35 + rng() * 0.3).toFixed(2)})" stroke-width="${(0.8 + rng() * 1.2).toFixed(1)}" stroke-linecap="round"/>`;
    }
  } else if (theme === "snow") {
    for (let i = 0; i < 95; i++) {
      const sp = 0.1 + rng() * 0.22;
      const ph = rng();
      const r = 1.4 + rng() * 2.6;
      const x0 = rng() * W;
      const x = (x0 + Math.sin((t * 2 + ph) * TAU) * 34 + W) % W;
      const y = (((t * sp + ph) % 1) * (H + 40)) - 20;
      body += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="rgba(255,255,255,${(0.45 + rng() * 0.45).toFixed(2)})"/>`;
    }
  } else if (theme === "embers") {
    for (let i = 0; i < 55; i++) {
      const sp = 0.16 + rng() * 0.3;
      const ph = rng();
      const r = 1 + rng() * 2.4;
      const x0 = rng() * W;
      const x = (x0 + Math.sin((t * 3 + ph) * TAU) * 26 + W) % W;
      const y = ((1 - ((t * sp + ph) % 1)) * (H + 40)) - 20;
      const flick = 0.45 + 0.55 * Math.abs(Math.sin((t * 9 + ph * 7) * TAU));
      body += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="rgba(255,${(150 + rng() * 70).toFixed(0)},60,${flick.toFixed(2)})"/>`;
    }
  } else if (theme === "bubbles") {
    for (let i = 0; i < 38; i++) {
      const sp = 0.08 + rng() * 0.18;
      const ph = rng();
      const r = 2 + rng() * 6;
      const x0 = rng() * W;
      const x = (x0 + Math.sin((t * 2.2 + ph) * TAU) * 30 + W) % W;
      const y = ((1 - ((t * sp + ph) % 1)) * (H + 60)) - 30;
      body += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="none" stroke="rgba(190,235,255,0.55)" stroke-width="1.4"/>`;
    }
  } else if (theme === "petals") {
    for (let i = 0; i < 30; i++) {
      const sp = 0.07 + rng() * 0.14;
      const ph = rng();
      const s = 4 + rng() * 6;
      const x0 = rng() * W;
      const x = (x0 + Math.sin((t * 1.6 + ph) * TAU) * 55 + W) % W;
      const y = (((t * sp + ph) % 1) * (H + 50)) - 25;
      const rot = ((t * 2.5 + ph) * 360) % 360;
      const pinks = ["rgba(255,183,197,0.8)", "rgba(255,214,224,0.75)", "rgba(250,160,180,0.75)"];
      body += `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${s.toFixed(1)}" ry="${(s * 0.55).toFixed(1)}" fill="${pinks[i % 3]}" transform="rotate(${rot.toFixed(0)} ${x.toFixed(1)} ${y.toFixed(1)})"/>`;
    }
  } else if (theme === "sparkle") {
    for (let i = 0; i < 130; i++) {
      const x = rng() * W;
      const y = rng() * H * 0.85;
      const tw = Math.abs(Math.sin((t * (1.5 + rng() * 3) + rng()) * TAU));
      const r = 0.7 + rng() * 1.7;
      body += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="rgba(255,255,255,${(tw * 0.85).toFixed(2)})"/>`;
    }
    // one shooting star per ~4s window
    const cycle = (t * 0.24) % 1;
    if (cycle < 0.18) {
      const p = cycle / 0.18;
      const sx = W * (0.15 + 0.7 * p);
      const sy = H * (0.1 + 0.3 * p);
      body += `<line x1="${(sx - 46).toFixed(1)}" y1="${(sy - 16).toFixed(1)}" x2="${sx.toFixed(1)}" y2="${sy.toFixed(1)}" stroke="rgba(255,255,255,0.85)" stroke-width="1.6" stroke-linecap="round"/>`;
    }
  } else {
    // dust — soft warm motes: the «فیلمه نه عکسه» cue for ANY footage
    for (let i = 0; i < 64; i++) {
      const sp = 0.03 + rng() * 0.07;
      const ph = rng();
      const r = 1 + rng() * 2.6;
      const x0 = rng() * W;
      const x = (x0 + Math.sin((t * 1.1 + ph) * TAU) * 40 + W) % W;
      const y = ((1 - ((t * sp + ph) % 1)) * (H + 60)) - 30;
      body += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="rgba(255,236,200,${(0.2 + rng() * 0.35).toFixed(2)})"/>`;
    }
    // gentle god-ray wash
    body += `<polygon points="${(W * 0.18).toFixed(0)},0 ${(W * 0.38).toFixed(0)},0 ${(W * 0.86).toFixed(0)},${H} ${(W * 0.6).toFixed(0)},${H}" fill="rgba(255,230,190,0.07)"/>`;
  }
  // NOTE: no background rect — the frame is transparent outside the shapes
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${body}</svg>`;
}

/** render the whole-video particle sequence ONCE as transparent RGBA PNGs
 *  (the shot encoder overlays them directly — no video codec involved) */
export async function buildParticleClip(
  theme: ParticleTheme,
  dir: string,
  seconds: number,
  fps: number,
  W: number,
  H: number,
  seed: number
): Promise<string> {
  const frames = Math.max(1, Math.round(seconds * fps));
  const svgFrames: string[] = [];
  for (let i = 0; i < frames; i++) svgFrames.push(particleFrameSvg(theme, W, H, i / frames, seed));
  // render in a small parallel pool — sharp is fast on simple SVGs
  const POOL = 6;
  let next = 0;
  const worker = async () => {
    while (next < svgFrames.length) {
      const i = next++;
      const buf = await sharp(Buffer.from(svgFrames[i])).png().toBuffer();
      await writeFile(path.join(dir, `p${String(i).padStart(5, "0")}.png`), buf);
    }
  };
  await Promise.all(Array.from({ length: Math.min(POOL, svgFrames.length) }, worker));
  return path.join(dir, "p%05d.png");
}

/* ───────────────────── per-shot 2.5D render ───────────────────── */

type CamPreset = {
  name: string;
  bg: (N: number) => { z: string; x: string; y: string };
  fg: (N: number) => { z: string; x: string; y: string };
};

const ease = `sin(on/{N}*PI/2)`;
const CENTER_X = `iw/2-(iw/zoom)/2`;
const CENTER_Y = `ih/2-(ih/zoom)/2`;

/** differential-motion camera presets — near layer always moves MORE than
 *  the far layer (that ratio is what turns a photo into depth). v3: the
 *  user called the gentle presets a still photo («عکسیه») — every zoom
 *  range and pan travel is now roughly DOUBLE so the motion is unmistakable
 *  even inside a 3-4s shot. */
const CAM_PRESETS: CamPreset[] = [
  {
    name: "push-in",
    bg: (N) => ({ z: `1.06+0.22*(${ease.replace("{N}", String(N))})`, x: CENTER_X, y: CENTER_Y }),
    fg: (N) => ({ z: `1.26+0.46*(${ease.replace("{N}", String(N))})`, x: CENTER_X, y: CENTER_Y }),
  },
  {
    name: "pull-back",
    bg: (N) => ({ z: `1.32-0.24*(${ease.replace("{N}", String(N))})`, x: CENTER_X, y: CENTER_Y }),
    fg: (N) => ({ z: `1.72-0.48*(${ease.replace("{N}", String(N))})`, x: CENTER_X, y: CENTER_Y }),
  },
  {
    name: "parallax pan →",
    bg: (N) => ({ z: `1.16`, x: `(iw-iw/zoom)*on/${N}`, y: CENTER_Y }),
    fg: (N) => ({ z: `1.52`, x: `(iw-iw/zoom)*(1-on/${N})`, y: `ih/2-(ih/zoom)/2+ (ih/zoom)*0.03*sin(on/${N}*PI)` }),
  },
  {
    name: "parallax pan ←",
    bg: (N) => ({ z: `1.16`, x: `(iw-iw/zoom)*(1-on/${N})`, y: CENTER_Y }),
    fg: (N) => ({ z: `1.52`, x: `(iw-iw/zoom)*on/${N}`, y: `ih/2-(ih/zoom)/2+ (ih/zoom)*0.03*sin(on/${N}*PI)` }),
  },
  {
    name: "crane rise",
    bg: (N) => ({ z: `1.2`, x: CENTER_X, y: `(ih-ih/zoom)*(1-on/${N})` }),
    fg: (N) => ({ z: `1.56`, x: CENTER_X, y: `(ih-ih/zoom)*(1-on/${N})*1.45` }),
  },
];

export async function renderShot2p5D(opts: {
  kfPath: string;
  particlesPath: string;
  shotIdx: number;
  seconds: number;
  fps: number;
  W: number;
  H: number;
  outPath: string;
}): Promise<void> {
  const { kfPath, particlesPath, shotIdx, seconds, fps, W, H, outPath } = opts;
  const kf = await sharp(kfPath).toBuffer();
  const bg = await farLayer(kf, W, H);
  const fg = await nearLayer(kf, W, H, shotIdx);
  const mask = await featherMask(W, H);
  const bgPath = outPath.replace(/\.mp4$/, "-bg.png");
  const fgPath = outPath.replace(/\.mp4$/, "-fg.png");
  const maskPath = outPath.replace(/\.mp4$/, "-mask.png");
  await Promise.all([
    writeFile(bgPath, bg),
    writeFile(fgPath, fg),
    writeFile(maskPath, mask),
  ]);
  try {
    const N = Math.round(seconds * fps);
    const preset = CAM_PRESETS[shotIdx % CAM_PRESETS.length];
    const b = preset.bg(N);
    const f = preset.fg(N);
    const BW = Math.round(W * 1.22);
    const BH = Math.round(H * 1.22);
    const end = Math.max(0, seconds - 0.65).toFixed(2);
    const filter =
      // far layer — slow camera
      `[0:v]scale=${BW}:${BH}:force_original_aspect_ratio=increase,crop=${BW}:${BH},setsar=1,` +
      `zoompan=z='${b.z}':x='${b.x}':y='${b.y}':d=${N}:s=${W}x${H}:fps=${fps},format=rgba[far];` +
      // near layer — faster camera (the depth cue)
      `[1:v]scale=iw:ih,setsar=1,` +
      `zoompan=z='${f.z}':x='${f.x}':y='${f.y}':d=${N}:s=${W}x${H}:fps=${fps},format=rgba[nearRaw];` +
      // identical camera on the mask → the feather travels WITH the crop
      `[2:v]scale=iw:ih,setsar=1,` +
      `zoompan=z='${f.z}':x='${f.x}':y='${f.y}':d=${N}:s=${W}x${H}:fps=${fps},format=gray[mask];` +
      `[nearRaw][mask]alphamerge[near];` +
      `[far][near]overlay=0:0:format=auto[base];` +
      // particles — transparent RGBA PNG sequence, plain alpha overlay
      // (NO blend filter: this ffmpeg build's blend corrupts color)
      `[3:v]scale=${W}:${H},setsar=1,format=rgba[pt];` +
      `[base][pt]overlay=0:0:format=auto[fx];` +
      // film grade
      `[fx]eq=saturation=1.07:contrast=1.05:brightness=0.01,vignette=PI/4.7,` +
      `noise=alls=4:allf=t,fade=t=in:st=0:d=0.45,fade=t=out:st=${end}:d=0.6,format=yuv420p[vout]`;
    if (process.env.GORBA_DEBUG_FILTER) console.log("[ai-cinema ffmpeg args]", JSON.stringify(["-i", bgPath, "-i", fgPath, "-i", maskPath, "-framerate", String(fps), "-i", particlesPath, "-filter_complex", filter, "-map", "[vout]", "-t", seconds.toFixed(2), "-r", String(fps)]));
    await ffmpeg(
      [
        "-i", bgPath,
        "-i", fgPath,
        "-i", maskPath,
        "-framerate", String(fps), "-i", particlesPath,
        "-filter_complex", filter,
        "-map", "[vout]",
        "-t", seconds.toFixed(2),
        "-r", String(fps),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart",
        outPath,
      ],
      240000
    );
  } finally {
    for (const p of [bgPath, fgPath, maskPath]) await unlink(p).catch(() => undefined);
  }
}

/* ───────────────────── score + stitch ───────────────────── */

function sceneScoreFilter(seconds: number): string {
  const dur = Math.max(6, Math.ceil(seconds));
  const fadeOut = Math.max(0, dur - 2.5).toFixed(1);
  return (
    `sine=frequency=110:sample_rate=44100:duration=${dur}[a];` +
    `sine=frequency=164.8:sample_rate=44100:duration=${dur}[b];` +
    `sine=frequency=220.5:sample_rate=44100:duration=${dur}[c];` +
    `[a]volume=0.8[x];[b]volume=0.55[y];[c]volume=0.4[z];` +
    `[x][y][z]amix=inputs=3:duration=longest:normalize=0,tremolo=f=0.16:d=0.5,` +
    `lowpass=f=850,afade=t=in:st=0:d=2,afade=t=out:st=${fadeOut}:d=2.5,volume=0.85[out]`
  );
}

/* ───────────────────── main entry ───────────────────── */

export async function buildAICinema(opts: AICinemaOpts): Promise<void> {
  const canvas = CANVAS[opts.aspect] ?? CANVAS["16:9"];
  const W = canvas.w;
  const H = canvas.h;
  const totalSec = Math.max(4, Math.min(120, opts.totalSeconds));
  const fps = 30;
  // v3: more shots per film — 10s → 3 shots instead of 2 — so a photo-anim
  // film gets real CUTS and coverage variety, never two nearly-equal frames.
  const shots = totalSec <= 6 ? 1 : totalSec <= 13 ? 3 : Math.max(3, Math.min(8, Math.round(totalSec / 5)));
  const XF = 0.55;
  const shotSec = (totalSec + (shots - 1) * XF) / shots;

  const tmpDir = opts.outPath.replace(/\.mp4$/, "-aicinema");
  const shotClips: string[] = [];
  try {
    await mkdir(tmpDir, { recursive: true });

    // 0) particle layer for the whole film (prompt-matched)
    const theme = themeForPrompt(opts.prompt);
    const pl = planMotionScene(opts.prompt, opts.seedExtra ?? 0, 8, 8);
    const seed = (pl.seed ^ 0x51ed270b) >>> 0;
    opts.onProgress?.(`ساخت لایه‌ی ذرات ${theme === "rain" ? "باران" : theme === "snow" ? "برف" : theme === "embers" ? "جرقه‌های آتش" : theme === "petals" ? "گلبرگ" : theme === "bubbles" ? "حباب" : theme === "sparkle" ? "درخشش" : "غبار نور"}…`, 0, shots);
    const particlesPath = await buildParticleClip(theme, tmpDir, shotSec + 0.2, fps, W, H, seed);

    // 1) AI keyframes — photographic, prompt-driven, one per shot.
    //    Captions come from our PARSED scene (never raw user text — the
    //    provider's content filter rejects raw text with code 1301).
    const baseCaption = sceneCaption(opts.prompt, 0).split("—")[0].trim();
    const scenes = Array.from({ length: shots }, (_, i) => sceneCaption(opts.prompt, i));
    const kfPaths: string[] = [];
    for (let i = 0; i < scenes.length; i++) {
      opts.onProgress?.(`ساخت صحنه‌ی سینمایی ${i + 1} از ${shots}…`, i, shots);
      const kfPath = path.join(tmpDir, `kf${i}.png`);
      let buf: Buffer | null = null;
      try {
        buf = await generateKeyframe(scenes[i], canvas.img, baseCaption);
      } catch (e) {
        if (i === 0) throw e; // provider down → Tier-2 immediately
        // later shot → reuse a previous keyframe with a different camera
        buf = await sharp(kfPaths[kfPaths.length - 1]).toBuffer();
      }
      await writeFile(kfPath, buf);
      kfPaths.push(kfPath);
    }

    // 2) animate each keyframe with 2.5D parallax + particles + grade
    for (let i = 0; i < kfPaths.length; i++) {
      opts.onProgress?.(`انیمیت صحنه ${i + 1} از ${shots} (پارالاکس سه‌بعدی)…`, i, shots);
      const clip = path.join(tmpDir, `shot${i}.mp4`);
      await renderShot2p5D({
        kfPath: kfPaths[i],
        particlesPath,
        shotIdx: i,
        seconds: shotSec,
        fps,
        W,
        H,
        outPath: clip,
      });
      shotClips.push(clip);
    }

    // 3) crossfade into the finished film
    opts.onProgress?.("متصل کردن صحنه‌ها…", shots, shots);
    if (shotClips.length === 1) {
      await ffmpeg(["-i", shotClips[0], "-c", "copy", "-movflags", "+faststart", opts.outPath], 60000);
    } else {
      const inputs = shotClips.flatMap((c) => ["-i", c]);
      const chains: string[] = [];
      let last = "[0:v]";
      for (let i = 1; i < shotClips.length; i++) {
        const offset = (i * (shotSec - XF)).toFixed(2);
        const out = i === shotClips.length - 1 ? "[vx]" : `[v${i}x]`;
        chains.push(`${last}[${i}:v]xfade=transition=fade:duration=${XF}:offset=${offset}${out}`);
        last = out;
      }
      const total = shotClips.length * shotSec - (shotClips.length - 1) * XF;
      const filter =
        chains.join(";") +
        `;[vx]fade=t=in:st=0:d=0.5,fade=t=out:st=${(total - 0.7).toFixed(2)}:d=0.7,format=yuv420p[vout]`;
      await ffmpeg(
        [...inputs, "-filter_complex", filter, "-map", "[vout]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-r", String(fps), "-movflags", "+faststart", opts.outPath],
        300000
      );
    }

    // 4) ambient score
    if (opts.withAudio !== false) {
      opts.onProgress?.("ساختن موسیقی متن…", shots, shots);
      const audioPath = opts.outPath.replace(/\.mp4$/, "-amb.m4a");
      const scoredPath = opts.outPath.replace(/\.mp4$/, "-scored.mp4");
      try {
        await ffmpeg(["-filter_complex", sceneScoreFilter(totalSec), "-map", "[out]", "-c:a", "aac", "-b:a", "160k", audioPath], 60000);
        await ffmpeg(
          ["-i", opts.outPath, "-i", audioPath, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", scoredPath],
          120000
        );
        await unlink(opts.outPath).catch(() => undefined);
        await sharpRename(scoredPath, opts.outPath);
      } catch {
        // score is a bonus — the silent film still ships
      } finally {
        await unlink(audioPath).catch(() => undefined);
        await unlink(scoredPath).catch(() => undefined);
      }
    }
  } finally {
    for (const c of shotClips) await unlink(c).catch(() => undefined);
    try {
      const { rm } = await import("fs/promises");
      await rm(tmpDir, { recursive: true, force: true });
    } catch { /* ignore */ }
  }
}

async function sharpRename(from: string, to: string): Promise<void> {
  const { rename } = await import("fs/promises");
  await rename(from, to);
}

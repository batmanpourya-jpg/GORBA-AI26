/**
 * GORBA MOTION SCENE ENGINE — prompt-driven animated vector scenes.
 *
 * The idea we took from PixVerse (video that actually CHANGES with the
 * prompt) implemented 100% locally — no API keys anywhere (user:
 * «نمیخوام کلید داشته باشم … ایده بگیر تست کن بعد اضافه کن بارمون»).
 *
 * Pipeline:
 *   1. parseMotionScene()  — Persian/English prompt → subject kind
 *      (cat/car/rocket/rain/football/…) + time of day + palette + energy.
 *   2. planMotionScene()   — one deterministic layout (stars, clouds,
 *      buildings, waves, subject path…) seeded from the prompt.
 *   3. motionFrameSvg()    — pure function layout+t → SVG frame; the
 *      subject WALKS / FLIES / FALLS, particles move, lights flicker:
 *      real motion, not a slideshow.
 *   4. buildMotionVideo()  — frames (sharp, parallel) → ffmpeg shot
 *      encode → crossfade → per-prompt ambient soundtrack.
 *
 * Every kind paints a DIFFERENT world: «گربه در شب بارانی» renders a
 * rainy night street with a walking cat; «ماشین فرمول یک» a racing car
 * with scrolling road; «راکت در فضا» a starfield warp. Two different
 * prompts can never render into the same film.
 */

import sharp from "sharp";
import { spawn } from "child_process";
import { mkdir, readdir, unlink, writeFile } from "fs/promises";
import path from "path";
import { PALETTES, type ArtPalette } from "@/lib/gorba/gorba-art";

/* ─────────────────────────── tiny utils ─────────────────────────── */

type Rng = () => number;
function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
const rf = (rng: Rng, min: number, max: number) => min + rng() * (max - min);
const ri = (rng: Rng, min: number, max: number) => Math.round(min + rng() * (max - min));
const pickOf = <T,>(rng: Rng, arr: T[]): T => arr[Math.floor(rng() * arr.length) % arr.length];

/** Persian-tolerant normalization (same philosophy as local-brain). */
export function normFa(s: string): string {
  return (s || "")
    .toLowerCase()
    .replace(/[\u0670\u064B-\u065F\u06D6-\u06ED]/g, "")
    .replace(/\u200c/g, "")
    .replace(/[آأإ]/g, "ا")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/ة/g, "ه")
    .replace(/[ؤ]/g, "و")
    .replace(/[\u06F0-\u06F9\u0660-\u0669]/g, (d) =>
      String("۰۱۲۳۴۵۶۷۸۹".indexOf(d) >= 0 ? "۰۱۲۳۴۵۶۷۸۹".indexOf(d) : "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    );
}

const TAU = Math.PI * 2;
const sin01 = (t: number) => Math.sin(TAU * t);

/* ─────────────────────────── prompt parsing ─────────────────────── */

export type TimeOfDay = "day" | "sunset" | "night";

export type MotionKind =
  | "cat" | "dog" | "horse" | "camel" | "bird" | "fish" | "butterfly"
  | "car" | "moto" | "bicycle" | "train" | "plane" | "rocket" | "boat"
  | "rain" | "snow" | "fire" | "waterfall" | "flowers" | "football"
  | "dancer" | "person" | "coffee" | "balloon" | "kite" | "robot"
  | "dragon" | "heart" | "city" | "sea" | "forest" | "desert"
  | "mountain" | "moon" | "aurora" | "landscape";

/** token-exact words (normalized) → kind. Phrases checked by includes. */
const KIND_WORDS: Record<string, string[]> = {
  rocket: ["راکت", "موشک", "فضا", "فضانورد", "مریخ", "ماهواره", "کهکشان", "سیاره", "شاتل", "nasa", "rocket", "space", "astronaut", "mars", "galaxy", "planet", "satellite"],
  dragon: ["اژدها", "دایناسور", "اژدهای", "dragon", "dinosaur", "godzilla"],
  waterfall: ["ابشار", "waterfall"],
  football: ["فوتبال", "استادیوم", "والیبال", "بسکتبال", "فوتبالیست", "football", "soccer", "stadium", "basketball", "volleyball"],
  dancer: ["رقص", "رقصنده", "باله", "dance", "dancer", "ballet"],
  coffee: ["قهوه", "چای", "کافه", "کافیشاپ", "اسپرسو", "کاپوچینو", "صبحانه", "coffee", "tea", "cafe", "espresso", "latte", "breakfast"],
  balloon: ["بادکنک", "balloon"],
  kite: ["بادبادک", "kite"],
  robot: ["ربات", "روبات", "robot", "mecha"],
  heart: ["عشق", "قلب", "عاشق", "عاشقانه", "ولنتاین", "love", "heart", "valentine", "romantic"],
  butterfly: ["پروانه", "butterfly"],
  train: ["قطار", "ترن", "لوکوموتیو", "train", "locomotive"],
  plane: ["هواپیما", "جت", "هواپیمای", "plane", "airplane", "jet", "boeing", "flight"],
  boat: ["کشتی", "قایق", "لنج", "یخت", "بادبان", "ship", "boat", "sail", "yacht", "titanic"],
  moto: ["موتورسیکلت", "موتور", "motorcycle", "moto", "harley"],
  bicycle: ["دوچرخه", "bicycle", "bike", "cycling"],
  car: ["ماشین", "خودرو", "اتومبیل", "کامیون", "اتوبوس", "جیپ", "تاکسی", "فرمولیک", "مسابقه", "رانندگی", "car", "racing", "formula", "truck", "bus", "taxi", "jeep", "f1", "drive"],
  horse: ["اسب", "horse", "pony"],
  camel: ["شتر", "کاروان", "camel"],
  cat: ["گربه", "بچهگربه", "پشمالو", "cat", "kitten"],
  dog: ["سگ", "تولهسگ", "dog", "puppy"],
  bird: ["پرنده", "گنجشک", "کبوتر", "عقاب", "جوجه", "طوطی", "قناری", "لالر", "bird", "eagle", "falcon", "parrot", "sparrow"],
  fish: ["ماهی", "دلفین", "نهنگ", "کوسه", "زیراب", "اکتانوسدریایی", "اکتانوس", "fish", "dolphin", "whale", "shark", "underwater", "aquarium"],
  rain: ["باران", "بارونی", "رگبار", "طوفان", "تندر", "رعد", "rain", "storm", "thunder", "rainy"],
  snow: ["برف", "برفی", "زمستان", "یخ", "snow", "winter", "snowy", "ice"],
  fire: ["اتش", "شعله", "هیزم", "باربیکیو", "اجاق", "کوره", "اتشین", "fire", "flame", "bonfire", "campfire"],
  flowers: ["گل", "گلها", "باغ", "بهار", "لاله", "شکوفه", "گلزار", "flower", "garden", "spring", "tulip", "rose", "bloom", "blossom"],
  person: ["دختر", "پسر", "مرد", "زن", "ادم", "بچه", "کودک", "بازیگر", "راهرفتن", "girl", "boy", "man", "woman", "people", "child", "kid", "walking"],
  city: ["شهر", "خیابان", "تهران", "ترافیک", "نئون", "برج", "مترو", "شهرزنده", "city", "street", "traffic", "neon", "downtown", "skyline", "tokyo", "dubai"],
  sea: ["دریا", "ساحل", "موج", "اکیانوس", "سورف", "ساحلsea", "sea", "ocean", "wave", "beach", "surf"],
  forest: ["جنگل", "درخت", "طبیعت", "بیشهور", "forest", "tree", "jungle", "woods", "nature"],
  desert: ["کویر", "بیابان", "شنزار", "desert", "dune", "sand", "sahara"],
  mountain: ["کوه", "قله", "کوهستان", "mountain", "peak", "alps"],
  moon: ["ماه", "قمر", "moon", "lunar"],
  aurora: ["شفق", "شمالی", "aurora", "borealis"],
};

/** phrase (multi-word) checks — substring on normalized text */
const KIND_PHRASES: [MotionKind, string][] = [
  ["fish", "زیر دریا"],
  ["fish", "داخل اب"],
  ["football", "بازی فوتبال"],
  ["car", "فرمول یک"],
  ["car", "مسابقه ماشین"],
  ["cat", "بچه گربه"],
  ["dog", "توله سگ"],
  ["aurora", "شفق قطبی"],
  ["heart", "روز عشق"],
];

const TIME_WORDS: Record<TimeOfDay, string[]> = {
  night: ["شب", "شبانه", "نیمهشب", "night", "midnight", "starry", "dark"],
  sunset: ["غروب", "طلوع", "sunset", "sunrise", "dusk", "dawn", "golden"],
  day: ["روز", "صبح", "ظهر", "day", "morning", "noon", "bright", "sunny"],
};

const ENERGY_WORDS: [string, number][] = [
  ["مسابقه", 1.5], ["رacing", 1.5], ["racing", 1.5], ["سریع", 1.4], ["fast", 1.4],
  ["طوفان", 1.5], ["storm", 1.5], ["دویدن", 1.4], ["run", 1.3], ["شادی", 1.2],
  ["آرام", 0.7], ["آرامش", 0.7], ["calm", 0.7], ["slow", 0.7], ["sleep", 0.6],
];

export interface ParsedScene {
  kind: MotionKind;
  time: TimeOfDay;
  palKey: string;
  intensity: number;
  seed: number;
}

export function parseMotionScene(prompt: string, seedExtra = 0): ParsedScene {
  const n = normFa(prompt);
  const tokens = n.split(/[\s,،.؛:!؟?@"'()\[\]\-–—]+/).filter(Boolean);
  let kind: MotionKind = "landscape";

  for (const [k, phrase] of KIND_PHRASES) {
    if (n.includes(phrase)) { kind = k; break; }
  }
  if (kind === "landscape") {
    // Persian suffix tolerance: «باران» should also match «بارانی»,
    // «دریا» → «دریای», «ماشین» → «ماشینم»… (words ≥3 chars, prefix match)
    const hit = (w: string) =>
      w.includes(" ") ? n.includes(w) : tokens.includes(w) || (w.length >= 3 && tokens.some((tk) => tk.startsWith(w)));
    outer: for (const [k, words] of Object.entries(KIND_WORDS)) {
      for (const w of words) {
        if (hit(w)) { kind = k as MotionKind; break outer; }
      }
    }
  }
  // a bare «ماه» token (not ماهی/ماهواره) after all kinds failed → moon night
  if (kind === "landscape" && tokens.includes("ماه")) kind = "moon";

  let time: TimeOfDay | null = null;
  for (const t of ["night", "sunset", "day"] as TimeOfDay[]) {
    if (TIME_WORDS[t].some((w) => tokens.includes(w))) { time = t; break; }
  }
  if (!time) {
    const def: Partial<Record<MotionKind, TimeOfDay>> = {
      rocket: "night", moon: "night", city: "sunset", cat: "night", rain: "night",
      fire: "night", dragon: "sunset", heart: "sunset", dancer: "night",
      coffee: "day", aurora: "night", robot: "night", train: "sunset",
      sea: "day", fish: "day", butterfly: "day", flowers: "day",
    };
    time = def[kind] ?? "day";
  }

  let intensity = 1;
  for (const [w, v] of ENERGY_WORDS) if (n.includes(w)) { intensity = v; break; }
  if (/سرعت|تند|شتاب|speed|fast/.test(n)) intensity = Math.max(intensity, 1.35);

  const seed = (fnv1a(normFa(prompt)) ^ (seedExtra * 0x9e3779b9)) >>> 0;
  return { kind, time, palKey: paletteFor(kind, time), intensity, seed };
}

function paletteFor(kind: MotionKind, time: TimeOfDay): string {
  if (kind === "aurora") return "aurora";
  if (kind === "rocket" || kind === "moon") return "night";
  if (time === "night") return kind === "city" || kind === "robot" ? "city" : "night";
  if (time === "sunset") return "sunset";
  switch (kind) {
    case "sea": case "fish": case "boat": return "sea";
    case "forest": case "waterfall": return "forest";
    case "desert": case "camel": return "desert";
    case "flowers": case "butterfly": case "coffee": return "flowers";
    case "snow": case "mountain": return "winter";
    case "city": case "robot": case "car": case "moto": return "city";
    default: return "forest";
  }
}

/* ─────────────────────────── layout planning ────────────────────── */

interface P { [k: string]: number }

export interface MotionLayout {
  kind: MotionKind;
  time: TimeOfDay;
  palKey: string;
  pal: ArtPalette;
  W: number;
  H: number;
  seed: number;
  intensity: number;
  horizon: number;
  ground: "grass" | "road" | "sand" | "water" | "stage" | "snow" | "space" | "interior" | "sky" | "moon";
  stars: P[];
  clouds: P[];
  hills: P[];
  buildings: P[];
  trees: P[];
  flowers: P[];
  drops: P[];
  flakes: P[];
  bubbles: P[];
  hearts: P[];
  petals: P[];
  sparks: P[];
  balloons: P[];
  flock: P[];
  trails: P[];
  puffs: P[];
  weatherRain: boolean;
  weatherSnow: boolean;
  subject: { x0: number; x1: number; y: number; s: number; dir: 1 | -1 };
  variant: number; // sub-style chooser (e.g. dog vs cat proportions stay fixed here)
}

const GROUND_BY_KIND: Partial<Record<MotionKind, MotionLayout["ground"]>> = {
  car: "road", moto: "road", bicycle: "road", train: "road",
  football: "grass", person: "grass", flowers: "grass", butterfly: "grass",
  desert: "sand", camel: "sand",
  sea: "water", fish: "water", boat: "water",
  dancer: "stage", coffee: "interior",
  snow: "snow", mountain: "snow",
  rocket: "space",
  bird: "sky", dragon: "sky", plane: "sky", balloon: "sky", kite: "sky",
  rain: "road", city: "road", robot: "road", cat: "road", dog: "grass",
  horse: "grass", fire: "grass", waterfall: "water", heart: "sky",
};

export function planMotionScene(prompt: string, seedExtra = 0, W = 1280, H = 720): MotionLayout {
  const p = parseMotionScene(prompt, seedExtra);
  const rng = mulberry32(p.seed);
  const kind = p.kind;
  const n = normFa(prompt);
  const tokens = n.split(/[\s,،.؛:!؟?@"'()\[\]\-–—]+/).filter(Boolean);
  const hit = (w: string) =>
    w.includes(" ") ? n.includes(w) : tokens.includes(w) || (w.length >= 3 && tokens.some((tk) => tk.startsWith(w)));
  let ground = GROUND_BY_KIND[kind]
    ?? (p.palKey === "sea" ? "water" : p.palKey === "desert" ? "sand" : p.palKey === "city" ? "road" : p.palKey === "winter" ? "snow" : "grass");

  // «ماشین در کویر» / «قطار در بیابان» → sandy ground under the vehicle
  const desertish = ["کویر", "بیابان", "شنزار", "desert", "dune", "sahara"].some(hit);
  const VEHICLE_LIKE = new Set(["car", "moto", "bicycle", "train", "person", "horse"]);
  let palKey = p.palKey;
  if (desertish && VEHICLE_LIKE.has(kind)) {
    ground = "sand";
    if (p.time !== "night") palKey = "desert";
  }
  // «گربه روی ماه قدم می‌زند» — a WALKER + a bare moon token → the subject
  // walks on the LUNAR SURFACE (black starry sky, Earth above, grey cratered
  // ground) instead of a city street. Prompt fidelity for the golden sample.
  const moonish = tokens.includes("ماه") || tokens.includes("قمر") || /moon|lunar/.test(n);
  const MOON_WALKERS = new Set(["cat", "dog", "horse", "camel", "person", "robot", "bicycle"]);
  if (moonish && MOON_WALKERS.has(kind)) {
    ground = "moon";
    palKey = "night";
    p.time = "night";
  }
  const pal = PALETTES[palKey] ?? PALETTES.forest;
  const horizon = ground === "interior" ? H * 0.1 : ground === "sky" || ground === "space" ? H : H * rf(rng, 0.58, 0.72);

  const l: MotionLayout = {
    kind, time: p.time, palKey, pal, W, H, seed: p.seed, intensity: p.intensity,
    horizon, ground,
    stars: [], clouds: [], hills: [], buildings: [], trees: [], flowers: [],
    drops: [], flakes: [], bubbles: [], hearts: [], petals: [], sparks: [],
    balloons: [], flock: [], trails: [], puffs: [],
    weatherRain: false, weatherSnow: false,
    subject: { x0: W * 0.18, x1: W * 0.82, y: horizon + H * 0.12, s: 1, dir: 1 },
    variant: ri(rng, 0, 2),
  };
  // weather overlays — rain/snow fall over ANY subject («گربه در شب بارانی»
  // shows a cat AND falling rain, not just a landscape)
  l.weatherRain = kind === "rain" || KIND_WORDS.rain.some(hit);
  l.weatherSnow = kind === "snow" || KIND_WORDS.snow.some(hit);

  // stars (night/space/aurora)
  if (p.time === "night" || kind === "rocket" || kind === "aurora" || kind === "moon") {
    const n = kind === "rocket" ? 190 : 165;
    for (let i = 0; i < n; i++)
      l.stars.push({ x: rf(rng, 0, W), y: rf(rng, 0, H * 0.62), r: rf(rng, 0.6, 2.3), sp: rf(rng, 0.4, 1.6), ph: rng() });
  }
  // clouds
  const cloudN = ground === "space" || ground === "interior" || ground === "moon" ? 0 : p.time === "night" ? 2 : 4;
  for (let i = 0; i < cloudN; i++)
    l.clouds.push({ x: rf(rng, -200, W), y: rf(rng, H * 0.08, H * 0.38), w: rf(rng, W * 0.16, W * 0.34), h: rf(rng, 10, 26), sp: rf(rng, 0.012, 0.05) * p.intensity, op: rf(rng, 0.12, 0.3) });
  // hills
  for (let i = 0; i < 2; i++)
    l.hills.push({ y: horizon - rf(rng, H * 0.04, H * 0.14) - i * H * 0.05, amp: rf(rng, H * 0.04, H * 0.1), waves: ri(rng, 3, 5), sp: 0.02 + i * 0.02, dir: i % 2 ? 1 : -1 });
  // buildings (only on street ground — never in the desert/sea/snow)
  if (ground === "road") {
    let x = -30;
    while (x < W + 40) {
      const bw = rf(rng, W * 0.05, W * 0.12);
      const bh = rf(rng, H * 0.16, H * 0.5);
      l.buildings.push({ x, w: bw, h: bh, win: rng(), sp: rf(rng, 0.6, 1.8) });
      x += bw + rf(rng, 6, 26);
    }
  }
  // trees
  if (ground === "grass" || ground === "snow" || kind === "forest") {
    const n = kind === "forest" ? 12 : 6;
    for (let i = 0; i < n; i++)
      l.trees.push({ x: rf(rng, 0, W), y: horizon + rf(rng, -6, H * 0.24), h: rf(rng, H * 0.12, H * 0.26), w: rf(rng, 0.16, 0.26), ph: rng(), sp: rf(rng, 0.5, 1.2) });
  }
  // flowers
  if (ground === "grass" && (kind === "flowers" || kind === "butterfly" || kind === "person" || kind === "heart")) {
    for (let i = 0; i < 70; i++) {
      const y = rf(rng, horizon + H * 0.02, H);
      const depth = (y - horizon) / (H - horizon);
      l.flowers.push({ x: rf(rng, 0, W), y, r: rf(rng, 2.2, 5) * (0.6 + depth), c: ri(rng, 0, 3), ph: rng(), sp: rf(rng, 0.6, 1.4) });
    }
  }
  // particles per kind (weather particles follow the weather FLAGS, so rain
  // falls over any subject: cat, car, football…)
  const push = (arr: P[], n: number, f: () => P) => { for (let i = 0; i < n; i++) arr.push(f()); };
  if (l.weatherRain) push(l.drops, 150, () => ({ x: rf(rng, -80, W), y: rng(), sp: rf(rng, 0.9, 1.7) * p.intensity, len: rf(rng, 10, 26), drift: rf(rng, -0.12, -0.04) }));
  if (l.weatherSnow) push(l.flakes, 140, () => ({ x: rf(rng, 0, W), y: rng(), r: rf(rng, 1.2, 3.2), sp: rf(rng, 0.12, 0.4), drift: rf(rng, 0.4, 1.6), ph: rng() }));
  if (kind === "fish") push(l.bubbles, 26, () => ({ x: rf(rng, 0, W), y: rng(), r: rf(rng, 2, 6), sp: rf(rng, 0.1, 0.3), ph: rng() }));
  if (kind === "heart") push(l.hearts, 22, () => ({ x: rf(rng, W * 0.1, W * 0.9), y: rng(), s: rf(rng, 8, 26), sp: rf(rng, 0.08, 0.2), drift: rf(rng, -20, 20), ph: rng() }));
  if (kind === "flowers" || kind === "butterfly") push(l.petals, 26, () => ({ x: rf(rng, 0, W), y: rng(), r: rf(rng, 2, 4.5), sp: rf(rng, 0.1, 0.24), drift: rf(rng, -40, 40), ph: rng() }));
  if (kind === "fire") push(l.sparks, 26, () => ({ x: 0, y: rng(), r: rf(rng, 1, 2.6), sp: rf(rng, 0.25, 0.7), drift: rf(rng, -26, 26), ph: rng() }));
  if (kind === "balloon") push(l.balloons, 9, () => ({ x: rf(rng, W * 0.08, W * 0.92), y: rng(), s: rf(rng, 0.5, 1.25), sp: rf(rng, 0.05, 0.14), c: ri(rng, 0, 4), ph: rng() }));
  if (kind === "bird" || kind === "dragon") push(l.flock, kind === "dragon" ? 1 : 6, () => ({ x: rf(rng, W * 0.12, W * 0.88), y: rf(rng, H * 0.16, H * 0.45), s: kind === "dragon" ? 3 : rf(rng, 0.55, 1.15), ph: rng(), sp: rf(rng, 0.75, 1.25) }));
  if (kind === "city" || kind === "rain") push(l.trails, 7, () => ({ y: rf(rng, horizon + 8, H - 6), sp: rf(rng, 0.5, 1.5) * p.intensity, len: rf(rng, 60, 200), c: rng() < 0.5 ? 0 : 1, dir: rng() < 0.5 ? 1 : -1, w: rf(rng, 3, 5) }));
  if (kind === "train") push(l.puffs, 10, () => ({ y: rng(), r: rf(rng, 8, 22), sp: rf(rng, 0.12, 0.3), ph: rng(), x: rf(rng, -30, 30) }));

  // subject path
  const dir: 1 | -1 = rng() < 0.5 ? 1 : -1;
  const a = rng() < 0.5;
  l.subject = {
    x0: a ? W * (dir === 1 ? 0.08 : 0.92) : W * rf(rng, 0.25, 0.4),
    x1: a ? W * (dir === 1 ? 0.92 : 0.08) : W * rf(rng, 0.6, 0.75),
    y: horizon + H * rf(rng, 0.06, 0.2),
    s: rf(rng, 0.85, 1.15),
    dir,
  };
  return l;
}

/* ───────────────────── shared SVG environment ───────────────────── */

const linGrad = (id: string, from: string, to: string, y2 = "1") =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="${y2}"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;

const SKY_BY_TIME: Record<TimeOfDay, [string, string]> = {
  day: ["#aee7ff", "#4f97e0"],
  sunset: ["#ffb36b", "#7a2f6f"],
  night: ["#0e1834", "#04070f"],
};

function skyDefs(l: MotionLayout): string {
  const [t, b] = l.ground === "space" || l.ground === "moon" ? ["#02030a", "#0a0f24"] : l.ground === "interior" ? ["#f7e7cf", "#e7c9a1"] : SKY_BY_TIME[l.time];
  return linGrad("sky", t, b) +
    linGrad("water", l.pal.mid, l.pal.near) +
    linGrad("grass", "#79c267", "#3e8e5a") +
    linGrad("sand", "#f4d58d", "#d99a5b") +
    linGrad("snowg", "#f2f8ff", "#cfe0f2") +
    linGrad("roadg", "#3c4356", "#23283a") +
    linGrad("stageg", "#4a3357", "#241a30") +
    linGrad("moong", "#b9b9c6", "#84849a") +
    linGrad("wall", "#f3ddb8", "#d9b98a") +
    linGrad("vig", "rgba(0,0,0,0)", "rgba(0,0,0,0.34)") +
    `<radialGradient id="sung" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${l.pal.luminary}" stop-opacity="0.9"/><stop offset="0.4" stop-color="${l.pal.luminary}" stop-opacity="0.25"/><stop offset="1" stop-color="${l.pal.luminary}" stop-opacity="0"/></radialGradient>` +
    `<radialGradient id="flare" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#ffffff" stop-opacity="0.75"/><stop offset="0.35" stop-color="${l.pal.luminary}" stop-opacity="0.35"/><stop offset="1" stop-color="${l.pal.luminary}" stop-opacity="0"/></radialGradient>` +
    `<radialGradient id="pool" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#ffe9a8" stop-opacity="0.55"/><stop offset="1" stop-color="#ffe9a8" stop-opacity="0"/></radialGradient>`;
}

function skyLayer(l: MotionLayout, t: number): string {
  if (l.ground === "interior") return "";
  let s = "";
  // twinkling stars
  for (const st of l.stars) {
    const a = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(TAU * (t * st.sp) + st.ph * TAU));
    s += `<circle cx="${st.x.toFixed(1)}" cy="${st.y.toFixed(1)}" r="${st.r.toFixed(2)}" fill="#eaf1ff" opacity="${(a * 0.95).toFixed(2)}"/>`;
  }
  // drifting clouds
  for (const c of l.clouds) {
    const x = ((c.x + t * l.W * c.sp) % (l.W + c.w * 2)) - c.w;
    s += `<g opacity="${c.op.toFixed(2)}"><ellipse cx="${x.toFixed(0)}" cy="${c.y.toFixed(0)}" rx="${(c.w * 0.5).toFixed(0)}" ry="${c.h.toFixed(0)}" fill="#ffffff"/><ellipse cx="${(x + c.w * 0.3).toFixed(0)}" cy="${(c.y - c.h * 0.4).toFixed(0)}" rx="${(c.w * 0.34).toFixed(0)}" ry="${(c.h * 0.8).toFixed(0)}" fill="#ffffff"/><ellipse cx="${(x - c.w * 0.32).toFixed(0)}" cy="${(c.y + c.h * 0.2).toFixed(0)}" rx="${(c.w * 0.3).toFixed(0)}" ry="${(c.h * 0.7).toFixed(0)}" fill="#ffffff"/></g>`;
  }
  // sun / moon (fixed spot, breathing glow) — skipped in space and on the
  // lunar surface (the moon ground draws Earth instead)
  if (l.ground === "moon") {
    // Earth hanging in the black moon sky
    const ex = l.W * 0.24, ey = l.H * 0.2, er = l.H * 0.065;
    const glow = 1 + 0.05 * sin01(t);
    s += `<circle cx="${ex.toFixed(0)}" cy="${ey.toFixed(0)}" r="${(er * 2.6 * glow).toFixed(0)}" fill="url(#flare)"/>`;
    s += `<circle cx="${ex.toFixed(0)}" cy="${ey.toFixed(0)}" r="${er.toFixed(0)}" fill="#3f8fE8"/>`;
    s += `<path d="M ${(ex - er * 0.8).toFixed(0)} ${(ey - er * 0.2).toFixed(0)} q ${(er * 0.5).toFixed(0)} -${(er * 0.35).toFixed(0)} ${(er * 1.1).toFixed(0)} 0 q ${(er * 0.4).toFixed(0)} ${(er * 0.3).toFixed(0)} ${(er * 0.9).toFixed(0)} 0" stroke="#7fe3b1" stroke-width="${(er * 0.16).toFixed(0)}" fill="none" opacity="0.8" stroke-linecap="round"/>`;
    s += `<circle cx="${(ex + er * 0.3).toFixed(0)}" cy="${(ey + er * 0.35).toFixed(0)}" r="${(er * 0.22).toFixed(0)}" fill="#ffffff" opacity="0.5"/>`;
  } else if (l.ground !== "space") {
    const lx = l.W * 0.72, ly = l.H * 0.2;
    const r = l.H * (l.time === "night" ? 0.055 : 0.075);
    const pulse = 1 + 0.06 * sin01(t);
    s += `<circle cx="${lx}" cy="${ly}" r="${(r * 3.4 * pulse).toFixed(0)}" fill="url(#sung)"/>`;
    if (l.time === "night") {
      s += `<circle cx="${lx}" cy="${ly}" r="${r.toFixed(0)}" fill="${l.pal.luminary}" opacity="0.96"/><circle cx="${(lx - r * 0.32).toFixed(0)}" cy="${(ly - r * 0.2).toFixed(0)}" r="${(r * 0.16).toFixed(0)}" fill="#cfd8ec" opacity="0.7"/><circle cx="${(lx + r * 0.26).toFixed(0)}" cy="${(ly + r * 0.3).toFixed(0)}" r="${(r * 0.12).toFixed(0)}" fill="#cfd8ec" opacity="0.6"/>`;
    } else {
      s += `<circle cx="${lx}" cy="${ly}" r="${r.toFixed(0)}" fill="${l.pal.luminary}" opacity="0.95"/>`;
    }
  }
  return s;
}

function hillsLayer(l: MotionLayout, t: number, color: string): string {
  let s = "";
  for (const h of l.hills) {
    const off = ((t * h.sp * l.W * h.dir * l.intensity) % (l.W + 200));
    let d = `M${-off - 100} ${l.H} L${-off - 100} ${h.y.toFixed(0)}`;
    const step = l.W / h.waves;
    for (let i = 0; i <= h.waves + 2; i++) {
      const x1 = -off - 100 + step * i + step * 0.45;
      const x2 = -off - 100 + step * (i + 1);
      d += ` Q ${x1.toFixed(0)} ${(h.y - h.amp).toFixed(0)} ${x2.toFixed(0)} ${(h.y + h.amp * 0.25).toFixed(0)}`;
    }
    d += ` L${l.W - off + 100} ${l.H} Z`;
    s += `<path d="${d}" fill="${color}" opacity="0.9"/>`;
  }
  return s;
}

function cityLayer(l: MotionLayout, t: number): string {
  let s = "";
  for (const b of l.buildings) {
    const y = l.horizon - b.h;
    s += `<rect x="${b.x.toFixed(0)}" y="${y.toFixed(0)}" width="${b.w.toFixed(0)}" height="${(b.h + 4).toFixed(0)}" fill="${l.pal.near}"/>`;
    const cols = Math.max(1, Math.floor(b.w / 24));
    const rows = Math.max(1, Math.floor(b.h / 26));
    for (let c = 0; c < cols; c++)
      for (let r = 0; r < rows; r++) {
        const lit = Math.sin(TAU * (t * b.sp) + b.win * 40 + c * 7 + r * 13) > 0.15;
        if (lit)
          s += `<rect x="${(b.x + 7 + c * 24).toFixed(0)}" y="${(y + 9 + r * 26).toFixed(0)}" width="6" height="10" fill="${l.pal.accents[(c + r) % l.pal.accents.length]}" opacity="0.85"/>`;
      }
  }
  return s;
}

function waterLayer(l: MotionLayout, t: number): string {
  const hz = l.horizon;
  let s = `<rect x="0" y="${hz.toFixed(0)}" width="${l.W}" height="${(l.H - hz).toFixed(0)}" fill="url(#water)"/>`;
  // 3 rolling wave bands
  for (let b = 0; b < 3; b++) {
    const y0 = hz + (l.H - hz) * (0.22 + b * 0.3);
    const amp = (l.H - hz) * (0.045 + b * 0.028);
    const speed = (0.08 + b * 0.05) * l.intensity * (b % 2 ? -1 : 1);
    const off = ((t * speed * l.W * 2) % (l.W + 240));
    let d = `M${-off - 120} ${l.H} L${-off - 120} ${y0.toFixed(0)}`;
    const step = l.W / 5;
    for (let i = 0; i <= 7; i++) {
      const x1 = -off - 120 + step * i + step * 0.5;
      const x2 = -off - 120 + step * (i + 1);
      d += ` Q ${x1.toFixed(0)} ${(y0 - amp).toFixed(0)} ${x2.toFixed(0)} ${(y0 + amp * 0.3).toFixed(0)}`;
    }
    d += ` L${l.W - off + 120} ${l.H} Z`;
    s += `<path d="${d}" fill="${l.pal.accents[b % l.pal.accents.length]}" opacity="${(0.16 + b * 0.09).toFixed(2)}"/>`;
  }
  // sun glints
  const gx = l.W * 0.6;
  for (let i = 0; i < 9; i++) {
    const y = hz + 10 + i * ((l.H - hz) / 11);
    const wob = Math.sin(TAU * (t * 1.3) + i * 1.7) * 26;
    s += `<rect x="${(gx + wob).toFixed(0)}" y="${y.toFixed(0)}" width="${rf0(l.seed + i, 16, 64).toFixed(0)}" height="2.6" rx="1.3" fill="${l.pal.luminary}" opacity="${(0.5 - i * 0.045).toFixed(2)}"/>`;
  }
  return s;
}

/** deterministic pseudo-rf without rng (for per-index values stable across frames) */
function rf0(seed: number, min: number, max: number): number {
  let h = seed >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return min + ((h ^ (h >>> 15)) >>> 0) / 4294967296 * (max - min);
}

function groundLayer(l: MotionLayout, t: number): string {
  const hz = l.horizon;
  switch (l.ground) {
    case "water": return waterLayer(l, t);
    case "sand":
      return hillsLayer(l, t, "#d9a55b") + `<rect x="0" y="${hz.toFixed(0)}" width="${l.W}" height="${(l.H - hz).toFixed(0)}" fill="url(#sand)"/>` + duneShade(l, t);
    case "snow":
      return `<rect x="0" y="${hz.toFixed(0)}" width="${l.W}" height="${(l.H - hz).toFixed(0)}" fill="url(#snowg)"/>`;
    case "road": {
      let s = `<rect x="0" y="${hz.toFixed(0)}" width="${l.W}" height="${(l.H - hz).toFixed(0)}" fill="url(#roadg)"/>`;
      if (l.kind !== "city" && l.kind !== "rain" && l.kind !== "robot" && l.kind !== "cat") {
        // scrolling center dashes (for car / moto / bicycle / train)
        const speed = 0.9 * l.intensity;
        for (let i = 0; i < 8; i++) {
          const x = ((i * 180 + t * speed * l.W) % (l.W + 180)) - 90;
          s += `<rect x="${x.toFixed(0)}" y="${(hz + (l.H - hz) * 0.42).toFixed(0)}" width="90" height="6" rx="3" fill="#f5d76e" opacity="0.8"/>`;
        }
        s += `<rect x="0" y="${hz.toFixed(0)}" width="${l.W}" height="5" fill="#5a6377" opacity="0.8"/>`;
      }
      return s;
    }
    case "stage": {
      let s = `<rect x="0" y="${hz.toFixed(0)}" width="${l.W}" height="${(l.H - hz).toFixed(0)}" fill="url(#stageg)"/>`;
      // sweeping spotlights
      for (let i = 0; i < 2; i++) {
        const ang = Math.sin(TAU * (t * 0.22 + i * 0.5)) * 0.5;
        const bx = l.W * (0.3 + i * 0.4);
        const tx = bx + Math.tan(ang) * (l.H - hz) * 1.2;
        s += `<polygon points="${bx},${hz} ${tx - 60},${l.H} ${tx + 60},${l.H}" fill="#fff3c4" opacity="0.14"/>`;
      }
      for (let i = 0; i < 5; i++)
        s += `<rect x="${(i * l.W / 5 + 8).toFixed(0)}" y="${hz.toFixed(0)}" width="${(l.W / 5 - 16).toFixed(0)}" height="8" rx="4" fill="#ffd166" opacity="0.8"/>`;
      return s;
    }
    case "space": return "";
    case "moon": {
      // grey cratered lunar surface — «روی ماه» walkers stand on THIS
      let s = `<rect x="0" y="${hz.toFixed(0)}" width="${l.W}" height="${(l.H - hz).toFixed(0)}" fill="url(#moong)"/>`;
      for (let i = 0; i < 10; i++) {
        const cx = rf0(l.seed + i * 11, 20, l.W - 20);
        const cy = rf0(l.seed + i * 17, hz + 22, l.H - 10);
        const cr = rf0(l.seed + i * 23, 9, 36);
        s += `<ellipse cx="${cx.toFixed(0)}" cy="${cy.toFixed(0)}" rx="${cr.toFixed(0)}" ry="${(cr * 0.34).toFixed(0)}" fill="#71717f" opacity="0.5"/>`;
        s += `<ellipse cx="${(cx + cr * 0.14).toFixed(0)}" cy="${(cy - cr * 0.12).toFixed(0)}" rx="${(cr * 0.62).toFixed(0)}" ry="${(cr * 0.2).toFixed(0)}" fill="#c9c9d6" opacity="0.5"/>`;
      }
      return s;
    }
    case "interior": {
      let s = `<rect x="0" y="0" width="${l.W}" height="${l.H}" fill="url(#wall)"/>`;
      // window with sky view
      const wx = l.W * 0.58, wy = l.H * 0.12, ww = l.W * 0.3, wh = l.H * 0.42;
      s += `<rect x="${wx.toFixed(0)}" y="${wy.toFixed(0)}" width="${ww.toFixed(0)}" height="${wh.toFixed(0)}" rx="10" fill="${l.time === "night" ? "#12203c" : l.time === "sunset" ? "#ffbd7a" : "#bfe4ff"}"/>`;
      if (l.time !== "day")
        for (const st of l.stars.slice(0, 40))
          if (st.x > wx && st.x < wx + ww && st.y < wy + wh)
            s += `<circle cx="${st.x.toFixed(0)}" cy="${st.y.toFixed(0)}" r="${st.r.toFixed(1)}" fill="#eaf1ff" opacity="0.8"/>`;
      s += `<circle cx="${(wx + ww * 0.3).toFixed(0)}" cy="${(wy + wh * 0.34).toFixed(0)}" r="${(wh * 0.16).toFixed(0)}" fill="${l.time === "night" ? "#e8f0ff" : "#fff3c4"}" opacity="0.9"/>`;
      s += `<rect x="${(wx - 8).toFixed(0)}" y="${(wy - 8).toFixed(0)}" width="${(ww + 16).toFixed(0)}" height="${(wh + 16).toFixed(0)}" rx="12" fill="none" stroke="#a9794a" stroke-width="10"/>`;
      s += `<line x1="${(wx + ww / 2).toFixed(0)}" y1="${wy.toFixed(0)}" x2="${(wx + ww / 2).toFixed(0)}" y2="${(wy + wh).toFixed(0)}" stroke="#a9794a" stroke-width="8"/>`;
      // floor
      s += `<rect x="0" y="${(l.H * 0.8).toFixed(0)}" width="${l.W}" height="${(l.H * 0.2).toFixed(0)}" fill="#8a5a36"/>`;
      for (let i = 0; i < 6; i++)
        s += `<rect x="${(i * l.W / 6).toFixed(0)}" y="${(l.H * 0.8).toFixed(0)}" width="${(l.W / 6 - 4).toFixed(0)}" height="${(l.H * 0.2).toFixed(0)}" fill="#9a683f" opacity="0.6"/>`;
      return s;
    }
    case "sky": return "";
    default: {
      // grass
      let s = hillsLayer(l, t, l.pal.far) + `<rect x="0" y="${hz.toFixed(0)}" width="${l.W}" height="${(l.H - hz).toFixed(0)}" fill="url(#grass)"/>`;
      for (const f of l.flowers) {
        const sway = Math.sin(TAU * (t * f.sp) + f.ph * TAU) * 3.4;
        s += `<g transform="translate(${f.x.toFixed(0)} ${f.y.toFixed(0)}) rotate(${sway.toFixed(1)})"><line x1="0" y1="0" x2="0" y2="${(-f.r * 2.2).toFixed(1)}" stroke="#2f7a45" stroke-width="1.6"/>`;
        const cols = ["#ff7eb6", "#ffd166", "#c084fc", "#ff9770"];
        s += `<circle cx="0" cy="${(-f.r * 2.6).toFixed(1)}" r="${f.r.toFixed(1)}" fill="${cols[f.c]}"/></g>`;
      }
      return s;
    }
  }
}

function duneShade(l: MotionLayout, t: number): string {
  let s = "";
  for (let i = 0; i < 12; i++) {
    const x = rf0(l.seed + i * 7, 0, l.W);
    const y = rf0(l.seed + i * 13, l.horizon + 14, l.H - 10);
    const w = rf0(l.seed + i * 3, 30, 110);
    s += `<path d="M ${x} ${y} q ${(w / 2).toFixed(0)} -${rf0(l.seed + i, 4, 12).toFixed(0)} ${w.toFixed(0)} 0" stroke="#b97a45" stroke-width="2" fill="none" opacity="0.5"/>`;
  }
  void t;
  return s;
}

function treesLayer(l: MotionLayout, t: number): string {
  let s = "";
  for (const tr of l.trees) {
    const sway = Math.sin(TAU * (t * tr.sp) + tr.ph * TAU) * 2.6;
    const trunkH = tr.h * 0.42;
    s += `<g transform="translate(${tr.x.toFixed(0)} ${tr.y.toFixed(0)})">` +
      `<rect x="-${(tr.h * 0.045).toFixed(1)}" y="-${trunkH.toFixed(0)}" width="${(tr.h * 0.09).toFixed(1)}" height="${trunkH.toFixed(0)}" rx="3" fill="#5e3a22"/>` +
      `<g transform="rotate(${sway.toFixed(1)})">`;
    // 3 canopy blobs
    const col = l.ground === "snow" ? "#e9f3fb" : l.pal.mid;
    s += `<circle cx="0" cy="-${(trunkH + tr.h * 0.18).toFixed(0)}" r="${(tr.h * tr.w).toFixed(0)}" fill="${col}"/>` +
      `<circle cx="-${(tr.h * tr.w * 0.7).toFixed(0)}" cy="-${(trunkH + tr.h * 0.1).toFixed(0)}" r="${(tr.h * tr.w * 0.72).toFixed(0)}" fill="${col}" opacity="0.92"/>` +
      `<circle cx="${(tr.h * tr.w * 0.7).toFixed(0)}" cy="-${(trunkH + tr.h * 0.12).toFixed(0)}" r="${(tr.h * tr.w * 0.68).toFixed(0)}" fill="${col}" opacity="0.92"/></g></g>`;
  }
  return s;
}

/* ───────────────────────── subject painters ─────────────────────── */

const SIL = "#171226"; // silhouette ink
const RIM = "#ffe9c9"; // rim light

function shadow(x: number, y: number, rx: number): string {
  return `<ellipse cx="${x.toFixed(0)}" cy="${(y + 3).toFixed(0)}" rx="${rx.toFixed(0)}" ry="${(rx * 0.22).toFixed(0)}" fill="#000000" opacity="0.28"/>`;
}

/** walk cycle positions */
function gait(t: number, cycles: number): number {
  return Math.sin(TAU * t * cycles);
}

/**
 * Animated quadruped — cat / dog / horse / camel share one skeleton with
 * different proportions. Legs swing in opposite pairs, tail sways, head
 * bobs. Drawn as a clean dark silhouette with a rim light — reads
 * instantly as "a cat is walking in this scene".
 */
function quadruped(l: MotionLayout, t: number, o: { ear: "cat" | "dog" | "horse" | "camel"; body: number; leg: number; head: number; hump?: number }): string {
  const { x0, x1, y, s, dir } = l.subject;
  const p = x0 + (x1 - x0) * t;
  const bob = Math.abs(gait(t, 2 * l.intensity)) * 4 * s;
  const bx = p, by = y - o.leg * 0.62 * s - bob;
  const flip = dir === 1 ? 1 : -1;
  const c = 2 * l.intensity;
  let s2 = shadow(bx, y, o.body * 0.62 * s);

  // legs (two pairs, opposite phase)
  for (const [dx, ph] of [[-o.body * 0.3, 0], [-o.body * 0.22, 0.5], [o.body * 0.24, 0.5], [o.body * 0.32, 0]] as [number, number][]) {
    const a = gait(t + ph / c, c) * 0.42;
    const kx = bx + dx * s * flip + Math.sin(a) * o.leg * s * flip;
    const ky = by + o.leg * 0.5 * s + Math.cos(a) * o.leg * 0.28 * s;
    const fx = kx + Math.sin(a) * o.leg * 0.62 * s * flip;
    const fy = y - Math.max(0, Math.cos(a)) * 7 * s;
    s2 += `<path d="M ${(bx + dx * s).toFixed(0)} ${(by + o.body * 0.12 * s).toFixed(0)} L ${kx.toFixed(0)} ${ky.toFixed(0)} L ${fx.toFixed(0)} ${fy.toFixed(0)}" stroke="${SIL}" stroke-width="${(o.leg * 0.24 * s).toFixed(1)}" stroke-linecap="round" fill="none"/>`;
  }
  // tail
  const tw = gait(t, 1.6) * 0.5;
  const tailX = bx - o.body * 0.52 * s * flip;
  s2 += `<path d="M ${tailX.toFixed(0)} ${(by - o.body * 0.1 * s).toFixed(0)} q ${(-o.body * 0.24 * s * flip).toFixed(0)} ${(-o.body * (o.ear === "cat" ? 0.34 + tw * 0.1 : 0.12) * s).toFixed(0)} ${(-o.body * 0.1 * s * flip + tw * o.body * 0.14 * s * flip).toFixed(0)} ${(-o.body * (o.ear === "cat" ? 0.6 : 0.3) * s).toFixed(0)}" stroke="${SIL}" stroke-width="${(o.leg * 0.18 * s).toFixed(1)}" stroke-linecap="round" fill="none"/>`;
  // body
  s2 += `<ellipse cx="${bx.toFixed(0)}" cy="${by.toFixed(0)}" rx="${(o.body * 0.5 * s).toFixed(0)}" ry="${(o.body * 0.26 * s).toFixed(0)}" fill="${SIL}"/>`;
  if (o.hump) s2 += `<ellipse cx="${(bx - o.body * 0.06 * s * flip).toFixed(0)}" cy="${(by - o.body * 0.2 * s).toFixed(0)}" rx="${(o.hump * s).toFixed(0)}" ry="${(o.hump * 0.62 * s).toFixed(0)}" fill="${SIL}"/>`;
  // chest + head
  const hx = bx + o.body * 0.52 * s * flip;
  const hy = by - o.body * 0.3 * s + gait(t, 2 * l.intensity) * 1.6;
  s2 += `<circle cx="${hx.toFixed(0)}" cy="${hy.toFixed(0)}" r="${(o.head * s).toFixed(0)}" fill="${SIL}"/>`;
  // muzzle
  s2 += `<ellipse cx="${(hx + o.head * 0.62 * s * flip).toFixed(0)}" cy="${(hy + o.head * 0.3 * s).toFixed(0)}" rx="${(o.head * 0.52 * s).toFixed(0)}" ry="${(o.head * 0.32 * s).toFixed(0)}" fill="${SIL}"/>`;
  // ears
  if (o.ear === "cat") {
    s2 += `<polygon points="${(hx - o.head * 0.5 * s).toFixed(0)},${(hy - o.head * 0.7 * s).toFixed(0)} ${(hx - o.head * 0.2 * s).toFixed(0)},${(hy - o.head * 1.25 * s).toFixed(0)} ${(hx - o.head * 0.05 * s).toFixed(0)},${(hy - o.head * 0.62 * s).toFixed(0)}" fill="${SIL}"/>` +
      `<polygon points="${(hx + o.head * 0.16 * s).toFixed(0)},${(hy - o.head * 0.68 * s).toFixed(0)} ${(hx + o.head * 0.42 * s).toFixed(0)},${(hy - o.head * 1.16 * s).toFixed(0)} ${(hx + o.head * 0.55 * s).toFixed(0)},${(hy - o.head * 0.52 * s).toFixed(0)}" fill="${SIL}"/>`;
  } else if (o.ear === "dog") {
    s2 += `<ellipse cx="${(hx - o.head * 0.34 * s * flip).toFixed(0)}" cy="${(hy - o.head * 0.62 * s).toFixed(0)}" rx="${(o.head * 0.3 * s).toFixed(0)}" ry="${(o.head * 0.5 * s).toFixed(0)}" fill="${SIL}"/>`;
  } else if (o.ear === "horse") {
    s2 += `<polygon points="${(hx - o.head * 0.34 * s * flip).toFixed(0)},${(hy - o.head * 0.6 * s).toFixed(0)} ${(hx - o.head * 0.16 * s * flip).toFixed(0)},${(hy - o.head * 1.3 * s).toFixed(0)} ${(hx + o.head * 0.02 * s * flip).toFixed(0)},${(hy - o.head * 0.56 * s).toFixed(0)}" fill="${SIL}"/>` +
      `<line x1="${hx.toFixed(0)}" y1="${(hy - o.head * 0.8 * s).toFixed(0)}" x2="${(hx - o.body * 0.5 * s * flip).toFixed(0)}" y2="${(by - o.body * 0.3 * s).toFixed(0)}" stroke="${SIL}" stroke-width="${(o.head * 0.34 * s).toFixed(1)}" stroke-linecap="round"/>`;
  }
  // rim light on the back
  s2 += `<path d="M ${(bx - o.body * 0.44 * s).toFixed(0)} ${(by - o.body * 0.2 * s).toFixed(0)} Q ${(bx).toFixed(0)} ${(by - o.body * 0.42 * s).toFixed(0)} ${(hx - o.head * 0.2 * s * flip).toFixed(0)} ${(hy - o.head * 0.4 * s).toFixed(0)}" stroke="${RIM}" stroke-width="2.4" fill="none" opacity="0.7"/>`;
  return s2;
}

/** one flapping bird/butterfly-wing silhouette */
function flapper(x: number, y: number, s: number, ph: number, color: string, wide: number): string {
  const wing = Math.sin(TAU * ph) * 0.55;
  const wl = 26 * s * wide, wh = 9 * s * wide;
  return `<g transform="translate(${x.toFixed(0)} ${y.toFixed(0)})">` +
    `<ellipse cx="0" cy="0" rx="${(10 * s).toFixed(1)}" ry="${(3.4 * s).toFixed(1)}" fill="${color}"/>` +
    `<path d="M 0 0 Q ${(-wl * 0.5).toFixed(1)} ${(-wh - wing * wh).toFixed(1)} ${(-wl).toFixed(1)} ${(-wing * wh * 0.6).toFixed(1)} Q ${(-wl * 0.5).toFixed(1)} ${(wh * 0.4).toFixed(1)} 0 0" fill="${color}"/>` +
    `<path d="M 0 0 Q ${(wl * 0.5).toFixed(1)} ${(-wh - wing * wh).toFixed(1)} ${wl.toFixed(1)} ${(-wing * wh * 0.6).toFixed(1)} Q ${(wl * 0.5).toFixed(1)} ${(wh * 0.4).toFixed(1)} 0 0" fill="${color}"/>` +
    `</g>`;
}

function birdFlock(l: MotionLayout, t: number): string {
  let s = "";
  for (const b of l.flock) {
    const x = l.W * 0.5 + Math.cos(TAU * (t * 0.16 * l.intensity) + b.ph * TAU) * l.W * 0.42 + b.x * 0.06;
    const y = b.y + Math.sin(TAU * (t * 0.6) + b.ph * TAU) * 16;
    s += flapper(x, y, b.s, t * 3.2 * b.sp + b.ph, SIL, 1);
  }
  return s;
}

function fishSwimmer(l: MotionLayout, t: number): string {
  // underwater feel: light rays + fish gliding + bubbles
  let s = "";
  for (let i = 0; i < 4; i++)
    s += `<polygon points="${(l.W * (0.16 + i * 0.22)).toFixed(0)},0 ${(l.W * (0.2 + i * 0.22)).toFixed(0)},0 ${(l.W * (0.3 + i * 0.22)).toFixed(0)},${l.H} ${(l.W * (0.2 + i * 0.22)).toFixed(0)},${l.H}" fill="#bfe9ff" opacity="0.08"/>`;
  for (const bu of l.bubbles) {
    const y = ((bu.y - t * bu.sp) % 1 + 1) % 1;
    s += `<circle cx="${(bu.x + Math.sin(TAU * (t * 0.8) + bu.ph * TAU) * 14).toFixed(0)}" cy="${(y * l.H).toFixed(0)}" r="${bu.r.toFixed(1)}" fill="none" stroke="#d8f3ff" stroke-width="1.6" opacity="0.6"/>`;
  }
  const big = l.variant === 2; // whale/dolphin style
  const fx = l.W * 0.5 + Math.sin(TAU * (t * 0.14 * l.intensity)) * l.W * 0.3;
  const fy = l.H * 0.52 + Math.sin(TAU * (t * 0.4)) * l.H * 0.08;
  const sc = l.subject.s * (big ? 2.1 : 1.15);
  const tail = Math.sin(TAU * (t * 2.2 * l.intensity)) * 0.4;
  s += `<g transform="translate(${fx.toFixed(0)} ${fy.toFixed(0)}) rotate(${(Math.sin(TAU * (t * 0.4)) * 6).toFixed(1)})">` +
    `<ellipse cx="0" cy="0" rx="${(44 * sc).toFixed(0)}" ry="${(16 * sc).toFixed(0)}" fill="#1d2f52"/>` +
    `<path d="M ${(-42 * sc).toFixed(0)} 0 Q ${(-58 * sc).toFixed(0)} ${(-22 * sc * (1 + tail)).toFixed(0)} ${(-66 * sc).toFixed(0)} ${(-6 * sc + tail * 16 * sc).toFixed(0)} Q ${(-58 * sc).toFixed(0)} ${(16 * sc).toFixed(0)} ${(-42 * sc).toFixed(0)} 0" fill="#1d2f52"/>` +
    `<path d="M ${(-8 * sc).toFixed(0)} ${(-15 * sc).toFixed(0)} Q 0 ${(-30 * sc).toFixed(0)} ${(12 * sc).toFixed(0)} ${(-13 * sc).toFixed(0)}" fill="#1d2f52"/>` +
    `<circle cx="${(30 * sc).toFixed(0)}" cy="${(-4 * sc).toFixed(0)}" r="${(2.6 * sc).toFixed(1)}" fill="#cfe8ff"/></g>`;
  return s;
}

/** ground vehicles: car / moto / bicycle — wheels spin, road scrolls */
function carRunner(l: MotionLayout, t: number): string {
  const { y, s, dir } = l.subject;
  const x = l.W * 0.5;
  const flip = dir;
  const moto = l.kind === "moto";
  const bike = l.kind === "bicycle";
  const bodyH = bike ? 8 : moto ? 14 : 26;
  const bodyW = (bike ? 66 : moto ? 92 : 150) * s;
  const wheelR = (bike ? 16 : moto ? 17 : 19) * s;
  const wy = y - wheelR;
  const bounce = Math.abs(gait(t, 6 * l.intensity)) * 2.2;
  let s2 = shadow(x, y, bodyW * 0.62);
  // speed lines behind
  for (let i = 0; i < 5; i++) {
    const lx = x - flip * (bodyW * 0.6 + i * 34 + ((t * 300 * l.intensity) % 34));
    s2 += `<line x1="${lx.toFixed(0)}" y1="${(y - wheelR - 8 - i * 7).toFixed(0)}" x2="${(lx - flip * 34).toFixed(0)}" y2="${(y - wheelR - 8 - i * 7).toFixed(0)}" stroke="#ffffff" stroke-width="2.4" opacity="${(0.3 - i * 0.05).toFixed(2)}" stroke-linecap="round"/>`;
  }
  // wheels with spokes
  for (const wx of [x - bodyW * 0.32, x + bodyW * 0.32]) {
    s2 += `<circle cx="${wx.toFixed(0)}" cy="${wy.toFixed(0)}" r="${wheelR.toFixed(0)}" fill="#14121f" stroke="#3c4356" stroke-width="3"/>`;
    for (let k = 0; k < 5; k++) {
      const a = TAU * (t * 6 * l.intensity) + (k / 5) * TAU;
      s2 += `<line x1="${wx.toFixed(0)}" y1="${wy.toFixed(0)}" x2="${(wx + Math.cos(a) * wheelR * 0.8).toFixed(0)}" y2="${(wy + Math.sin(a) * wheelR * 0.8).toFixed(0)}" stroke="#5a6377" stroke-width="2"/>`;
    }
  }
  const by = wy - wheelR - bodyH * 0.4 - bounce;
  if (bike) {
    s2 += `<line x1="${(x - bodyW * 0.32).toFixed(0)}" y1="${wy.toFixed(0)}" x2="${x.toFixed(0)}" y2="${(by - 6).toFixed(0)}" stroke="${SIL}" stroke-width="5"/>` +
      `<line x1="${(x + bodyW * 0.32).toFixed(0)}" y1="${wy.toFixed(0)}" x2="${x.toFixed(0)}" y2="${(by - 6).toFixed(0)}" stroke="${SIL}" stroke-width="5"/>` +
      `<line x1="${(x - bodyW * 0.3).toFixed(0)}" y1="${wy.toFixed(0)}" x2="${(x + bodyW * 0.28).toFixed(0)}" y2="${(by - 8).toFixed(0)}" stroke="${SIL}" stroke-width="5"/>`;
    // rider
    s2 += humanoid(x - 4, by - 8, s * 0.9, t, l.intensity, true);
  } else if (moto) {
    s2 += `<path d="M ${(x - bodyW * 0.36).toFixed(0)} ${(by + 4).toFixed(0)} Q ${x.toFixed(0)} ${(by - 10).toFixed(0)} ${(x + bodyW * 0.36).toFixed(0)} ${(by + 4).toFixed(0)}" fill="${SIL}"/>`;
    s2 += humanoid(x + 2, by - 4, s * 0.95, t, l.intensity, true);
  } else {
    // sleek sports-car body
    s2 += `<path d="M ${(x - bodyW * 0.5).toFixed(0)} ${(by + bodyH * 0.5).toFixed(0)} q ${(bodyW * 0.1).toFixed(0)} -${(bodyH * 0.9).toFixed(0)} ${(bodyW * 0.3).toFixed(0)} -${(bodyH * 0.85).toFixed(0)} q ${(bodyW * 0.12).toFixed(0)} -${(bodyH * 0.5).toFixed(0)} ${(bodyW * 0.3).toFixed(0)} -2 L ${(x + bodyW * 0.5).toFixed(0)} ${(by + bodyH * 0.5).toFixed(0)} Z" fill="${SIL}"/>` +
      `<path d="M ${(x - bodyW * 0.18).toFixed(0)} ${(by - bodyH * 0.28).toFixed(0)} q ${(bodyW * 0.1).toFixed(0)} -${(bodyH * 0.34).toFixed(0)} ${(bodyW * 0.26).toFixed(0)} -2 l ${(bodyW * 0.12).toFixed(0)} ${(bodyH * 0.4).toFixed(0)} Z" fill="#9fd8ff" opacity="0.85"/>` +
      `<circle cx="${(x + bodyW * 0.47 * flip).toFixed(0)}" cy="${(by + bodyH * 0.3).toFixed(0)}" r="3.4" fill="#ffe9a8"/>`;
  }
  return s2;
}

/** stick-plus silhouette humanoid used by rider/dancer/walker/kicker */
function humanoid(x: number, y: number, s: number, t: number, intensity: number, riding = false): string {
  const h = 64 * s;
  const c = 2 * intensity;
  const swing = riding ? gait(t, c) * 0.3 : gait(t, c);
  const bobY = riding ? 0 : Math.abs(gait(t, c)) * 3;
  const hy = y - h + bobY;
  let s2 = `<circle cx="${x.toFixed(0)}" cy="${(hy - 10 * s).toFixed(0)}" r="${(9.5 * s).toFixed(1)}" fill="${SIL}"/>` +
    `<rect x="${(x - 7.5 * s).toFixed(0)}" y="${(hy - 2 * s).toFixed(0)}" width="${(15 * s).toFixed(1)}" height="${(h * 0.42).toFixed(0)}" rx="${(7 * s).toFixed(1)}" fill="${SIL}"/>`;
  // legs
  for (const ph of [0, 0.5]) {
    const a = gait(t + ph / c, c) * (riding ? 0.18 : 0.55);
    const hx = x, hyy = y - h * 0.4;
    const fx = hx + Math.sin(a) * h * 0.34;
    const fy = hyy + Math.cos(a) * h * 0.4;
    s2 += `<path d="M ${hx.toFixed(0)} ${hyy.toFixed(0)} L ${fx.toFixed(0)} ${fy.toFixed(0)}" stroke="${SIL}" stroke-width="${(6 * s).toFixed(1)}" stroke-linecap="round"/>`;
  }
  // arms
  for (const ph of [0.25, 0.75]) {
    const a = gait(t + ph / c, c) * (riding ? 0.5 : 0.7) + (riding ? -0.9 : 0);
    s2 += `<path d="M ${x.toFixed(0)} ${(hy + h * 0.06).toFixed(0)} L ${(x + Math.sin(a) * h * 0.3).toFixed(0)} ${(hy + h * 0.06 + Math.cos(a) * h * 0.3).toFixed(0)}" stroke="${SIL}" stroke-width="${(5 * s).toFixed(1)}" stroke-linecap="round"/>`;
  }
  return s2;
}

function trainRunner(l: MotionLayout, t: number): string {
  const { y, s, dir } = l.subject;
  const flip = dir;
  const x = l.W * 0.5;
  const bw = 210 * s, bh = 52 * s, wy = y - 12 * s;
  let s2 = shadow(x, y, bw * 0.5);
  // smoke puffs rising behind
  for (const pf of l.puffs) {
    const py = ((pf.y - t * pf.sp) % 1 + 1) % 1;
    const px = x - flip * (bw * 0.52) + pf.x * (1 - py) - flip * py * 60;
    s2 += `<circle cx="${px.toFixed(0)}" cy="${(wy - 30 - py * l.H * 0.3).toFixed(0)}" r="${(pf.r * (0.5 + py * 1.3)).toFixed(0)}" fill="#e8e4da" opacity="${(0.5 - py * 0.42).toFixed(2)}"/>`;
  }
  // wheels
  for (const wx of [x - bw * 0.3, x, x + bw * 0.3])
    s2 += `<circle cx="${wx.toFixed(0)}" cy="${wy.toFixed(0)}" r="${(11 * s).toFixed(0)}" fill="#14121f" stroke="#3c4356" stroke-width="3"/>`;
  // body + cabin + chimney
  const by = wy - 22 * s;
  s2 += `<rect x="${(x - bw * 0.5).toFixed(0)}" y="${(by - bh).toFixed(0)}" width="${(bw * 0.78).toFixed(0)}" height="${bh.toFixed(0)}" rx="6" fill="${SIL}"/>` +
    `<rect x="${(x + bw * 0.3).toFixed(0)}" y="${(by - bh - 16 * s).toFixed(0)}" width="${(bw * 0.2).toFixed(0)}" height="${(16 * s + bh).toFixed(0)}" rx="5" fill="${SIL}"/>` +
    `<rect x="${(x - bw * 0.42).toFixed(0)}" y="${(by - bh - 14 * s).toFixed(0)}" width="${(10 * s).toFixed(0)}" height="${(14 * s).toFixed(0)}" fill="${SIL}"/>` +
    `<rect x="${(x - bw * 0.4).toFixed(0)}" y="${(by - bh + 8 * s).toFixed(0)}" width="${(bw * 0.6).toFixed(0)}" height="${(12 * s).toFixed(0)}" rx="3" fill="#9fd8ff" opacity="0.75"/>`;
  void flip;
  return s2;
}

function planeFlyer(l: MotionLayout, t: number): string {
  const x = l.W * 0.5 + Math.sin(TAU * (t * 0.12 * l.intensity)) * l.W * 0.22;
  const y = l.H * 0.4 + Math.sin(TAU * (t * 0.3)) * l.H * 0.06;
  const tilt = Math.cos(TAU * (t * 0.12 * l.intensity)) * 8;
  const s = l.subject.s * 1.3;
  return `<g transform="translate(${x.toFixed(0)} ${y.toFixed(0)}) rotate(${tilt.toFixed(1)})">` +
    `<ellipse cx="0" cy="0" rx="${(58 * s).toFixed(0)}" ry="${(10 * s).toFixed(0)}" fill="${SIL}"/>` +
    `<path d="M ${(-10 * s).toFixed(0)} ${(-6 * s).toFixed(0)} L ${(-2 * s).toFixed(0)} ${(-26 * s).toFixed(0)} L ${(10 * s).toFixed(0)} ${(-26 * s).toFixed(0)} L ${(16 * s).toFixed(0)} ${(-4 * s).toFixed(0)} Z" fill="${SIL}"/>` +
    `<ellipse cx="${(6 * s).toFixed(0)}" cy="${(2 * s).toFixed(0)}" rx="${(44 * s).toFixed(0)}" ry="${(5 * s).toFixed(0)}" fill="${SIL}" opacity="0.9"/>` +
    `<path d="M ${(-56 * s).toFixed(0)} ${(-2 * s).toFixed(0)} L ${(-70 * s).toFixed(0)} ${(-14 * s).toFixed(0)} L ${(-60 * s).toFixed(0)} ${(-1 * s).toFixed(0)} Z" fill="${SIL}"/>` +
    `<circle cx="${(44 * s).toFixed(0)}" cy="${(-3 * s).toFixed(0)}" r="${(2.4 * s).toFixed(1)}" fill="#cfe8ff"/></g>`;
}

function rocketFlyer(l: MotionLayout, t: number): string {
  let s = "";
  // planet
  s += `<circle cx="${(l.W * 0.8).toFixed(0)}" cy="${(l.H * 0.26).toFixed(0)}" r="${(l.H * 0.14).toFixed(0)}" fill="#2c4a7c"/><ellipse cx="${(l.W * 0.8).toFixed(0)}" cy="${(l.H * 0.26).toFixed(0)}" rx="${(l.H * 0.24).toFixed(0)}" ry="${(l.H * 0.05).toFixed(0)}" fill="none" stroke="#7ea6d9" stroke-width="5" opacity="0.7" transform="rotate(-18 ${(l.W * 0.8).toFixed(0)} ${(l.H * 0.26).toFixed(0)})"/>`;
  // starfield warp: streaks flying downward
  for (const st of l.stars) {
    const yy = ((st.y + t * 0.9 * l.intensity) % 1.1) * l.H;
    s += `<line x1="${st.x.toFixed(0)}" y1="${yy.toFixed(0)}" x2="${st.x.toFixed(0)}" y2="${(yy + st.r * 9).toFixed(0)}" stroke="#cfe0ff" stroke-width="${st.r.toFixed(1)}" opacity="0.7"/>`;
  }
  const x = l.W * 0.5 + Math.sin(TAU * (t * 0.5)) * 26;
  const y = l.H * 0.46 + Math.sin(TAU * (t * 0.32)) * l.H * 0.05;
  const sc = 1.5;
  const flick = 0.8 + 0.4 * Math.abs(Math.sin(TAU * (t * 9)));
  s += `<g transform="translate(${x.toFixed(0)} ${y.toFixed(0)})">` +
    `<path d="M 0 ${(-58 * sc).toFixed(0)} Q ${(16 * sc).toFixed(0)} ${(-20 * sc).toFixed(0)} ${(13 * sc).toFixed(0)} ${(26 * sc).toFixed(0)} L ${(-13 * sc).toFixed(0)} ${(26 * sc).toFixed(0)} Q ${(-16 * sc).toFixed(0)} ${(-20 * sc).toFixed(0)} 0 ${(-58 * sc).toFixed(0)} Z" fill="#e8ecf4"/>` +
    `<circle cx="0" cy="${(-16 * sc).toFixed(0)}" r="${(6.5 * sc).toFixed(0)}" fill="#7ec8ff"/>` +
    `<path d="M ${(-13 * sc).toFixed(0)} ${(26 * sc).toFixed(0)} L ${(-22 * sc).toFixed(0)} ${(40 * sc).toFixed(0)} L ${(-13 * sc).toFixed(0)} ${(34 * sc).toFixed(0)} Z" fill="#d94f4f"/>` +
    `<path d="M ${(13 * sc).toFixed(0)} ${(26 * sc).toFixed(0)} L ${(22 * sc).toFixed(0)} ${(40 * sc).toFixed(0)} L ${(13 * sc).toFixed(0)} ${(34 * sc).toFixed(0)} Z" fill="#d94f4f"/>` +
    `<path d="M 0 ${(30 * sc).toFixed(0)} Q ${(9 * sc * flick).toFixed(0)} ${(44 * sc * flick).toFixed(0)} 0 ${(62 * sc * flick).toFixed(0)} Q ${(-9 * sc * flick).toFixed(0)} ${(44 * sc * flick).toFixed(0)} 0 ${(30 * sc).toFixed(0)}" fill="#ffb347" opacity="0.92"/>` +
    `<path d="M 0 ${(34 * sc).toFixed(0)} Q ${(4.5 * sc * flick).toFixed(0)} ${(42 * sc * flick).toFixed(0)} 0 ${(52 * sc * flick).toFixed(0)} Q ${(-4.5 * sc * flick).toFixed(0)} ${(42 * sc * flick).toFixed(0)} 0 ${(34 * sc).toFixed(0)}" fill="#fff3c4"/></g>`;
  return s;
}

function boatSailor(l: MotionLayout, t: number): string {
  const x = l.W * 0.5 + Math.sin(TAU * (t * 0.1)) * l.W * 0.1;
  const bob = Math.sin(TAU * (t * 0.8)) * 6;
  const tilt = Math.sin(TAU * (t * 0.8)) * 4;
  const s = l.subject.s * 1.2;
  return `<g transform="translate(${x.toFixed(0)} ${(l.horizon + 46).toFixed(0)}) rotate(${tilt.toFixed(1)})">` +
    `<path d="M ${(-52 * s).toFixed(0)} ${(10 * s + bob).toFixed(0)} Q 0 ${(24 * s + bob).toFixed(0)} ${(52 * s).toFixed(0)} ${(10 * s + bob).toFixed(0)} L ${(44 * s).toFixed(0)} ${(2 * s + bob).toFixed(0)} L ${(-44 * s).toFixed(0)} ${(2 * s + bob).toFixed(0)} Z" fill="${SIL}"/>` +
    `<line x1="0" y1="${(2 * s + bob).toFixed(0)}" x2="0" y2="${(-52 * s + bob).toFixed(0)}" stroke="${SIL}" stroke-width="4"/>` +
    `<path d="M ${(4 * s).toFixed(0)} ${(-50 * s + bob).toFixed(0)} Q ${(26 * s).toFixed(0)} ${(-24 * s + bob).toFixed(0)} ${(4 * s).toFixed(0)} ${(-4 * s + bob).toFixed(0)} Z" fill="${RIM}" opacity="0.92"/>` +
    `<path d="M ${(-4 * s).toFixed(0)} ${(-42 * s + bob).toFixed(0)} Q ${(-24 * s).toFixed(0)} ${(-20 * s + bob).toFixed(0)} ${(-4 * s).toFixed(0)} ${(-2 * s + bob).toFixed(0)} Z" fill="${SIL}"/></g>`;
}

/** falling snowflakes — shared by the snow scene AND the weather overlay */
function snowFlakes(l: MotionLayout, t: number): string {
  let s = "";
  for (const f of l.flakes) {
    const y = ((f.y + t * f.sp) % 1) * l.H;
    const x = f.x + Math.sin(TAU * (t * 0.6) + f.ph * TAU) * 26 * f.drift;
    s += `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${f.r.toFixed(1)}" fill="#ffffff" opacity="${(0.55 + 0.35 * Math.sin(TAU * t + f.ph)).toFixed(2)}"/>`;
  }
  return s;
}

function rainLayer(l: MotionLayout, t: number): string {
  let s = "";
  for (const d of l.drops) {
    const y = ((d.y + t * d.sp) % 1) * l.H;
    const x = d.x + y * d.drift * 8;
    s += `<line x1="${x.toFixed(0)}" y1="${y.toFixed(0)}" x2="${(x + d.drift * 60).toFixed(0)}" y2="${(y + d.len).toFixed(0)}" stroke="#bcd9ff" stroke-width="1.5" opacity="0.5"/>`;
  }
  // puddle ripples
  for (let i = 0; i < 5; i++) {
    const ph = (t * 1.4 + i * 0.2) % 1;
    const rx = rf0(l.seed + i * 31, l.W * 0.1, l.W * 0.9);
    const ry = rf0(l.seed + i * 57, l.horizon + 30, l.H - 20);
    s += `<ellipse cx="${rx.toFixed(0)}" cy="${ry.toFixed(0)}" rx="${(6 + ph * 34).toFixed(0)}" ry="${(2 + ph * 9).toFixed(0)}" fill="none" stroke="#bcd9ff" stroke-width="1.4" opacity="${(0.5 * (1 - ph)).toFixed(2)}"/>`;
  }
  return s;
}

function rainWalker(l: MotionLayout, t: number): string {
  const { y, s } = l.subject;
  const x = l.W * 0.5;
  const sc = s * 1.35;
  // umbrella canopy (open, above the walker)
  const ux = x, uy = y - 74 * sc + Math.abs(gait(t, 2 * l.intensity)) * 3;
  let s2 = rainLayer(l, t);
  s2 += shadow(x, y, 26 * sc);
  s2 += `<path d="M ${(ux - 42 * sc).toFixed(0)} ${(uy).toFixed(0)} Q ${(ux).toFixed(0)} ${(uy - 42 * sc).toFixed(0)} ${(ux + 42 * sc).toFixed(0)} ${(uy).toFixed(0)} Q ${(ux + 21 * sc).toFixed(0)} ${(uy - 10 * sc).toFixed(0)} ${(ux).toFixed(0)} ${(uy - 6 * sc).toFixed(0)} Q ${(ux - 21 * sc).toFixed(0)} ${(uy - 10 * sc).toFixed(0)} ${(ux - 42 * sc).toFixed(0)} ${(uy).toFixed(0)} Z" fill="#3b2a55"/>` +
    `<line x1="${ux.toFixed(0)}" y1="${(uy - 6 * sc).toFixed(0)}" x2="${(ux + 2).toFixed(0)}" y2="${(uy + 20 * sc).toFixed(0)}" stroke="#3b2a55" stroke-width="${(3.4 * sc).toFixed(1)}"/>`;
  s2 += humanoid(x, y, sc, t, l.intensity);
  return s2;
}

function snowScene(l: MotionLayout, t: number): string {
  let s = snowFlakes(l, t);
  // cozy cabin with warm window + chimney smoke
  const cx = l.W * 0.72, cy = l.horizon + 8;
  const cw = l.W * 0.16, ch = l.H * 0.16;
  s += `<rect x="${(cx - cw / 2).toFixed(0)}" y="${(cy - ch).toFixed(0)}" width="${cw.toFixed(0)}" height="${ch.toFixed(0)}" rx="4" fill="#3a2b26"/>` +
    `<polygon points="${(cx - cw * 0.62).toFixed(0)},${(cy - ch).toFixed(0)} ${cx.toFixed(0)},${(cy - ch * 1.8).toFixed(0)} ${(cx + cw * 0.62).toFixed(0)},${(cy - ch).toFixed(0)}" fill="#241b18"/>` +
    `<rect x="${(cx - cw * 0.16).toFixed(0)}" y="${(cy - ch * 0.62).toFixed(0)}" width="${(cw * 0.3).toFixed(0)}" height="${(ch * 0.34).toFixed(0)}" rx="3" fill="#ffca6b"/>` +
    `<rect x="${(cx + cw * 0.18).toFixed(0)}" y="${(cy - ch * 1.6).toFixed(0)}" width="${(cw * 0.1).toFixed(0)}" height="${(ch * 0.5).toFixed(0)}" fill="#241b18"/>`;
  const ph = (t * 0.4) % 1;
  s += `<circle cx="${(cx + cw * 0.23).toFixed(0)}" cy="${(cy - ch * (1.8 + ph * 0.7)).toFixed(0)}" r="${(7 + ph * 16).toFixed(0)}" fill="#e8e4da" opacity="${(0.5 - ph * 0.4).toFixed(2)}"/>`;
  // pines
  for (const tr of l.trees.slice(0, 8)) {
    s += `<polygon points="${tr.x.toFixed(0)},${(tr.y - tr.h).toFixed(0)} ${(tr.x - tr.h * 0.22).toFixed(0)},${tr.y.toFixed(0)} ${(tr.x + tr.h * 0.22).toFixed(0)},${tr.y.toFixed(0)}" fill="#2c4a42"/>` +
      `<polygon points="${tr.x.toFixed(0)},${(tr.y - tr.h * 0.72).toFixed(0)} ${(tr.x - tr.h * 0.13).toFixed(0)},${(tr.y - tr.h * 0.3).toFixed(0)} ${(tr.x + tr.h * 0.13).toFixed(0)},${(tr.y - tr.h * 0.3).toFixed(0)}" fill="#e9f3fb" opacity="0.85"/>`;
  }
  return s;
}

function flamePath(cx: number, baseY: number, w: number, h: number, t: number, speed: number, color: string, opacity: number): string {
  const w1 = Math.sin(TAU * (t * speed)) * w * 0.18;
  const w2 = Math.sin(TAU * (t * speed + 0.35)) * w * 0.14;
  return `<path d="M ${(cx - w).toFixed(0)} ${baseY.toFixed(0)} C ${(cx - w * 0.8 + w1).toFixed(0)} ${(baseY - h * 0.4).toFixed(0)} ${(cx - w * 0.3 + w2).toFixed(0)} ${(baseY - h * 0.7).toFixed(0)} ${(cx + w1 * 0.4).toFixed(0)} ${(baseY - h).toFixed(0)} C ${(cx + w * 0.4 - w2).toFixed(0)} ${(baseY - h * 0.6).toFixed(0)} ${(cx + w * 0.9 - w1).toFixed(0)} ${(baseY - h * 0.3).toFixed(0)} ${(cx + w).toFixed(0)} ${baseY.toFixed(0)} Z" fill="${color}" opacity="${opacity.toFixed(2)}"/>`;
}

function fireScene(l: MotionLayout, t: number): string {
  const cx = l.W * 0.5, cy = l.H * 0.78;
  let s = "";
  // logs
  s += `<line x1="${(cx - 46).toFixed(0)}" y1="${(cy + 6).toFixed(0)}" x2="${(cx + 44).toFixed(0)}" y2="${(cy - 4).toFixed(0)}" stroke="#4a2f1d" stroke-width="12" stroke-linecap="round"/>` +
    `<line x1="${(cx - 40).toFixed(0)}" y1="${(cy - 4).toFixed(0)}" x2="${(cx + 46).toFixed(0)}" y2="${(cy + 8).toFixed(0)}" stroke="#5e3a22" stroke-width="12" stroke-linecap="round"/>`;
  // layered flames (outer → inner → core)
  s += flamePath(cx, cy, 40, 74 + Math.sin(TAU * (t * 3)) * 10, t, 5.2, "#e2572b", 0.9);
  s += flamePath(cx, cy, 26, 54 + Math.cos(TAU * (t * 4)) * 9, t, 6.4, "#ff8f3c", 0.95);
  s += flamePath(cx, cy, 13, 34 + Math.sin(TAU * (t * 6)) * 7, t, 8.0, "#ffd166", 0.98);
  // rising sparks
  for (const sp of l.sparks) {
    const py = ((sp.y - t * sp.sp * l.intensity) % 1 + 1) % 1;
    s += `<circle cx="${(cx + Math.sin(TAU * (t * 1.7) + sp.ph * TAU) * sp.drift).toFixed(0)}" cy="${(cy - 20 - py * l.H * 0.5).toFixed(0)}" r="${sp.r.toFixed(1)}" fill="#ffb347" opacity="${(1 - py).toFixed(2)}"/>`;
  }
  // warm glow pool
  s += `<circle cx="${cx}" cy="${cy}" r="${(l.H * 0.3).toFixed(0)}" fill="url(#pool)"/>`;
  return s;
}

function waterfallScene(l: MotionLayout, t: number): string {
  const cx = l.W * 0.5;
  const topY = l.horizon - l.H * 0.22, botY = l.horizon + l.H * 0.14;
  let s = `<rect x="0" y="0" width="${l.W}" height="${(topY + 8).toFixed(0)}" fill="${l.pal.far}" opacity="0.35"/>`;
  s += `<polygon points="${(cx - l.W * 0.3).toFixed(0)},${(botY + 10).toFixed(0)} ${(cx - l.W * 0.24).toFixed(0)},${topY.toFixed(0)} ${(cx - l.W * 0.1).toFixed(0)},${topY.toFixed(0)} ${(cx - l.W * 0.14).toFixed(0)},${(botY + 10).toFixed(0)}" fill="${l.pal.near}"/>` +
    `<polygon points="${(cx + l.W * 0.3).toFixed(0)},${(botY + 10).toFixed(0)} ${(cx + l.W * 0.24).toFixed(0)},${topY.toFixed(0)} ${(cx + l.W * 0.1).toFixed(0)},${topY.toFixed(0)} ${(cx + l.W * 0.14).toFixed(0)},${(botY + 10).toFixed(0)}" fill="${l.pal.near}"/>`;
  // falling water columns
  const wTop = l.W * 0.19;
  for (let i = 0; i < 9; i++) {
    const ph = ((t * (0.9 + rf0(l.seed + i, 0.3, 0.8) * l.intensity)) % 1);
    const x = cx - wTop / 2 + rf0(l.seed + i * 3, 0, wTop);
    const len = l.H * rf0(l.seed + i * 7, 0.12, 0.24);
    const y = topY + ph * (botY - topY);
    s += `<line x1="${x.toFixed(0)}" y1="${y.toFixed(0)}" x2="${x.toFixed(0)}" y2="${(y + len).toFixed(0)}" stroke="#e6f6ff" stroke-width="${rf0(l.seed + i, 2.5, 6).toFixed(1)}" opacity="${(0.5 + 0.3 * Math.sin(TAU * (t * 2) + i)).toFixed(2)}" stroke-linecap="round"/>`;
  }
  s += `<rect x="${(cx - wTop / 2).toFixed(0)}" y="${topY.toFixed(0)}" width="${wTop.toFixed(0)}" height="${(botY - topY).toFixed(0)}" fill="#bfe4ff" opacity="0.32"/>`;
  // mist + pool ripples
  for (let i = 0; i < 3; i++) {
    const ph = (t * 0.7 + i * 0.33) % 1;
    s += `<circle cx="${(cx + (i - 1) * 40).toFixed(0)}" cy="${(botY - ph * 30).toFixed(0)}" r="${(12 + ph * 30).toFixed(0)}" fill="#ffffff" opacity="${(0.25 * (1 - ph)).toFixed(2)}"/>`;
  }
  for (let i = 0; i < 3; i++) {
    const ph = (t * 1.1 + i * 0.34) % 1;
    s += `<ellipse cx="${cx.toFixed(0)}" cy="${(botY + 14 + i * 14).toFixed(0)}" rx="${(30 + ph * (60 + i * 30)).toFixed(0)}" ry="${(4 + ph * 7).toFixed(0)}" fill="none" stroke="#d8f3ff" stroke-width="1.6" opacity="${(0.6 * (1 - ph)).toFixed(2)}"/>`;
  }
  return s;
}

function butterflyGarden(l: MotionLayout, t: number): string {
  let s = "";
  // falling petals
  for (const p of l.petals) {
    const y = ((p.y + t * p.sp) % 1) * l.H;
    const x = p.x + Math.sin(TAU * (t * 0.5) + p.ph * TAU) * 30 + t * p.drift;
    s += `<ellipse cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" rx="${p.r.toFixed(1)}" ry="${(p.r * 0.6).toFixed(1)}" fill="#ffb3d1" opacity="0.8" transform="rotate(${((t * 90 + p.ph * 180) % 360).toFixed(0)} ${x.toFixed(0)} ${y.toFixed(0)})"/>`;
  }
  // two butterflies flitting between flowers
  const cols = ["#ff7eb6", "#c084fc", "#ff9770", "#ffd166"];
  for (let b = 0; b < 2; b++) {
    const x = l.W * (0.3 + b * 0.36) + Math.sin(TAU * (t * 0.5 + b * 0.37)) * l.W * 0.18;
    const y = l.H * (0.52 - b * 0.1) + Math.sin(TAU * (t * 0.9 + b)) * l.H * 0.12;
    const c = cols[(l.seed + b) % cols.length];
    const wing = Math.sin(TAU * (t * 6 + b));
    s += `<g transform="translate(${x.toFixed(0)} ${y.toFixed(0)})">` +
      `<line x1="0" y1="0" x2="0" y2="${(9).toFixed(0)}" stroke="#4a3355" stroke-width="2"/>` +
      `<ellipse cx="0" cy="0" rx="3" ry="5" fill="#4a3355"/>` +
      `<ellipse cx="${(-6 - wing * 2).toFixed(1)}" cy="${(-3).toFixed(0)}" rx="${(7 + wing * 2).toFixed(1)}" ry="5" fill="${c}"/>` +
      `<ellipse cx="${(6 + wing * 2).toFixed(1)}" cy="${(-3).toFixed(0)}" rx="${(7 + wing * 2).toFixed(1)}" ry="5" fill="${c}" opacity="0.85"/></g>`;
  }
  return s;
}

function footballScene(l: MotionLayout, t: number): string {
  const { y, s } = l.subject;
  const sc = s * 1.25;
  const x = l.W * 0.44;
  // floodlights glow
  let s2 = `<circle cx="${(l.W * 0.5).toFixed(0)}" cy="${(l.horizon - l.H * 0.18).toFixed(0)}" r="${(l.H * 0.34).toFixed(0)}" fill="url(#pool)"/>`;
  // goal in the back
  const gy = l.horizon - 6;
  s2 += `<rect x="${(l.W * 0.62).toFixed(0)}" y="${(gy - l.H * 0.17).toFixed(0)}" width="${(l.W * 0.26).toFixed(0)}" height="${(l.H * 0.17).toFixed(0)}" fill="none" stroke="#eaf2ff" stroke-width="4" opacity="0.85"/>` +
    `<line x1="${(l.W * 0.62).toFixed(0)}" y1="${(gy - l.H * 0.17).toFixed(0)}" x2="${(l.W * 0.88).toFixed(0)}" y2="${gy.toFixed(0)}" stroke="#eaf2ff" stroke-width="2" opacity="0.4"/>`;
  // rolling/bouncing ball ahead of the runner
  const bx = x + 60 * sc + Math.sin(TAU * (t * 1.1)) * 30;
  const bY = y - 8 * sc - Math.abs(Math.sin(TAU * (t * 2.2))) * 34;
  const roll = t * 540;
  s2 += `<circle cx="${bx.toFixed(0)}" cy="${bY.toFixed(0)}" r="${(9 * sc).toFixed(0)}" fill="#f5f5f0"/>` +
    `<path d="M ${bx.toFixed(0)} ${(bY - 9 * sc).toFixed(0)} q ${(4.5 * sc).toFixed(0)} ${(4.5 * sc).toFixed(0)} ${(9 * sc).toFixed(0)} 0" stroke="#1d1d24" stroke-width="1.6" fill="none" transform="rotate(${(roll % 360).toFixed(0)} ${bx.toFixed(0)} ${bY.toFixed(0)})"/>` +
    shadow(bx, y, 12 * sc);
  // kicker silhouette
  s2 += humanoid(x, y, sc, t, l.intensity * 1.3);
  return s2;
}

function dancerScene(l: MotionLayout, t: number): string {
  const { y, s } = l.subject;
  const sc = s * 1.5;
  const x = l.W * 0.5;
  // expressive bounce + arms as arcs
  const bounce = Math.abs(Math.sin(TAU * (t * 1.6 * l.intensity))) * 18;
  const hy = y - bounce;
  let s2 = shadow(x, y, 26 * sc);
  s2 += `<circle cx="${x.toFixed(0)}" cy="${(hy - 58 * sc).toFixed(0)}" r="${(11 * sc).toFixed(0)}" fill="${SIL}"/>` +
    `<path d="M ${(x - 10 * sc).toFixed(0)} ${(hy - 46 * sc).toFixed(0)} Q ${x.toFixed(0)} ${(hy - 42 * sc).toFixed(0)} ${(x + 10 * sc).toFixed(0)} ${(hy - 46 * sc).toFixed(0)} L ${(x + 8 * sc).toFixed(0)} ${(hy - 6 * sc).toFixed(0)} Q ${x.toFixed(0)} ${(hy).toFixed(0)} ${(x - 8 * sc).toFixed(0)} ${(hy - 6 * sc).toFixed(0)} Z" fill="${SIL}"/>`;
  // flowing arms
  for (const side of [-1, 1]) {
    const a = Math.sin(TAU * (t * 1.6) + (side > 0 ? 0.4 : 0)) * 0.9;
    s2 += `<path d="M ${(x + side * 8 * sc).toFixed(0)} ${(hy - 40 * sc).toFixed(0)} Q ${(x + side * 26 * sc).toFixed(0)} ${(hy - 40 * sc - a * 34 * sc).toFixed(0)} ${(x + side * 40 * sc).toFixed(0)} ${(hy - 40 * sc - a * 52 * sc).toFixed(0)}" stroke="${SIL}" stroke-width="${(6 * sc).toFixed(1)}" stroke-linecap="round" fill="none"/>`;
  }
  // legs kick
  for (const side of [-1, 1]) {
    const a = Math.sin(TAU * (t * 1.6) + (side > 0 ? 0 : Math.PI)) * 0.5;
    s2 += `<path d="M ${x.toFixed(0)} ${(hy - 8 * sc).toFixed(0)} L ${(x + side * Math.sin(a) * 26 * sc).toFixed(0)} ${(hy + Math.cos(a) * 30 * sc).toFixed(0)}" stroke="${SIL}" stroke-width="${(7 * sc).toFixed(1)}" stroke-linecap="round"/>`;
  }
  return s2;
}

function coffeeScene(l: MotionLayout, t: number): string {
  // table + cup + rising steam on the interior backdrop
  const cx = l.W * 0.4, cy = l.H * 0.72;
  const s = 1.35;
  let s2 = `<rect x="${(cx - 150 * s).toFixed(0)}" y="${(cy + 14).toFixed(0)}" width="${(300 * s).toFixed(0)}" height="${(16 * s).toFixed(0)}" rx="8" fill="#6d4327"/>` +
    `<rect x="${(cx - 130 * s).toFixed(0)}" y="${(cy + 30).toFixed(0)}" width="${(12 * s).toFixed(0)}" height="${(l.H - cy).toFixed(0)}" fill="#5e3a22"/>` +
    `<rect x="${(cx + 120 * s).toFixed(0)}" y="${(cy + 30).toFixed(0)}" width="${(12 * s).toFixed(0)}" height="${(l.H - cy).toFixed(0)}" fill="#5e3a22"/>`;
  // cup
  s2 += `<path d="M ${(cx - 34 * s).toFixed(0)} ${cy.toFixed(0)} L ${(cx - 26 * s).toFixed(0)} ${(cy + 34 * s).toFixed(0)} L ${(cx + 26 * s).toFixed(0)} ${(cy + 34 * s).toFixed(0)} L ${(cx + 34 * s).toFixed(0)} ${cy.toFixed(0)} Z" fill="#f3ede2"/>` +
    `<path d="M ${(cx + 34 * s).toFixed(0)} ${(cy + 8 * s).toFixed(0)} q ${(16 * s).toFixed(0)} ${(-2 * s).toFixed(0)} ${(14 * s).toFixed(0)} ${(10 * s).toFixed(0)} q ${(-2 * s).toFixed(0)} ${(10 * s).toFixed(0)} ${(-16 * s).toFixed(0)} ${(8 * s).toFixed(0)}" fill="none" stroke="#f3ede2" stroke-width="${(5 * s).toFixed(1)}"/>` +
    `<ellipse cx="${cx.toFixed(0)}" cy="${cy.toFixed(0)}" rx="${(34 * s).toFixed(0)}" ry="${(7 * s).toFixed(0)}" fill="#5a3a24"/>`;
  // steam ribbons rising
  for (let i = 0; i < 3; i++) {
    const ph = (t * 0.5 + i * 0.33) % 1;
    const y0 = cy - 10 - ph * 130 * s;
    const wob = Math.sin(TAU * (t * 1.2 + i)) * 10;
    s2 += `<path d="M ${(cx - 10 + i * 10 + wob * 0.4).toFixed(0)} ${(cy - 12).toFixed(0)} C ${(cx - 16 + i * 10).toFixed(0)} ${(y0 + 26).toFixed(0)} ${(cx + 14 + i * 10 + wob).toFixed(0)} ${(y0 + 12).toFixed(0)} ${(cx + 2 + i * 10 + wob * 0.6).toFixed(0)} ${y0.toFixed(0)}" stroke="#ffffff" stroke-width="${(3.4 - ph * 1.6).toFixed(1)}" fill="none" opacity="${(0.65 * (1 - ph)).toFixed(2)}" stroke-linecap="round"/>`;
  }
  return s2;
}

function balloonsScene(l: MotionLayout, t: number): string {
  const cols = ["#ff7eb6", "#ffd166", "#7ee8fa", "#c084fc", "#ff6b6b"];
  let s = "";
  for (const b of l.balloons) {
    const y = ((b.y - t * b.sp * l.intensity) % 1.25) * l.H;
    const x = b.x + Math.sin(TAU * (t * 0.5) + b.ph * TAU) * 24;
    const sc = b.s;
    s += `<g transform="translate(${x.toFixed(0)} ${(l.H - y).toFixed(0)})">` +
      `<ellipse cx="0" cy="0" rx="${(26 * sc).toFixed(0)}" ry="${(32 * sc).toFixed(0)}" fill="${cols[b.c]}"/>` +
      `<polygon points="-5,${(32 * sc).toFixed(0)} 5,${(32 * sc).toFixed(0)} 0,${(40 * sc).toFixed(0)}" fill="${cols[b.c]}"/>` +
      `<path d="M 0 ${(40 * sc).toFixed(0)} q ${(8 * sc * Math.sin(TAU * (t + b.ph))).toFixed(1)} ${(20 * sc).toFixed(0)} ${(3 * sc).toFixed(0)} ${(38 * sc).toFixed(0)}" stroke="#ffffff" stroke-width="1.4" fill="none" opacity="0.7"/>` +
      `<ellipse cx="${(-8 * sc).toFixed(0)}" cy="${(-10 * sc).toFixed(0)}" rx="${(7 * sc).toFixed(0)}" ry="${(10 * sc).toFixed(0)}" fill="#ffffff" opacity="0.35"/></g>`;
  }
  return s;
}

function kiteScene(l: MotionLayout, t: number): string {
  // kite on a lazy figure-8 + curved string
  const x = l.W * 0.6 + Math.sin(TAU * (t * 0.3 * l.intensity)) * l.W * 0.16;
  const y = l.H * 0.4 + Math.sin(TAU * (t * 0.6) + 1.2) * l.H * 0.12;
  const tilt = Math.cos(TAU * (t * 0.3 * l.intensity)) * 22;
  const anchorX = l.W * 0.12, anchorY = l.H * 0.92;
  let s = `<path d="M ${anchorX.toFixed(0)} ${anchorY.toFixed(0)} Q ${(anchorX + (x - anchorX) * 0.4).toFixed(0)} ${(anchorY + (y - anchorY) * 0.5 + 60).toFixed(0)} ${x.toFixed(0)} ${y.toFixed(0)}" stroke="#e8e4da" stroke-width="1.6" fill="none" opacity="0.8"/>` +
    `<g transform="translate(${x.toFixed(0)} ${y.toFixed(0)}) rotate(${tilt.toFixed(1)})">` +
    `<polygon points="0,-34 26,0 0,34 -26,0" fill="#ff6b6b"/>` +
    `<polygon points="0,-34 26,0 0,0" fill="#ffd166"/>` +
    `<polygon points="0,0 -26,0 0,34" fill="#ff6b6b" opacity="0.85"/>` +
    `<line x1="0" y1="-34" x2="0" y2="34" stroke="#ffffff" stroke-width="1.6" opacity="0.6"/></g>`;
  // wind streaks
  for (let i = 0; i < 4; i++) {
    const ph = (t * 0.9 * l.intensity + i * 0.25) % 1;
    const wy = l.H * (0.25 + i * 0.14);
    s += `<path d="M ${((ph * l.W * 1.4) - l.W * 0.2).toFixed(0)} ${wy.toFixed(0)} q 40 -8 80 0 t 80 0" stroke="#ffffff" stroke-width="2" fill="none" opacity="${(0.3 * (1 - ph)).toFixed(2)}" stroke-linecap="round"/>`;
  }
  return s;
}

function robotWalk(l: MotionLayout, t: number): string {
  const { y, s } = l.subject;
  const sc = s * 1.4;
  const x = l.W * 0.5 + Math.sin(TAU * (t * 0.14)) * l.W * 0.16;
  const c = 2 * l.intensity;
  const bob = Math.abs(gait(t, c)) * 3;
  const by = y - bob;
  let s2 = shadow(x, y, 30 * sc);
  // legs
  for (const ph of [0, 0.5]) {
    const a = gait(t + ph / c, c) * 0.5;
    s2 += `<line x1="${x.toFixed(0)}" y1="${(by - 34 * sc).toFixed(0)}" x2="${(x + Math.sin(a) * 16 * sc).toFixed(0)}" y2="${by.toFixed(0)}" stroke="#39404f" stroke-width="${(8 * sc).toFixed(1)}" stroke-linecap="round"/>`;
  }
  // torso with glowing core
  s2 += `<rect x="${(x - 20 * sc).toFixed(0)}" y="${(by - 76 * sc).toFixed(0)}" width="${(40 * sc).toFixed(0)}" height="${(44 * sc).toFixed(0)}" rx="${(10 * sc).toFixed(0)}" fill="#4b5670"/>` +
    `<circle cx="${x.toFixed(0)}" cy="${(by - 54 * sc).toFixed(0)}" r="${(8 * sc).toFixed(0)}" fill="#66ffb2"/>` +
    `<circle cx="${x.toFixed(0)}" cy="${(by - 54 * sc).toFixed(0)}" r="${(13 * sc + Math.sin(TAU * (t * 2)) * 3).toFixed(0)}" fill="none" stroke="#66ffb2" stroke-width="2" opacity="0.5"/>`;
  // head with visor + antenna
  s2 += `<rect x="${(x - 15 * sc).toFixed(0)}" y="${(by - 102 * sc).toFixed(0)}" width="${(30 * sc).toFixed(0)}" height="${(22 * sc).toFixed(0)}" rx="${(8 * sc).toFixed(0)}" fill="#5a6785"/>` +
    `<rect x="${(x - 10 * sc).toFixed(0)}" y="${(by - 96 * sc).toFixed(0)}" width="${(20 * sc).toFixed(0)}" height="${(8 * sc).toFixed(0)}" rx="3" fill="#7ee8fa"/>` +
    `<line x1="${x.toFixed(0)}" y1="${(by - 102 * sc).toFixed(0)}" x2="${x.toFixed(0)}" y2="${(by - 112 * sc).toFixed(0)}" stroke="#5a6785" stroke-width="3"/><circle cx="${x.toFixed(0)}" cy="${(by - 114 * sc).toFixed(0)}" r="3.4" fill="#ff6b6b"/>`;
  // arms
  for (const ph of [0.25, 0.75]) {
    const a = gait(t + ph / c, c) * 0.6;
    s2 += `<line x1="${x.toFixed(0)}" y1="${(by - 70 * sc).toFixed(0)}" x2="${(x + Math.sin(a) * 18 * sc).toFixed(0)}" y2="${(by - 70 * sc + Math.cos(a) * 18 * sc).toFixed(0)}" stroke="#39404f" stroke-width="${(6 * sc).toFixed(1)}" stroke-linecap="round"/>`;
  }
  return s2;
}

function dragonFlyer(l: MotionLayout, t: number): string {
  const d = l.flock[0];
  const x = l.W * 0.5 + Math.sin(TAU * (t * 0.2 * l.intensity)) * l.W * 0.24;
  const y = (d?.y ?? l.H * 0.34) + Math.sin(TAU * (t * 0.7)) * l.H * 0.05;
  const wing = Math.sin(TAU * (t * 2.4));
  const sc = 2.2;
  let s = `<g transform="translate(${x.toFixed(0)} ${y.toFixed(0)})">`;
  // wings
  s += `<path d="M 0 0 Q ${(-30 * sc).toFixed(0)} ${(-26 * sc - wing * 16 * sc).toFixed(0)} ${(-56 * sc).toFixed(0)} ${(-8 * sc - wing * 20 * sc).toFixed(0)} Q ${(-28 * sc).toFixed(0)} ${(2 * sc).toFixed(0)} 0 ${(-2 * sc).toFixed(0)}" fill="${SIL}"/>` +
    `<path d="M 0 0 Q ${(30 * sc).toFixed(0)} ${(-26 * sc - wing * 16 * sc).toFixed(0)} ${(56 * sc).toFixed(0)} ${(-8 * sc - wing * 20 * sc).toFixed(0)} Q ${(28 * sc).toFixed(0)} ${(2 * sc).toFixed(0)} 0 ${(-2 * sc).toFixed(0)}" fill="${SIL}"/>`;
  // body + tail
  s += `<ellipse cx="0" cy="0" rx="${(20 * sc).toFixed(0)}" ry="${(8 * sc).toFixed(0)}" fill="${SIL}"/>` +
    `<path d="M ${(-18 * sc).toFixed(0)} ${(-2 * sc).toFixed(0)} Q ${(-42 * sc).toFixed(0)} ${(Math.sin(TAU * (t * 1.8)) * 12 * sc).toFixed(0)} ${(-58 * sc).toFixed(0)} ${(6 * sc).toFixed(0)}" stroke="${SIL}" stroke-width="${(6 * sc).toFixed(1)}" fill="none" stroke-linecap="round"/>`;
  // head + horns + fire puff
  s += `<circle cx="${(22 * sc).toFixed(0)}" cy="${(-4 * sc).toFixed(0)}" r="${(8 * sc).toFixed(0)}" fill="${SIL}"/>` +
    `<polygon points="${(18 * sc).toFixed(0)},${(-11 * sc).toFixed(0)} ${(14 * sc).toFixed(0)},${(-20 * sc).toFixed(0)} ${(23 * sc).toFixed(0)},${(-13 * sc).toFixed(0)}" fill="${SIL}"/>`;
  const ph = (t * 1.3) % 1;
  s += `<circle cx="${((34 + ph * 46) * sc).toFixed(0)}" cy="${(-4 * sc).toFixed(0)}" r="${((4 + ph * 10) * sc).toFixed(0)}" fill="#ff8f3c" opacity="${(0.85 * (1 - ph)).toFixed(2)}"/>`;
  s += `</g>`;
  return s;
}

function heartsScene(l: MotionLayout, t: number): string {
  let s = "";
  const heart = (x: number, y: number, sz: number, c: string, op: number) =>
    `<path d="M ${x.toFixed(0)} ${(y + sz * 0.32).toFixed(0)} C ${(x - sz).toFixed(0)} ${(y - sz * 0.5).toFixed(0)} ${(x - sz * 0.5).toFixed(0)} ${(y - sz * 1.15).toFixed(0)} ${x.toFixed(0)} ${(y - sz * 0.5).toFixed(0)} C ${(x + sz * 0.5).toFixed(0)} ${(y - sz * 1.15).toFixed(0)} ${(x + sz).toFixed(0)} ${(y - sz * 0.5).toFixed(0)} ${x.toFixed(0)} ${(y + sz * 0.32).toFixed(0)} Z" fill="${c}" opacity="${op.toFixed(2)}"/>`;
  for (const h of l.hearts) {
    const y = ((h.y - t * h.sp) % 1.2) * l.H;
    const x = h.x + Math.sin(TAU * (t * 0.7) + h.ph * TAU) * h.drift;
    const c = ["#ff5f8f", "#ff8fa3", "#ff7eb6"][Math.floor(h.ph * 3) % 3];
    s += heart(x, l.H - y, h.s, c, 0.9 - (y / l.H) * 0.4);
  }
  // one big glowing heart in the middle
  const pulse = 1 + 0.08 * sin01(t * 0.8);
  s += `<circle cx="${(l.W * 0.5).toFixed(0)}" cy="${(l.H * 0.42).toFixed(0)}" r="${(l.H * 0.2 * pulse).toFixed(0)}" fill="url(#pool)"/>` +
    heart(l.W * 0.5, l.H * 0.46, l.H * 0.13, "#ff4f7e", 0.95);
  return s;
}

function cityTraffic(l: MotionLayout, t: number): string {
  let s = "";
  // car light trails racing along the road
  for (const tr of l.trails) {
    const x = ((t * tr.sp * l.W * l.intensity * tr.dir) % (l.W + tr.len * 2)) - tr.len;
    const xx = tr.dir === 1 ? x : l.W - x;
    s += `<rect x="${xx.toFixed(0)}" y="${tr.y.toFixed(0)}" width="${tr.len.toFixed(0)}" height="${tr.w.toFixed(1)}" rx="${(tr.w / 2).toFixed(1)}" fill="${tr.c ? "#ff8f6b" : "#ffe9a8"}" opacity="0.85"/>`;
    s += `<rect x="${(tr.dir === 1 ? xx : l.W - x - 8).toFixed(0)}" y="${tr.y.toFixed(0)}" width="26" height="${(tr.w * 1.4).toFixed(1)}" rx="4" fill="#ffffff" opacity="0.9"/>`;
  }
  return s;
}

function moonScene(l: MotionLayout, t: number): string {
  // an oversized moon with slow-drifting clouds across it
  const mx = l.W * 0.62, my = l.H * 0.34, r = l.H * 0.2;
  let s = `<circle cx="${mx.toFixed(0)}" cy="${my.toFixed(0)}" r="${(r * 1.8).toFixed(0)}" fill="url(#sung)"/>` +
    `<circle cx="${mx.toFixed(0)}" cy="${my.toFixed(0)}" r="${r.toFixed(0)}" fill="#f2f0e4"/>` +
    `<circle cx="${(mx - r * 0.3).toFixed(0)}" cy="${(my - r * 0.25).toFixed(0)}" r="${(r * 0.14).toFixed(0)}" fill="#d9d5c4" opacity="0.85"/>` +
    `<circle cx="${(mx + r * 0.24).toFixed(0)}" cy="${(my + r * 0.18).toFixed(0)}" r="${(r * 0.1).toFixed(0)}" fill="#d9d5c4" opacity="0.8"/>` +
    `<circle cx="${(mx + r * 0.05).toFixed(0)}" cy="${(my + r * 0.42).toFixed(0)}" r="${(r * 0.08).toFixed(0)}" fill="#d9d5c4" opacity="0.75"/>`;
  for (const c of l.clouds) {
    const x = ((c.x + t * l.W * c.sp) % (l.W + c.w * 2)) - c.w;
    if (Math.abs(x - mx) < c.w)
      s += `<ellipse cx="${x.toFixed(0)}" cy="${c.y.toFixed(0)}" rx="${(c.w * 0.5).toFixed(0)}" ry="${c.h.toFixed(0)}" fill="#1c2a4a" opacity="0.75"/>`;
  }
  return s;
}

function auroraRibbons(l: MotionLayout, t: number): string {
  let s = "";
  const cols = ["#66ffb2", "#7ee8fa", "#c084fc", "#ff9ff3"];
  for (let i = 0; i < 4; i++) {
    const y0 = l.H * (0.12 + i * 0.09);
    const amp = l.H * (0.1 + i * 0.03);
    const shift = Math.sin(TAU * (t * (0.14 + i * 0.05))) * l.W * 0.08;
    s += `<path d="M -80 ${y0.toFixed(0)} C ${(l.W * 0.3 + shift).toFixed(0)} ${(y0 - amp).toFixed(0)}, ${(l.W * 0.62 - shift).toFixed(0)} ${(y0 + amp).toFixed(0)}, ${(l.W + 80).toFixed(0)} ${(y0 - amp * 0.5).toFixed(0)}" stroke="${cols[i]}" stroke-width="${(30 + i * 12).toFixed(0)}" fill="none" opacity="${(0.16 + 0.1 * Math.sin(TAU * (t * 0.4) + i)).toFixed(2)}" stroke-linecap="round"/>`;
  }
  return s;
}

/** ambient life for subject-less landscape prompts (waves/clouds already move) */
function landscapeLife(l: MotionLayout, t: number): string {
  let s = "";
  if (l.time === "night" && l.ground === "grass") {
    // fireflies
    for (let i = 0; i < 16; i++) {
      const x = rf0(l.seed + i * 11, 0, l.W);
      const y = rf0(l.seed + i * 23, l.horizon, l.H);
      const a = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(TAU * (t * 1.6 + i * 0.7)));
      s += `<circle cx="${(x + Math.sin(TAU * (t * 0.3 + i)) * 14).toFixed(0)}" cy="${(y + Math.cos(TAU * (t * 0.24 + i * 1.3)) * 10).toFixed(0)}" r="2.6" fill="#d9ffb2" opacity="${a.toFixed(2)}"/>`;
    }
  }
  if (l.palKey === "forest" || l.ground === "grass") {
    for (let i = 0; i < 10; i++) {
      const ph = (t * 0.18 + i * 0.1) % 1;
      const x = rf0(l.seed + i * 5, 0, l.W);
      s += `<ellipse cx="${(x + ph * 40).toFixed(0)}" cy="${(ph * l.H).toFixed(0)}" rx="3.4" ry="2.1" fill="${l.pal.mid}" opacity="${(0.55 * (1 - ph)).toFixed(2)}" transform="rotate(${((ph * 240) % 360).toFixed(0)} ${(x + ph * 40).toFixed(0)} ${(ph * l.H).toFixed(0)})"/>`;
    }
  }
  return s;
}

/* ───────── v3 depth & light: the «سه‌بعدی‌تر از عکس» upgrade ───────── */

/** animated light FX: sweeping god-rays from the luminary + a lens-flare
 *  dot drifting across it. Adds the «هوایش زنده است» feel to every scene
 *  (skipped in space — stars already shimmer — and interiors). */
function lightFxLayer(l: MotionLayout, t: number): string {
  // space/moon have no atmosphere for god-rays — the moon sky already has
  // its own Earth glow (stray rays anchored at a nonexistent sun looked
  // like a diagonal line across the moon scene)
  if (l.ground === "space" || l.ground === "interior" || l.ground === "moon") return "";
  const lx = l.W * 0.72, ly = l.H * 0.2;
  let s = "";
  // 3 slowly sweeping god-ray wedges anchored at the sun/moon
  for (let i = 0; i < 3; i++) {
    const ang = ((t * (6 + i * 4) + i * 130) % 360).toFixed(1);
    const len = l.H * (0.75 + i * 0.12);
    const half = 14 + i * 10;
    const op = 0.045 + 0.035 * Math.sin(TAU * (t * 0.5) + i * 2.1);
    s += `<polygon points="${lx.toFixed(0)},${ly.toFixed(0)} ${(lx - half).toFixed(0)},${(ly + len).toFixed(0)} ${(lx + half).toFixed(0)},${(ly + len).toFixed(0)}" fill="rgba(255,232,190,${op.toFixed(3)})" transform="rotate(${ang} ${lx.toFixed(0)} ${ly.toFixed(0)})"/>`;
  }
  // one soft flare crossing the luminary diagonally every few seconds
  const fp = (t * 0.22) % 1;
  const fx = lx + (fp - 0.5) * l.W * 0.42;
  const fy = ly + (0.5 - fp) * l.H * 0.26;
  s += `<circle cx="${fx.toFixed(0)}" cy="${fy.toFixed(0)}" r="${(l.H * 0.035).toFixed(0)}" fill="url(#flare)"/>`;
  return s;
}

/** FOREGROUND PARALLAX — near-field silhouettes that sweep past MUCH
 *  faster than the midground. Two-plane differential motion is the core
 *  depth cue that separates «فیلم سه‌بعدی‌گونه» from «عکس با زوم». Props
 *  follow the ground type so the world stays coherent. */
function foregroundLayer(l: MotionLayout, t: number): string {
  if (l.ground === "space" || l.ground === "interior") return "";
  const speed = l.W * 0.11 * l.intensity; // px/s — midground hills are ~0.02-0.06
  const wrap = (i: number, n: number, span: number) =>
    (((t * speed) / span + i / n) % 1) * span - span * 0.35;
  let s = "";
  if (l.ground === "grass" || l.ground === "snow" || l.ground === "sand") {
    // tufts / bushes / dune grass sweeping past the bottom edge
    for (let i = 0; i < 7; i++) {
      const x = wrap(i, 7, l.W + 300);
      const h = l.H * (0.11 + rf0(l.seed + i * 31, 0, 0.09));
      const w = h * (1.5 + rf0(l.seed + i * 17, 0, 0.8));
      const col =
        l.ground === "snow" ? "#c9dcee"
        : l.ground === "sand" ? "#a86a34"
        : l.time === "night" ? "#0b1408" : "#14381d";
      s += `<path d="M ${(x - w / 2).toFixed(0)} ${l.H + 4} Q ${(x - w * 0.15).toFixed(0)} ${(l.H - h).toFixed(0)} ${x.toFixed(0)} ${(l.H - h * 1.12).toFixed(0)} Q ${(x + w * 0.15).toFixed(0)} ${(l.H - h).toFixed(0)} ${(x + w / 2).toFixed(0)} ${l.H + 4} Z" fill="${col}" opacity="0.92"/>`;
    }
  } else if (l.ground === "road") {
    // curb + railing posts rushing past — real speed cue for street scenes
    s += `<rect x="0" y="${(l.H * 0.855).toFixed(0)}" width="${l.W}" height="8" fill="#10131c" opacity="0.75"/>`;
    for (let i = 0; i < 8; i++) {
      const x = wrap(i, 8, l.W + 320);
      s += `<rect x="${x.toFixed(0)}" y="${(l.H * 0.86).toFixed(0)}" width="11" height="${(l.H * 0.145).toFixed(0)}" rx="3" fill="#10131c" opacity="0.88"/>`;
    }
  } else if (l.ground === "water") {
    // dock posts + reeds sweeping past the near shore
    for (let i = 0; i < 6; i++) {
      const x = wrap(i, 6, l.W + 280);
      const h = l.H * (0.16 + rf0(l.seed + i * 41, 0, 0.1));
      s += `<rect x="${x.toFixed(0)}" y="${(l.H - h).toFixed(0)}" width="13" height="${(h + 6).toFixed(0)}" rx="6" fill="#0f1a13" opacity="0.88"/>`;
    }
  } else if (l.ground === "sky") {
    // wispy foreground cloud bars sweeping fast under the flyers
    for (let i = 0; i < 4; i++) {
      const x = wrap(i, 4, l.W + 460);
      const y = l.H * (0.52 + 0.36 * rf0(l.seed + i * 13, 0, 1));
      s += `<ellipse cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" rx="${(l.W * 0.26).toFixed(0)}" ry="${(l.H * 0.055).toFixed(0)}" fill="#ffffff" opacity="0.15"/>`;
    }
  } else if (l.ground === "stage") {
    // stage curtain edges framing the dancer
    s += `<rect x="0" y="0" width="${(l.W * 0.055).toFixed(0)}" height="${l.H}" fill="#180d20" opacity="0.92"/>` +
      `<rect x="${(l.W * 0.945).toFixed(0)}" y="0" width="${(l.W * 0.055).toFixed(0)}" height="${l.H}" fill="#180d20" opacity="0.92"/>`;
  } else if (l.ground === "moon") {
    // small grey boulders sweeping past the near field — moon-speed cue
    for (let i = 0; i < 5; i++) {
      const x = wrap(i, 5, l.W + 260);
      const r = l.H * (0.028 + rf0(l.seed + i * 29, 0, 0.03));
      s += `<ellipse cx="${x.toFixed(0)}" cy="${(l.H - r * 0.4).toFixed(0)}" rx="${r.toFixed(0)}" ry="${(r * 0.55).toFixed(0)}" fill="#5f5f6e" opacity="0.9"/>`;
    }
  }
  return s;
}

/** per-kind dispatch — the heart of «هر پرامپت، یک دنیای متفاوت» */
const SUBJECT_PAINTERS: Record<string, (l: MotionLayout, t: number) => string> = {
  cat: (l, t) => quadruped(l, t, { ear: "cat", body: 52, leg: 26, head: 13 }),
  dog: (l, t) => quadruped(l, t, { ear: "dog", body: 62, leg: 30, head: 16 }),
  horse: (l, t) => quadruped(l, t, { ear: "horse", body: 78, leg: 42, head: 17 }),
  camel: (l, t) => quadruped(l, t, { ear: "horse", body: 70, leg: 38, head: 15, hump: 18 }),
  bird: birdFlock,
  fish: fishSwimmer,
  car: carRunner,
  moto: carRunner,
  bicycle: carRunner,
  train: trainRunner,
  plane: planeFlyer,
  rocket: rocketFlyer,
  boat: boatSailor,
  rain: rainWalker,
  snow: snowScene,
  fire: fireScene,
  waterfall: waterfallScene,
  flowers: butterflyGarden,
  butterfly: butterflyGarden,
  football: footballScene,
  dancer: dancerScene,
  person: (l, t) => {
    const { y, s } = l.subject;
    return shadow(l.W * 0.5, y, 24 * s) + humanoid(l.W * 0.5, y, s * 1.3, t, l.intensity);
  },
  coffee: coffeeScene,
  balloon: balloonsScene,
  kite: kiteScene,
  robot: robotWalk,
  dragon: dragonFlyer,
  heart: heartsScene,
  city: cityTraffic,
  moon: moonScene,
  aurora: auroraRibbons,
  landscape: landscapeLife,
  sea: landscapeLife,
  forest: landscapeLife,
  desert: landscapeLife,
  mountain: landscapeLife,
};

/* ─────────────────── frame assembly + film orchestration ─────────── */

export interface Cam { z: number; cx: number; cy: number }

const MOUNTAIN_KINDS = new Set(["mountain", "snow"]);

function mountainLayer(l: MotionLayout): string {
  let s = "";
  const peaks = [
    { x: l.W * 0.22, w: l.W * 0.34, h: l.H * 0.34 },
    { x: l.W * 0.55, w: l.W * 0.4, h: l.H * 0.42 },
    { x: l.W * 0.85, w: l.W * 0.3, h: l.H * 0.28 },
  ];
  for (const p of peaks) {
    s += `<polygon points="${(p.x - p.w / 2).toFixed(0)},${l.horizon.toFixed(0)} ${p.x.toFixed(0)},${(l.horizon - p.h).toFixed(0)} ${(p.x + p.w / 2).toFixed(0)},${l.horizon.toFixed(0)}" fill="${l.pal.mid}"/>` +
      `<polygon points="${p.x.toFixed(0)},${(l.horizon - p.h).toFixed(0)} ${(p.x - p.w * 0.1).toFixed(0)},${(l.horizon - p.h * 0.62).toFixed(0)} ${(p.x + p.w * 0.1).toFixed(0)},${(l.horizon - p.h * 0.62).toFixed(0)}" fill="#f2f8ff" opacity="0.9"/>`;
  }
  return s;
}

/** pure layout + t + camera → one complete SVG frame string */
export function motionFrameSvg(l: MotionLayout, t: number, cam: Cam): string {
  const vw = l.W / cam.z, vh = l.H / cam.z;
  const vx = Math.max(0, Math.min(l.W - vw, cam.cx * l.W - vw / 2));
  const vy = Math.max(0, Math.min(l.H - vh, cam.cy * l.H - vh / 2));
  const painter = SUBJECT_PAINTERS[l.kind] ?? SUBJECT_PAINTERS.landscape;

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${l.W}" height="${l.H}" viewBox="${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}">` +
    "<defs>" + skyDefs(l) + "</defs>" +
    `<rect x="-4" y="-4" width="${l.W + 8}" height="${l.H + 8}" fill="url(#sky)"/>` +
    skyLayer(l, t) +
    (MOUNTAIN_KINDS.has(l.kind) ? mountainLayer(l) : "") +
    (l.buildings.length ? cityLayer(l, t) : "") +
    groundLayer(l, t) +
    (l.kind === "boat" || l.kind === "sea" || l.kind === "fish" ? "" : treesLayer(l, t)) +
    painter(l, t) +
    // weather overlays over the subject itself
    (l.weatherRain && l.kind !== "rain" ? rainLayer(l, t) : "") +
    (l.weatherSnow && l.kind !== "snow" ? snowFlakes(l, t) : "") +
    // v3 depth/light stack: god-rays + flare, then the fast foreground
    // parallax plane (dark silhouettes stay crisp above the light wash)
    lightFxLayer(l, t) +
    foregroundLayer(l, t) +
    `<rect x="0" y="0" width="${l.W}" height="${l.H}" fill="url(#vig)"/>` +
    "</svg>";
  return svg;
}

/** camera plan per shot — wide establishing → medium → close → pull-back */
function shotCams(index: number, shots: number, l: MotionLayout): { from: Cam; to: Cam } {
  const sx = Math.min(0.85, Math.max(0.15, ((l.subject.x0 + l.subject.x1) / 2) / l.W));
  const sy = Math.min(0.8, Math.max(0.2, l.subject.y / l.H - 0.18));
  const plans: { from: Cam; to: Cam }[] = [
    { from: { z: 1.0, cx: 0.5, cy: 0.52 }, to: { z: 1.14, cx: 0.5, cy: 0.5 } }, // wide push-in
    { from: { z: 1.5, cx: sx, cy: sy }, to: { z: 1.62, cx: sx + 0.05, cy: sy } }, // medium subject track
    { from: { z: 2.0, cx: sx, cy: sy + 0.05 }, to: { z: 1.82, cx: sx - 0.04, cy: sy } }, // close
    { from: { z: 1.2, cx: 0.36, cy: 0.28 }, to: { z: 1.34, cx: 0.64, cy: 0.33 } }, // sky sweep
    { from: { z: 1.6, cx: sx, cy: sy }, to: { z: 1.0, cx: 0.5, cy: 0.52 } }, // dramatic pull-back
  ];
  const idx = shots <= 2 ? [0, 4][index] ?? 0 : index % plans.length;
  return plans[idx] ?? plans[0];
}

async function sharpPool(svgs: string[], W: number, H: number, outDir: string, startIdx: number): Promise<void> {
  const POOL = 6;
  let next = 0;
  const worker = async () => {
    while (next < svgs.length) {
      const i = next++;
      // one retry per frame — a transient sharp hiccup must never kill the
      // whole animated film (a dead motion engine hands the job to the
      // photographic engine, which the user calls «عکسیه»)
      let buf: Buffer | null = null;
      for (let tries = 0; tries < 2 && !buf; tries++) {
        try {
          buf = await sharp(Buffer.from(svgs[i])).resize(W, H, { fit: "cover" }).png().toBuffer();
        } catch (e) {
          if (tries === 1) throw e;
          await new Promise((r) => setTimeout(r, 300));
        }
      }
      await writeFile(path.join(outDir, `f${String(startIdx + i).padStart(5, "0")}.png`), buf!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(POOL, svgs.length) }, worker));
}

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

/** per-prompt ambient soundtrack — rain hisses, sea breathes, fire crackles */
function sceneAudioFilter(kind: MotionKind, seconds: number): string {
  const dur = Math.max(6, Math.ceil(seconds));
  const fadeOut = Math.max(0, dur - 2.5).toFixed(1);
  const wrap = (chain: string) =>
    `${chain},afade=t=in:st=0:d=2,afade=t=out:st=${fadeOut}:d=2.5,volume=0.85[out]`;
  if (kind === "rain")
    return wrap(`anoisesrc=color=pink:amplitude=0.5:duration=${dur}:sample_rate=44100,lowpass=f=1050,highpass=f=180,tremolo=f=0.25:d=0.35`);
  if (kind === "sea" || kind === "waterfall" || kind === "boat" || kind === "fish")
    return wrap(`anoisesrc=color=brown:amplitude=0.6:duration=${dur}:sample_rate=44100,lowpass=f=720,tremolo=f=0.14:d=0.55`);
  if (kind === "fire")
    return wrap(`anoisesrc=color=white:amplitude=0.4:duration=${dur}:sample_rate=44100,lowpass=f=900,highpass=f=140,tremolo=f=2.4:d=0.75`);
  if (kind === "kite" || kind === "balloon" || kind === "dragon" || kind === "plane" || kind === "bird" || kind === "butterfly")
    return wrap(`anoisesrc=color=brown:amplitude=0.5:duration=${dur}:sample_rate=44100,lowpass=f=520,tremolo=f=0.3:d=0.5`);
  if (kind === "rocket" || kind === "moon" || kind === "aurora")
    return wrap(`sine=frequency=55:sample_rate=44100:duration=${dur}[a];sine=frequency=82.41:sample_rate=44100:duration=${dur}[b];[a][b]amix=inputs=2:duration=longest:normalize=0,tremolo=f=0.12:d=0.45,lowpass=f=400`);
  // default cinematic drone (city/car/train/dancer/…)
  return wrap(`sine=frequency=110:sample_rate=44100:duration=${dur}[a];sine=frequency=164.8:sample_rate=44100:duration=${dur}[b];sine=frequency=220.5:sample_rate=44100:duration=${dur}[c];[a]volume=0.8[x];[b]volume=0.55[y];[c]volume=0.4[z];[x][y][z]amix=inputs=3:duration=longest:normalize=0,tremolo=f=0.16:d=0.5,lowpass=f=850`);
}

export interface MotionVideoOpts {
  prompt: string;
  aspect: string;
  totalSeconds: number;
  outPath: string;
  withAudio?: boolean;
  seedExtra?: number;
  onProgress?: (note: string, done?: number, total?: number) => void;
}

const MOTION_CANVAS: Record<string, { w: number; h: number }> = {
  "16:9": { w: 1280, h: 720 },
  "9:16": { w: 720, h: 1280 },
  "1:1": { w: 1024, h: 1024 },
  "4:3": { w: 1024, h: 768 },
  "21:9": { w: 1280, h: 548 },
};

const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Build the whole animated film — ALWAYS succeeds for any parseable prompt
 * (falls back to an animated landscape). Throws only on ffmpeg/disk failure,
 * in which case the caller's keyframe engine takes over.
 */
export async function buildMotionVideo(opts: MotionVideoOpts): Promise<void> {
  const { w: W, h: H } = MOTION_CANVAS[opts.aspect] ?? MOTION_CANVAS["16:9"];
  const totalSec = Math.max(4, Math.min(180, opts.totalSeconds));
  const fps = totalSec <= 10 ? 24 : 20;
  const shots = totalSec <= 5 ? 2 : totalSec <= 12 ? 3 : Math.max(3, Math.min(5, Math.round(totalSec / 7)));
  // lengthen each shot so the crossfade overlaps eat back up to the exact
  // requested duration (a 5s request → a 5s film, a 120s request → ~120s)
  const XF = 0.55;
  const shotLen = (totalSec + (shots - 1) * XF) / shots;
  const shotSec = shotLen;
  const l = planMotionScene(opts.prompt, opts.seedExtra ?? 0, W, H);

  const tmpDir = opts.outPath.replace(/\.mp4$/, "-motion");
  const shotClips: string[] = [];
  try {
    await mkdir(tmpDir, { recursive: true });
    let globalFrame = 0;
    const totalFrames = Math.round(totalSec * fps);

    for (let s = 0; s < shots; s++) {
      const camPlan = shotCams(s, shots, l);
      const frames = Math.round(shotSec * fps);
      opts.onProgress?.(`رندر صحنه ${s + 1} از ${shots} (${frames} فریم متحرک)…`, globalFrame, totalFrames);

      // v3 handheld camera: a subtle shake keeps every frame ALIVE — even a
      // calm scene breathes like real footage. Strong rumble for rockets/
      // fire/trains; gentle drift elsewhere; scaled by prompt intensity.
      const shakeAmp =
        l.kind === "rocket" || l.kind === "fire" ? 0.007
        : l.kind === "train" || l.kind === "car" || l.kind === "moto" ? 0.004
        : 0.0022;

      // CHUNKED render — generating + rasterizing every frame of the shot
      // in one giant array ballooned memory (long videos OOM-crashed sharp,
      // killing the motion engine and pushing jobs to the photographic
      // ai-cinema engine — the «عکسیه» regression). 48 frames per wave
      // caps memory no matter how long the film is.
      const CHUNK = 48;
      for (let start = 0; start < frames; start += CHUNK) {
        const batch: string[] = [];
        for (let i = start; i < Math.min(frames, start + CHUNK); i++) {
          const local = i / frames;
          const tGlobal = globalFrame / totalFrames;
          const jx = Math.sin(TAU * (tGlobal * 7.3) + 0.7) * shakeAmp;
          const jy = Math.sin(TAU * (tGlobal * 5.1) + 1.9) * shakeAmp * 0.7;
          const cam = {
            z: camPlan.from.z + (camPlan.to.z - camPlan.from.z) * local,
            cx: camPlan.from.cx + (camPlan.to.cx - camPlan.from.cx) * local + jx,
            cy: camPlan.from.cy + (camPlan.to.cy - camPlan.from.cy) * local + jy,
          };
          batch.push(motionFrameSvg(l, tGlobal, cam));
        }
        await sharpPool(batch, W, H, tmpDir, start);
        opts.onProgress?.(
          `رندر صحنه ${s + 1} از ${shots} (${Math.min(frames, start + CHUNK)}/${frames} فریم)…`,
          globalFrame + Math.min(frames, start + CHUNK),
          totalFrames
        );
      }
      // frames are numbered per-shot starting at 0 (the shot's own ffmpeg
      // encode reads f00000…) — global progress is tracked separately
      globalFrame += frames;

      // encode this shot with the film grade (grade + grain + vignette) —
      // the saturation/contrast lift keeps the vector world from looking flat
      opts.onProgress?.(`ساخت کلیپ صحنه ${s + 1}…`, globalFrame, totalFrames);
      const shotPath = path.join(tmpDir, `shot${s}.mp4`);
      await ffmpeg(
        [
          "-framerate", String(fps),
          "-i", path.join(tmpDir, "f%05d.png"),
          "-vf", `unsharp=5:5:0.5:5:5:0.0,eq=saturation=1.12:contrast=1.06,vignette=PI/4.6,noise=alls=4:allf=t,format=yuv420p`,
          "-frames:v", String(frames),
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
          "-movflags", "+faststart",
          shotPath,
        ],
        180000
      );
      shotClips.push(shotPath);
      // clean rendered frames of this shot to keep disk usage low
      try {
        const files = await readdir(tmpDir);
        for (const f of files)
          if (/^f\d{5}\.png$/.test(f)) await unlink(path.join(tmpDir, f)).catch(() => undefined);
      } catch { /* best effort */ }
    }

    // crossfade shots into the finished film
    opts.onProgress?.("متصل کردن صحنه‌ها…", totalFrames, totalFrames);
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
      const filter = chains.join(";") + `;[vx]fade=t=in:st=0:d=0.5,fade=t=out:st=${(total - 0.7).toFixed(2)}:d=0.7,format=yuv420p[vout]`;
      await ffmpeg(
        [...inputs, "-filter_complex", filter, "-map", "[vout]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-r", "30", "-movflags", "+faststart", opts.outPath],
        300000
      );
    }

    // per-prompt soundtrack
    if (opts.withAudio !== false) {
      opts.onProgress?.("ساختن موسیقی متن صحنه…", totalFrames, totalFrames);
      const audioPath = opts.outPath.replace(/\.mp4$/, "-amb.m4a");
      const tmpScored = opts.outPath.replace(/\.mp4$/, "-scored.mp4");
      try {
        await ffmpeg(["-filter_complex", sceneAudioFilter(l.kind, totalSec), "-map", "[out]", "-c:a", "aac", "-b:a", "160k", audioPath], 60000);
        await ffmpeg(
          ["-i", opts.outPath, "-i", audioPath, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", tmpScored],
          120000
        );
        await unlink(opts.outPath).catch(() => undefined);
        await sharpRename(tmpScored, opts.outPath);
      } catch {
        // soundtrack is a bonus — silent film still ships
      } finally {
        await unlink(audioPath).catch(() => undefined);
        await unlink(tmpScored).catch(() => undefined);
      }
    }
  } finally {
    for (const c of shotClips) await unlink(c).catch(() => undefined);
    // sweep the whole temp dir (frames + shots) — leave nothing behind
    try {
      const { rm } = await import("fs/promises");
      await rm(tmpDir, { recursive: true, force: true });
    } catch { /* ignore */ }
  }
  await sleepMs(1);
}

/** fs rename without importing rename everywhere */
async function sharpRename(from: string, to: string): Promise<void> {
  const { rename } = await import("fs/promises");
  await rename(from, to);
}

/**
 * One still artwork with the animated scene frozen at `phase` — used by the
 * IMAGE engine so a prompt like «گربه» actually SHOWS a cat, not just a
 * landscape (the Gemini-quality idea, fully local).
 */
export async function renderMotionStill(prompt: string, size: string, seedExtra = 0, phase = 0.35): Promise<Buffer> {
  const m = /^(\d{2,5})\s*[xX×]\s*(\d{2,5})$/.exec((size ?? "").trim());
  const W = m ? Math.max(64, Math.min(2048, parseInt(m[1], 10))) : 1024;
  const H = m ? Math.max(64, Math.min(2048, parseInt(m[2], 10))) : 1024;
  const l = planMotionScene(prompt, seedExtra, W, H);
  const cam: Cam = { z: 1.06, cx: 0.5, cy: 0.5 };
  const svg = motionFrameSvg(l, phase, cam);
  return sharp(Buffer.from(svg)).resize(W, H, { fit: "cover" }).png().toBuffer();
}




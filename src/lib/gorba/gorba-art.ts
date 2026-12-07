import sharp from "sharp";

/**
 * GORBA ART — deterministic offline art engine (zero keys, zero network).
 *
 * REBUILT module (originally local-art.ts — renamed so git always tracks it;
 * the old `local-*` name matched a .gitignore pattern and the file vanished
 * on sandbox recycles, which 500ed every image/video/chat route).
 *
 * Consumers (contracts this file must satisfy):
 *  - motion-scenes.ts: PALETTES[key], ArtPalette { far, mid, near, luminary, accents }
 *  - video-fallback.ts: renderLocalArt({prompt,size,style,variant,caption}) → PNG Buffer,
 *                       paletteKeyOf(prompt) → palette key ("" = no preference)
 *  - image/video engines: enhancePromptFa(prompt) → faithful English prompt
 *  - image edit path: artisticTransformImage(srcPath, outPath)
 */

export interface ArtPalette {
  /** sky / background top color */
  far: string;
  /** mid-ground wash */
  mid: string;
  /** foreground / near ground */
  near: string;
  /** sun / moon / glowing light color */
  luminary: string;
  /** small vivid accents (windows, flowers, boats, lights) */
  accents: string[];
}

const P = (far: string, mid: string, near: string, luminary: string, accents: string[]): ArtPalette => ({
  far,
  mid,
  near,
  luminary,
  accents,
});

/** The 14 GORBA worlds — every prompt maps to one of these palettes. */
export const PALETTES: Record<string, ArtPalette> = {
  sea: P("#7fd4ff", "#2fa8d8", "#0d5f8f", "#fff3c4", ["#ffffff", "#ffd66b", "#ff7b54"]),
  sunset: P("#ffb46b", "#ff7e5f", "#8f3d63", "#ffedb0", ["#ffe08a", "#ff9770", "#4a2c5e"]),
  night: P("#101a3a", "#182a55", "#0b1330", "#dfe8ff", ["#7fd4ff", "#c9b6ff", "#5a3f8f"]),
  aurora: P("#071b2e", "#0e3a4d", "#092433", "#7dffc4", ["#7dffc4", "#5ac8ff", "#c17dff"]),
  city: P("#3c4a6b", "#2b3654", "#1a2138", "#ffd98a", ["#ffd98a", "#7fd4ff", "#ff8fa3"]),
  forest: P("#a8d8a0", "#3f9d5a", "#1f6b3d", "#fdf3b8", ["#ffe08a", "#ff9770", "#2e8b57"]),
  abstract: P("#8b5cf6", "#5ac8ff", "#1f2a44", "#ffe08a", ["#ff7b54", "#7dffc4", "#ffd66b"]),
  mountain: P("#bcd8ef", "#6f8fb5", "#3d5573", "#fff3c4", ["#ffffff", "#cfd8ec", "#8fb8e0"]),
  desert: P("#ffd9a0", "#e8a75c", "#a86b3d", "#fff3c4", ["#ffe08a", "#ff9770", "#c17dff"]),
  space: P("#0a0a1e", "#141433", "#050510", "#e8e8ff", ["#7dffc4", "#5ac8ff", "#c17dff", "#ffd66b"]),
  snow: P("#dceefb", "#aac8e0", "#7fa3c0", "#ffffff", ["#cfd8ec", "#8fb8e0", "#5a7fa0"]),
  rain: P("#5f7186", "#43536b", "#2b3850", "#cfe0ef", ["#7fd4ff", "#a0c4e0", "#6b8fb5"]),
  underwater: P("#0a5f7f", "#087fa0", "#04506b", "#a0f0ff", ["#7fd4ff", "#ffd66b", "#ff8fa3"]),
  garden: P("#c8e8b0", "#7fd48f", "#4a9d5f", "#fff3c4", ["#ff9770", "#ffd66b", "#c17dff"]),
};

/* ────────────────────────── palette routing ────────────────────────── */

const PAL_KEYWORDS: Record<string, string[]> = {
  night: ["شب", "ماه", "ستاره", "قمر", "تاریک", "night", "moon", "star", "dark", "lunar"],
  sunset: ["غروب", "عصر", "سوخت", "نارنجی", "sunset", "dusk", "evening", "orange", "golden hour"],
  sea: ["دریا", "ساحل", "موج", "اقیانوس", "قایق", "کشتی", "sea", "ocean", "beach", "wave", "boat", "ship"],
  forest: ["جنگل", "درخت", "سبزه", "طبیعت", "forest", "tree", "jungle", "nature", "woods"],
  city: ["شهر", "خیابان", "شهری", "مرکز", "آسمان‌خراش", "neon", "نئون", "city", "street", "urban", "skyscraper", "town"],
  mountain: ["کوه", "قله", "تپه", "mountain", "peak", "hill", "alps"],
  desert: ["کویر", "بیابان", "شن", "صحرا", "desert", "sand", "dune", "sahara"],
  space: ["فضا", "کهکشان", "سیاره", "rocket", "راککت", "موشک", "فضانورد", "space", "galaxy", "planet", "astronaut", "cosmos", "nebula"],
  snow: ["برف", "زمستان", "یخ", "snow", "winter", "ice", "frozen"],
  rain: ["باران", "بارونی", "نم‌نم", "طوفان", "rain", "storm", "drizzle", "rainy"],
  underwater: ["زیر آب", "زیرآب", "ماهی", "غواص", "underwater", "fish", "diver", "reef", "coral"],
  garden: ["گل", "باغ", "بوستان", "flower", "garden", "bloom", "rose"],
  aurora: ["شفق", "aurora", "northern lights", "borealis"],
  abstract: ["انتزاعی", "گرادیان", "هندسی", "abstract", "gradient", "geometric", "pattern"],
};

/** Pick a palette key from the prompt's keywords ("" = no preference). */
export function paletteKeyOf(prompt: string): string {
  const norm = (prompt || "").toLowerCase().replace(/\u200c/g, " ");
  for (const [key, words] of Object.entries(PAL_KEYWORDS)) {
    if (words.some((w) => norm.includes(w.toLowerCase()))) return key;
  }
  return "";
}

/** compatible palette rotation — used by the cinematic engine so multiple
 *  keyframes of one prompt never collapse into the same picture */
export const COMPAT_PALETTES: Record<string, string[]> = {
  sea: ["sea", "sunset", "aurora", "abstract"],
  sunset: ["sunset", "desert", "sea", "abstract"],
  night: ["night", "space", "city", "aurora"],
  aurora: ["aurora", "night", "space", "abstract"],
  city: ["city", "night", "sunset", "abstract"],
  forest: ["forest", "garden", "mountain", "abstract"],
  mountain: ["mountain", "snow", "forest", "sunset"],
  desert: ["desert", "sunset", "abstract", "mountain"],
  space: ["space", "night", "aurora", "abstract"],
  snow: ["snow", "mountain", "night", "abstract"],
  rain: ["rain", "city", "night", "forest"],
  underwater: ["underwater", "sea", "aurora", "abstract"],
  garden: ["garden", "forest", "sunset", "abstract"],
  abstract: ["abstract", "aurora", "space", "sunset"],
};

/* ────────────────────────── SVG composition ────────────────────────── */

function hash32(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hasAny(norm: string, words: string[]): boolean {
  return words.some((w) => norm.includes(w.toLowerCase()));
}

/**
 * Deterministic local artwork — layered SVG rendered to PNG via sharp.
 * Palette + elements are chosen from the prompt keywords; `variant` rotates
 * composition so two keyframes of one prompt never look identical.
 */
export async function renderLocalArt(opts: {
  prompt: string;
  size?: string;
  style?: string;
  variant?: number;
  caption?: boolean;
}): Promise<Buffer> {
  const [wStr, hStr] = (opts.size ?? "1024x1024").split("x");
  const W = Math.max(256, Math.min(2048, parseInt(wStr, 10) || 1024));
  const H = Math.max(256, Math.min(2048, parseInt(hStr, 10) || 1024));
  const norm = (opts.prompt || "").toLowerCase().replace(/\u200c/g, " ");
  const variant = Math.max(0, opts.variant ?? 0);
  const seed = hash32(norm + "|" + variant);
  const rand = rng(seed);
  const pal = PALETTES[paletteKeyOf(opts.prompt)] ?? PALETTES[["abstract", "sunset", "aurora", "night", "forest", "sea"][variant % 6]];

  const layers: string[] = [];
  // sky
  layers.push(`<rect width="${W}" height="${H}" fill="url(#sky)"/>`);
  // luminaries (sun / moon / aurora ribbons / stars)
  const isNight = ["night", "space", "aurora"].includes(paletteKeyOf(opts.prompt) || "?") || pal.luminary === "#dfe8ff";
  const lx = W * (0.25 + rand() * 0.5);
  const ly = H * (0.14 + rand() * 0.2);
  if (pal.far === "#071b2e" || paletteKeyOf(opts.prompt) === "aurora") {
    for (let i = 0; i < 3; i++) {
      const y0 = H * (0.1 + i * 0.08);
      layers.push(
        `<path d="M0 ${y0.toFixed(0)} Q ${(W * 0.3).toFixed(0)} ${(y0 - H * 0.09).toFixed(0)} ${(W * 0.55).toFixed(0)} ${y0.toFixed(0)} T ${W} ${(y0 + H * 0.05).toFixed(0)}" stroke="${pal.accents[i % pal.accents.length]}" stroke-width="${(H * 0.035).toFixed(0)}" fill="none" opacity="${(0.5 - i * 0.13).toFixed(2)}" filter="url(#blur)"/>`
      );
    }
  }
  layers.push(
    `<circle cx="${lx.toFixed(0)}" cy="${ly.toFixed(0)}" r="${(H * (isNight ? 0.055 : 0.08)).toFixed(0)}" fill="${pal.luminary}" opacity="0.95"/>`,
    `<circle cx="${lx.toFixed(0)}" cy="${ly.toFixed(0)}" r="${(H * 0.2).toFixed(0)}" fill="url(#glow)"/>`
  );
  // stars for dark worlds
  if (isNight) {
    for (let i = 0; i < 90; i++) {
      const x = rand() * W;
      const y = rand() * H * 0.55;
      const r = 0.8 + rand() * 1.9;
      layers.push(`<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${r.toFixed(1)}" fill="#ffffff" opacity="${(0.35 + rand() * 0.55).toFixed(2)}"/>`);
    }
  }
  // clouds
  for (let i = 0; i < 3; i++) {
    const cx = rand() * W;
    const cy = H * (0.12 + rand() * 0.22);
    const cw = W * (0.14 + rand() * 0.16);
    layers.push(
      `<ellipse cx="${cx.toFixed(0)}" cy="${cy.toFixed(0)}" rx="${cw.toFixed(0)}" ry="${(cw * 0.3).toFixed(0)}" fill="#ffffff" opacity="${(0.1 + rand() * 0.16).toFixed(2)}"/>`
    );
  }
  // ground — horizon composition varies by variant
  const hz = H * (0.58 + rand() * 0.14);
  layers.push(`<rect x="0" y="${hz.toFixed(0)}" width="${W}" height="${(H - hz).toFixed(0)}" fill="url(#ground)"/>`);
  // hills / skyline / waves per palette family
  const pk = paletteKeyOf(opts.prompt) || "abstract";
  if (pk === "city" || norm.includes("شهر") || /city|urban/.test(norm)) {
    const bw = W / (9 + variant);
    for (let i = 0; i < 9 + variant; i++) {
      const bh = H * (0.1 + rand() * 0.24);
      const x = i * bw;
      layers.push(`<rect x="${x.toFixed(0)}" y="${(hz - bh).toFixed(0)}" width="${(bw * 0.82).toFixed(0)}" height="${(bh + 4).toFixed(0)}" fill="${pal.near}"/>`);
      for (let wx = 0; wx < 3; wx++)
        for (let wy = 0; wy < Math.floor(bh / 26); wy++)
          if (rand() > 0.4)
            layers.push(
              `<rect x="${(x + 6 + wx * 18).toFixed(0)}" y="${(hz - bh + 8 + wy * 22).toFixed(0)}" width="6" height="9" fill="${pal.accents[(wx + wy) % pal.accents.length]}" opacity="0.8"/>`
            );
    }
  } else {
    for (let i = 0; i < 3; i++) {
      const y = hz - H * (0.05 + i * 0.045);
      const amp = H * (0.05 - i * 0.012);
      layers.push(
        `<path d="M0 ${(y + amp).toFixed(0)} Q ${(W * 0.25).toFixed(0)} ${(y - amp).toFixed(0)} ${(W * 0.5).toFixed(0)} ${(y + amp * 0.4).toFixed(0)} T ${W} ${(y - amp * 0.2).toFixed(0)} V ${H} H 0 Z" fill="${i === 0 ? pal.mid : pal.near}" opacity="${(0.9 - i * 0.18).toFixed(2)}"/>`
      );
    }
    // water shimmer
    if (pk === "sea" || pk === "underwater") {
      for (let i = 0; i < 12; i++) {
        const y = hz + 8 + rand() * (H - hz - 12);
        const x = rand() * W * 0.8;
        layers.push(`<rect x="${x.toFixed(0)}" y="${y.toFixed(0)}" width="${(W * (0.06 + rand() * 0.1)).toFixed(0)}" height="2.4" rx="1.2" fill="${pal.luminary}" opacity="${(0.45 - rand() * 0.25).toFixed(2)}"/>`);
      }
    }
  }
  // weather
  if (hasAny(norm, PAL_KEYWORDS.rain) || pk === "rain") {
    for (let i = 0; i < 70; i++) {
      const x = rand() * W;
      const y = rand() * H;
      layers.push(`<line x1="${x.toFixed(0)}" y1="${y.toFixed(0)}" x2="${(x - 6).toFixed(0)}" y2="${(y + 18).toFixed(0)}" stroke="${pal.luminary}" stroke-width="1.6" opacity="${(0.2 + rand() * 0.25).toFixed(2)}"/>`);
    }
  }
  if (hasAny(norm, PAL_KEYWORDS.snow)) {
    for (let i = 0; i < 60; i++)
      layers.push(`<circle cx="${(rand() * W).toFixed(0)}" cy="${(rand() * H).toFixed(0)}" r="${(1.2 + rand() * 2.4).toFixed(1)}" fill="#ffffff" opacity="${(0.4 + rand() * 0.4).toFixed(2)}"/>`);
  }
  // flowers for garden worlds
  if (pk === "garden") {
    for (let i = 0; i < 16; i++) {
      const x = rand() * W;
      const y = hz + rand() * (H - hz);
      const c = pal.accents[i % pal.accents.length];
      layers.push(`<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${(3 + rand() * 5).toFixed(1)}" fill="${c}" opacity="0.85"/>`);
    }
  }
  // vignette + optional caption
  layers.push(`<rect width="${W}" height="${H}" fill="url(#vig)"/>`);
  if (opts.caption !== false) {
    const label = (opts.prompt || "GORBA").trim().slice(0, 46);
    layers.push(
      `<rect x="0" y="${(H - 54).toFixed(0)}" width="${W}" height="54" fill="#000000" opacity="0.35"/>`,
      `<text x="${(W - 18).toFixed(0)}" y="${(H - 20).toFixed(0)}" text-anchor="end" font-family="Vazirmatn, sans-serif" font-size="20" fill="#ffffff" opacity="0.85">${label.replace(/[<>&]/g, "")}</text>`
    );
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pal.far}"/><stop offset="1" stop-color="${pal.mid}"/></linearGradient>
<linearGradient id="ground" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pal.near}"/><stop offset="1" stop-color="${pal.far}" stop-opacity="0.9"/></linearGradient>
<radialGradient id="glow"><stop offset="0" stop-color="${pal.luminary}" stop-opacity="0.5"/><stop offset="1" stop-color="${pal.luminary}" stop-opacity="0"/></radialGradient>
<radialGradient id="vig" cx="0.5" cy="0.45" r="0.75"><stop offset="0.6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.38"/></radialGradient>
<filter id="blur"><feGaussianBlur stdDeviation="${(H * 0.02).toFixed(1)}"/></filter>
</defs>
${layers.join("\n")}
</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/* ─────────────────── deterministic prompt enhancement ─────────────────── */

const SUBJECTS: Array<[string[], string]> = [
  [["گربه", "پشمالو", "میو"], "a fluffy cat"],
  [["سگ", "تازی"], "a dog"],
  [["پرنده", "عقاب", "کبوتر"], "a bird"],
  [["ماشین", "خودرو", "بنز", "پراید"], "a car"],
  [["موتور", "موتورسیکلت"], "a motorcycle"],
  [["هواپیما", "جت"], "an airplane"],
  [["موشک", "راککت", "راکت"], "a rocket"],
  [["ربات", "اندروید"], "a robot"],
  [["کشتی", "قایق", "لنج"], "a boat"],
  [["دختر", "پسر", "مرد", "زن", "آدم", "انسان", "جوان"], "a person"],
  [["پسربچه", "دختربچه", "بچه"], "a child"],
  [["گل", "رز", "لاله"], "flowers"],
  [["درخت", "جنگل"], "a tree-filled landscape"],
  [["کوه", "قله"], "a mountain"],
  [["شهر", "خیابان", "آسمان‌خراش"], "a city"],
  [["خانه", "ویلا", "کلبه"], "a house"],
  [["فوتبال", "توپ"], "a football scene"],
  [["اسمورف", "اژدها", "dragons"], "a dragon"],
  [["ماهی", "دلفین", "نهنگ"], "a sea creature"],
  [["شیر", "پلنگ", "گربه‌سان"], "a big cat"],
  [["اسب"], "a horse"],
  [["کوهستان‌دوار", "دوچرخه"], "a cyclist"],
];

const ACTIONS: Array<[string[], string]> = [
  [["راه می‌ر", "می‌دود", "می‌ره", "قدم"], "moving gracefully"],
  [["پرواز", "می‌پره", "پر"], "soaring mid-flight"],
  [["می‌خند", "خنده", "شاد", "بامزه"], "smiling joyfully"],
  [["می‌رقص", "رقص"], "dancing"],
  [["خواب", "استراحت", "لم"], "resting peacefully"],
  [["می‌خور", "غذا", "نوشیدن"], "enjoying a snack"],
  [["مسابقه", "سریع", "تند"], "racing at speed"],
];

const TIMES: Array<[string[], string]> = [
  [["شب", "ماه", "ستاره"], "at night"],
  [["صبح", "سحر", "دماد", "طلوع"], "in the early morning"],
  [["ظهر"], "at midday"],
  [["غروب", "عصر", "اغ"], "at golden-hour sunset"],
  [["باران"], "in light rain"],
  [["برف", "زمستان"], "in falling snow"],
];

const PLACES: Array<[string[], string]> = [
  [["دریا", "ساحل"], "by the seaside"],
  [["جنگل"], "in a lush forest"],
  [["شهر", "خیابان"], "in a city street"],
  [["کوه"], "on a mountain ridge"],
  [["فضا", "ماه", "کهکشان"], "in deep space"],
  [["کویر"], "in a desert"],
  [["باغ"], "in a blooming garden"],
  [["زیر آب"], "underwater"],
];

const STYLE_TAILS: Record<string, string> = {
  realistic: "ultra realistic photograph, natural light, 8k detail",
  cinematic: "cinematic film still, dramatic lighting, anamorphic, movie color grade",
  anime: "high quality anime illustration, cel shading, vivid colors",
  "3d": "3d render, octane lighting, high detail CGI",
  cartoon: "clean cartoon illustration, bold lines, flat vivid colors",
  painting: "digital painting, rich brush strokes, gallery quality",
  artistic: "fine art composition, expressive, museum quality",
  fantasy: "epic fantasy concept art, magical atmosphere, detailed",
  minimal: "minimalist composition, clean negative space, modern",
  persian: "Persian miniature art style, intricate geometric patterns, traditional motifs",
};

/**
 * Deterministic Persian → English prompt mapper. Used when the LLM enhancer
 * is throttled so the image/video provider NEVER receives a raw Persian
 * sentence (that mismatch is what made outputs feel «ربطی به پرامپت نداره»).
 * Subject + action + place + locked time-of-day + style — one paragraph.
 */
export function enhancePromptFa(prompt: string): string {
  const norm = (prompt || "").toLowerCase().replace(/\u200c/g, " ");
  let subject = "a beautiful scene";
  for (const [words, en] of SUBJECTS) if (words.some((w) => norm.includes(w))) { subject = en; break; }
  let action = "";
  for (const [words, en] of ACTIONS) if (words.some((w) => norm.includes(w))) { action = en; break; }
  let place = "";
  for (const [words, en] of PLACES) if (words.some((w) => norm.includes(w))) { place = en; break; }
  let time = "";
  for (const [words, en] of TIMES) if (words.some((w) => norm.includes(w))) { time = en; break; }
  const styleHint = STYLE_TAILS.cinematic;
  const parts = [`${subject}${action ? " " + action : ""}`, place, time].filter(Boolean).join(", ");
  // one consistent time-of-day only — no mixed day/night scenes
  return `${parts}, cohesive single time of day, ${styleHint}`;
}

/* ─────────────────────── local image transform ─────────────────────── */

/**
 * Local photo transform for the EDIT path — bloom + gentle grade + sharpen.
 * (Kept for API compatibility; the edit flow now retries the real provider
 * instead of shipping fake "edited" images.)
 */
export async function artisticTransformImage(srcPath: string, outPath: string): Promise<void> {
  await sharp(srcPath)
    .modulate({ brightness: 1.04, saturation: 1.12 })
    .sharpen({ sigma: 1.1 })
    .linear(1.03, -6)
    .png()
    .toFile(outPath);
}

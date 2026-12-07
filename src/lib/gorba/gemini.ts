import { ChatAttachment } from "./types";

/**
 * Google Gemini API adapter — used as an alternative provider alongside the
 * built-in GORBA service. The API key lives only on the server (per-user
 * setting) and is never exposed to the frontend.
 */

const BASE = "https://generativelanguage.googleapis.com/v1beta";

export const GEMINI_CHAT_MODELS = [
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash (پیشنهادی)" },
  { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro (قوی‌تر)" },
  { id: "gemini-2.0-flash", label: "Gemini 2.0 Flash (سریع)" },
  { id: "gemini-2.0-flash-lite", label: "Gemini 2.0 Flash Lite (اقتصادی)" },
];

export const GEMINI_IMAGE_MODELS = ["gemini-2.5-flash-image", "gemini-2.0-flash-exp-image-generation"];

const VEO_MODELS = [
  "veo-3.1-fast-generate-preview",
  "veo-3.1-generate-preview",
  "veo-3.0-generate-001",
  "veo-2.0-generate-001",
];

function headers(apiKey: string): Record<string, string> {
  return { "Content-Type": "application/json", "x-goog-api-key": apiKey };
}

function friendlyError(status: number, msg: string): string {
  if (status === 400 && /API key not valid/i.test(msg)) return "کلید Gemini نامعتبر است";
  if (status === 403) return "کلید Gemini دسترسی لازم را ندارد (API را در AI Studio فعال کن)";
  if (status === 429) return "سهمیه/محدودیت نرخ کلید Gemini پر شده؛ کمی بعد تلاش کن";
  if (status === 404) return "این مدل برای کلید شما در دسترس نیست";
  if (status >= 500) return "سرور Gemini موقتاً خطا داد؛ دوباره تلاش کن";
  return `خطای Gemini (${status}): ${msg.slice(0, 160)}`;
}

// ────────────────────────────── CHAT (streaming) ──────────────────────────────

export interface GeminiChatPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
}

export interface GeminiChatContent {
  role: "user" | "model";
  parts: GeminiChatPart[];
}

interface GeminiChatOptions {
  apiKey: string;
  model: string;
  systemPrompt: string;
  contents: GeminiChatContent[];
  temperature?: number;
  maxOutputTokens?: number;
  thinkingBudget?: number;
}

export function buildGeminiContents(
  llmMessages: { role: string; content: string | Array<Record<string, unknown>> }[]
): { system: string; contents: GeminiChatContent[] } {
  let system = "";
  const contents: GeminiChatContent[] = [];

  for (const m of llmMessages) {
    if (m.role === "system") {
      system = typeof m.content === "string" ? m.content : "";
      continue;
    }
    const role = m.role === "assistant" ? "model" : "user";
    if (typeof m.content === "string") {
      contents.push({ role, parts: [{ text: m.content }] });
      continue;
    }
    const parts: GeminiChatPart[] = [];
    for (const p of m.content) {
      const type = (p as { type?: string }).type;
      if (type === "text" && typeof (p as { text?: unknown }).text === "string") {
        parts.push({ text: (p as { text: string }).text });
      } else if (type === "image_url") {
        const url = (p as { image_url?: { url?: string } }).image_url?.url ?? "";
        const match = /^data:([^;]+);base64,(.+)$/.exec(url);
        if (match) {
          parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
        }
      }
    }
    if (parts.length) contents.push({ role, parts });
  }
  return { system, contents };
}

/** Streams text deltas from Gemini streamGenerateContent (alt=sse). */
export async function* geminiChatStream(opts: GeminiChatOptions): AsyncGenerator<string> {
  const body: Record<string, unknown> = {
    contents: opts.contents,
    generationConfig: {
      temperature: opts.temperature ?? 0.8,
      maxOutputTokens: opts.maxOutputTokens ?? 8192,
      ...(opts.thinkingBudget !== undefined ? { thinkingConfig: { thinkingBudget: opts.thinkingBudget } } : {}),
    },
  };
  if (opts.systemPrompt) {
    body.systemInstruction = { parts: [{ text: opts.systemPrompt }] };
  }

  const res = await fetch(
    `${BASE}/models/${encodeURIComponent(opts.model)}:streamGenerateContent?alt=sse`,
    {
      method: "POST",
      headers: headers(opts.apiKey),
      body: JSON.stringify(body),
    }
  );

  if (!res.ok || !res.body) {
    const txt = await res.text().catch(() => "");
    let msg = txt;
    try {
      msg = JSON.parse(txt)?.error?.message ?? txt;
    } catch { /* raw */ }
    throw new Error(friendlyError(res.status, msg));
  }

  const decoder = new TextDecoder();
  let buf = "";
  const reader = res.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const chunks = buf.split("\n");
    buf = chunks.pop() ?? "";
    for (const line of chunks) {
      const t = line.trim();
      if (!t.startsWith("data:")) continue;
      const payload = t.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const json = JSON.parse(payload) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
        };
        const parts = json.candidates?.[0]?.content?.parts as { text?: string }[] | undefined;
        if (parts) {
          for (const p of parts) {
            if (p.text) yield p.text;
          }
        }
      } catch { /* ignore malformed */ }
    }
  }
}

// ────────────────────────────── IMAGE ──────────────────────────────

export interface GeminiImageResult {
  base64List: string[];
  model: string;
}

const ASPECT_MAP: Record<string, string> = {
  "1:1": "1:1",
  "4:3": "4:3",
  "3:4": "3:4",
  "16:9": "16:9",
  "9:16": "9:16",
  "21:9": "16:9",
  "1:2": "9:16",
};

/** Text→image with Nano Banana; retries across model candidates. */
export async function geminiGenerateImage(
  apiKey: string,
  prompt: string,
  aspect: string,
  count: number
): Promise<GeminiImageResult> {
  const aspectRatio = ASPECT_MAP[aspect] ?? "1:1";
  let lastError = "";

  for (const model of GEMINI_IMAGE_MODELS) {
    try {
      const results: string[] = [];
      // Nano Banana generates 1 image per call; loop for count
      for (let i = 0; i < count; i++) {
        const res = await fetch(`${BASE}/models/${model}:generateContent`, {
          method: "POST",
          headers: headers(apiKey),
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: {
              responseModalities: ["TEXT", "IMAGE"],
              imageConfig: { aspectRatio },
            },
          }),
          signal: AbortSignal.timeout(120000),
        });
        if (!res.ok) {
          const txt = await res.text().catch(() => "");
          let msg = txt;
          try { msg = JSON.parse(txt)?.error?.message ?? txt; } catch { /* raw */ }
          // Retry same model without imageConfig if unsupported
          if (res.status === 400 && /imageConfig|aspect/i.test(msg)) {
            const retry = await fetch(`${BASE}/models/${model}:generateContent`, {
              method: "POST",
              headers: headers(apiKey),
              body: JSON.stringify({
                contents: [{ role: "user", parts: [{ text: prompt }] }],
                generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
              }),
              signal: AbortSignal.timeout(120000),
            });
            if (!retry.ok) throw new Error(friendlyError(retry.status, await retry.text().catch(() => "")));
            const data = (await retry.json()) as GeminiImgResponse;
            const img = extractImage(data);
            if (img) results.push(img);
            continue;
          }
          throw new Error(friendlyError(res.status, msg));
        }
        const data = (await res.json()) as GeminiImgResponse;
        const img = extractImage(data);
        if (img) results.push(img);
      }
      if (results.length) return { base64List: results, model };
      lastError = "مدل تصویری پاسخی برگردانبد";
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      // Only try next model on model-availability errors; surface others
      if (!/در دسترس نیست|نامعتبر/i.test(lastError)) {
        if (/خطای Gemini \(4(00|03|29)\)/.test(lastError)) throw e;
      }
    }
  }
  throw new Error(lastError || "تولید تصویر با Gemini ناموفق بود");
}

/** Instruction-based image editing with Nano Banana (Gemini). */
export async function geminiEditImage(
  apiKey: string,
  prompt: string,
  imageDataUrl: string
): Promise<string> {
  const m = /^data:([^;]+);base64,(.+)$/.exec(imageDataUrl);
  let lastError = "";

  for (const model of GEMINI_IMAGE_MODELS) {
    try {
      const res = await fetch(`${BASE}/models/${model}:generateContent`, {
        method: "POST",
        headers: headers(apiKey),
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                { text: prompt },
                ...(m ? [{ inlineData: { mimeType: m[1], data: m[2] } }] : []),
              ],
            },
          ],
          generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
        }),
        signal: AbortSignal.timeout(120000),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        let msg = txt;
        try { msg = JSON.parse(txt)?.error?.message ?? txt; } catch { /* raw */ }
        throw new Error(friendlyError(res.status, msg));
      }
      const data = (await res.json()) as GeminiImgResponse;
      const img = extractImage(data);
      if (img) return img;
      lastError = "مدل ویرایش تصویر پاسخی برگرداند";
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      if (/در دسترس نیست|نامعتبر/i.test(lastError)) continue;
      throw e;
    }
  }
  throw new Error(lastError || "ویرایش تصویر با Gemini ناموفق بود");
}

interface GeminiImgResponse {
  candidates?: {
    content?: {
      parts?: {
        text?: string;
        inlineData?: { mimeType?: string; data?: string };
      }[];
    };
  }[];
  error?: { message?: string };
}

function extractImage(data: GeminiImgResponse): string | null {
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  for (const p of parts) {
    if (p.inlineData?.data) return p.inlineData.data;
  }
  return null;
}

// ────────────────────────────── VIDEO (Veo) ──────────────────────────────

export interface GeminiVideoJobInfo {
  operationName: string;
  model: string;
}

/** Starts a Veo long-running operation; tries model candidates in order. */
export async function geminiStartVideo(
  apiKey: string,
  prompt: string,
  aspect: string,
  durationSec: number,
  imageDataUrl?: string
): Promise<GeminiVideoJobInfo> {
  const aspectRatio = aspect === "9:16" ? "9:16" : aspect === "1:1" ? "9:16" : "16:9";
  const duration = Math.min(8, Math.max(5, Math.round(durationSec)));

  let imageInstance: { bytesBase64Encoded: string; mimeType: string } | undefined;
  if (imageDataUrl) {
    const m = /^data:([^;]+);base64,(.+)$/.exec(imageDataUrl);
    if (m) imageInstance = { mimeType: m[1], bytesBase64Encoded: m[2] };
  }

  let lastError = "";
  for (const model of VEO_MODELS) {
    try {
      const res = await fetch(`${BASE}/models/${model}:predictLongRunning`, {
        method: "POST",
        headers: headers(apiKey),
        body: JSON.stringify({
          instances: [{ prompt, ...(imageInstance ? { image: imageInstance } : {}) }],
          parameters: { aspectRatio, durationSeconds: duration, personGeneration: "allow_all" },
        }),
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        let msg = txt;
        try { msg = JSON.parse(txt)?.error?.message ?? txt; } catch { /* raw */ }
        if (res.status === 404 || /not found|not supported|not available/i.test(msg)) {
          lastError = `مدل ${model} در دسترس نیست`;
          continue; // try next Veo model
        }
        throw new Error(friendlyError(res.status, msg));
      }
      const data = (await res.json()) as { name?: string };
      if (!data.name) throw new Error("Gemini عملیات ویدیو را آغاز کرد اما شناسه برنگرداند");
      return { operationName: data.name, model };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!/در دسترس نیست/i.test(msg)) throw e;
      lastError = msg;
    }
  }
  throw new Error(
    lastError
      ? `${lastError}. ویدیوسازی با Gemini ممکن است به اشتراک پولی نیاز داشته باشد.`
      : "هیچ مدل ویدیوی Gemini در دسترس نبود"
  );
}

export interface GeminiVideoPollResult {
  done: boolean;
  videoBase64?: string;
  error?: string;
}

/** Polls a Veo operation; when done, downloads the mp4 as base64. */
export async function geminiPollVideo(apiKey: string, operationName: string): Promise<GeminiVideoPollResult> {
  const res = await fetch(`${BASE}/${operationName}`, {
    headers: headers(apiKey),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    return { done: false, error: `poll ${res.status}` };
  }
  const data = (await res.json()) as {
    done?: boolean;
    error?: { message?: string };
    response?: {
      generateVideoResponse?: {
        generatedSamples?: { video?: { uri?: string; bytesBase64Encoded?: string } }[];
      };
      generatedVideos?: { video?: { uri?: string; bytesBase64Encoded?: string } }[];
      videos?: { video?: { uri?: string; bytesBase64Encoded?: string } }[];
    };
  };

  if (data.error?.message) return { done: true, error: friendlyError(400, data.error.message) };
  if (!data.done) return { done: false };

  const samples =
    data.response?.generateVideoResponse?.generatedSamples ??
    data.response?.generatedVideos ??
    data.response?.videos ??
    [];

  const sample = samples[0]?.video;
  if (sample?.bytesBase64Encoded) {
    return { done: true, videoBase64: sample.bytesBase64Encoded };
  }
  if (sample?.uri) {
    // Download the mp4 — the URI requires the API key
    const sep = sample.uri.includes("?") ? "&" : "?";
    const dl = await fetch(`${sample.uri}${sep}key=${encodeURIComponent(apiKey)}`, {
      signal: AbortSignal.timeout(120000),
    });
    if (!dl.ok) return { done: true, error: `دانلود ویدیو ناموفق بود (${dl.status})` };
    const buf = Buffer.from(await dl.arrayBuffer());
    return { done: true, videoBase64: buf.toString("base64") };
  }
  return { done: true, error: "خروجی ویدیو یافت نشد (ممکن است فیلتر محتوا فعال شده باشد)" };
}

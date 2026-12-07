import { writeFile } from "fs/promises";

/**
 * PixVerse text-to-video client (BYOK — the user's own API key from
 * platform.pixverse.ai, the engine the user explicitly asked for:
 * «برای ساخت ویدیو از این هوش مصنوعی لینک بگیر https://pixverse.ai/en»).
 *
 * Defensive by design: ANY unexpected shape / network problem throws, and the
 * video engine's existing chain (built-in provider → cinematic engine) takes
 * over — this path can NEVER break a video job.
 *
 * Spec (docs.platform.pixverse.ai):
 *   POST {BASE}/openapi/v2/video/text/generate
 *   headers: API-KEY, Ai-trace-id, Content-Type
 *   body: { model, prompt, duration, quality, aspect_ratio }
 *   → { ErrCode, ErrMsg, Resp: { video_id, credits } }
 *   poll: GET {BASE}/openapi/v2/video/result/{video_id}
 *   Resp.status: 1 = success, 5 = generating, 7/9 = moderation / failed
 */

const BASE = "https://app-api.pixverse.ai";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface PixResp {
  ErrCode?: number;
  ErrMsg?: string;
  Resp?: {
    video_id?: number | string;
    status?: number;
    url?: string;
    video_url?: string;
    cover_url?: string;
    credits?: number;
    [k: string]: unknown;
  };
}

async function pixFetch(path: string, apiKey: string, init?: RequestInit): Promise<PixResp> {
  const res = await fetch(BASE + path, {
    ...init,
    headers: {
      "API-KEY": apiKey,
      "Ai-trace-id": `gorba-${Date.now()}-${Math.floor(Math.random() * 1e9)}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`pixverse http ${res.status}`);
  return (await res.json()) as PixResp;
}

/** One true-AI clip via PixVerse. Writes the finished mp4 to outPath. */
export async function pixverseTextToVideo(opts: {
  apiKey: string;
  prompt: string;
  seconds: number; // 5 or 10 typical
  aspect: string; // "16:9" | "9:16" | "1:1"
  quality?: "360p" | "540p" | "720p" | "1080p";
  outPath: string;
  onNote?: (note: string) => void;
}): Promise<void> {
  const { apiKey, prompt, outPath } = opts;
  const aspect = ["16:9", "9:16", "1:1", "4:3"].includes(opts.aspect) ? opts.aspect : "16:9";
  const quality = opts.quality ?? "540p";

  // body variants — the exact enum drifts between API versions, so try a few
  const bodies: Record<string, unknown>[] = [
    { model: "v6-max", duration: opts.seconds <= 5 ? 5 : 10, quality },
    { model: "v6-max", duration: Math.max(1, Math.round(opts.seconds / 5)), quality },
    { model: "v4.5", duration: 5, quality: "540p" },
    { model: "v4.5", duration: 1, quality: "360p" },
  ];

  let videoId: number | string | null = null;
  let lastErr = "no attempt";
  for (const body of bodies) {
    try {
      opts.onNote?.("اتصال به موتور PixVerse…");
      const r = await pixFetch("/openapi/v2/video/text/generate", apiKey, {
        method: "POST",
        body: JSON.stringify({ ...body, prompt: prompt.slice(0, 1500), aspect_ratio: aspect }),
      });
      if (r?.ErrCode === 0 && r.Resp?.video_id != null) {
        videoId = r.Resp.video_id;
        break;
      }
      lastErr = `pixverse ErrCode ${r?.ErrCode}: ${r?.ErrMsg ?? "?"}`;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
  }
  if (videoId == null) throw new Error(`pixverse create failed — ${lastErr}`);

  // poll — up to 8 minutes, then hand the job back to the chain
  const deadline = Date.now() + 8 * 60_000;
  const pollPaths = [
    `/openapi/v2/video/result/${videoId}`,
    `/openapi/v2/video/${videoId}`,
  ];
  while (Date.now() < deadline) {
    await sleep(6_000);
    for (const p of pollPaths) {
      let r: PixResp | null = null;
      try {
        r = await pixFetch(p, apiKey);
      } catch {
        continue;
      }
      const resp = r?.Resp;
      const url = resp?.url ?? resp?.video_url;
      if (url) {
        opts.onNote?.("دانلود ویدیوی ساخته‌شده…");
        const dl = await fetch(url, { signal: AbortSignal.timeout(120_000) });
        if (!dl.ok) throw new Error(`pixverse download http ${dl.status}`);
        const buf = Buffer.from(await dl.arrayBuffer());
        if (buf.length < 2048) throw new Error("pixverse download too small");
        await writeFile(outPath, buf);
        return;
      }
      const st = resp?.status;
      if (st === 7 || st === 9) throw new Error(`pixverse task failed (status ${st})`);
      // status 1/5 or unknown → keep polling
    }
  }
  throw new Error("pixverse poll timeout");
}

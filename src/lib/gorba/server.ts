import ZAI from "z-ai-web-dev-sdk";
import { formatJalali } from "./localize";

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null;
let zaiCreatedAt = 0;
const ZAI_TTL_MS = 5 * 60 * 1000; // re-create periodically: upstream credentials may rotate

export async function getZAI() {
  const now = Date.now();
  if (!zaiInstance || now - zaiCreatedAt > ZAI_TTL_MS) {
    zaiInstance = await ZAI.create();
    zaiCreatedAt = now;
  }
  return zaiInstance;
}

/** Drop the cached client so the next call re-reads credentials. */
export function resetZAI() {
  zaiInstance = null;
  zaiCreatedAt = 0;
}

/**
 * Runs an SDK call; on auth/credential errors the cached client is discarded
 * and the call is retried once with a fresh instance.
 */
export async function withZAI<T>(fn: (zai: Awaited<ReturnType<typeof getZAI>>) => Promise<T>): Promise<T> {
  try {
    const zai = await getZAI();
    return await fn(zai);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/401|X-Token|unauthorized|credential/i.test(msg)) {
      resetZAI();
      const zai = await getZAI();
      return await fn(zai);
    }
    throw err;
  }
}

export function todayFa(): string {
  const now = new Date();
  return formatJalali(now, { persianDigits: false, withWeekday: true, long: true });
}

export function todayEn(): string {
  return new Date().toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export interface SSEWriter {
  send: (obj: unknown) => void;
  stream: ReadableStream<Uint8Array>;
  close: () => void;
}

export function createSSE(): {
  writer: SSEWriter;
  controller: ReadableStreamDefaultController<Uint8Array>;
  encoder: TextEncoder;
} {
  const encoder = new TextEncoder();
  let controllerRef: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
    },
  });
  const writer: SSEWriter = {
    send(obj: unknown) {
      try {
        controllerRef.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      } catch {
        /* stream closed */
      }
    },
    stream,
    close() {
      try {
        controllerRef.close();
      } catch {
        /* already closed */
      }
    },
  };
  return { writer, controller: controllerRef!, encoder };
}

export interface UpstreamDelta {
  text?: string;
}

/** Parses an upstream SSE ReadableStream and yields delta text pieces. */
export async function* iterateUpstreamSSE(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<string, void, unknown> {
  const decoder = new TextDecoder();
  let buf = "";
  const reader = body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const parts = buf.split(/\n\n/);
    buf = parts.pop() ?? "";
    for (const part of parts) {
      for (const line of part.split("\n")) {
        const t = line.trim();
        if (!t.startsWith("data:")) continue;
        const payload = t.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const json = JSON.parse(payload);
          const delta: string | undefined =
            json?.choices?.[0]?.delta?.content ?? json?.choices?.[0]?.message?.content;
          if (delta && typeof delta === "string" && delta.length > 0) yield delta;
        } catch {
          /* ignore malformed chunk */
        }
      }
    }
  }
}

export function jsonError(message: string, status = 500) {
  return Response.json({ error: message }, { status });
}

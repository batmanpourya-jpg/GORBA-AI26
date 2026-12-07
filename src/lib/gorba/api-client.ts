"use client";

import {
  ChatAttachment,
  ChatMessageDTO,
  ConversationDTO,
  MemoryItemDTO,
  ProjectDTO,
  UserServices,
  UserInfo,
} from "./types";

/* ────────────────────────────────────────────────────────────────
   Session token store — browsers block SameSite cookies inside
   cross-site iframes (the preview runs in one), so every request
   also carries the session token in a header. localStorage keeps
   it for a full year → «همش باید حساب بسازیم» is dead for good.
   ──────────────────────────────────────────────────────────────── */

const SESSION_TOKEN_KEY = "gorba_session_token";

function readToken(): string | null {
  try {
    return localStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null; // privacy mode — cookie still covers us
  }
}

function storeToken(token?: string | null): void {
  try {
    if (token) localStorage.setItem(SESSION_TOKEN_KEY, token);
    else localStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    /* storage unavailable — cookie still covers us */
  }
}

/** session header for same-origin API calls */
function sessionHeader(): Record<string, string> {
  const t = readToken();
  return t ? { "x-gorba-session": t } : {};
}

function rememberTokenFromResponse(res: Response): void {
  try {
    const t = res.headers.get("x-gorba-session");
    if (t) storeToken(t);
  } catch {
    /* noop */
  }
}

/* ────────────────────────────────────────────────────────────────
   Network resilience layer — designed for unstable / filtered
   Iranian internet: timeouts, retries with backoff, SSE watchdogs
   and a global connection-quality signal for the UI.
   ──────────────────────────────────────────────────────────────── */

export type NetState = "online" | "weak" | "offline";

let netState: NetState =
  typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "online";
const netListeners = new Set<(s: NetState) => void>();

let failStreak = 0;
let offlineBound = false;

/* upstream-busy tracking: a 429 means the SERVER IS REACHABLE but its
 * provider is saturated — that is NOT a connectivity problem and must
 * never make the UI claim "اتصال ضعیف/قطع". The topbar shows an honest
 * "سرویس شلوغ" chip from this instead. */
let lastUpstreamBusyAt = 0;

function noteUpstreamBusy() {
  lastUpstreamBusyAt = Date.now();
}

/** true when the built-in provider returned 429 in the last 2 minutes */
export function getUpstreamBusy(): boolean {
  return Date.now() - lastUpstreamBusyAt < 120_000;
}

function setNetState(s: NetState) {
  if (netState === s) return;
  netState = s;
  netListeners.forEach((cb) => {
    try { cb(s); } catch { /* noop */ }
  });
}

function bindGlobalNet() {
  if (offlineBound || typeof window === "undefined") return;
  offlineBound = true;
  window.addEventListener("online", () => {
    failStreak = 0;
    setNetState(navigator.onLine ? "online" : "offline");
  });
  window.addEventListener("offline", () => setNetState("offline"));
  startHealthMonitor();
}

export function onNetState(cb: (s: NetState) => void): () => void {
  bindGlobalNet();
  netListeners.add(cb);
  return () => netListeners.delete(cb);
}

export function getNetState(): NetState {
  bindGlobalNet();
  return typeof navigator !== "undefined" && !navigator.onLine ? "offline" : netState;
}

function noteSuccess() {
  failStreak = 0;
  if (getNetState() !== "offline") setNetState("online");
}

function noteFailure() {
  failStreak += 1;
  if (getNetState() === "offline") return;
  if (failStreak >= 2) setNetState("weak");
}

/* ── self-healing health monitor ──
 * While the state is weak/offline, quietly ping /api/health every 15s.
 * The moment one ping succeeds, the UI flips back to "متصل" on its own —
 * the user never has to refresh or guess whether it recovered. */
let monitorStarted = false;
function startHealthMonitor() {
  if (monitorStarted || typeof window === "undefined") return;
  monitorStarted = true;
  setInterval(() => {
    if (netState === "online") return;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 6000);
    fetch("/api/health", { signal: ctl.signal, cache: "no-store" })
      .then((r) => {
        clearTimeout(timer);
        if (r.ok) {
          failStreak = 0;
          setNetState("online"); // trust the successful request over navigator.onLine
        }
      })
      .catch(() => clearTimeout(timer));
  }, 15_000);
}

/* ── typed SSE errors ── */

export class SSEConnectionError extends Error {
  phase = "connect" as const;
  constructor(msg = "اتصال به سرور برقرار نشد") {
    super(msg);
    this.name = "SSEConnectionError";
  }
}

export class SSEStallError extends Error {
  phase = "stall" as const;
  constructor(msg = "ارتباط در میانه پاسخ قطع شد") {
    super(msg);
    this.name = "SSEStallError";
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

interface FetchOpts extends RequestInit {
  timeoutMs?: number;
  retries?: number;
  /** body factory so retried POSTs get a fresh body stream */
  bodyFactory?: () => string | FormData | undefined;
  /** mark non-idempotent calls; retried at most once, only on network errors */
  cautious?: boolean;
}

/** fetch with timeout + exponential-backoff retries + connection-quality tracking */
export async function fetchRetry(url: string, opts: FetchOpts = {}): Promise<Response> {
  const {
    timeoutMs = 30_000,
    retries = 3,
    bodyFactory,
    cautious,
    ...init
  } = opts;

  const method = (init.method ?? "GET").toUpperCase();
  const isGet = method === "GET" || method === "HEAD";
  const maxAttempts = cautious ? 2 : retries;

  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // caller aborted → bail immediately
    if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");

    const controller = new AbortController();
    const onAbort = () => controller.abort();
    if (init.signal) {
      if (init.signal.aborted) throw new DOMException("Aborted", "AbortError");
      init.signal.addEventListener("abort", onAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const body =
        method !== "GET" && bodyFactory
          ? bodyFactory()
          : init.body;

      // attach the session token (iframe-safe) unless the caller set its own
      const hdrs: Record<string, string> = {
        ...(init.headers as Record<string, string> | undefined),
        ...sessionHeader(),
      };

      const res = await fetch(url, {
        ...init,
        method,
        body,
        headers: hdrs,
        signal: controller.signal,
      });

      clearTimeout(timer);
      init.signal?.removeEventListener("abort", onAbort);
      rememberTokenFromResponse(res);

      if (RETRYABLE_STATUS.has(res.status) && attempt < maxAttempts) {
        // 429 = server reachable but its provider is busy → honest tracking,
        // NOT a net degradation; other retryables really do hint at bad net
        if (res.status === 429) noteUpstreamBusy();
        else noteFailure();
        await sleep(700 * attempt * attempt);
        continue;
      }

      if (res.status === 429) noteUpstreamBusy();
      noteSuccess();
      return res;
    } catch (e) {
      clearTimeout(timer);
      init.signal?.removeEventListener("abort", onAbort);
      lastErr = e;

      const isTimeout = e instanceof DOMException && e.name === "AbortError" && !init.signal?.aborted;
      const isNetwork = e instanceof TypeError;
      const callerAborted = init.signal?.aborted;

      if (callerAborted) throw e;

      if ((isTimeout || isNetwork) && attempt < maxAttempts) {
        noteFailure();
        await sleep(700 * attempt * attempt);
        continue;
      }
      if (isTimeout) {
        noteFailure();
        throw new Error("اتصال کند بود و پاسخ دریافت نشد — دوباره تلاش کن");
      }
      noteFailure();
      throw e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("ارتباط با سرور برقرار نشد");
}

async function handle<T>(resOrPromise: Response | Promise<Response>): Promise<T> {
  const res = resOrPromise instanceof Response ? resOrPromise : await resOrPromise;
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error ?? `خطای ${res.status}`);
  }
  const data = await res.json().catch(() => ({}));
  // degraded (gorba-safe) answers must not masquerade as success —
  // e.g. register would "succeed" without ever creating an account
  if (data && typeof data === "object" && (data as Record<string, unknown>).degraded === true) {
    throw new Error(
      ((data as Record<string, unknown>).error as string) ||
        "سرویس لحظه‌ای شلوغه — چند ثانیه بعد دوباره امتحان کن"
    );
  }
  return data as T;
}

function jsonBody(body: unknown) {
  return JSON.stringify(body);
}

async function post<T>(url: string, body: unknown): Promise<T> {
  return handle<T>(
    fetchRetry(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      bodyFactory: () => jsonBody(body),
      cautious: true,
      retries: 2,
    })
  );
}

async function put<T>(url: string, body: unknown): Promise<T> {
  return handle<T>(
    fetchRetry(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      bodyFactory: () => jsonBody(body),
      cautious: true,
      retries: 2,
    })
  );
}

export interface AuthResponse {
  user: UserInfo;
  token?: string | null;
}

export const apiAuth = {
  me: () =>
    handle<{ user: UserInfo; services: UserServices; token?: string | null }>(
      fetchRetry("/api/auth/me", { timeoutMs: 12_000, retries: 2 })
    )
      .then((d) => {
        if (!d || !d.user) return null; // degraded payloads never look like a session
        if (d.token) storeToken(d.token); // refresh localStorage copy
        return d;
      })
      .catch(() => null),
  register: async (name: string, email: string, password: string): Promise<AuthResponse> => {
    const res = await post<AuthResponse>("/api/auth/register", { name, email, password });
    if (!res?.user) throw new Error("ساخت حساب ناقص موند — یک بار دیگه بزن");
    if (res.token) storeToken(res.token);
    return res;
  },
  login: async (email: string, password: string): Promise<AuthResponse> => {
    const res = await post<AuthResponse>("/api/auth/login", { email, password });
    if (!res?.user) throw new Error("ورود ناقص موند — یک بار دیگه بزن");
    if (res.token) storeToken(res.token);
    return res;
  },
  /** «حساب نمیسازه» never happens again: same email re-opens the account
   *  with a fresh password (unknown email → registers instead). */
  recover: async (email: string, password: string): Promise<AuthResponse> => {
    const res = await post<AuthResponse>("/api/auth/recover", { email, password });
    if (!res?.user) throw new Error("بازیابی ناقص موند — یک بار دیگه بزن");
    if (res.token) storeToken(res.token);
    return res;
  },
  logout: async () => {
    const r = await post<{ ok: boolean }>("/api/auth/logout", {});
    storeToken(null); // the server deleted the session row
    return r;
  },
};

export const apiSettings = {
  get: () =>
    handle<{ user: UserInfo; services: UserServices }>(
      fetchRetry("/api/auth/me", { timeoutMs: 12_000, retries: 2 })
    ),
  save: (patch: Partial<UserServices>) =>
    put<{ ok: boolean; services: UserServices }>("/api/settings", patch),
};

export const apiGame = {
  meta: () =>
    handle<{ saved: { id: string; title: string; createdAt: string }[]; templates: { id: string; name: string; nameEn: string; emoji: string; description: string; controls: string; genre: string }[] }>(
      fetchRetry("/api/game", { timeoutMs: 15_000 })
    ),
  saveGame: (title: string, html: string, prompt?: string) =>
    put<{ id: string }>("/api/game", { title, html, prompt }),
  serve: async (body: { gameId?: string; templateId?: string; theme?: Record<string, unknown> }): Promise<{ html: string; title: string }> => {
    const res = await fetchRetry("/api/game", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      bodyFactory: () => jsonBody(body),
      cautious: true,
      retries: 2,
      timeoutMs: 20_000,
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d?.error ?? `خطای ${res.status}`);
    }
    return res.json() as Promise<{ html: string; title: string }>;
  },
  deleteGame: (id: string) =>
    handle<{ ok: boolean }>(
      fetchRetry(`/api/game?id=${encodeURIComponent(id)}`, { method: "DELETE", cautious: true })
    ),
};

export const api = {
  listConversations: (opts?: { archived?: boolean; projectId?: string | null }) => {
    const p = new URLSearchParams();
    if (opts?.archived !== undefined) p.set("archived", String(opts.archived));
    if (opts?.projectId) p.set("projectId", opts.projectId);
    return handle<ConversationDTO[]>(fetchRetry(`/api/conversations?${p.toString()}`));
  },

  createConversation: (body: {
    personality?: string;
    languageStyle?: string;
    projectId?: string | null;
  }) =>
    handle<ConversationDTO>(
      fetchRetry("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        bodyFactory: () => jsonBody(body),
        cautious: true,
        retries: 2,
        timeoutMs: 15_000,
      })
    ),

  getConversation: (id: string) =>
    handle<{ conversation: ConversationDTO; messages: ChatMessageDTO[] }>(
      fetchRetry(`/api/conversations/${id}`)
    ),

  updateConversation: (
    id: string,
    body: Partial<{
      title: string;
      archived: boolean;
      personality: string;
      languageStyle: string;
      projectId: string | null;
    }>
  ) =>
    handle<{ ok: boolean }>(
      fetchRetry(`/api/conversations/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        bodyFactory: () => jsonBody(body),
        cautious: true,
        retries: 2,
      })
    ),

  deleteConversation: (id: string) =>
    handle<{ ok: boolean }>(
      fetchRetry(`/api/conversations/${id}`, { method: "DELETE", cautious: true })
    ),

  rateMessage: (id: string, rating: number) =>
    handle<{ ok: boolean }>(
      fetchRetry("/api/messages", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        bodyFactory: () => jsonBody({ id, rating }),
        cautious: true,
        retries: 2,
      })
    ),

  listProjects: () => handle<ProjectDTO[]>(fetchRetry("/api/projects")),

  createProject: (body: { name: string; description?: string; color?: string }) =>
    handle<ProjectDTO>(
      fetchRetry("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        bodyFactory: () => jsonBody(body),
        cautious: true,
        retries: 2,
      })
    ),

  updateProject: (id: string, body: { name?: string; description?: string }) =>
    handle<{ ok: boolean }>(
      fetchRetry(`/api/projects/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        bodyFactory: () => jsonBody(body),
        cautious: true,
        retries: 2,
      })
    ),

  deleteProject: (id: string) =>
    handle<{ ok: boolean }>(
      fetchRetry(`/api/projects/${id}`, { method: "DELETE", cautious: true })
    ),

  listMemories: () => handle<MemoryItemDTO[]>(fetchRetry("/api/memories")),

  addMemory: (content: string) =>
    handle<MemoryItemDTO>(
      fetchRetry("/api/memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        bodyFactory: () => jsonBody({ content }),
        cautious: true,
        retries: 2,
      })
    ),

  deleteMemory: (id: string) =>
    handle<{ ok: boolean }>(
      fetchRetry(`/api/memories/${id}`, { method: "DELETE", cautious: true })
    ),

  listImages: () =>
    handle<{ id: string; prompt: string; createdAt: string }[]>(
      fetchRetry("/api/image", { timeoutMs: 20_000 })
    ),

  /** Generate images — day-one behavior: one synchronous request, the
   *  response carries the finished asset ids directly. */
  generateImage: (body: {
    prompt: string;
    style?: string;
    aspect?: string;
    count?: number;
    enhance?: boolean;
  }) =>
    handle<{ assets: string[]; prompt: string; failed?: number; provider?: string }>(
      fetchRetry("/api/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        bodyFactory: () => jsonBody(body),
        timeoutMs: 300_000,
        retries: 0,
      })
    ),

  /** Poll an image job until done/failed */
  pollImage: (id: string) =>
    handle<{
      id: string;
      status: string;
      assets: string[];
      error?: string | null;
      progress: { stage?: string; done?: number; total?: number; provider?: string; note?: string } | null;
      prompt: string;
    }>(fetchRetry(`/api/image/${encodeURIComponent(id)}`, { timeoutMs: 20_000 })),

  /** Edit an image with a reference — day-one behavior: synchronous. */
  editImage: (body: { prompt: string; imageDataUrl: string; aspect?: string }) =>
    handle<{ assets: string[] }>(
      fetchRetry("/api/image/edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        bodyFactory: () => jsonBody(body),
        timeoutMs: 300_000,
        retries: 0,
      })
    ),

  createVideo: (body: Record<string, unknown>) =>
    handle<{ id: string; status: string; prompt: string }>(
      fetchRetry("/api/video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        bodyFactory: () => jsonBody(body),
        timeoutMs: 60_000,
        retries: 2,
      })
    ),

  listVideos: () =>
    handle<
      {
        id: string;
        prompt: string;
        status: string;
        progress?: { stage?: string; done?: number; total?: number; note?: string; provider?: string; plan?: number[] } | null;
        resultUrl: string | null;
        error: string | null;
        createdAt: string;
      }[]
    >(fetchRetry("/api/video", { timeoutMs: 20_000 })),

  /** Remove a video job and its rendered file from the library */
  deleteVideo: (id: string) =>
    handle<{ ok: boolean }>(
      fetchRetry(`/api/video/${encodeURIComponent(id)}`, {
        method: "DELETE",
        cautious: true,
        timeoutMs: 20_000,
      })
    ),

  /** Remove one generated image asset from the library */
  deleteImageAsset: (id: string) =>
    handle<{ ok: boolean }>(
      fetchRetry(`/api/assets/${encodeURIComponent(id)}`, {
        method: "DELETE",
        cautious: true,
        timeoutMs: 20_000,
      })
    ),

  pollVideo: (id: string) =>
    handle<{
      id: string;
      status: string;
      resultUrl?: string;
      error?: string;
      notice?: string;
      progress: { stage?: string; done?: number; total?: number; note?: string; provider?: string; plan?: number[] } | null;
    }>(fetchRetry(`/api/video/${id}`, { timeoutMs: 20_000 })),

  search: (query: string) =>
    handle<{ results: { url: string; name: string; snippet?: string; host_name?: string; date?: string }[] }>(
      fetchRetry("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        bodyFactory: () => jsonBody({ query }),
        cautious: true,
        retries: 2,
        timeoutMs: 45_000,
      })
    ),

  tts: async (text: string, voice?: string, speed?: number): Promise<string> => {
    // ASYNC JOB: the provider throttles TTS together with image/video, so the
    // job is created instantly and polled until the worker (which retries
    // patiently behind the scenes) produces the WAV. Never give up early.
    const res = await fetchRetry("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      bodyFactory: () => jsonBody({ text, voice, speed }),
      timeoutMs: 20_000,
      retries: 2,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data?.error ?? "خطای تولید صدا");
    }
    const { id } = (await res.json()) as { id: string };

    // poll for up to ~25 minutes (the server worker retries that long)
    const deadline = Date.now() + 25 * 60 * 1000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 5_000));
      const poll = await fetchRetry(`/api/tts?id=${encodeURIComponent(id)}`, {
        timeoutMs: 15_000,
        retries: 3,
      }).catch(() => null);
      if (!poll || !poll.ok) continue;
      const st = (await poll.json().catch(() => ({}))) as {
        status?: string;
        url?: string;
        error?: string;
      };
      if (st.status === "done" && st.url) {
        const file = await fetchRetry(st.url, { timeoutMs: 30_000, retries: 2 });
        if (!file.ok) throw new Error("فایل صدا دریافت نشد");
        const blob = await file.blob();
        return URL.createObjectURL(blob);
      }
      if (st.status === "failed") {
        throw new Error(st.error ?? "تولید صدا ناموفق بود");
      }
    }
    throw new Error("سرویس صدا همچنان شلوغ است؛ چند دقیقه بعد دوباره امتحان کن.");
  },

  /** TTS voice-over-music mix (mp3). musicDataUrl: base64 data-url of user's audio */
  ttsMusic: async (body: {
    text: string;
    voice?: string;
    speed?: number;
    musicDataUrl?: string;
    musicName?: string;
    musicVolume?: number;
    voiceVolume?: number;
    fadeOut?: boolean;
  }): Promise<string> => {
    const res = await fetchRetry("/api/tts-music", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      bodyFactory: () => jsonBody(body),
      timeoutMs: 330_000,
      retries: 1,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data?.error ?? "خطای ساخت فایل صوتی");
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  /** Non-streaming chat fallback for proxies that break SSE */
  chatNonStream: (body: Record<string, unknown>) =>
    post<{
      content: string;
      assistantId: string;
      userMessageId?: string;
      conversationId?: string;
      title?: string | null;
      provider?: string;
      sources?: unknown[];
    }>("/api/chat", { ...body, nonStream: true }),

  analyzeFile: async (file: File): Promise<ChatAttachment> => {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetchRetry("/api/files", {
      method: "POST",
      body: fd,
      timeoutMs: 60_000,
      retries: 2,
    });
    return handle<ChatAttachment>(res);
  },
};

/* ────────────────────────────────────────────────────────────────
   Resilient SSE consumer for POST endpoints emitting `data: {...}`.
   - connect watchdog: server must start responding within timeout
   - stall watchdog: aborts if no bytes arrive for a long stretch
     (NAT/proxy timeouts common on Iranian networks)
   - throws SSEConnectionError (phase=connect) when the stream never
     opened, SSEStallError (phase=stall) when it died mid-way
   ──────────────────────────────────────────────────────────────── */

export interface ConsumeSSEOpts {
  connectTimeoutMs?: number;
  stallMs?: number;
}

export async function consumeSSE(
  url: string,
  body: unknown,
  onEvent: (data: Record<string, unknown>) => void,
  signal?: AbortSignal,
  opts: ConsumeSSEOpts = {}
): Promise<void> {
  const connectTimeoutMs = opts.connectTimeoutMs ?? 30_000;
  const stallMs = opts.stallMs ?? 60_000;

  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) signal.addEventListener("abort", onAbort, { once: true });

  const connectTimer = setTimeout(() => controller.abort(), connectTimeoutMs);
  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  let gotFirstByte = false;

  const armStall = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => controller.abort(), stallMs);
  };

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...sessionHeader(), // iframe-proof session for the chat stream too
      },
      body: jsonBody(body),
      signal: controller.signal,
      cache: "no-store",
    });

    if (!res.ok || !res.body) {
      if (res.status === 429) noteUpstreamBusy();
      const data = await res.json().catch(() => ({}));
      throw new Error(data?.error ?? `خطای ${res.status}`);
    }
    rememberTokenFromResponse(res);

    clearTimeout(connectTimer);
    gotFirstByte = true;
    armStall();
    noteSuccess();

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let sawEvent = false;

    const processChunk = (chunk: string) => {
      buf += chunk;
      const parts = buf.split(/\r?\n\r?\n/);
      buf = parts.pop() ?? "";
      for (const part of parts) {
        for (const line of part.split(/\r?\n/)) {
          const t = line.trim();
          if (!t.startsWith("data:")) continue; // SSE comments (heartbeats) ignored
          const payload = t.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            sawEvent = true;
            onEvent(JSON.parse(payload));
          } catch {
            /* ignore malformed */
          }
        }
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      armStall();
      processChunk(decoder.decode(value, { stream: true }));
    }
    // flush remainder
    if (buf.trim()) processChunk("\n\n");

    if (!sawEvent) {
      // stream ended without a single event — treat as dead connection
      throw new SSEStallError("پاسخی از سرور دریافت نشد");
    }
  } catch (e) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (e instanceof DOMException && e.name === "AbortError") {
      noteFailure();
      if (!gotFirstByte) throw new SSEConnectionError();
      throw new SSEStallError();
    }
    throw e;
  } finally {
    clearTimeout(connectTimer);
    if (stallTimer) clearTimeout(stallTimer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

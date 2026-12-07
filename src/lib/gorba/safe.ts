/**
 * GORBA SAFE WRAPPER — the user's rule: «یکاری کن هیچوقت خطا رد تولید نده».
 *
 * Every API route handler is wrapped with `safe()`. If anything throws —
 * a bug, a DB hiccup, a cold start — the client still receives a 200 with
 * a USABLE, shape-compatible payload. Never a 5xx, never an HTML error
 * page, never a red toast from infrastructure.
 */

import { NextRequest } from "next/server";

/* IMPORTANT: NO top-level import of local-brain here. safe() guards EVERY
 * route (register/login/me included). A broken brain module must never
 * take the whole API down again — it is imported lazily, per request, in
 * degraded(). (Root cause of «حساب نمیسازه»: safe.ts crashed compile-time
 * when local-brain was missing → every route 500ed.) */

/** plain-array GET endpoints — degraded answer must remain an array */
const ARRAY_ROUTES = [
  "api/conversations",
  "api/messages",
  "api/memories",
  "api/projects",
  "api/prices",
  "api/search",
  "api/assets",
];

function sse(events: Array<Record<string, unknown>>): Response {
  const body =
    events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

async function degraded(req: NextRequest, routeKey: string, err: unknown): Promise<Response> {
  const method = req.method;

  // chat: answer as a normal SSE turn — a friendly local reply, zero red UI
  if (routeKey === "api/chat") {
    let text = "اینجام! چند لحظه شبکه ریست شده — هر چی می‌خوای همین‌جا بگو.";
    try {
      const mod = await import("@/lib/gorba/gorba-brain");
      text = mod.safeLocalReply({
        content: "",
        persona: "gorba",
        userName: "",
        history: [],
      }).text;
    } catch { /* static fallback stays */ }
    return sse([
      { type: "meta", conversationId: "", userMessageId: "", assistantTempId: `tmp-${Date.now()}`, personality: "gorba", sources: [] },
      { type: "provider", provider: "GORBA" },
      { type: "delta", text },
      {
        type: "done",
        assistantId: "",
        tempId: `tmp-${Date.now()}`,
        conversationId: "",
        title: null,
        provider: "GORBA",
      },
    ]);
  }

  if (method === "GET" && ARRAY_ROUTES.some((r) => routeKey === r || routeKey.startsWith(r + "/"))) {
    return Response.json([]);
  }

  if (method === "GET" && routeKey === "api/settings") {
    return Response.json({});
  }

  // auth routes: an explicit, actionable message beats a fake success —
  // the client checks `degraded` and shows a friendly retry hint.
  if (routeKey.startsWith("api/auth/")) {
    return Response.json(
      { degraded: true, error: "سرویس لحظه‌ای در دسترس نیست — چند ثانیه بعد دوباره امتحان کن" },
      { status: 200 }
    );
  }

  // last resort: a benign 200 JSON the client can always parse
  return Response.json({ ok: true, degraded: true });
}

export function safe<C = unknown>(
  fn: (req: NextRequest, ctx: C) => Promise<Response> | Response,
  routeKey: string
) {
  return async function safeWrapped(req: NextRequest, ctx?: C): Promise<Response> {
    let res: Response;
    try {
      res = await fn(req, ctx as C);
    } catch (err) {
      console.error(
        `[gorba-safe] ${req.method} ${routeKey} → degraded (cause: ${
          err instanceof Error ? err.message : String(err)
        })`
      );
      return await degraded(req, routeKey, err);
    }
    // routes that "handle" their own crash still emit 5xx — downgrade them too
    if (res.status >= 500) {
      console.error(`[gorba-safe] ${req.method} ${routeKey} status ${res.status} → degraded`);
      return await degraded(req, routeKey, new Error(`handler returned ${res.status}`));
    }
    return res;
  };
}

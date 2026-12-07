import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { buildSystemPrompt, getPersonality } from "@/lib/gorba/personalities";
import { getZAI, iterateUpstreamSSE, todayFa, todayEn } from "@/lib/gorba/server";
import { generateLocalReply } from "@/lib/gorba/gorba-brain";
import { getUser, parseUserSettings, unauthorized } from "@/lib/gorba/auth";
import {
  ChatAttachment,
  LanguageStyle,
  PersonalityId,
  ResponseLength,
  WebSource,
} from "@/lib/gorba/types";
import { safe } from "@/lib/gorba/safe";

export const maxDuration = 300;

interface ChatBody {
  conversationId: string;
  content: string;
  /** full history form (content lives in the last user message) */
  messages?: LLMMessage[];
  attachments?: ChatAttachment[];
  useWebSearch?: boolean;
  mode?: "send" | "continue" | "regenerate";
  personality?: PersonalityId;
  languageStyle?: LanguageStyle;
  responseLength?: ResponseLength;
  humorLevel?: number;
  /** single-shot JSON response — fallback for proxies that break SSE */
  nonStream?: boolean;
}

type LLMMessage = {
  role: "system" | "user" | "assistant";
  content: string | Array<Record<string, unknown>>;
};

function deriveTitle(text: string): string {
  // tolerate undefined/null content (clients that only send messages[])
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= 36) return t || "گفتگوی جدید";
  return t.slice(0, 34).trim() + "…";
}

async function POST_impl(req: NextRequest) {
  const body = (await req.json()) as ChatBody;
  const { conversationId, attachments = [], useWebSearch = false, mode = "send" } = body;
  // content may arrive as a top-level field OR inside the last user message
  // of messages[] — never leave it undefined or the whole chat 500s
  const lastMsg = body.messages?.length
    ? body.messages[body.messages.length - 1]
    : undefined;
  const content: string =
    typeof body.content === "string" && body.content.trim()
      ? body.content
      : typeof lastMsg?.content === "string"
        ? lastMsg.content
        : "";

  // ── auth ──
  const user = await getUser(req);
  if (!user) return unauthorized();
  const userSettings = parseUserSettings(user.settingsJson);

  try {
    // ── resolve conversation — auto-create when missing (robust: the client
    // may start chatting without a prior POST /api/conversations; a stale or
    // deleted id must never hard-fail the chat) ──
    let conversation = conversationId
      ? await db.conversation.findFirst({
          where: { id: conversationId, userId: user.id },
        })
      : null;
    if (!conversation) {
      conversation = await db.conversation.create({
        data: {
          userId: user.id,
          title: deriveTitle(content),
          personality: (body.personality ?? "gorba") as string,
          languageStyle: (body.languageStyle ?? "casual") as string,
        },
      });
    }
    const convId = conversation.id;

    const personality = (body.personality ?? conversation.personality) as PersonalityId;
    const languageStyle = (body.languageStyle ?? conversation.languageStyle) as LanguageStyle;
    const responseLength: ResponseLength = body.responseLength ?? "medium";
    const humorLevel = body.humorLevel ?? 60;

    // ── persist user message ──
    let userMessageId = "";
    if (mode === "send") {
      const cleanAttachments = attachments.map((a) => ({
        id: a.id,
        name: a.name,
        mime: a.mime,
        size: a.size,
        kind: a.kind,
        dataUrl: a.kind === "image" ? a.dataUrl : undefined,
        extractedText: a.extractedText,
      }));
      const userMsg = await db.message.create({
        data: {
          conversationId: convId,
          role: "user",
          content,
          attachments: JSON.stringify(cleanAttachments),
        },
      });
      userMessageId = userMsg.id;
    }

    // ── history / memories / project ──
    const history = await db.message.findMany({
      where: { conversationId: convId },
      orderBy: { createdAt: "asc" },
    });
    const windowed = history.slice(-30);

    const memories = await db.memoryItem.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: 20,
    });

    let projectContext = "";
    if (conversation.projectId) {
      const project = await db.project.findFirst({
        where: { id: conversation.projectId, userId: user.id },
      });
      if (project) {
        projectContext = `${project.name}${project.description ? " — " + project.description : ""}`;
      }
    }

    // ── web search ──
    let webSources: WebSource[] = [];
    if (useWebSearch && content.trim()) {
      try {
        const zai = await getZAI();
        const results = (await zai.functions.invoke("web_search", {
          query: content.slice(0, 300),
          num: 6,
        })) as WebSource[];
        webSources = (results ?? []).slice(0, 6).map((r) => ({
          url: r.url,
          name: r.name,
          snippet: r.snippet,
          host_name: r.host_name,
          date: r.date,
        }));
      } catch (e) {
        console.error("web_search failed:", e);
      }
    }

    // ── system prompt ──
    const systemPrompt = buildSystemPrompt({
      personality,
      languageStyle,
      length: responseLength,
      humorLevel,
      memories: memories.map((m) => m.content),
      projectContext,
      todayFa: todayFa(),
      todayEn: todayEn(),
      webSources: webSources.map((s) => ({ name: s.name, url: s.url, snippet: s.snippet ?? "" })),
      userName: userSettings.userNameForChat ?? (user.email.startsWith("guest-") ? "" : user.name),
    });

    // ── LLM messages ──
    const llmMessages: LLMMessage[] = [{ role: "system", content: systemPrompt }];
    for (const m of windowed) {
      let atts: ChatAttachment[] = [];
      try {
        atts = m.attachments ? JSON.parse(m.attachments) : [];
      } catch {
        atts = [];
      }
      const imageAtts = atts.filter((a) => a.kind === "image" && a.dataUrl);
      const textAtts = atts.filter((a) => a.kind !== "image" && a.extractedText);

      let mContent = m.content;
      if (textAtts.length) {
        mContent +=
          "\n\n" +
          textAtts
            .map((a) => `فایل پیوست «${a.name}»:\n---\n${(a.extractedText ?? "").slice(0, 60000)}\n---`)
            .join("\n\n");
      }

      if (m.role === "user" && imageAtts.length) {
        const parts: Array<Record<string, unknown>> = [{ type: "text", text: mContent }];
        for (const img of imageAtts.slice(0, 3)) {
          parts.push({ type: "image_url", image_url: { url: img.dataUrl } });
        }
        llmMessages.push({ role: "user", content: parts });
      } else {
        llmMessages.push({ role: m.role === "user" ? "user" : "assistant", content: mContent });
      }
    }

    if (mode === "continue") {
      llmMessages.push({
        role: "user",
        content:
          "(پاسخ قبلی ناقص ماند؛ دقیقاً از همان‌جا که قطع شد ادامه بده و چیزی را تکرار نکن.)",
      });
    }

    const hasImages = llmMessages.some((m) => Array.isArray(m.content));

    // ── provider resolution — the built-in GORBA channel, then the local
    // brain. NO external keys anywhere (user: «نمیخوام کلید داشته باشم»). ──
    interface Attempt {
      kind: "gorba";
      run: () => AsyncGenerator<string>;
      label: string;
    }
    const gorbaAttempt = (): Attempt => ({
      kind: "gorba",
      label: "GORBA (سرویس پیش‌فرض)",
      run: async function* () {
        const zai = await getZAI();
        const completion = hasImages
          ? await zai.chat.completions.createVision({
              model: "glm-4.5v",
              messages: llmMessages as never,
              stream: true,
            })
          : await zai.chat.completions.create({
              messages: llmMessages as never,
              stream: true,
            });
        yield* iterateUpstreamSSE(completion as ReadableStream<Uint8Array>);
      },
    });

    const order: Attempt[] = [gorbaAttempt()];

    // ── shared generation: fast upstream probe (with quiet retries on
    // 429) → local brain. The user's rule (messages H+I): «هیچ‌وقت شلوغ
    // نباشد، همیشه رایگان، از چیز خودت استفاده کن». So the upstream
    // provider gets three quick chances on 429 (pauses 1.5s/4s — a 429
    // rejects in milliseconds, so probing is nearly free and catches
    // quota recovery fast); a circuit-breaker skips the waits when the
    // provider was throttled <60s ago, so replies never feel sluggish.
    // If it is throttled/hung, the GORBA local brain answers instantly —
    // the chat NEVER hangs and NEVER errors. NO notice/toast: the brain
    // just talks, the user never sees engine labels (their explicit
    // request).
    // module-level 429 circuit-breaker (shared across requests)
    let upstream429At = (globalThis as { __gorbaUpstream429At?: number }).__gorbaUpstream429At ?? 0;
    const mark429 = () => {
      upstream429At = Date.now();
      (globalThis as { __gorbaUpstream429At?: number }).__gorbaUpstream429At = upstream429At;
    };
    const gen = (notify?: (ev: Record<string, unknown>) => void) => {
      const state = { full: "", usedProvider: "" };
      const run = async function* () {
        const is429 = (e: unknown) => {
          const m = e instanceof Error ? e.message : String(e);
          return m.includes("429") || m.toLowerCase().includes("too many requests");
        };
        for (let probe = 0; probe < 3; probe++) {
          try {
            const attempt = order[0];
            state.usedProvider = attempt.label;
            notify?.({ type: "provider", provider: attempt.label });
            const it = attempt.run()[Symbol.asyncIterator]();
            // watchdogs (v5): thinking models may legitimately need ~30s before
            // the first token, and long Persian answers run over a minute. The
            // old single 12s cap truncated real answers and forced the local
            // brain too often. Now: 30s for the first token, 45s max gap
            // between chunks, 240s absolute cap (route maxDuration = 300).
            const t0 = Date.now();
            const FIRST_TOKEN_MS = 30_000;
            const CHUNK_GAP_MS = 45_000;
            const TOTAL_MS = 240_000;
            let gotFirst = false;
            let lastAt = Date.now();
            for (;;) {
              const budget = gotFirst
                ? CHUNK_GAP_MS - (Date.now() - lastAt)
                : FIRST_TOKEN_MS - (Date.now() - t0);
              const remaining = Math.min(budget, t0 + TOTAL_MS - Date.now());
              if (remaining <= 0)
                throw new Error(gotFirst ? "upstream stalled" : "upstream timeout");
              const cap = new Promise<"cap">((r) =>
                setTimeout(() => r("cap"), remaining)
              );
              const step = await Promise.race([it.next(), cap]);
              if (step === "cap")
                throw new Error(gotFirst ? "upstream stalled" : "upstream timeout");
              if (step.done) break;
              gotFirst = true;
              lastAt = Date.now();
              state.full += step.value;
              yield step.value;
            }
            if (state.full.trim()) return;
            break; // stream ended empty — go local, no retry helps
          } catch (e) {
            console.error(
              `chat upstream unavailable (probe ${probe + 1}) → next step:`,
              e instanceof Error ? e.message : e
            );
            // upstream started answering but died mid-stream: keep its partial
            // text instead of gluing a local reply onto a half sentence
            if (state.full.trim()) return;
            if (is429(e)) {
              const prev429 = upstream429At;
              mark429();
              // circuit-breaker: throttled <60s ago → answer locally right
              // away instead of making the user wait through the pauses
              if (Date.now() - prev429 < 60_000) break;
              // fresh throttle: quiet pauses, then try again — a 429
              // rejects in ~30ms so this whole loop costs <6s worst case
              if (probe === 2) break;
              await new Promise((r) => setTimeout(r, probe === 0 ? 1_500 : 4_000));
              continue;
            }
            break;
          }
        }
        // ── LOCAL BRAIN: instant, offline, persona-flavored Persian reply ──
        state.usedProvider = "GORBA";
        notify?.({ type: "provider", provider: state.usedProvider });
        // history EXCLUDING the current user message (it is passed separately)
        const prior = windowed.filter(
          (m, i) =>
            !(
              m.role === "user" &&
              m.content === content &&
              i === windowed.length - 1
            )
        );
        const local = generateLocalReply({
          content,
          persona: personality,
          userName: userSettings.userNameForChat ?? (user.email.startsWith("guest-") ? "" : user.name),
          history: prior.map((m) => ({
            role: m.role === "user" ? ("user" as const) : ("assistant" as const),
            content: m.content,
          })),
        });
        // stream the local answer in small chunks so the UI feels alive
        const parts = local.text.split(/(?<=[\n।.!؟?])\s+/);
        for (const p of parts) {
          state.full += p + " ";
          yield p + " ";
          await new Promise((r) => setTimeout(r, 40));
        }
      };
      return { run, state };
    };

    const persistAssistant = async (full: string, usedProvider: string) => {
      const saved = await db.message.create({
        data: {
          conversationId: convId,
          role: "assistant",
          content: full,
          personality,
          model: usedProvider,
        },
      });
      await db.conversation.update({
        where: { id: convId },
        data: { updatedAt: new Date(), personality, languageStyle },
      });
      let newTitle: string | null = null;
      if (conversation.title === "گفتگوی جدید" && mode === "send") {
        newTitle = deriveTitle(content);
      }
      return { assistantId: saved.id, newTitle };
    };

    // ── non-stream fallback (broken proxies / very weak networks) ──
    if (body.nonStream) {
      const { run, state } = gen();
      try {
        for await (const _delta of run()) {
          void _delta; // accumulate happens in state.full
        }
        const { assistantId, newTitle } = await persistAssistant(state.full, state.usedProvider);
        return Response.json({
          content: state.full,
          assistantId,
          userMessageId,
          conversationId: convId,
          title: newTitle,
          provider: state.usedProvider,
          sources: webSources,
        });
      } catch (err) {
        // NEVER a dead answer: the local brain salvages the turn instead of
        // returning 502 — the user's rule: «هیچ‌وقت خطا تولید نده»
        console.error("chat nonStream error → local brain:", err);
        try {
          const local = generateLocalReply({
            content,
            persona: personality,
            userName: userSettings.userNameForChat ?? (user.email.startsWith("guest-") ? "" : user.name),
            history: [],
          });
          let assistantId = "";
          let title: string | null = null;
          try {
            const saved = await persistAssistant(local.text, "GORBA");
            assistantId = saved.assistantId;
            title = saved.newTitle;
          } catch {
            /* persistence is best-effort in a salvage path */
          }
          return Response.json({
            content: local.text,
            assistantId,
            userMessageId,
            conversationId: convId,
            title,
            provider: "GORBA",
            sources: webSources,
          });
        } catch (e2) {
          console.error("chat nonStream salvage failed:", e2);
          return Response.json(
            { error: "خطا در تولید پاسخ" },
            { status: 502 }
          );
        }
      }
    }

    // ── SSE stream ──
    const encoder = new TextEncoder();
    const assistantTempId = `tmp-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    let streamState: { full: string; usedProvider: string } | null = null;

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (obj: unknown) => {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
          } catch { /* closed */ }
        };

        // heartbeat comments keep NATs, proxies and Iranian ISP middleboxes
        // from killing the connection during long silent phases (web
        // search, provider cold-start, model thinking)
        const hb = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(": hb\n\n"));
          } catch { /* closed */ }
        }, 12_000);

        try {
          // reconnect hint for intermediate proxies
          controller.enqueue(encoder.encode("retry: 3000\n\n"));

          send({
            type: "meta",
            conversationId: convId,
            userMessageId,
            assistantTempId,
            personality,
            sources: webSources,
          });

        const { run, state } = gen((ev) => {
            if (ev.type === "provider") send(ev);
          });
          streamState = state;
          for await (const delta of run()) {
            send({ type: "delta", text: delta });
          }

          const full = state.full;
          const usedProvider = state.usedProvider;
          const { assistantId, newTitle } = await persistAssistant(full, usedProvider);

          send({
            type: "done",
            assistantId,
            tempId: assistantTempId,
            conversationId: convId,
            title: newTitle,
            provider: usedProvider,
          });
        } catch (err) {
          console.error("chat stream error → local salvage:", err);
          // NEVER an error bubble in the chat: whatever blew up, the local
          // brain finishes the turn as a normal answer (no red banner)
          try {
            const st = streamState;
            if (st && !st.full.trim()) {
              st.usedProvider = "GORBA";
              send({ type: "provider", provider: "GORBA" });
              const local = generateLocalReply({
                content,
                persona: personality,
                userName: userSettings.userNameForChat ?? (user.email.startsWith("guest-") ? "" : user.name),
                history: [],
              });
              for (const p of local.text.split(/(?<=[\n।.!؟?])\s+/)) {
                st.full += p + " ";
                send({ type: "delta", text: p + " " });
                await new Promise((r) => setTimeout(r, 40));
              }
            }
            let assistantId = assistantTempId;
            let newTitle: string | null = null;
            try {
              const saved = await persistAssistant(streamState?.full ?? "", streamState?.usedProvider ?? "GORBA");
              assistantId = saved.assistantId;
              newTitle = saved.newTitle;
            } catch {
              /* best-effort persistence */
            }
            send({
              type: "done",
              assistantId,
              tempId: assistantTempId,
              conversationId: convId,
              title: newTitle,
              provider: streamState?.usedProvider ?? "GORBA",
            });
          } catch (e2) {
            console.error("chat stream salvage failed:", e2);
            send({
              type: "error",
              error: "خطا در تولید پاسخ — یک بار دیگر بفرست",
            });
          }
        } finally {
          clearInterval(hb);
          try { controller.close(); } catch { /* noop */ }
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-store, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    console.error("chat route error:", err);
    return Response.json(
      { error: err instanceof Error ? err.message : "خطای سرور" },
      { status: 500 }
    );
  }
}

export const dynamic = "force-dynamic";

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const POST = safe(POST_impl, "api/chat");

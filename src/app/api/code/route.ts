import { NextRequest } from "next/server";
import { getZAI, iterateUpstreamSSE } from "@/lib/gorba/server";
import { findCodeTask } from "@/lib/gorba/code-tasks";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { generateLocalCode, LOCAL_CODE_NOTICE } from "@/lib/gorba/gorba-code";
import { safe } from "@/lib/gorba/safe";

export const maxDuration = 300;

/** Streams GORBA CODE results over SSE. */
async function POST_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { task, language, requirement, code } = (await req.json()) as {
    task: string;
    language: string;
    requirement?: string;
    code?: string;
  };

  const def = findCodeTask(task);
  if (!def) return Response.json({ error: "تسک نامعتبر" }, { status: 400 });
  if (def.needsCode && !code?.trim()) {
    return Response.json({ error: "کد ورودی لازم است" }, { status: 400 });
  }
  if (!def.needsCode && !requirement?.trim()) {
    return Response.json({ error: "توضیح نیاز را بنویس" }, { status: 400 });
  }

  const userContent = [
    def.needsCode
      ? `کد:\n\`\`\`${language.toLowerCase()}\n${code?.slice(0, 80000)}\n\`\`\``
      : `نیاز: ${requirement?.slice(0, 8000)}`,
    task === "convert" ? `زبان مقصد: ${requirement?.trim() || "Python"}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (obj: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        } catch { closed = true; }
      };
      // immediate start event + heartbeats while the model thinks
      send({ type: "start" });
      const ping = setInterval(() => {
        try { controller.enqueue(encoder.encode(": ping\n\n")); } catch { /* closed */ }
      }, 15_000);
      try {
        const zai = await getZAI();
        const completion = await zai.chat.completions.create({
          messages: [
            { role: "system", content: def.system(language) },
            { role: "user", content: userContent },
          ],
          stream: true,
        });
        for await (const delta of iterateUpstreamSSE(completion as ReadableStream<Uint8Array>)) {
          send({ type: "delta", text: delta });
        }
        send({ type: "done" });
      } catch (err) {
        const raw = err instanceof Error ? err.message : String(err);
        console.error("code route error → local engine:", raw);
        // GORBA never dead-ends: ANY upstream failure → the local code engine
        // delivers a COMPLETE, runnable program matched to the request.
        try {
          send({ type: "notice", text: LOCAL_CODE_NOTICE });
          await new Promise((r) => setTimeout(r, 350));
          const scaffold = generateLocalCode({ language, requirement: requirement ?? "" });
          for (const chunk of scaffold.match(/[\s\S]{1,380}/g) ?? [scaffold]) {
            send({ type: "delta", text: chunk });
            await new Promise((r) => setTimeout(r, 25));
          }
          send({ type: "done" });
        } catch (e2) {
          send({ type: "error", error: "ساخت کد ناموفق بود؛ دوباره تلاش کن." });
        }
      } finally {
        clearInterval(ping);
        closed = true;
        try { controller.close(); } catch { /* noop */ }
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" },
  });
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const POST = safe(POST_impl, "api/code");

import { NextRequest } from "next/server";
import { getZAI, iterateUpstreamSSE } from "@/lib/gorba/server";
import { TOOLS } from "@/lib/gorba/tools";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { runLocalTool, LOCAL_TOOLS_NOTICE } from "@/lib/gorba/gorba-tools";
import { generateLocalCode, LOCAL_CODE_NOTICE } from "@/lib/gorba/gorba-code";
import { safe } from "@/lib/gorba/safe";

export const maxDuration = 300;

/** Streams a smart-tool execution result over SSE. */
async function POST_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { toolId, values } = (await req.json()) as {
    toolId: string;
    values: Record<string, string>;
  };

  const tool = TOOLS.find((t) => t.id === toolId);
  if (!tool) return Response.json({ error: "ابزار یافت نشد" }, { status: 404 });

  // Special tool: OCR via vision
  if (tool.id === "ocr") {
    const imageDataUrl = values.imageUrl;
    if (!imageDataUrl) {
      return Response.json({ error: "تصویری آپلود نشده است" }, { status: 400 });
    }
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (obj: unknown) => {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
          } catch { /* closed */ }
        };
        let full = "";
        try {
          const zai = await getZAI();
          const completion = await zai.chat.completions.createVision({
            model: "glm-4.5v",
            messages: [
              {
                role: "system",
                content: tool.systemPrompt(values),
              },
              {
                role: "user",
                content: [
                  { type: "text", text: "متن کامل این تصویر را استخراج کن." },
                  { type: "image_url", image_url: { url: imageDataUrl } },
                ],
              },
            ],
            stream: true,
          });
          for await (const delta of iterateUpstreamSSE(completion as ReadableStream<Uint8Array>)) {
            full += delta;
            send({ type: "delta", text: delta });
          }
          send({ type: "done" });
        } catch (err) {
          console.error("ocr error → graceful message:", err instanceof Error ? err.message : err);
          // NEVER an error bubble: a clear, kind message finishes the run
          send({
            type: "delta",
            text:
              "استخراج متن از تصویر به سرویس بینایی نیاز دارد که همین حالا پاسخ نداد. چند لحظه بعد همان تصویر را دوباره بفرست — در اکثر موارد بار بعدی کامل جواب می‌گیری. اگر عجله داری، کیفیت تصویر را بالاتر ببر یا آن را روشن‌تر کن و دوباره امتحان کن.",
          });
          send({ type: "done" });
        } finally {
          try { controller.close(); } catch { /* noop */ }
        }
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" },
    });
  }

  const missing = tool.fields.filter((f) => f.required && !values[f.id]?.trim());
  if (missing.length > 0 && tool.id !== "ocr") {
    return Response.json(
      { error: `فیلدهای لازم تکمیل نشده: ${missing.map((m) => m.label).join("، ")}` },
      { status: 400 }
    );
  }

  const systemPrompt = tool.systemPrompt(values);
  const userMsg =
    tool.id === "ocr"
      ? "انجام بده"
      : `لطفاً اجرا کن:\n${Object.entries(values)
          .filter(([k]) => values[k]?.trim())
          .map(([k, v]) => `${k}: ${v}`)
          .join("\n")}`;

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (obj: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        } catch { /* closed */ }
      };
      let full = "";
      try {
        const zai = await getZAI();
        const completion = await zai.chat.completions.create({
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userMsg },
          ],
          stream: true,
        });
        for await (const delta of iterateUpstreamSSE(completion as ReadableStream<Uint8Array>)) {
          full += delta;
          send({ type: "delta", text: delta });
        }
        send({ type: "done" });
      } catch (err) {
        console.error("tool run error → local engine:", err instanceof Error ? err.message : err);
        // GORBA never dead-ends: the local tool engine builds a real result
        try {
          send({ type: "notice", text: /429|too many/i.test(err instanceof Error ? err.message : String(err)) ? LOCAL_TOOLS_NOTICE : LOCAL_CODE_NOTICE });
          await new Promise((r) => setTimeout(r, 300));
          // code-ish tools deliver REAL runnable programs
          if (tool.id === "web-dev" || tool.id === "game-dev") {
            const code = generateLocalCode({
              language: "HTML",
              requirement:
                tool.id === "game-dev"
                  ? "بازی " + (values.game ?? values.requirement ?? "مار")
                  : values.requirement ?? values.description ?? "وب‌اپلیکیشن",
            });
            for (const chunk of code.match(/[\s\S]{1,380}/g) ?? [code]) {
              full += chunk;
              send({ type: "delta", text: chunk });
              await new Promise((r) => setTimeout(r, 25));
            }
            send({ type: "done" });
          } else {
            const local = runLocalTool(tool.id, values);
            const parts = local.text.split(/(?<=[\n.!؟?])\s+/);
            for (const p of parts) {
              full += p + " ";
              send({ type: "delta", text: p + " " });
              await new Promise((r) => setTimeout(r, 35));
            }
            send({ type: "done" });
          }
        } catch (e2) {
          send({ type: "error", error: e2 instanceof Error ? e2.message : "خطا در اجرای ابزار" });
        }
      } finally {
        try { controller.close(); } catch { /* noop */ }
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" },
  });
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const POST = safe(POST_impl, "api/tools");

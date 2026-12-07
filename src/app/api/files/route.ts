import { NextRequest } from "next/server";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

export const maxDuration = 120;

const TEXTUAL_EXTS = [
  "txt", "md", "markdown", "csv", "tsv", "json", "xml", "yaml", "yml",
  "html", "css", "js", "jsx", "ts", "tsx", "py", "java", "c", "cpp",
  "cs", "php", "sql", "go", "rs", "swift", "kt", "rb", "sh", "log", "ini", "toml",
];

/**
 * POST multipart/form-data with "file"
 * Extracts text from txt/csv/code/pdf/docx/xlsx; images are returned as data URLs for vision.
 */
async function POST_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  try {
    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    if (!file) return Response.json({ error: "فایلی ارسال نشد" }, { status: 400 });

    const name = file.name ?? "file";
    const ext = name.split(".").pop()?.toLowerCase() ?? "";
    const mime = file.type || "";
    const buffer = Buffer.from(await file.arrayBuffer());
    const size = buffer.length;

    // Images → data URL for vision pipeline
    if (mime.startsWith("image/")) {
      const needsNormalize =
        size > 1.2 * 1024 * 1024 ||
        /hei[cf]|heif|avif/i.test(mime) ||
        ["heic", "heif", "avif", "tif", "tiff"].includes(ext);
      if (needsNormalize) {
        // Big phone photos & iPhone HEIC: normalize server-side with sharp
        // (decode → EXIF rotate → resize → JPEG) so the model can always see it
        try {
          const sharp = (await import("sharp")).default;
          const out = await sharp(buffer)
            .rotate()
            .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
            .jpeg({ quality: 85 })
            .toBuffer({ resolveWithObject: true });
          const dataUrl = `data:image/jpeg;base64,${out.data.toString("base64")}`;
          return Response.json({
            name,
            mime: "image/jpeg",
            size: out.data.length,
            kind: "image",
            dataUrl,
            extractedText: null,
            note: needsNormalize && /hei[cf]|heif|avif/i.test(mime + ext)
              ? "عکس گوشی (HEIC/AVIF) به JPG تبدیل و آماده تحلیل شد"
              : "عکس برای ارسال سریع‌تر بهینه‌سازی شد",
          });
        } catch {
          return Response.json({
            name, mime, size, kind: "binary",
            extractedText: null,
            dataUrl: null,
            note: "این فرمت عکس پشتیبانی نمی‌شود؛ از JPG یا PNG استفاده کن (یا اسکرین‌شات بگیر)",
          });
        }
      }
      const dataUrl = `data:${mime};base64,${buffer.toString("base64")}`;
      return Response.json({
        name, mime, size, kind: "image",
        dataUrl, extractedText: null,
        note: "تصویر برای تحلیل بصری آماده است",
      });
    }

    // PDF
    if (ext === "pdf" || mime === "application/pdf") {
      try {
        const pdfParseModule = (await import("pdf-parse")) as unknown as {
          default?: unknown;
        };
        const pdfParse = (pdfParseModule.default ?? pdfParseModule) as unknown as (
          buffer: Buffer
        ) => Promise<{ text?: string; numpages?: number }>;
        const pdf = await pdfParse(buffer);
        const text = (pdf.text ?? "").replace(/\u0000/g, "").trim();
        return Response.json({
          name, mime, size, kind: "text",
          extractedText: text.slice(0, 200000),
          meta: { pages: pdf.numpages },
          truncated: text.length > 200000,
          note: text ? `PDF با ${pdf.numpages} صفحه خوانده شد` : "PDF متن قابل استخراج نداشت (ممکن است اسکن‌شده باشد)",
        });
      } catch (e) {
        return Response.json({
          name, mime, size, kind: "text", extractedText: "",
          note: "استخراج متن از این PDF ناموفق بود؛ احتمالاً اسکن‌شده است.",
        });
      }
    }

    // DOCX
    if (ext === "docx" || mime.includes("wordprocessingml")) {
      try {
        const mammoth = (await import("mammoth")).default ?? (await import("mammoth"));
        const result = await mammoth.extractRawText({ buffer });
        return Response.json({
          name, mime, size, kind: "text",
          extractedText: result.value.slice(0, 200000),
          truncated: result.value.length > 200000,
          note: "سند Word خوانده شد",
        });
      } catch (e) {
        return Response.json({
          name, mime, size, kind: "text", extractedText: "",
          note: "استخراج متن از این فایل Word ناموفق بود",
        });
      }
    }

    // XLSX / CSV
    if (["xlsx", "xls", "csv"].includes(ext)) {
      try {
        const XLSX = (await import("xlsx")).default ?? (await import("xlsx"));
        const wb = XLSX.read(buffer, { type: "buffer" });
        const parts: string[] = [];
        for (const sheetName of wb.SheetNames.slice(0, 10)) {
          const sheet = wb.Sheets[sheetName];
          const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false });
          parts.push(`### برگه: ${sheetName}\n${csv.slice(0, 50000)}`);
        }
        const text = parts.join("\n\n");
        return Response.json({
          name, mime, size, kind: "text",
          extractedText: text.slice(0, 200000),
          truncated: text.length > 200000,
          meta: { sheets: wb.SheetNames.slice(0, 10) },
          note: `فایل اکسل با ${wb.SheetNames.length} برگه خوانده شد`,
        });
      } catch (e) {
        return Response.json({
          name, mime, size, kind: "text", extractedText: "",
          note: "استخراج داده از این فایل ناموفق بود",
        });
      }
    }

    // Plain text & code files
    if (TEXTUAL_EXTS.includes(ext) || mime.startsWith("text/")) {
      const text = buffer.toString("utf8");
      return Response.json({
        name, mime, size, kind: "text",
        extractedText: text.slice(0, 200000),
        truncated: text.length > 200000,
        note: "متن فایل استخراج شد",
      });
    }

    // Fallback: try utf8 sniff
    const sample = buffer.subarray(0, 2000).toString("utf8");
    const printable = sample.replace(/[^\x20-\x7E\u0600-\u06FF\n\r\t]/g, "").length / sample.length;
    if (printable > 0.8) {
      return Response.json({
        name, mime, size, kind: "text",
        extractedText: buffer.toString("utf8").slice(0, 200000),
        note: "متن استخراج شد",
      });
    }

    return Response.json({
      name, mime, size, kind: "binary",
      extractedText: null,
      note: "این فرمت پشتیبانی نمی‌شود؛ فرمت‌های قابل پشتیبانی: PDF، Word، Excel، CSV و فایل‌های متنی/کد",
    });
  } catch (err) {
    console.error("files route error:", err);
    return Response.json({ error: "خطا در پردازش فایل" }, { status: 500 });
  }
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const POST = safe(POST_impl, "api/files");

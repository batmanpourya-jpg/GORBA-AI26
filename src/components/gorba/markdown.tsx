"use client";

import { memo, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneDark } from "react-syntax-highlighter/dist/esm/styles/prism";
import { Check, Copy, Download } from "lucide-react";
import { toast } from "sonner";

function CopyButton({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          toast.success("کپی شد");
          setTimeout(() => setCopied(false), 1500);
        } catch {
          toast.error("کپی ناموفق بود");
        }
      }}
      className="inline-flex items-center gap-1 text-xs opacity-70 hover:opacity-100 transition-opacity"
      aria-label="کپی"
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {label}
    </button>
  );
}

function downloadText(text: string, filename: string) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const CodeBlock = ({ className, children }: { className?: string; children?: ReactNode }) => {
  const match = /language-(\w+)/.exec(className ?? "");
  const lang = match?.[1] ?? "text";
  const raw = String(children ?? "").replace(/\n$/, "");

  if (!match) {
    return <code className="text-sm">{children}</code>;
  }

  return (
    <div className="gorba-code-block">
      <div className="gorba-code-header">
        <span>{lang}</span>
        <div className="flex items-center gap-3">
          <CopyButton text={raw} />
          <button
            onClick={() => downloadText(raw, `gorba-snippet.${lang === "text" ? "txt" : lang}`)}
            className="inline-flex items-center gap-1 text-xs opacity-70 hover:opacity-100 transition-opacity"
            aria-label="دانلود"
          >
            <Download className="size-3.5" />
          </button>
        </div>
      </div>
      <SyntaxHighlighter
        language={lang}
        style={oneDark}
        customStyle={{ margin: 0, background: "transparent", padding: "0.9em 1em" }}
        codeTagProps={{ style: { fontFamily: "var(--font-gorba-mono)" } }}
        wrapLongLines={false}
      >
        {raw}
      </SyntaxHighlighter>
    </div>
  );
};

export const MarkdownRenderer = memo(function MarkdownRenderer({ content }: { content: string }) {
  return (
    <div className="gorba-md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          code(props) {
            const { className, children, ...rest } = props as {
              className?: string;
              children?: ReactNode;
              [key: string]: unknown;
            };
            const isBlock = /language-/.test(className ?? "") || String(children).includes("\n");
            if (isBlock) {
              return <CodeBlock className={className}>{children}</CodeBlock>;
            }
            return (
              <code className={className} {...rest}>
                {children}
              </code>
            );
          },
          pre({ children }) {
            return <>{children}</>;
          },
          a({ href, children }) {
            return (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});

export { CopyButton };

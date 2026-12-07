"use client";

/** Root boundary — even a crash of the whole app shell stays friendly. */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="fa" dir="rtl">
      <body style={{ margin: 0, background: "#0b0b12", color: "#eee", fontFamily: "system-ui, sans-serif" }}>
        <div style={{ height: "100dvh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, textAlign: "center", padding: 24 }}>
          <div style={{ fontSize: 40, fontWeight: 900, background: "linear-gradient(135deg,#a78bfa,#f472b6)", WebkitBackgroundClip: "text", color: "transparent" }}>G</div>
          <div style={{ fontSize: 22, fontWeight: 900 }}>GORBA داره برمی‌گرده…</div>
          <div style={{ fontSize: 14, opacity: 0.7, maxWidth: 420, lineHeight: 1.8 }}>
            یه اختلال کوچیک پیش اومد؛ دکمه‌ی زیر رو بزن تا دوباره ادامه بدیم.
          </div>
          <button
            onClick={() => reset()}
            style={{ padding: "12px 28px", borderRadius: 14, border: 0, background: "linear-gradient(135deg,#7c3aed,#ec4899)", color: "#fff", fontWeight: 800, fontSize: 15, cursor: "pointer" }}
          >
            ادامه بده
          </button>
        </div>
      </body>
    </html>
  );
}

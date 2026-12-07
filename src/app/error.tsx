"use client";

import { useEffect, useState } from "react";
import { GorbaLogo } from "@/components/gorba/logo";

/** Page-level boundary: a render crash shows a friendly retry — never a raw error. */
export default function ErrorBoundary({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    // auto-retry twice quietly — most hiccups are cold starts
    if (count < 2) {
      const t = setTimeout(() => {
        setCount((c) => c + 1);
        reset();
      }, 1200);
      return () => clearTimeout(t);
    }
  }, [count, reset]);

  return (
    <div dir="rtl" className="h-dvh flex flex-col items-center justify-center bg-background px-6 text-center">
      <GorbaLogo size={84} glow className="gorba-pulse" />
      <h1 className="mt-5 text-xl font-black gorba-grad-text">چند لحظه صبر کن…</h1>
      <p className="mt-2 text-sm text-muted-foreground max-w-sm leading-relaxed">
        GORBA داره خودش رو دوباره راه می‌ندازه؛ اگه صفحه خودش بالا نیومد، دکمه‌ی زیر رو بزن.
      </p>
      <button
        onClick={() => reset()}
        className="mt-5 px-6 py-2.5 rounded-xl gorba-grad-bg text-white font-bold shadow-lg"
      >
        ادامه بده
      </button>
    </div>
  );
}

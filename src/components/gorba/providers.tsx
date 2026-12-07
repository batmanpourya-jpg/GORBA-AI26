"use client";

import { ThemeProvider, useTheme } from "next-themes";
import { useEffect } from "react";
import { useGORBA } from "@/lib/gorba/store";

function ThemeSync() {
  const { setTheme } = useTheme();
  const themeMode = useGORBA((s) => s.settings.themeMode);
  useEffect(() => {
    setTheme(themeMode);
  }, [themeMode, setTheme]);
  return null;
}

export function GORBAProviders({ children }: { children: React.ReactNode }) {
  const settings = useGORBA((s) => s.settings);

  // Sync accent color + font size + reduce motion to <html>
  useEffect(() => {
    const html = document.documentElement;
    html.setAttribute("data-accent", settings.accent);
    html.style.setProperty("--gorba-font-size", `${settings.fontSize}px`);
    html.setAttribute("data-reduce-motion", String(settings.reduceMotion));
  }, [settings.accent, settings.fontSize, settings.reduceMotion]);

  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem
      disableTransitionOnChange
    >
      <ThemeSync />
      {children}
    </ThemeProvider>
  );
}

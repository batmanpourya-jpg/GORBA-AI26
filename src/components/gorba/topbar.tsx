"use client";

import { useEffect, useState } from "react";
import { Menu, Moon, Sun, Monitor, LogOut, User2, Wifi, WifiOff, Languages } from "lucide-react";
import { Button } from "@/components/ui/all";
import { useGORBA } from "@/lib/gorba/store";
import { personalityList } from "@/lib/gorba/personalities";
import { formatJalali } from "@/lib/gorba/localize";
import { uiLabels } from "@/lib/gorba/localize";
import { useTheme } from "next-themes";
import { apiAuth, getNetState, onNetState, NetState } from "@/lib/gorba/api-client";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/all";

const VIEW_TITLE_KEYS: Record<string, string> = {
  chat: "titleChat",
  image: "titleImage",
  video: "titleVideo",
  code: "titleCode",
  game: "titleGame",
  tools: "titleTools",
  projects: "titleProjects",
  settings: "titleSettings",
};

const NET_LABELS: Record<NetState, string> = {
  online: "متصل",
  // the user's rule: the app must NEVER look disconnected. Transient
  // degradation (weak) still auto-recovers and jobs keep running, so the
  // chip stays a calm green "متصل" — only a real cut shows "آفلاین".
  weak: "متصل",
  offline: "آفلاین",
};

const NET_STYLES: Record<NetState, string> = {
  online: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/30",
  weak: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/30",
  offline: "text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/30",
};

export function TopBar() {
  const { view, setSidebarOpen, activeConversationId, conversations, activePersonality, settings, user } =
    useGORBA();
  const { theme, setTheme, resolvedTheme } = useTheme();
  const [dateStr, setDateStr] = useState("");
  const [net, setNet] = useState<NetState>("online");

  useEffect(() => {
    const id = requestAnimationFrame(() => setNet(getNetState()));
    const unsub = onNetState(setNet);
    return () => {
      cancelAnimationFrame(id);
      unsub();
    };
  }, []);

  useEffect(() => {
    const update = () =>
      setDateStr(
        settings.jalaliCalendar
          ? formatJalali(new Date(), { persianDigits: settings.persianDigits, long: true })
          : new Date().toLocaleDateString("fa-IR")
      );
    update();
    const t = setInterval(update, 60000);
    return () => clearInterval(t);
  }, [settings.jalaliCalendar, settings.persianDigits]);

  const t = uiLabels(settings.uiLang);
  const personality = personalityList.find((p) => p.id === activePersonality);
  const currentTitle =
    view === "chat" && activeConversationId
      ? conversations.find((c) => c.id === activeConversationId)?.title ?? t.titleChat
      : (t[VIEW_TITLE_KEYS[view]] as string) ?? "GORBA AI";

  const cycleTheme = () => {
    if (theme === "light") setTheme("dark");
    else if (theme === "dark") setTheme("system");
    else setTheme("light");
  };

  const ThemeIcon = theme === "system" ? Monitor : resolvedTheme === "dark" ? Moon : Sun;

  const logout = async () => {
    try {
      await apiAuth.logout();
    } catch { /* ignore */ }
    localStorage.removeItem("gorba-ai-state");
    location.reload();
  };

  const initial = (user?.name ?? "؟").trim().charAt(0).toUpperCase();

  return (
    <header className="h-14 shrink-0 flex items-center gap-2 px-3 lg:px-5 border-b gorba-glass z-10">
      <Button
        variant="ghost"
        size="icon"
        className="lg:hidden"
        onClick={() => setSidebarOpen(true)}
        aria-label="باز کردن منو"
      >
        <Menu className="size-5" />
      </Button>

      <div className="flex-1 min-w-0">
        <h1 className="text-sm font-bold truncate">{currentTitle}</h1>
        {view === "chat" && personality && (
          <p className="text-[11px] text-muted-foreground flex items-center gap-1">
            <span>{personality.emoji}</span>
            <span>شخصیت {personality.name}</span>
          </p>
        )}
      </div>

      <span
        className={cn(
          "hidden sm:block text-xs text-muted-foreground",
          settings.persianDigits && "tracking-wide"
        )}
      >
        {dateStr}
      </span>

      {/* connection quality — always calm: "متصل" unless truly cut */}
      <span
        className={cn(
          "flex items-center gap-1.5 text-[11px] font-bold rounded-full border px-2.5 py-1",
          NET_STYLES[net]
        )}
        title={net === "offline" ? "اینترنت قطع است؛ پیام‌ها صف می‌شوند و خودکار می‌روند" : undefined}
        aria-live="polite"
      >
        {net === "offline" ? <WifiOff className="size-3" /> : <Wifi className="size-3" />}
        {NET_LABELS[net]}
      </span>

      <Button
        variant="ghost"
        size="icon"
        onClick={() => useGORBA.getState().setSettings({ uiLang: settings.uiLang === "fa" ? "en" : "fa" })}
        aria-label={settings.uiLang === "fa" ? "English interface" : "رابط فارسی"}
        title={settings.uiLang === "fa" ? "English" : "فارسی"}
      >
        <Languages className="size-[18px]" />
        <span className="sr-only">{settings.uiLang === "fa" ? "EN" : "FA"}</span>
      </Button>

      <Button variant="ghost" size="icon" onClick={cycleTheme} aria-label="تغییر تم">
        <ThemeIcon className="size-[18px]" />
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="size-9 rounded-full gorba-grad-bg text-white flex items-center justify-center text-sm font-black gorba-btn-glow outline-none"
            aria-label="منوی حساب"
          >
            {initial}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52">
          <DropdownMenuLabel className="flex flex-col gap-0.5">
            <span className="text-sm font-bold">{user?.name}</span>
            <span className="text-[11px] font-normal text-muted-foreground" dir="ltr">
              {user?.email}
            </span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => {
              useGORBA.getState().setView("settings");
            }}
            className="gap-2"
          >
            <User2 className="size-4" />
            تنظیمات و حساب
          </DropdownMenuItem>
          <DropdownMenuItem onClick={logout} className="gap-2 text-rose-500 focus:text-rose-500">
            <LogOut className="size-4" />
            خروج از حساب
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}

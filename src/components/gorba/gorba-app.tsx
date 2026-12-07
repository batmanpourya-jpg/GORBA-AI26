"use client";

import { useEffect, useState } from "react";
import { useGORBA } from "@/lib/gorba/store";
import { AppSidebar } from "./sidebar";
import { ChatView } from "./chat-view";
import { ImageView } from "./image-view";
import { VideoView } from "./video-view";
import { CodeView } from "./code-view";
import { GameStudioView } from "./game-studio-view";
import { VoiceStudioView } from "./voice-studio-view";
import { ToolsView } from "./tools-view";
import { ProjectsView } from "./projects-view";
import { SettingsView } from "./settings-view";
import { TopBar } from "./topbar";
import { TooltipProvider } from "@/components/ui/all";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/all";
import { api, apiAuth } from "@/lib/gorba/api-client";
import { toast } from "sonner";
import { GorbaLogo } from "./logo";
import { AuthGate } from "./auth-gate";
import { cn } from "@/lib/utils";

export function GorbaApp() {
  const {
    view,
    sidebarOpen,
    setSidebarOpen,
    sidebarCollapsed,
    setConversations,
    setLoadingConversations,
    setProjects,
    setMemories,
    user,
    services,
    setUser,
    setServices,
    authChecked,
    setAuthChecked,
    activeConversationId,
    settings,
  } = useGORBA();

  // Avoid SSR/client mismatch from persisted store rehydration
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);

  // ── auth bootstrap: check existing session on mount ──
  useEffect(() => {
    if (!mounted || authChecked) return;
    (async () => {
      try {
        const me = await apiAuth.me();
        if (me) {
          setUser(me.user);
          setServices(me.services);
        }
      } catch { /* not logged in */ }
      setAuthChecked(true);
    })();
  }, [mounted, authChecked, setUser, setServices, setAuthChecked]);

  // ── load per-user data once logged in ──
  useEffect(() => {
    if (!mounted || !user) return;
    setLoadingConversations(true);
    api
      .listConversations()
      .then((list) => setConversations(list))
      .catch(() => toast.error("بارگذاری گفتگوها ناموفق بود"))
      .finally(() => setLoadingConversations(false));

    api.listProjects().then((list) => setProjects(list)).catch(() => undefined);
    api.listMemories().then((list) => setMemories(list)).catch(() => undefined);
  }, [mounted, user?.id, setLoadingConversations, setConversations, setProjects, setMemories, user]);

  // Re-fetch services when they change (e.g. after settings save)
  useEffect(() => {
    if (!mounted || !user || services) return;
    apiAuth
      .me()
      .then((me) => {
        if (me) setServices(me.services);
      })
      .catch(() => undefined);
  }, [mounted, user, services, setServices]);

  // Open last conversation if none active
  useEffect(() => {
    if (!user || activeConversationId) return;
    const first = useGORBA.getState().conversations[0];
    if (first) useGORBA.getState().setActiveConversation(first.id);
  }, [user, activeConversationId]);

  if (!mounted || !authChecked) {
    return (
      <div className="h-dvh flex flex-col items-center justify-center bg-background">
        <GorbaLogo size={90} glow className="gorba-pulse" />
        <div className="mt-4 text-lg font-black gorba-grad-text">GORBA AI</div>
        <div className="text-xs text-muted-foreground mt-1">هوشمندی به سبک خودمون!</div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate onAuthed={() => undefined} />;
  }

  return (
    <TooltipProvider delayDuration={200}>
      <div className="flex h-dvh overflow-hidden bg-background">
        {/* Desktop sidebar (RTL: appears on right) — gemini/chatgpt styles
            collapse to an icon rail (the reference menus' signature move) */}
        <aside
          className={cn(
            "hidden lg:flex shrink-0 h-full transition-[width] duration-300",
            settings.menuStyle !== "classic" && sidebarCollapsed ? "w-[84px]" : "w-[290px]"
          )}
        >
          <AppSidebar />
        </aside>

        {/* Mobile sidebar sheet */}
        <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
          <SheetContent side="right" className="p-0 w-[300px] bg-transparent border-0">
            <SheetTitle className="sr-only">منو</SheetTitle>
            <AppSidebar mobile />
          </SheetContent>
        </Sheet>

        {/* Main area */}
        <div className="flex-1 flex flex-col min-w-0 h-full">
          <TopBar />
          <main className="flex-1 min-h-0 relative">
            {view === "chat" && <ChatView />}
            {view === "image" && <ImageView />}
            {view === "video" && <VideoView />}
            {view === "code" && <CodeView />}
            {view === "game" && <GameStudioView />}
            {view === "voice" && <VoiceStudioView />}
            {view === "tools" && <ToolsView />}
            {view === "projects" && <ProjectsView />}
            {view === "settings" && <SettingsView />}
          </main>
        </div>
      </div>
    </TooltipProvider>
  );
}

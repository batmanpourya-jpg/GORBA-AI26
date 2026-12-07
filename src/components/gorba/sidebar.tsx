"use client";

import { useEffect, useMemo, useState } from "react";
import {
  MoreHorizontal,
  Pencil,
  Archive,
  ArchiveRestore,
  Trash2,
  MessageSquarePlus,
  Search,
  Image as ImageIcon,
  Video,
  Code2,
  Gamepad2,
  Wand2,
  AudioLines,
  FolderKanban,
  Settings2,
  LayoutGrid,
  Sparkles,
  PenLine,
  PanelRightClose,
  PanelRightOpen,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/all";
import { Input } from "@/components/ui/all";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/all";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/all";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/all";
import { ScrollArea } from "@/components/ui/all";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/all";
import { GorbaLogo } from "./logo";
import { useGORBA } from "@/lib/gorba/store";
import { api } from "@/lib/gorba/api-client";
import { personalityList } from "@/lib/gorba/personalities";
import { relativeTimeFa } from "@/lib/gorba/localize";
import { uiLabels } from "@/lib/gorba/localize";
import { ViewId } from "@/lib/gorba/types";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const NAV_MAIN: { id: ViewId; labelKey: string; icon: typeof ImageIcon }[] = [
  { id: "chat", labelKey: "navChat", icon: Sparkles },
  { id: "image", labelKey: "navImage", icon: ImageIcon },
  { id: "video", labelKey: "navVideo", icon: Video },
  { id: "code", labelKey: "navCode", icon: Code2 },
  { id: "game", labelKey: "navGame", icon: Gamepad2 },
  { id: "voice", labelKey: "navVoice", icon: AudioLines },
  { id: "tools", labelKey: "navTools", icon: Wand2 },
];

type MenuStyleKind = "gemini" | "chatgpt" | "classic";

export function AppSidebar({ mobile = false }: { mobile?: boolean }) {
  const {
    conversations,
    setConversations,
    activeConversationId,
    setActiveConversation,
    messages,
    setMessages,
    clearMessages,
    setView,
    view,
    activePersonality,
    setPersonality,
    activeLanguageStyle,
    setLanguageStyle,
    searchQuery,
    setSearchQuery,
    projects,
    activeProjectId,
    setSidebarOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    settings,
  } = useGORBA();
  const t = uiLabels(settings.uiLang);

  // menu style — gemini is the default (user request: «منوی اصلی همین باشه»)
  const style: MenuStyleKind = settings.menuStyle ?? "gemini";
  const isGemini = style === "gemini";
  const isGpt = style === "chatgpt";
  const isClassic = style === "classic";
  const collapsed = !mobile && !isClassic && sidebarCollapsed;

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{ id: string; title: string } | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations
      .filter((c) => (showArchived ? true : !c.archived))
      .filter((c) => (activeProjectId ? c.projectId === activeProjectId : true))
      .filter((c) => (q ? c.title.toLowerCase().includes(q) : true));
  }, [conversations, searchQuery, showArchived, activeProjectId]);

  const openConversation = async (id: string) => {
    if (id === activeConversationId) {
      if (mobile) setSidebarOpen(false);
      return;
    }
    setActiveConversation(id);
    const conv = conversations.find((c) => c.id === id);
    if (conv) {
      setPersonality(conv.personality as never);
      setLanguageStyle(conv.languageStyle as never);
    }
    setView("chat");
    if (mobile) setSidebarOpen(false);
    try {
      const data = await api.getConversation(id);
      setMessages(id, data.messages);
    } catch {
      toast.error("بارگذاری پیام‌ها ناموفق بود");
    }
  };

  const newChat = async () => {
    try {
      const conv = await api.createConversation({
        personality: activePersonality,
        languageStyle: activeLanguageStyle,
        projectId: activeProjectId,
      });
      setConversations([conv, ...conversations]);
      setActiveConversation(conv.id);
      setMessages(conv.id, []);
      setView("chat");
      if (mobile) setSidebarOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "خطا در ساخت گفتگو");
    }
  };

  const renameConversation = async () => {
    if (!renameTarget) return;
    try {
      await api.updateConversation(renameTarget.id, { title: renameValue.trim() || "گفتگو" });
      setConversations(
        conversations.map((c) =>
          c.id === renameTarget.id ? { ...c, title: renameValue.trim() || "گفتگو" } : c
        )
      );
      setRenameOpen(false);
      toast.success("نام گفتگو تغییر کرد");
    } catch {
      toast.error("خطا در تغییر نام");
    }
  };

  const toggleArchive = async (id: string, archived: boolean) => {
    try {
      await api.updateConversation(id, { archived });
      setConversations(conversations.map((c) => (c.id === id ? { ...c, archived } : c)));
      toast.success(archived ? "گفتگو آرشیو شد" : "گفتگو از آرشیو خارج شد");
    } catch {
      toast.error("خطا در آرشیو");
    }
  };

  const deleteConversation = async (id: string) => {
    try {
      await api.deleteConversation(id);
      setConversations(conversations.filter((c) => c.id !== id));
      if (activeConversationId === id) {
        setActiveConversation(null);
        clearMessages(id);
      }
      toast.success("گفتگو حذف شد");
    } catch {
      toast.error("خطا در حذف");
    }
  };

  const go = (v: ViewId) => {
    setView(v);
    if (mobile) setSidebarOpen(false);
  };

  /* ───────── shared style tokens ─────────
   * gemini  → spacious rounded-FULL pills, airy gaps (Google Gemini menu)
   * chatgpt → slim compact rounded-lg rows, tight, monochrome (ChatGPT menu)
   * classic → the original GORBA grid cards
   */
  const pill = (active: boolean) =>
    cn(
      "group relative flex items-center transition-all cursor-pointer",
      collapsed
        ? "justify-center size-11 rounded-full mx-auto"
        : isGemini
          ? "w-full gap-3 rounded-full px-3.5 py-2.5"
          : isGpt
            ? "w-full gap-2.5 rounded-lg px-2.5 py-2"
            : "",
      active
        ? isGemini
          ? "bg-primary/15 text-primary"
          : isGpt
            ? "bg-accent text-foreground"
            : "border-primary/50 bg-primary/15 text-primary"
        : isClassic
          ? ""
          : "text-muted-foreground hover:bg-accent/70 hover:text-foreground"
    );

  const navLabel = (labelKey: string) =>
    collapsed ? null : (
      <span className={cn("truncate", isGemini ? "text-[13.5px] font-medium" : isGpt ? "text-[13px]" : "text-[10px]")}>
        {t[labelKey] ?? labelKey}
      </span>
    );

  const NavPill = ({ item }: { item: (typeof NAV_MAIN)[number] }) => {
    const Icon = item.icon;
    const active = view === item.id;
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <button onClick={() => go(item.id)} className={pill(active)} aria-label={t[item.labelKey] ?? item.labelKey}>
            <Icon className={cn("shrink-0", collapsed ? "size-5" : isGemini ? "size-5" : isGpt ? "size-4" : "size-[18px]")} />
            {navLabel(item.labelKey)}
          </button>
        </TooltipTrigger>
        <TooltipContent side={collapsed ? "left" : "bottom"} className="text-xs">
          {item.id === "chat" ? "گفتگو با GORBA" : `GORBA ${item.id.toUpperCase()}`}
        </TooltipContent>
      </Tooltip>
    );
  };

  const CollapseToggle = () =>
    mobile || isClassic ? null : (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className={cn("shrink-0 text-muted-foreground hover:text-foreground", collapsed && "mx-auto")}
            aria-label={collapsed ? "باز کردن منو" : "جمع کردن منو"}
            onClick={() => setSidebarCollapsed(!collapsed)}
          >
            {collapsed ? <PanelRightOpen className="size-5" /> : <PanelRightClose className="size-5" />}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="left" className="text-xs">
          {collapsed ? "باز کردن منو" : "جمع کردن منو"}
        </TooltipContent>
      </Tooltip>
    );

  const NewChatButton = () =>
    collapsed ? (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            onClick={newChat}
            size="icon"
            className={cn(
              "mx-auto size-11 rounded-full border-0 text-white",
              isGemini ? "gorba-grad-bg gorba-btn-glow" : "bg-primary"
            )}
            aria-label={t.newChat}
          >
            {isGemini ? <MessageSquarePlus className="size-5" /> : <PenLine className="size-4" />}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="left" className="text-xs">{t.newChat}</TooltipContent>
      </Tooltip>
    ) : (
      <Button
        onClick={newChat}
        className={cn(
          "w-full border-0 text-white font-bold",
          isGemini && "gorba-grad-bg gorba-btn-glow rounded-full h-11 text-sm justify-start px-4",
          isGpt && "bg-primary rounded-lg h-9 text-[13px] justify-start px-3 gap-2",
        )}
      >
        {isGemini ? <MessageSquarePlus className="size-5" /> : <PenLine className="size-4" />}
        {t.newChat}
      </Button>
    );

  const PersonalityChips = () =>
    collapsed ? null : (
      <div className="px-3 pt-2">
        <div className={cn("font-semibold text-muted-foreground mb-1.5 px-1", isGemini ? "text-[11px]" : "text-[10px]")}>
          {t.activePersonality}
        </div>
        <div className={cn("flex gap-1.5", isGemini ? "flex-wrap" : "grid grid-cols-4")}>
          {personalityList.map((p) => (
            <Tooltip key={p.id}>
              <TooltipTrigger asChild>
                <button
                  onClick={() => setPersonality(p.id)}
                  className={cn(
                    "flex items-center transition-all border",
                    isGemini
                      ? "gap-1.5 rounded-full px-2.5 py-1.5"
                      : "flex-col gap-0.5 rounded-lg py-2",
                    activePersonality === p.id
                      ? "border-transparent gorba-grad-bg text-white gorba-btn-glow"
                      : "border-border bg-gorba-surface2 text-muted-foreground hover:text-foreground hover:border-primary/40"
                  )}
                >
                  <span className={cn("leading-none", isGemini ? "text-sm" : "text-base")}>{p.emoji}</span>
                  <span className={cn("font-medium", isGemini ? "text-[11px]" : "text-[10px]")}>{p.name}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="text-xs">
                {p.tagline}
              </TooltipContent>
            </Tooltip>
          ))}
        </div>
      </div>
    );

  const ConversationRow = ({ c }: { c: (typeof conversations)[number] }) => {
    const active = activeConversationId === c.id && view === "chat";
    return (
      <div
        className={cn(
          "group flex items-center gap-1 cursor-pointer transition-all",
          collapsed ? "justify-center" : isGemini ? "rounded-full ps-2.5 pe-1.5 py-2.5" : isGpt ? "rounded-lg ps-2 pe-1 py-2" : "rounded-lg ps-2 pe-1 py-2",
          active
            ? isClassic
              ? "bg-primary/15 border border-primary/30"
              : "bg-primary/15 text-primary"
            : isClassic
              ? "hover:bg-accent/60 border border-transparent"
              : "hover:bg-accent/70"
        )}
        onClick={() => openConversation(c.id)}
      >
        <span className="text-sm shrink-0">
          {personalityList.find((p) => p.id === c.personality)?.emoji ?? "🐱"}
        </span>
        {!collapsed && (
          <>
            <div className="flex-1 min-w-0">
              <div className={cn("font-medium truncate", isGemini ? "text-[13px]" : "text-[12.5px]")}>{c.title}</div>
              {!isGpt && (
                <div className="text-[10px] text-muted-foreground">
                  {relativeTimeFa(c.updatedAt, settings.persianDigits)}
                </div>
              )}
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7 opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100"
                  aria-label="گزینه‌های گفتگو"
                >
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="text-sm">
                <DropdownMenuItem
                  onClick={(e) => {
                    e.stopPropagation();
                    setRenameTarget({ id: c.id, title: c.title });
                    setRenameValue(c.title);
                    setRenameOpen(true);
                  }}
                >
                  <Pencil className="size-4 me-2" />
                  تغییر نام
                </DropdownMenuItem>
                <DropdownMenuItem onClick={(e) => { e.stopPropagation(); toggleArchive(c.id, !c.archived); }}>
                  {c.archived ? (
                    <ArchiveRestore className="size-4 me-2" />
                  ) : (
                    <Archive className="size-4 me-2" />
                  )}
                  {c.archived ? "خروج از آرشیو" : "آرشیو"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDeleteTarget(c.id);
                  }}
                >
                  <Trash2 className="size-4 me-2" />
                  حذف
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </div>
    );
  };

  const FooterButtons = () => (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            onClick={() => go("projects")}
            className={cn(pill(view === "projects"))}
            aria-label={t.projects}
          >
            <FolderKanban className={cn("shrink-0", collapsed ? "size-5" : isGemini ? "size-5" : "size-4")} />
            {!collapsed && <span className={cn("truncate", isGemini ? "text-[13.5px] font-medium" : "text-[13px]")}>{t.projects}</span>}
          </button>
        </TooltipTrigger>
        <TooltipContent side={collapsed ? "left" : "top"} className="text-xs">{t.projects}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            onClick={() => go("settings")}
            className={cn(pill(view === "settings"))}
            aria-label={t.settings}
          >
            <Settings2 className={cn("shrink-0", collapsed ? "size-5" : isGemini ? "size-5" : "size-4")} />
            {!collapsed && <span className={cn("truncate", isGemini ? "text-[13.5px] font-medium" : "text-[13px]")}>{t.settings}</span>}
          </button>
        </TooltipTrigger>
        <TooltipContent side={collapsed ? "left" : "top"} className="text-xs">{t.settings}</TooltipContent>
      </Tooltip>
    </>
  );

  /* ───────── CLASSIC (original grid layout) ───────── */
  if (isClassic) {
    return (
      <div className="flex flex-col h-full gorba-glass border-s" data-sidebar>
        <div className="flex items-center gap-3 px-4 pt-4 pb-2">
          <GorbaLogo size={44} glow />
          <div className="flex-1 min-w-0">
            <div className="font-black text-lg leading-tight gorba-grad-text">{t.appName}</div>
            <div className="text-[11px] text-muted-foreground truncate">{t.slogan}</div>
          </div>
          {mobile && (
            <Button variant="ghost" size="icon" onClick={() => setSidebarOpen(false)} aria-label={t.closeMenu}>
              <X className="size-5" />
            </Button>
          )}
        </div>

        <div className="px-3 pt-2">
          <Button onClick={newChat} className="w-full gorba-grad-bg gorba-btn-glow text-white border-0 h-11 text-sm font-bold">
            <MessageSquarePlus className="size-5" />
            {t.newChat}
          </Button>
        </div>

        <div className="px-3 pt-2 relative">
          <Search className="size-4 absolute top-1/2 -translate-y-1/2 end-6 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t.searchConversations}
            className="h-9 text-sm bg-transparent ps-9"
          />
        </div>

        <PersonalityChips />

        <div className="px-3 pt-3 grid grid-cols-4 gap-1.5">
          {NAV_MAIN.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <Tooltip key={item.id}>
                <TooltipTrigger asChild>
                  <button
                    onClick={() => go(item.id)}
                    className={cn(
                      "flex flex-col items-center gap-1 rounded-lg py-2 transition-all border",
                      active
                        ? "border-primary/50 bg-primary/15 text-primary"
                        : "border-transparent text-muted-foreground hover:text-foreground hover:bg-accent/60"
                    )}
                  >
                    <Icon className="size-[18px]" />
                    <span className="text-[10px]">{t[item.labelKey] ?? item.labelKey}</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom" className="text-xs">
                  {item.id === "chat" ? "گفتگو با GORBA" : `GORBA ${item.id.toUpperCase()}`}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>

        <div className="flex items-center justify-between px-4 pt-4 pb-1">
          <span className="text-xs font-bold text-muted-foreground flex items-center gap-1.5">
            <LayoutGrid className="size-3.5" />
            {showArchived ? t.archive : t.conversations}
          </span>
          <button
            onClick={() => setShowArchived(!showArchived)}
            className="text-[11px] text-muted-foreground hover:text-foreground transition-colors"
          >
            {showArchived ? "بازگشت" : t.archive}
          </button>
        </div>

        <ScrollArea className="flex-1 min-h-0 px-2 pb-2">
          {filtered.length === 0 ? (
            <div className="text-center text-xs text-muted-foreground py-8 px-4">
              {searchQuery ? "چیزی پیدا نشد" : showArchived ? "آرشیو خالی است" : "اولین گفتگو را شروع کن!"}
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              {filtered.map((c) => (
                <ConversationRow key={c.id} c={c} />
              ))}
            </div>
          )}
        </ScrollArea>

        <div className="border-t p-3 flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="flex-1 justify-start text-sm"
            onClick={() => go("projects")}
          >
            <FolderKanban className="size-4 me-2" />
            {t.projects}
          </Button>
          <Button variant="ghost" size="icon" aria-label="تنظیمات" onClick={() => go("settings")}>
            <Settings2 className="size-4" />
          </Button>
        </div>

        <RenameDialog />
        <DeleteDialog />
      </div>
    );
  }

  /* ───────── GEMINI / CHATGPT (vertical list menus) ───────── */
  return (
    <div
      className={cn(
        "flex flex-col h-full border-s",
        isGemini ? "gorba-glass" : "bg-background dark:bg-[#161618] text-foreground",
        isGpt && "border-border/60"
      )}
      data-sidebar
    >
      {/* header */}
      <div className={cn("flex items-center", collapsed ? "flex-col gap-2 pt-3 px-2" : "gap-2 px-3 pt-3.5 pb-1")}>
        <CollapseToggle />
        <div className={cn("flex items-center min-w-0", collapsed ? "justify-center" : "gap-2.5 flex-1")}>
          <GorbaLogo size={collapsed ? 36 : 38} glow={isGemini} />
          {!collapsed && (
            <div className="min-w-0">
              <div className={cn("font-black leading-tight gorba-grad-text", isGemini ? "text-base" : "text-sm")}>{t.appName}</div>
              {isGemini && <div className="text-[10.5px] text-muted-foreground truncate">{t.slogan}</div>}
            </div>
          )}
        </div>
        {mobile && (
          <Button variant="ghost" size="icon" onClick={() => setSidebarOpen(false)} aria-label={t.closeMenu}>
            <X className="size-5" />
          </Button>
        )}
      </div>

      {/* new chat + search */}
      <div className={cn("px-3 pt-2 flex flex-col gap-2", collapsed && "items-center")}>
        <NewChatButton />
        {!collapsed && (
          <div className="relative">
            {isGpt ? (
              <Search className="size-4 absolute top-1/2 -translate-y-1/2 start-2.5 text-muted-foreground" />
            ) : (
              <Search className="size-4 absolute top-1/2 -translate-y-1/2 end-3.5 text-muted-foreground" />
            )}
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchConversations}
              className={cn(
                "text-[13px] bg-transparent",
                isGemini ? "h-10 rounded-full ps-9 pe-4 border-border/70" : "h-8 rounded-lg ps-8 pe-3"
              )}
            />
          </div>
        )}
      </div>

      {/* personalities */}
      <PersonalityChips />

      {/* nav pills */}
      <div className={cn("flex flex-col gap-0.5", collapsed ? "px-2 pt-3" : "px-3 pt-3")}>
        {NAV_MAIN.map((item) => (
          <NavPill key={item.id} item={item} />
        ))}
      </div>

      {/* conversations */}
      <div className={cn("flex items-center justify-between", collapsed ? "justify-center pt-4" : "px-4 pt-4 pb-1")}>
        {!collapsed && (
          <span className={cn("font-bold text-muted-foreground", isGemini ? "text-[11.5px]" : "text-[10.5px]")}>
            {showArchived ? t.archive : isGemini ? "گفتگوهای اخیر" : t.conversations}
          </span>
        )}
        {!collapsed && (
          <button
            onClick={() => setShowArchived(!showArchived)}
            className="text-[11px] text-muted-foreground hover:text-foreground transition-colors"
          >
            {showArchived ? "بازگشت" : t.archive}
          </button>
        )}
      </div>

      <ScrollArea className={cn("flex-1 min-h-0 pb-2", collapsed ? "px-2" : "px-2")}>
        {filtered.length === 0 ? (
          !collapsed && (
            <div className="text-center text-xs text-muted-foreground py-8 px-4">
              {searchQuery ? "چیزی پیدا نشد" : showArchived ? "آرشیو خالی است" : "اولین گفتگو را شروع کن!"}
            </div>
          )
        ) : (
          <div className="flex flex-col gap-0.5">
            {filtered.slice(0, collapsed ? 0 : 40).map((c) => (
              <ConversationRow key={c.id} c={c} />
            ))}
          </div>
        )}
      </ScrollArea>

      {/* footer */}
      <div className={cn("border-t p-2 flex flex-col gap-0.5", collapsed ? "items-center px-2" : "px-3")}>
        <FooterButtons />
      </div>

      <RenameDialog />
      <DeleteDialog />
    </div>
  );

  /* ───────── shared dialogs (defined as inline components) ───────── */
  function RenameDialog() {
    return (
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>تغییر نام گفتگو</DialogTitle>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            placeholder="نام جدید..."
            onKeyDown={(e) => e.key === "Enter" && renameConversation()}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRenameOpen(false)}>
              انصراف
            </Button>
            <Button onClick={renameConversation}>ذخیره</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  function DeleteDialog() {
    return (
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>حذف گفتگو؟</AlertDialogTitle>
            <AlertDialogDescription>
              این گفتگو و همه پیام‌هایش برای همیشه حذف می‌شود.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>انصراف</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                if (deleteTarget) deleteConversation(deleteTarget);
                setDeleteTarget(null);
              }}
            >
              حذف
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }
}

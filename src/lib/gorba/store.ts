"use client";

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import {
  DEFAULT_SETTINGS,
  GORBASettings,
  ConversationDTO,
  ChatMessageDTO,
  ProjectDTO,
  MemoryItemDTO,
  ViewId,
  PersonalityId,
  LanguageStyle,
  UserInfo,
  UserServices,
} from "./types";

interface GORBAState {
  // ── settings ──
  settings: GORBASettings;
  setSettings: (patch: Partial<GORBASettings>) => void;
  resetSettings: () => void;

  // ── navigation ──
  view: ViewId;
  setView: (v: ViewId) => void;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  /** دسکتاپ: منوی جمع‌شده (فقط آیکن) — در سبک جمنای/چت‌جی‌پی‌تی */
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (v: boolean) => void;

  // ── chat ──
  conversations: ConversationDTO[];
  activeConversationId: string | null;
  messages: Record<string, ChatMessageDTO[]>;
  loadingConversations: boolean;
  streaming: boolean;
  activePersonality: PersonalityId;
  activeLanguageStyle: LanguageStyle;
  searchQuery: string;

  setConversations: (c: ConversationDTO[]) => void;
  setLoadingConversations: (v: boolean) => void;
  setActiveConversation: (id: string | null) => void;
  setMessages: (convId: string, msgs: ChatMessageDTO[]) => void;
  moveMessages: (fromId: string, toId: string) => void;
  appendMessage: (convId: string, msg: ChatMessageDTO) => void;
  updateMessage: (convId: string, msgId: string, patch: Partial<ChatMessageDTO>) => void;
  removeMessage: (convId: string, msgId: string) => void;
  clearMessages: (convId: string) => void;
  setStreaming: (v: boolean) => void;
  setPersonality: (p: PersonalityId) => void;
  setLanguageStyle: (s: LanguageStyle) => void;
  setSearchQuery: (q: string) => void;

  // ── projects ──
  projects: ProjectDTO[];
  setProjects: (p: ProjectDTO[]) => void;
  activeProjectId: string | null;
  setActiveProjectId: (id: string | null) => void;

  // ── auth ──
  user: UserInfo | null;
  services: UserServices | null;
  authChecked: boolean;
  setUser: (u: UserInfo | null) => void;
  setServices: (s: UserServices | null) => void;
  setAuthChecked: (v: boolean) => void;

  // ── memories ──
  memories: MemoryItemDTO[];
  setMemories: (m: MemoryItemDTO[]) => void;
}

export const useGORBA = create<GORBAState>()(
  persist(
    (set) => ({
      settings: DEFAULT_SETTINGS,
      setSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
      resetSettings: () => set({ settings: DEFAULT_SETTINGS }),

      view: "chat",
      setView: (v) => set({ view: v }),
      sidebarOpen: false,
      setSidebarOpen: (open) => set({ sidebarOpen: open }),
      sidebarCollapsed: false,
      setSidebarCollapsed: (v) => set({ sidebarCollapsed: v }),

      conversations: [],
      activeConversationId: null,
      messages: {},
      loadingConversations: false,
      streaming: false,
      activePersonality: DEFAULT_SETTINGS.defaultPersonality,
      activeLanguageStyle: DEFAULT_SETTINGS.languageStyle,
      searchQuery: "",

      setConversations: (c) => set({ conversations: c }),
      setLoadingConversations: (v) => set({ loadingConversations: v }),
      setActiveConversation: (id) => set({ activeConversationId: id }),
      setMessages: (convId, msgs) => set((s) => ({ messages: { ...s.messages, [convId]: msgs } })),
      appendMessage: (convId, msg) =>
        set((s) => ({
          messages: { ...s.messages, [convId]: [...(s.messages[convId] ?? []), msg] },
        })),
      updateMessage: (convId, msgId, patch) =>
        set((s) => ({
          messages: {
            ...s.messages,
            [convId]: (s.messages[convId] ?? []).map((m) =>
              m.id === msgId ? { ...m, ...patch } : m
            ),
          },
        })),
      removeMessage: (convId, msgId) =>
        set((s) => ({
          messages: {
            ...s.messages,
            [convId]: (s.messages[convId] ?? []).filter((m) => m.id !== msgId),
          },
        })),
      /** move the whole message list of one conversation to another id
       *  (self-heal: server auto-created a conversation after a stale id) */
      moveMessages: (fromId, toId) =>
        set((s) => {
          const msgs = s.messages[fromId] ?? [];
          const next = { ...s.messages };
          delete next[fromId];
          next[toId] = msgs;
          return { messages: next };
        }),
      clearMessages: (convId) =>
        set((s) => {
          const next = { ...s.messages };
          delete next[convId];
          return { messages: next };
        }),
      setStreaming: (v) => set({ streaming: v }),
      setPersonality: (p) => set({ activePersonality: p }),
      setLanguageStyle: (s2) => set({ activeLanguageStyle: s2 }),
      setSearchQuery: (q) => set({ searchQuery: q }),

      projects: [],
      setProjects: (p) => set({ projects: p }),
      activeProjectId: null,
      setActiveProjectId: (id) => set({ activeProjectId: id }),

      // ── auth ──
      user: null,
      services: null,
      authChecked: false,
      setUser: (u) => set({ user: u }),
      setServices: (s) => set({ services: s }),
      setAuthChecked: (v) => set({ authChecked: v }),

      memories: [],
      setMemories: (m) => set({ memories: m }),
    }),
    {
      name: "gorba-ai-state",
      version: 1, // v1: menuStyle (+ هر تنظیم آینده) به تنظیمات ذخیره‌شده قبلی اضافه می‌شود
      storage: createJSONStorage(() => localStorage),
      // old persisted settings objects miss newly added fields — merge the
      // defaults UNDER them so «سبک منو» and friends always have a value
      migrate: (state: unknown) => {
        const s = (state ?? {}) as { settings?: Partial<GORBASettings> } & Record<string, unknown>;
        return { ...s, settings: { ...DEFAULT_SETTINGS, ...(s.settings ?? {}) } };
      },
      partialize: (s) => ({
        // Privacy mode: only keep essential preferences locally
        settings: s.settings,
        activePersonality: s.settings.privacyMode ? DEFAULT_SETTINGS.defaultPersonality : s.activePersonality,
        activeLanguageStyle: s.settings.privacyMode ? DEFAULT_SETTINGS.languageStyle : s.activeLanguageStyle,
        activeProjectId: s.settings.privacyMode ? null : s.activeProjectId,
        sidebarCollapsed: s.sidebarCollapsed,
      }),
    }
  )
);

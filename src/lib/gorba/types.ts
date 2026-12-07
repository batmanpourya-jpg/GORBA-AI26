export type PersonalityId = "gorba" | "ustad" | "rafigh" | "creative";

export type LanguageStyle = "casual" | "formal" | "english" | "bilingual";

export type ResponseLength = "short" | "medium" | "long";

/** صفحه‌ی گفتگو چقدر پهنا باشد — حالت میانه پیش‌فرض است */
export type LayoutMode = "compact" | "medium" | "wide";

export type ViewId =
  | "chat"
  | "image"
  | "video"
  | "code"
  | "game"
  | "voice"
  | "tools"
  | "projects"
  | "settings";

/** سبک منو — پیش‌فرض سبک جمنای (پیشنهاد خود کاربر) */
export type MenuStyle = "gemini" | "chatgpt" | "classic";

export type AccentColor =
  | "violet"
  | "blue"
  | "emerald"
  | "rose"
  | "amber"
  | "cyan";

export interface GORBASettings {
  uiLang: "fa" | "en";
  languageStyle: LanguageStyle;
  defaultPersonality: PersonalityId;
  themeMode: "light" | "dark" | "system";
  accent: AccentColor;
  responseLength: ResponseLength;
  humorLevel: number; // 0..100
  jalaliCalendar: boolean;
  persianDigits: boolean;
  fontSize: number; // px
  layoutMode: LayoutMode;
  reduceMotion: boolean;
  saveHistory: boolean;
  soundEnabled: boolean;
  voiceAutoRead: boolean;
  notifications: boolean;
  privacyMode: boolean;
  chatModel: string;
  imageModel: string;
  imageDefaultSize: string;
  imageDefaultCount: number;
  videoDefaultDuration: number;
  codeDefaultLanguage: string;
  menuStyle: MenuStyle;
}

export const DEFAULT_SETTINGS: GORBASettings = {
  uiLang: "fa",
  languageStyle: "casual",
  defaultPersonality: "gorba",
  themeMode: "dark",
  accent: "violet",
  responseLength: "medium",
  humorLevel: 60,
  jalaliCalendar: true,
  persianDigits: true,
  fontSize: 15,
  layoutMode: "medium",
  reduceMotion: false,
  saveHistory: true,
  soundEnabled: true,
  voiceAutoRead: false,
  notifications: true,
  privacyMode: false,
  chatModel: "glm-4.6",
  imageModel: "default",
  imageDefaultSize: "1024x1024",
  imageDefaultCount: 1,
  videoDefaultDuration: 5,
  codeDefaultLanguage: "typescript",
  menuStyle: "gemini",
};

export interface AttachmentMeta {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: "image" | "text" | "binary";
  extractedText?: string;
  dataUrl?: string;
  truncated?: boolean;
  note?: string;
}

export type ChatAttachment = AttachmentMeta;

export interface ChatMessageDTO {
  id: string;
  conversationId: string;
  role: "user" | "assistant" | "system";
  content: string;
  personality?: string | null;
  model?: string | null;
  rating?: number | null;
  attachments?: ChatAttachment[] | null;
  createdAt?: string;
  streaming?: boolean;
  webSources?: WebSource[];
}

export interface ConversationDTO {
  id: string;
  title: string;
  personality: string;
  languageStyle: string;
  archived: boolean;
  projectId?: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
}

export interface ProjectDTO {
  id: string;
  name: string;
  description?: string | null;
  color: string;
  settings?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryItemDTO {
  id: string;
  content: string;
  source: string;
  createdAt: string;
}

export interface WebSource {
  url: string;
  name: string;
  snippet?: string;
  host_name?: string;
  date?: string;
}

export interface ToolField {
  id: string;
  label: string;
  type: "text" | "textarea" | "select" | "number";
  placeholder?: string;
  options?: { value: string; label: string }[];
  default?: string;
  required?: boolean;
  hidden?: boolean;
}

export interface ToolDef {
  id: string;
  title: string;
  titleEn: string;
  description: string;
  icon: string;
  category:
    | "writing"
    | "analysis"
    | "productivity"
    | "dev"
    | "learning"
    | "media";
  fields: ToolField[];
  systemPrompt: (values: Record<string, string>) => string;
  outputHint?: string;
}

export interface UserInfo {
  id: string;
  email: string;
  name: string;
}

export interface UserServices {
  ttsVoice: string;
  ttsSpeed: number;
  userNameForChat: string;
}

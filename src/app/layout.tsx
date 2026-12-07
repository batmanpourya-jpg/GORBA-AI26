import type { Metadata, Viewport } from "next";
import "./globals.css";
import "katex/dist/katex.min.css";
import { Toaster } from "@/components/ui/all";
import { GORBAProviders } from "@/components/gorba/providers";

export const metadata: Metadata = {
  metadataBase: new URL("https://preview-chat-812d2aae-0404-4f53-8c0b-c0e4496fbb02.space-z.ai"),
  title: "GORBA AI — هوشمندی به سبک خودمون",
  applicationName: "GORBA AI",
  description:
    "دستیار هوش مصنوعی ایرانی GORBA AI؛ گفتگوی هوشمند با چهار شخصیت، ساخت تصویر و ویدیو، برنامه‌نویسی، بازی‌سازی و ابزارهای هوشمند — به فارسی و انگلیسی.",
  keywords: [
    "GORBA AI",
    "هوش مصنوعی",
    "دستیار هوشمند",
    "چت هوش مصنوعی فارسی",
    "تولید تصویر",
    "ساخت ویدیو",
  ],
  appleWebApp: {
    capable: true,
    title: "GORBA AI",
    statusBarStyle: "black-translucent",
  },
  openGraph: {
    title: "GORBA AI — هوشمندی به سبک خودمون",
    description: "دستیار هوش مصنوعی ایرانی با چهار شخصیت و ابزارهای خلاقانه",
    siteName: "GORBA AI",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0d0b17" },
    { media: "(prefers-color-scheme: light)", color: "#fafafa" },
  ],
  width: "device-width",
  initialScale: 1,
  // mobile keyboard MUST shrink the layout (not float over it) — otherwise
  // the chat looks unscrollable/covered on Android — the user's N-3 bug
  interactiveWidget: "resizes-content",
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fa" dir="rtl" suppressHydrationWarning>
      <body className="antialiased bg-background text-foreground">
        <GORBAProviders>{children}</GORBAProviders>
        <Toaster position="top-center" dir="rtl" closeButton richColors />
      </body>
    </html>
  );
}

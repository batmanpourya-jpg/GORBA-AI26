"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Video as VideoIcon,
  Image as ImageIcon,
  AudioLines,
  Trash2,
  Loader2,
  Clapperboard,
  Palette,
  Mic,
} from "lucide-react";
import { Button } from "@/components/ui/all";
import { ScrollArea } from "@/components/ui/all";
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
import { useGORBA } from "@/lib/gorba/store";
import { api } from "@/lib/gorba/api-client";
import { uiLabels } from "@/lib/gorba/localize";
import { listVoiceOuts, deleteVoiceOut, type VoiceOut } from "@/lib/gorba/av";
import { g2j } from "@/lib/gorba/localize";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

type LibTab = "video" | "image" | "audio";

interface VideoRow {
  id: string;
  prompt: string;
  status: string;
  resultUrl: string | null;
  progress: { stage?: string; note?: string } | null;
  createdAt: string;
}

interface ImageRow {
  id: string;
  prompt: string;
  createdAt: string;
}

/** یک تاریخ شمسی کوتاه — «۲۴ آبان» */
function jalaliShort(iso: string, fa: boolean): string {
  try {
    const d = new Date(iso);
    const [jy, jm, jd] = g2j(d.getFullYear(), d.getMonth() + 1, d.getDate());
    const months = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
    const yy = jy % 100;
    const s = `${jd} ${months[jm - 1]}${yy > 0 ? ` · ${yy}` : ""}`.trim();
    return fa ? faDigitsStr(s) : s;
  } catch {
    return "";
  }
}

function faDigitsStr(s: string): string {
  const faDigits = "۰۱۲۳۴۵۶۷۸۹";
  return s.replace(/\d/g, (x) => faDigits[Number(x)]);
}

export function LibraryView() {
  const { settings, setView } = useGORBA();
  const t = uiLabels(settings.uiLang);

  const [tab, setTab] = useState<LibTab>("video");
  const [videos, setVideos] = useState<VideoRow[] | null>(null);
  const [images, setImages] = useState<ImageRow[] | null>(null);
  const [audios, setAudios] = useState<VoiceOut[] | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: LibTab; id: string; title?: string } | null>(null);
  const [objectUrls, setObjectUrls] = useState<string[]>([]);
  const urlsRef = useRef<string[]>([]);

  const trackUrl = useCallback((blob: Blob) => {
    const url = URL.createObjectURL(blob);
    urlsRef.current.push(url);
    setObjectUrls(urlsRef.current.slice());
    return url;
  }, []);

  useEffect(() => {
    return () => {
      for (const u of urlsRef.current) URL.revokeObjectURL(u);
      urlsRef.current = [];
    };
  }, []);

  const loadVideos = useCallback(async () => {
    try {
      const list = await api.listVideos();
      setVideos(list as VideoRow[]);
    } catch {
      setVideos([]);
    }
  }, []);

  const loadImages = useCallback(async () => {
    try {
      const list = await api.listImages();
      setImages(list as ImageRow[]);
    } catch {
      setImages([]);
    }
  }, []);

  const loadAudios = useCallback(async () => {
    try {
      const list = await listVoiceOuts();
      setAudios(list.slice().reverse()); // newest first
    } catch {
      setAudios([]);
    }
  }, []);

  useEffect(() => {
    if (tab === "video") void loadVideos();
    if (tab === "image") void loadImages();
    if (tab === "audio") void loadAudios();
  }, [tab, loadVideos, loadImages, loadAudios]);

  const doDelete = async () => {
    if (!deleteTarget) return;
    const { kind, id } = deleteTarget;
    setDeleteTarget(null);
    try {
      if (kind === "video") {
        await api.deleteVideo(id);
        setVideos((v) => v?.filter((x) => x.id !== id) ?? null);
      } else if (kind === "image") {
        await api.deleteImageAsset(id);
        setImages((v) => v?.filter((x) => x.id !== id) ?? null);
      } else {
        await deleteVoiceOut(id);
        setAudios((v) => v?.filter((x) => x.id !== id) ?? null);
      }
      toast.success(t.libraryDeleted);
    } catch {
      toast.error("حذف ناموفق بود — دوباره تلاش کن");
    }
  };

  const tabs: { id: LibTab; label: string; icon: typeof VideoIcon; count: number }[] = [
    { id: "video", label: t.libraryVideos, icon: VideoIcon, count: videos?.length ?? 0 },
    { id: "image", label: t.libraryImages, icon: ImageIcon, count: images?.length ?? 0 },
    { id: "audio", label: t.libraryAudio, icon: AudioLines, count: audios?.length ?? 0 },
  ];

  return (
    <div className="h-full flex flex-col">
      {/* header */}
      <div className="px-4 lg:px-8 pt-6 pb-3 border-b border-border/60">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-xl font-black gorba-grad-text flex items-center gap-2">
              <LibraryGlyph />
              {t.titleLibrary}
            </h1>
            <p className="text-xs text-muted-foreground mt-1">
              همه‌چیزی که ساختی اینجاست — ویدیو، عکس و صدا؛ هر کدوم رو خواستی پاک کن
            </p>
          </div>
          <div className="flex gap-1.5 flex-wrap">
            {tabs.map((tb) => (
              <button
                key={tb.id}
                onClick={() => setTab(tb.id)}
                className={cn(
                  "flex items-center gap-1.5 text-[13px] font-bold rounded-full px-4 py-2 transition-all border",
                  tab === tb.id
                    ? "gorba-grad-bg text-white border-transparent gorba-btn-glow"
                    : "border-border text-muted-foreground hover:text-foreground hover:border-primary/40"
                )}
              >
                <tb.icon className="size-4" />
                {tb.label}
                {tb.count > 0 && (
                  <span
                    className={cn(
                      "text-[10px] rounded-full px-1.5 py-0.5",
                      tab === tb.id ? "bg-white/25" : "bg-accent"
                    )}
                  >
                    {settings.persianDigits ? tb.count.toLocaleString("fa-IR") : tb.count}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* content */}
      <ScrollArea className="flex-1 min-h-0">
        <div className="px-4 lg:px-8 py-5">
          {tab === "video" && (
            <VideoTab
              videos={videos}
              onDelete={(v) => setDeleteTarget({ kind: "video", id: v.id, title: v.prompt })}
              onGoStudio={() => setView("video")}
              emptyText={t.libraryEmptyV}
              fa={settings.persianDigits}
            />
          )}
          {tab === "image" && (
            <ImageTab
              images={images}
              onDelete={(im) => setDeleteTarget({ kind: "image", id: im.id, title: im.prompt })}
              onGoStudio={() => setView("image")}
              emptyText={t.libraryEmptyI}
              fa={settings.persianDigits}
            />
          )}
          {tab === "audio" && (
            <AudioTab
              audios={audios}
              trackUrl={trackUrl}
              onDelete={(a) => setDeleteTarget({ kind: "audio", id: a.id, title: a.text })}
              onGoStudio={() => setView("voice")}
              emptyText={t.libraryEmptyA}
              fa={settings.persianDigits}
            />
          )}
        </div>
      </ScrollArea>

      {/* delete confirm */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.libraryDelete}؟</AlertDialogTitle>
            <AlertDialogDescription>
              «{(deleteTarget?.title ?? "").slice(0, 60) || "بدون عنوان"}» برای همیشه حذف می‌شود و برگشت‌پذیر نیست.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>انصراف</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={doDelete}
            >
              حذف
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/* ───────────────── tabs ───────────────── */

function VideoTab({
  videos,
  onDelete,
  onGoStudio,
  emptyText,
  fa,
}: {
  videos: VideoRow[] | null;
  onDelete: (v: VideoRow) => void;
  onGoStudio: () => void;
  emptyText: string;
  fa: boolean;
}) {
  if (!videos)
    return (
      <div className="flex items-center justify-center py-24 text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  if (videos.length === 0)
    return <EmptyState icon={Clapperboard} text={emptyText} actionLabel="GORBA VIDEO" onAction={onGoStudio} />;
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
      {videos.map((v) => (
        <div key={v.id} className="group rounded-2xl border border-border/70 bg-gorba-surface2 overflow-hidden">
          <div className="aspect-video bg-black/40 relative">
            {v.status === "done" && v.resultUrl ? (
              <video src={v.resultUrl} controls className="w-full h-full object-contain" preload="metadata" />
            ) : v.status === "failed" ? (
              <div className="w-full h-full flex items-center justify-center text-destructive text-xs px-4 text-center">
                {v.progress?.note || "ساخت ناموفق بود"}
              </div>
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-muted-foreground text-xs">
                <Loader2 className="size-5 animate-spin" />
                <span className="px-4 text-center">{v.progress?.note || "در حال ساخت…"}</span>
              </div>
            )}
          </div>
          <div className="p-3">
            <div className="text-[13px] font-bold line-clamp-2 leading-5">{v.prompt}</div>
            <div className="flex items-center justify-between mt-2">
              <span className="text-[10.5px] text-muted-foreground">{jalaliShort(v.createdAt, fa)}</span>
              <Button
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground hover:text-destructive"
                aria-label="حذف ویدیو"
                onClick={() => onDelete(v)}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function ImageTab({
  images,
  onDelete,
  onGoStudio,
  emptyText,
  fa,
}: {
  images: ImageRow[] | null;
  onDelete: (im: ImageRow) => void;
  onGoStudio: () => void;
  emptyText: string;
  fa: boolean;
}) {
  if (!images)
    return (
      <div className="flex items-center justify-center py-24 text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  if (images.length === 0)
    return <EmptyState icon={Palette} text={emptyText} actionLabel="GORBA IMAGE" onAction={onGoStudio} />;
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
      {images.map((im) => (
        <div key={im.id} className="group rounded-2xl border border-border/70 bg-gorba-surface2 overflow-hidden">
          <div className="aspect-square bg-black/30 relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/assets/${im.id}`} alt={im.prompt} className="w-full h-full object-cover" loading="lazy" />
            <Button
              variant="secondary"
              size="icon"
              className="absolute top-2 end-2 size-8 rounded-full opacity-0 group-hover:opacity-100 transition-opacity bg-background/80 backdrop-blur hover:text-destructive"
              aria-label="حذف عکس"
              onClick={() => onDelete(im)}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
          <div className="p-2.5">
            <div className="text-[12px] font-bold line-clamp-1">{im.prompt}</div>
            <div className="text-[10px] text-muted-foreground mt-0.5">{jalaliShort(im.createdAt, fa)}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

function AudioTab({
  audios,
  trackUrl,
  onDelete,
  onGoStudio,
  emptyText,
  fa,
}: {
  audios: VoiceOut[] | null;
  trackUrl: (b: Blob) => string;
  onDelete: (a: VoiceOut) => void;
  onGoStudio: () => void;
  emptyText: string;
  fa: boolean;
}) {
  if (!audios)
    return (
      <div className="flex items-center justify-center py-24 text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  if (audios.length === 0)
    return <EmptyState icon={Mic} text={emptyText} actionLabel="استودیو صدا" onAction={onGoStudio} />;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {audios.map((a) => (
        <div key={a.id} className="rounded-2xl border border-border/70 bg-gorba-surface2 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="text-[13px] font-bold line-clamp-2 leading-5 flex-1">{a.text}</div>
            <Button
              variant="ghost"
              size="icon"
              className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
              aria-label="حذف فایل صوتی"
              onClick={() => onDelete(a)}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
          {a.blob ? (
            <audio src={trackUrl(a.blob)} controls className="w-full mt-3 h-9" preload="metadata" />
          ) : (
            <div className="text-[11px] text-muted-foreground mt-2">فایل صوتی در دسترس نیست</div>
          )}
          <div className="text-[10.5px] text-muted-foreground mt-2">
            {jalaliShort(new Date(a.createdAt).toISOString(), fa)}
          </div>
        </div>
      ))}
    </div>
  );
}

function EmptyState({
  icon: Icon,
  text,
  actionLabel,
  onAction,
}: {
  icon: typeof VideoIcon;
  text: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-24 text-center gap-3">
      <div className="size-16 rounded-full bg-accent/60 flex items-center justify-center">
        <Icon className="size-7 text-muted-foreground" />
      </div>
      <p className="text-sm text-muted-foreground max-w-xs">{text}</p>
      <Button onClick={onAction} className="gorba-grad-bg text-white border-0 rounded-full">
        {actionLabel}
      </Button>
    </div>
  );
}

function LibraryGlyph() {
  return (
    <span className="inline-flex size-8 rounded-xl gorba-grad-bg gorba-btn-glow items-center justify-center">
      <VideoIcon className="size-4 text-white" />
    </span>
  );
}

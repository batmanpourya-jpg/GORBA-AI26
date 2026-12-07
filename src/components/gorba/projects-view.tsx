"use client";

import { useEffect, useState } from "react";
import {
  FolderKanban,
  Plus,
  Trash2,
  Pencil,
  BrainCircuit,
  Save,
  MessageSquarePlus,
  CheckCircle2,
  Info,
} from "lucide-react";
import { Button } from "@/components/ui/all";
import { Input } from "@/components/ui/all";
import { Textarea } from "@/components/ui/all";
import { Label } from "@/components/ui/all";
import { ScrollArea } from "@/components/ui/all";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import { api } from "@/lib/gorba/api-client";
import { useGORBA } from "@/lib/gorba/store";
import { ProjectDTO } from "@/lib/gorba/types";
import { toast } from "sonner";
import { relativeTimeFa } from "@/lib/gorba/localize";

export function ProjectsView() {
  const {
    projects,
    setProjects,
    activeProjectId,
    setActiveProjectId,
    conversations,
    setConversations,
    memories,
    setMemories,
    setMessages,
    setActiveConversation,
    setView,
    settings,
  } = useGORBA();

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [editTarget, setEditTarget] = useState<ProjectDTO | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectDTO | null>(null);
  const [memoryInput, setMemoryInput] = useState("");

  useEffect(() => {
    api
      .listProjects()
      .then(setProjects)
      .catch(() => undefined);
    api
      .listMemories()
      .then(setMemories)
      .catch(() => undefined);
  }, [setProjects, setMemories]);

  const createProject = async () => {
    if (!newName.trim()) {
      toast.error("نام پروژه را بنویس");
      return;
    }
    try {
      const p = await api.createProject({ name: newName, description: newDesc });
      setProjects([p, ...projects]);
      setCreateOpen(false);
      setNewName("");
      setNewDesc("");
      toast.success("پروژه ساخته شد");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "خطا در ساخت پروژه");
    }
  };

  const saveEdit = async () => {
    if (!editTarget) return;
    try {
      await api.updateProject(editTarget.id, {
        name: editTarget.name,
        description: editTarget.description ?? "",
      });
      setProjects(projects.map((p) => (p.id === editTarget.id ? editTarget : p)));
      setEditTarget(null);
      toast.success("ذخیره شد");
    } catch {
      toast.error("خطا در ذخیره");
    }
  };

  const deleteProject = async (p: ProjectDTO) => {
    try {
      await api.deleteProject(p.id);
      setProjects(projects.filter((x) => x.id !== p.id));
      if (activeProjectId === p.id) setActiveProjectId(null);
      toast.success("پروژه حذف شد؛ گفتگوهایش حفظ شدند");
    } catch {
      toast.error("خطا در حذف");
    }
  };

  const newProjectChat = async (projectId: string) => {
    try {
      const conv = await api.createConversation({ projectId });
      setConversations([conv, ...conversations]);
      setActiveConversation(conv.id);
      setMessages(conv.id, []);
      setView("chat");
      toast.success("گفتگوی جدید در پروژه ساخته شد");
    } catch {
      toast.error("خطا در ساخت گفتگو");
    }
  };

  const addMemory = async () => {
    if (!memoryInput.trim()) return;
    try {
      const item = await api.addMemory(memoryInput.trim());
      setMemories([item, ...memories]);
      setMemoryInput("");
      toast.success("در حافظه ذخیره شد");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "خطا در ذخیره حافظه");
    }
  };

  const removeMemory = async (id: string) => {
    try {
      await api.deleteMemory(id);
      setMemories(memories.filter((m) => m.id !== id));
    } catch {
      toast.error("خطا در حذف");
    }
  };

  const projectConversations = conversations.filter((c) => c.projectId === activeProjectId);
  const activeProject = projects.find((p) => p.id === activeProjectId);

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto px-4 py-6">
        <div className="flex items-center gap-3 mb-6">
          <div className="size-12 rounded-2xl gorba-grad-bg flex items-center justify-center gorba-btn-glow">
            <FolderKanban className="size-6 text-white" />
          </div>
          <div className="flex-1">
            <h2 className="text-xl font-black gorba-grad-text">پروژه‌ها و حافظه</h2>
            <p className="text-xs text-muted-foreground">
              فضای کاری برای هر پروژه + حافظه‌ای که با اجازه تو به AI اضافه می‌شود
            </p>
          </div>
          <Button onClick={() => setCreateOpen(true)} className="gorba-grad-bg text-white border-0 gap-1.5">
            <Plus className="size-4" />
            پروژه جدید
          </Button>
        </div>

        {/* Projects grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-8">
          <button
            onClick={() => setActiveProjectId(null)}
            className={`rounded-xl border p-4 text-start transition-all ${
              !activeProjectId ? "border-primary/60 bg-primary/10" : "border-border bg-card hover:border-primary/40"
            }`}
          >
            <div className="font-bold text-sm">بدون پروژه</div>
            <div className="text-xs text-muted-foreground mt-1">گفتگوهای عمومی</div>
          </button>
          {projects.map((p) => (
            <div
              key={p.id}
              role="button"
              tabIndex={0}
              onClick={() => setActiveProjectId(p.id)}
              onKeyDown={(e) => e.key === "Enter" && setActiveProjectId(p.id)}
              className={`rounded-xl border p-4 transition-all cursor-pointer ${
                activeProjectId === p.id
                  ? "border-primary/60 bg-primary/10"
                  : "border-border bg-card hover:border-primary/40"
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="font-bold text-sm">{p.name}</div>
                <div className="flex gap-0.5">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditTarget(p);
                    }}
                    aria-label="ویرایش پروژه"
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-6 text-destructive"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeleteTarget(p);
                    }}
                    aria-label="حذف پروژه"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
              <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                {p.description || "بدون توضیح"}
              </p>
              <div className="text-[10px] text-muted-foreground mt-2">
                {relativeTimeFa(p.updatedAt, settings.persianDigits)}
              </div>
            </div>
          ))}
        </div>

        {/* Active project conversations */}
        {activeProjectId && (
          <section className="mb-8">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-bold">
                گفتگوهای «{activeProject?.name}» ({settings.persianDigits ? faNum(projectConversations.length) : projectConversations.length})
              </h3>
              <Button size="sm" variant="outline" onClick={() => newProjectChat(activeProjectId)} className="gap-1.5">
                <MessageSquarePlus className="size-4" />
                گفتگوی جدید در پروژه
              </Button>
            </div>
            {projectConversations.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center border rounded-xl border-dashed">
                این پروژه هنوز گفتگویی ندارد.
              </p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {projectConversations.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => {
                      setActiveConversation(c.id);
                      setView("chat");
                    }}
                    className="text-start rounded-lg border bg-card px-3 py-2 text-sm hover:border-primary/50 transition-colors"
                  >
                    {c.title}
                    <span className="text-[10px] text-muted-foreground ms-2">
                      {relativeTimeFa(c.updatedAt, settings.persianDigits)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Memory */}
        <section>
          <div className="flex items-center gap-2 mb-1">
            <BrainCircuit className="size-5 text-primary" />
            <h3 className="text-sm font-bold">حافظه GORBA</h3>
          </div>
          <p className="text-xs text-muted-foreground mb-3 flex items-start gap-1.5">
            <Info className="size-3.5 shrink-0 mt-0.5" />
            چیزهایی که اینجا ذخیره می‌کنی (مثل نام، شغل، سبک موردعلاقه، جزئیات پروژه) در همه گفتگوها به
            AI داده می‌شود. هیچ‌چیز بدون اطلاع تو ذخیره نمی‌شود و هر وقت بخواهی می‌توانی حذفش کنی.
          </p>

          <div className="flex gap-2 mb-3">
            <Input
              value={memoryInput}
              onChange={(e) => setMemoryInput(e.target.value)}
              placeholder="مثلاً: اسمم آرش است، برنامه‌نویس فرانت‌اند هستم"
              onKeyDown={(e) => e.key === "Enter" && addMemory()}
            />
            <Button onClick={addMemory} className="gorba-grad-bg text-white border-0 gap-1.5 shrink-0">
              <Save className="size-4" />
              ذخیره
            </Button>
          </div>

          {memories.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4 text-center border rounded-xl border-dashed">
              حافظه خالی است.
            </p>
          ) : (
            <ScrollArea className="max-h-72">
              <div className="flex flex-col gap-1.5 pe-2">
                {memories.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2"
                  >
                    <CheckCircle2 className="size-4 text-emerald-500 shrink-0" />
                    <span className="text-[13px] flex-1">{m.content}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6 text-destructive shrink-0"
                      onClick={() => removeMemory(m.id)}
                      aria-label="حذف از حافظه"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            </ScrollArea>
          )}
        </section>
      </div>

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>پروژه جدید</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label className="text-xs">نام</Label>
              <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="مثلاً: فروشگاه آنلاین" />
            </div>
            <div>
              <Label className="text-xs">توضیح</Label>
              <Textarea
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="خلاصه پروژه؛ AI این زمینه را در گفتگوها می‌فهمد"
                className="min-h-[70px]"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>انصراف</Button>
            <Button onClick={createProject}>ساخت</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit dialog */}
      <Dialog open={!!editTarget} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>ویرایش پروژه</DialogTitle>
          </DialogHeader>
          {editTarget && (
            <div className="space-y-3">
              <div>
                <Label className="text-xs">نام</Label>
                <Input
                  value={editTarget.name}
                  onChange={(e) => setEditTarget({ ...editTarget, name: e.target.value })}
                />
              </div>
              <div>
                <Label className="text-xs">توضیح</Label>
                <Textarea
                  value={editTarget.description ?? ""}
                  onChange={(e) => setEditTarget({ ...editTarget, description: e.target.value })}
                  className="min-h-[70px]"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditTarget(null)}>انصراف</Button>
            <Button onClick={saveEdit}>ذخیره</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirm */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>حذف پروژه؟</AlertDialogTitle>
            <AlertDialogDescription>
              گفتگوهای داخل پروژه حذف نمی‌شوند و به حالت عمومی برمی‌گردند.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>انصراف</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => deleteTarget && deleteProject(deleteTarget)}
            >
              حذف
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function faNum(n: number): string {
  return String(n).replace(/[0-9]/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[+d]);
}

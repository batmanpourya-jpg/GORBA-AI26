"use client";

import { useState } from "react";
import { Loader2, LogIn, UserPlus, Mail, Lock, User, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/all";
import { Input } from "@/components/ui/all";
import { Label } from "@/components/ui/all";
import { useGORBA } from "@/lib/gorba/store";
import { apiAuth } from "@/lib/gorba/api-client";
import { GorbaLogo } from "./logo";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export function AuthGate({ onAuthed }: { onAuthed: () => void }) {
  const { setUser, setServices, setAuthChecked } = useGORBA();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [showRecover, setShowRecover] = useState(false);

  const authed = (res: { user: { id: string; email: string; name: string }; recovered?: boolean }, verb: string) => {
    setUser(res.user);
    try {
      void (async () => {
        const me = await apiAuth.me();
        if (me) setServices(me.services);
      })();
    } catch { /* optional */ }
    setAuthChecked(true);
    toast.success(`${verb} ${res.user.name}!`);
    onAuthed();
  };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res =
        mode === "login"
          ? await apiAuth.login(email.trim(), password)
          : await apiAuth.register(name.trim(), email.trim(), password);
      authed(res, mode === "login" ? "خوش برگشتی،" : "سلام");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "ورود ناموفق بود";
      toast.error(msg);
      // account already exists → offer the one-click recovery (never a dead end)
      if (msg.includes("قبلاً")) {
        setMode("login");
        setShowRecover(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const recover = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiAuth.recover(email.trim(), password);
      authed(res, "حسابت دوباره باز شد،");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "بازیابی ناموفق بود");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-dvh flex flex-col items-center justify-center bg-background px-4 overflow-y-auto">
      <div className="w-full max-w-sm flex flex-col items-center py-10">
        <GorbaLogo size={84} glow className="gorba-pulse rounded-full" />
        <h1 className="mt-5 text-2xl font-black gorba-grad-text">GORBA AI</h1>
        <p className="text-xs text-muted-foreground mt-1">هوشمندی به سبک خودمون!</p>

        <div className="mt-7 w-full rounded-2xl border bg-card p-5 shadow-xl gorba-anim-in">
          {/* tabs */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-secondary/60 mb-5">
            {(["login", "register"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={cn(
                  "text-[13px] font-bold py-2 rounded-lg transition-all",
                  mode === m ? "gorba-grad-bg text-white shadow" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {m === "login" ? "ورود" : "ساخت حساب"}
              </button>
            ))}
          </div>

          <div className="space-y-3.5">
            {mode === "register" && (
              <div className="space-y-1.5">
                <Label htmlFor="auth-name" className="text-xs flex items-center gap-1.5">
                  <User className="size-3.5" /> اسمت
                </Label>
                <Input
                  id="auth-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="مثلاً علی"
                  autoComplete="name"
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="auth-email" className="text-xs flex items-center gap-1.5">
                <Mail className="size-3.5" /> ایمیل
              </Label>
              <Input
                id="auth-email"
                type="email"
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                onKeyDown={(e) => e.key === "Enter" && submit()}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="auth-pass" className="text-xs flex items-center gap-1.5">
                <Lock className="size-3.5" /> رمز عبور
              </Label>
              <Input
                id="auth-pass"
                type="password"
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "register" ? "حداقل ۶ کاراکتر" : "••••••••"}
                autoComplete={mode === "register" ? "new-password" : "current-password"}
                onKeyDown={(e) => e.key === "Enter" && submit()}
              />
            </div>

            <Button
              onClick={submit}
              disabled={busy}
              className="w-full gorba-grad-bg text-white border-0 gorba-btn-glow gap-2 font-bold"
              size="lg"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : mode === "login" ? <LogIn className="size-4" /> : <UserPlus className="size-4" />}
              {mode === "login" ? "ورود به GORBA" : "ساخت حسابت"}
            </Button>

            {showRecover && (
              <button
                onClick={recover}
                disabled={busy}
                className="w-full text-[12px] font-bold py-2.5 rounded-xl border border-dashed border-primary/50 text-primary hover:bg-primary/10 transition-all flex items-center justify-center gap-1.5"
              >
                <ShieldCheck className="size-3.5" />
                با همین ایمیل و این رمز جدید، حسابم را بازیابی کن
              </button>
            )}
          </div>

          <p className="mt-4 text-[11px] text-muted-foreground flex items-start gap-1.5 leading-relaxed">
            <ShieldCheck className="size-3.5 shrink-0 mt-0.5 text-emerald-500" />
            هر کاربر گفتگوها، تصاویر و پروژه‌های مخصوص خودش را دارد. رمزها به‌صورت امن (scrypt) روی سرور ذخیره می‌شوند و هرگز جایی لو نمی‌روند.
          </p>
        </div>
      </div>
    </div>
  );
}

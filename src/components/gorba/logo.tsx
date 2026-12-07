import { cn } from "@/lib/utils";

/**
 * GORBA brand mark — the mechanical-cat badge chosen by the user.
 * Rendered as an <img> of the rounded badge PNG so the same artwork as the
 * favicon/PWA icons appears everywhere in the app (auth screen, sidebar,
 * chat header…). v=4 busts every older badge out of browser caches.
 */
export function GorbaLogo({
  size = 40,
  className,
  glow = false,
}: {
  size?: number;
  className?: string;
  glow?: boolean;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/logo.png?v=4"
      alt=""
      width={size}
      height={size}
      style={{ width: size, height: size, objectFit: "contain" }}
      className={cn(
        className,
        glow && "drop-shadow-[0_0_14px_rgba(59,130,246,0.55)]"
      )}
      aria-hidden="true"
      draggable={false}
    />
  );
}

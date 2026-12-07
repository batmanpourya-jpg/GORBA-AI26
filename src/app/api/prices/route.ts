import { NextRequest } from "next/server";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

export const dynamic = "force-dynamic";

/**
 * Live market prices (dollar, euro, gold, coin, bitcoin) — sourced from
 * tgju.org, the exact site the user pointed at
 * (https://www.tgju.org/profile/price_dollar_r).
 * 60s server cache keeps us polite to the source and fast for the user.
 */

interface TgjuEntry {
  p?: string;
  h?: string;
  l?: string;
  d?: string;
  dp?: number;
  t?: string;
}

const INDICATORS = [
  { key: "price_dollar_rl", label: "دلار آمریکا", en: "USD", toman: true, unit: "تومان" },
  { key: "price_eur", label: "یورو", en: "EUR", toman: true, unit: "تومان" },
  { key: "sekeb", label: "سکه امامی", en: "Emami Coin", toman: true, unit: "تومان" },
  { key: "geram18", label: "طلای ۱۸ عیار", en: "18K Gold", toman: true, unit: "تومان" },
  { key: "geram24", label: "طلای ۲۴ عیار", en: "24K Gold", toman: true, unit: "تومان" },
  { key: "ons", label: "اونس جهانی طلا", en: "Gold Ounce", toman: false, unit: "دلار" },
  { key: "crypto-bitcoin", label: "بیت‌کوین", en: "Bitcoin", toman: false, unit: "دلار" },
];

let cache: { at: number; body: string } | null = null;

async function GET_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();

  if (cache && Date.now() - cache.at < 60_000) {
    return new Response(cache.body, {
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  }

  try {
    const res = await fetch("https://call.tgju.org/ajax.json", {
      headers: { "User-Agent": "Mozilla/5.0 (GORBA AI)" },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error(`tgju ${res.status}`);
    const j = (await res.json()) as { current?: Record<string, TgjuEntry> };
    const cur = j.current ?? {};

    const prices = INDICATORS.map((ind) => {
      const e = cur[ind.key];
      if (!e?.p) return { ...ind, available: false as const };
      const rial = Number(e.p.replace(/,/g, ""));
      return {
        ...ind,
        available: true as const,
        priceRial: rial,
        priceToman: ind.toman ? Math.round(rial / 10) : null,
        priceRaw: ind.toman ? null : rial,
        change: e.d ?? "0",
        changePercent: typeof e.dp === "number" ? e.dp : 0,
        time: e.t ?? "",
      };
    });

    const body = JSON.stringify({
      ok: true,
      source: "tgju.org",
      updatedAt: new Date().toISOString(),
      prices: prices.filter((p) => p.available),
    });
    cache = { at: Date.now(), body };
    return new Response(body, {
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch (e) {
    return Response.json(
      {
        ok: false,
        error:
          "منبع قیمت (tgju) همین لحظه در دسترس نیست — اینترنت یا فیلترینگ ممکن است مانع شود؛ چند لحظه بعد دوباره تلاش کن.",
      },
      { status: 502 }
    );
  }
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const GET = safe(GET_impl, "api/prices");

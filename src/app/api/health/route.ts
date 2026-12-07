import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { safe } from "@/lib/gorba/safe";

/**
 * Ultra-light health endpoint for the client's connection monitor.
 * NO external/provider calls — it must answer in milliseconds even when
 * every upstream service is throttled, so the UI can distinguish
 * "app is alive" from "internet is down" and auto-recover.
 */
async function GET_impl() {
  let dbOk = false;
  try {
    await Promise.race([
      db.$queryRaw`SELECT 1`,
      new Promise((_, rej) => setTimeout(() => rej(new Error("db timeout")), 1500)),
    ]);
    dbOk = true;
  } catch {
    dbOk = false;
  }
  return NextResponse.json(
    { ok: true, db: dbOk, ts: Date.now() },
    { headers: { "Cache-Control": "no-store" } }
  );
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const GET = safe(GET_impl, "api/health");

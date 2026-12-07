import { NextResponse } from "next/server";
import { safe } from "@/lib/gorba/safe";

async function GET_impl() {
  return NextResponse.json({ message: "Hello, world!" });
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const GET = safe(GET_impl, "api");

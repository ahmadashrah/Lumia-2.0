import { NextResponse } from "next/server";
import { databaseHealthy } from "@/modules/platform/health";

export const dynamic = "force-dynamic";

/** Liveness/readiness probe for the reverse proxy or monitor. Reveals no versions, configuration or data. */
export async function GET() {
  const ok = await databaseHealthy();
  return NextResponse.json({ status: ok ? "ok" : "unavailable" }, { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}

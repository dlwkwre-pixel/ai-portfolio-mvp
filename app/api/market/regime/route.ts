import { NextResponse } from "next/server";
import { buildLiveRegime, saveRegimeSnapshot } from "@/lib/market-data/regime-live";

export const revalidate = 14400; // 4-hour server-side cache — also the reason a
// live GDELT call is safe to make directly in this route rather than
// needing its own cron+cache table: this route body itself only runs once
// per 4h, nowhere near GDELT's ~1-request/5s courtesy limit.

export async function GET() {
  try {
    const regime = await buildLiveRegime();
    // Persist snapshot for trend history (fire-and-forget — non-critical)
    void saveRegimeSnapshot(regime).catch(() => {});
    return NextResponse.json(regime);
  } catch (err) {
    console.error("[regime] failed:", err);
    return NextResponse.json({ error: "Regime calculation failed" }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { buildLiveRegime, saveRegimeSnapshot } from "@/lib/market-data/regime-live";

// Vercel Cron, daily after the US close: compute and save the day's regime so the 30-day history
// has no gaps on days nobody opened the dashboard. The dashboard's own reads still refresh the row.
export const maxDuration = 60;

export async function GET(request: Request) {
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const regime = await buildLiveRegime();
    await saveRegimeSnapshot(regime);
    return NextResponse.json({ ok: true, date: regime.calculatedAt.slice(0, 10), score: regime.score });
  } catch (e) {
    console.error("[cron regime-snapshot]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

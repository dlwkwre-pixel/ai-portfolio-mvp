import { NextResponse } from "next/server";
import { refreshScreenStore } from "@/lib/fundamentals/screen-store";

// Vercel Cron, daily: re-read the SEC filings of the screener's stalest stocks (anything older
// than a week, missing ones first) inside the function's time limit. Financials only change
// when a company files, so a rolling weekly refresh keeps the screener current.

export const maxDuration = 300;

export async function GET(request: Request) {
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await refreshScreenStore({ budgetMs: 260_000, concurrency: 4 });
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    console.error("[cron fundamentals-refresh]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

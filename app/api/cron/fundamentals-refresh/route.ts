import { NextResponse } from "next/server";
import { refreshScreenStore } from "@/lib/fundamentals/screen-store";
import { refreshBacktestData } from "@/lib/fundamentals/backtest";
import { runRuleWatch } from "@/lib/fundamentals/rule-watch";

// Vercel Cron, daily: re-read the SEC filings of the screener's stalest stocks (anything older
// than a week, missing ones first) inside the function's time limit. Financials only change
// when a company files, so a rolling weekly refresh keeps the screener current.

export const maxDuration = 300;

export async function GET(request: Request) {
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const started = Date.now();
    // first: check every rules portfolio's holdings and flag two-quarter failures (fast, cached)
    const watch = await runRuleWatch(45_000);
    const result = await refreshScreenStore({ budgetMs: Math.max(30_000, 200_000 - (Date.now() - started)), concurrency: 4 });
    // then the backtest's inputs (full filing history + monthly prices) with what's left
    const backtest = await refreshBacktestData(Math.max(10_000, 265_000 - (Date.now() - started)));
    return NextResponse.json({ ok: true, ...result, backtestRefreshed: backtest.refreshed, watch });
  } catch (e) {
    console.error("[cron fundamentals-refresh]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

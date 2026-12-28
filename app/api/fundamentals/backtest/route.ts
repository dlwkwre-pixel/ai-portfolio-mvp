import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { kvGet, kvSet } from "@/lib/kv";
import { resolveRuleSet } from "@/lib/fundamentals/resolve";
import { runFundamentalBacktest, type BacktestResult } from "@/lib/fundamentals/backtest";

// Point-in-time backtest of a fundamental rule set (lib/fundamentals/backtest.ts).
// ?set=p:<preset> | s:<strategy id>. Results are cached a day per rule set.

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const setId = req.nextUrl.searchParams.get("set") ?? "p:lynch_growth";
  const rules = await resolveRuleSet(supabase, user.id, setId);
  if (!rules) return NextResponse.json({ error: "Those rules weren't found." }, { status: 400 });

  const hash = createHash("sha1").update(JSON.stringify(rules.rules)).digest("hex").slice(0, 16);
  const cacheKey = `fbt:v1:${hash}`;
  const cached = await kvGet<BacktestResult & { at: string }>(cacheKey);
  if (cached && Date.now() - Date.parse(cached.at) < 86_400_000) return NextResponse.json(cached);
  try {
    // mostly cached inputs (the daily cron keeps them warm); a little time to fill gaps
    const result = await runFundamentalBacktest(rules, { fetchBudgetMs: 25_000 });
    if (!result) return NextResponse.json({ error: "The backtest's price and filing history is still loading. Try again in a few minutes." }, { status: 503 });
    const body = { ...result, at: new Date().toISOString() };
    await kvSet(cacheKey, body, 2 * 86_400_000);
    return NextResponse.json(body);
  } catch (e) {
    console.error("[fundamentals backtest]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "The backtest failed. Try again shortly." }, { status: 500 });
  }
}

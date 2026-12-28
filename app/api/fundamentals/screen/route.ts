import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getScreenStore, getUniverse } from "@/lib/fundamentals/screen-store";
import { withPrice, magicInputs } from "@/lib/fundamentals/metrics";
import { evaluateRules, type RuleEvaluation } from "@/lib/fundamentals/rules";
import { resolveRuleSet } from "@/lib/fundamentals/resolve";

// Screen the covered stocks against a rule set. ?set=p:<preset> | s:<strategy id>
// &scope=sp500 | ndx | mine | all. Stocks are ranked: passes all, then close, then by how many
// rules they pass, then size.

export type ScreenHit = {
  ticker: string; name: string; sector: string | null; price: number | null; marketCap: number | null;
  verdict: RuleEvaluation["verdict"]; passed: number; applicable: number; near: number; misses: string[];
  peg: number | null; epsGrowth: number | null; revenueGrowth: number | null; debtToEquity: number | null; fcf: number | null; netMargin: number | null;
  magic?: { rank: number; earningsYield: number; returnOnCapital: number };
};
export type ScreenResponse = { hits: ScreenHit[]; counts: { checked: number; passes: number; close: number }; coverage: number; asOf: string; pricedLive: boolean; mode?: "rules" | "magic"; error?: string };

export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const sp = req.nextUrl.searchParams;
  const setId = sp.get("set") ?? "p:lynch_growth";
  const scope = sp.get("scope") ?? "sp500";
  const limit = Math.min(200, Math.max(10, Number(sp.get("limit")) || 60));

  const magic = setId === "p:magic_formula";
  const rules = magic ? null : await resolveRuleSet(supabase, user.id, setId);
  if (!magic && !rules) return NextResponse.json({ error: "Those rules weren't found." }, { status: 400 });

  const [universe, store] = await Promise.all([getUniverse(), getScreenStore()]);
  let mine: Set<string> | null = null;
  if (scope === "mine") {
    const { data: ports } = await supabase.from("portfolios").select("id").eq("user_id", user.id);
    const [{ data: held }, { data: watched }] = await Promise.all([
      supabase.from("holdings").select("ticker").in("portfolio_id", (ports ?? []).map((p) => p.id).concat(["00000000-0000-0000-0000-000000000000"])),
      supabase.from("watchlist").select("ticker").eq("user_id", user.id),
    ]);
    mine = new Set([...(held ?? []), ...(watched ?? [])].map((r) => String(r.ticker).toUpperCase().replace(".", "-")));
  }

  const hits: ScreenHit[] = [];
  for (const row of Object.values(store.rows)) {
    const u = universe.rows[row.ticker];
    if (scope === "sp500" && !u?.sp500) continue;
    if (scope === "ndx" && !u?.ndx) continue;
    if (mine && !mine.has(row.ticker)) continue;
    if (row.metrics.ttm.asOf == null) continue;   // no statements (ETF, foreign filer)
    const m = withPrice(row.metrics, u?.price ?? null, u?.marketCap ?? null);
    if (magic) {
      const mi = magicInputs(m);
      if (!mi || mi.earningsYield <= 0 || mi.returnOnCapital <= 0) continue;
      hits.push({
        ticker: row.ticker, name: row.name, sector: row.sector, price: m.price, marketCap: m.marketCap ?? u?.marketCap ?? null,
        verdict: "unknown", passed: 0, applicable: 0, near: 0, misses: [],
        peg: m.peg, epsGrowth: m.epsGrowth3y ?? m.epsGrowthYoy, revenueGrowth: m.revenueGrowth3y ?? m.revenueGrowthYoy,
        debtToEquity: m.debtToEquity, fcf: m.ttm.fcf, netMargin: m.netMargin,
        magic: { rank: 0, ...mi },
      });
      continue;
    }
    const ev = evaluateRules(m, rules!);
    if (ev.applicable === 0) continue;
    hits.push({
      ticker: row.ticker, name: row.name, sector: row.sector, price: m.price, marketCap: m.marketCap ?? u?.marketCap ?? null,
      verdict: ev.verdict, passed: ev.passed, applicable: ev.applicable, near: ev.near,
      misses: ev.results.filter((r) => r.status === "fail").map((r) => r.label),
      peg: m.peg, epsGrowth: m.epsGrowth3y ?? m.epsGrowthYoy, revenueGrowth: m.revenueGrowth3y ?? m.revenueGrowthYoy,
      debtToEquity: m.financial ? null : m.debtToEquity, fcf: m.ttm.fcf, netMargin: m.netMargin,
    });
  }
  if (magic) {
    // Greenblatt: rank by each number (1 = best), add the ranks, lowest total first
    const byEy = [...hits].sort((a, b) => b.magic!.earningsYield - a.magic!.earningsYield);
    const byRoc = [...hits].sort((a, b) => b.magic!.returnOnCapital - a.magic!.returnOnCapital);
    const score = new Map<string, number>();
    byEy.forEach((h, i) => score.set(h.ticker, i + 1));
    byRoc.forEach((h, i) => score.set(h.ticker, (score.get(h.ticker) ?? 0) + i + 1));
    hits.sort((a, b) => score.get(a.ticker)! - score.get(b.ticker)!);
    hits.forEach((h, i) => { h.magic!.rank = i + 1; });
    return NextResponse.json({
      hits: hits.slice(0, limit), counts: { checked: hits.length, passes: 0, close: 0 },
      coverage: Object.keys(store.rows).length, asOf: store.at, pricedLive: universe.pricesFrom === "nasdaq", mode: "magic",
    } satisfies ScreenResponse, { headers: { "Cache-Control": "private, max-age=600" } });
  }
  const rank = { passes: 0, close: 1, fails: 2, unknown: 3 } as const;
  hits.sort((a, b) => rank[a.verdict] - rank[b.verdict] || b.passed / b.applicable - a.passed / a.applicable || b.near - a.near || (b.marketCap ?? 0) - (a.marketCap ?? 0));
  const body: ScreenResponse = {
    hits: hits.slice(0, limit),
    counts: { checked: hits.length, passes: hits.filter((h) => h.verdict === "passes").length, close: hits.filter((h) => h.verdict === "close").length },
    coverage: Object.keys(store.rows).length, asOf: store.at, pricedLive: universe.pricesFrom === "nasdaq",
  };
  return NextResponse.json(body, { headers: { "Cache-Control": "private, max-age=600" } });
}

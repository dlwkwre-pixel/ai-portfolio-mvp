import { kvGet, kvSet } from "@/lib/kv";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCompanyFundamentals } from "./sec";
import { computeMetrics } from "./metrics";
import { evaluateRules, parseRuleSet, type RuleEvaluation } from "./rules";
import { getUniverse } from "./screen-store";

// Rule watch: every night, each holding in a portfolio whose strategy has fundamental rules is
// checked and the result kept per calendar quarter. A stock that fails two quarters in a row is
// flagged for review (with an in-app notification, once), so selling decisions follow the rules
// without anyone running a test. Once a year, in January, a rebalance reminder. Server-only.

const DAY = 86_400_000;
export type WatchEntry = { verdict: RuleEvaluation["verdict"]; passed: number; applicable: number; misses: string[]; checkedAt: string };
export type WatchDoc = {
  at: string;
  holdings: Record<string, Record<string, WatchEntry>>;   // ticker → "2026Q4" → result
  notified: Record<string, string>;                       // "TICKER:2027Q1" → when
  rebalanceYear?: number;
};

export const quarterKey = (d: Date) => `${d.getUTCFullYear()}Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
export const prevQuarter = (q: string) => {
  const y = Number(q.slice(0, 4)), n = Number(q.slice(5));
  return n === 1 ? `${y - 1}Q4` : `${y}Q${n - 1}`;
};

// Failed in this quarter's check and the previous quarter's.
export function isFlagged(history: Record<string, WatchEntry> | undefined, now = new Date()): boolean {
  if (!history) return false;
  const q = quarterKey(now), p = prevQuarter(q);
  return history[q]?.verdict === "fails" && history[p]?.verdict === "fails";
}

export async function getWatchDoc(portfolioId: string): Promise<WatchDoc | null> {
  return kvGet<WatchDoc>(`rulewatch:v1:${portfolioId}`);
}

export async function runRuleWatch(budgetMs: number): Promise<{ portfolios: number; checked: number; flagged: number; notified: number }> {
  const started = Date.now();
  const admin = createAdminClient();
  const now = new Date();
  const q = quarterKey(now);
  const out = { portfolios: 0, checked: 0, flagged: 0, notified: 0 };

  const { data: assignments } = await admin.from("portfolio_strategy_assignments")
    .select("portfolio_id, strategy_id, strategies(name), portfolios(id, name, user_id, is_active)")
    .eq("is_active", true).is("ended_at", null);
  if (!assignments?.length) return out;
  const universe = await getUniverse(7 * DAY).catch(() => null);

  for (const a of assignments) {
    if (Date.now() - started > budgetMs) break;
    const port = a.portfolios as unknown as { id: string; name: string; user_id: string; is_active: boolean } | null;
    if (!port?.is_active) continue;
    const { data: v } = await admin.from("strategy_versions").select("scanner_bounds_json")
      .eq("strategy_id", a.strategy_id).order("version_number", { ascending: false }).limit(1).maybeSingle();
    const rules = parseRuleSet((v?.scanner_bounds_json as { fundamental_rules?: unknown } | null)?.fundamental_rules);
    if (!rules) continue;
    out.portfolios++;
    const strategyName = (a.strategies as unknown as { name?: string } | null)?.name ?? "your strategy";

    const { data: holdings } = await admin.from("holdings").select("ticker, asset_type").eq("portfolio_id", port.id);
    const stocks = (holdings ?? []).filter((h) => h.ticker && !["crypto", "cash", "manual", "option"].includes(String(h.asset_type ?? "").toLowerCase()));
    const doc: WatchDoc = (await getWatchDoc(port.id)) ?? { at: now.toISOString(), holdings: {}, notified: {} };
    const newlyFlagged: { ticker: string; misses: string[] }[] = [];

    for (let i = 0; i < stocks.length; i += 4) {
      await Promise.all(stocks.slice(i, i + 4).map(async (h) => {
        const t = String(h.ticker).toUpperCase();
        const f = await getCompanyFundamentals(t, { maxAgeMs: 7 * DAY }).catch(() => null);
        if (!f || (f.annual.length === 0 && f.quarterly.length === 0)) return;   // funds/ETFs: nothing to check
        const ev = evaluateRules(computeMetrics(f, universe?.rows[t.replace(".", "-")]?.price ?? null), rules);
        const entry: WatchEntry = { verdict: ev.verdict, passed: ev.passed, applicable: ev.applicable, misses: ev.results.filter((r) => r.status === "fail").map((r) => r.label), checkedAt: now.toISOString() };
        doc.holdings[t] = { ...(doc.holdings[t] ?? {}), [q]: entry };
        // keep two years of quarters
        const keys = Object.keys(doc.holdings[t]).sort();
        for (const k of keys.slice(0, Math.max(0, keys.length - 8))) delete doc.holdings[t][k];
        out.checked++;
        if (isFlagged(doc.holdings[t], now)) {
          out.flagged++;
          if (!doc.notified[`${t}:${q}`]) newlyFlagged.push({ ticker: t, misses: entry.misses });
        }
      }));
    }
    // sold positions drop out of the watch
    const held = new Set(stocks.map((h) => String(h.ticker).toUpperCase()));
    for (const t of Object.keys(doc.holdings)) if (!held.has(t)) delete doc.holdings[t];

    if (newlyFlagged.length > 0) {
      const list = newlyFlagged.map((x) => `${x.ticker}${x.misses.length ? ` (${x.misses.slice(0, 2).join(", ").toLowerCase()})` : ""}`).join("; ");
      const { error } = await admin.from("app_notifications").insert({
        title: `Rule check: ${newlyFlagged.length === 1 ? newlyFlagged[0].ticker : `${newlyFlagged.length} holdings`} to review in ${port.name}`,
        body: `Failed ${strategyName}'s rules two quarters in a row: ${list}. Open the portfolio to see each rule and how long you've held it before selling (a year or more is taxed at the lower long-term rate).`,
        target_user_id: port.user_id,
      });
      if (!error) { for (const x of newlyFlagged) doc.notified[`${x.ticker}:${q}`] = now.toISOString(); out.notified++; }
    }
    // once a year, in January: rebalance back to target weights
    if (now.getUTCMonth() === 0 && doc.rebalanceYear !== now.getUTCFullYear()) {
      const { error } = await admin.from("app_notifications").insert({
        title: `Yearly rebalance: ${port.name}`,
        body: `New year, time to bring ${port.name} back to its target weights and replace any holding that has failed ${strategyName}'s rules. Selling shares held over a year is taxed at the lower long-term rate.`,
        target_user_id: port.user_id,
      });
      if (!error) doc.rebalanceYear = now.getUTCFullYear();
    }
    doc.at = now.toISOString();
    await kvSet(`rulewatch:v1:${port.id}`, doc, 400 * DAY);
  }
  return out;
}

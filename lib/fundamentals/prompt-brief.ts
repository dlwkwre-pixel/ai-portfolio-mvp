import type { FundamentalMetrics } from "./metrics";
import { evaluateRules, presetRuleSet, type FundamentalRuleSet } from "./rules";

// A short, factual paragraph of a company's numbers from its SEC filings, plus how it does on a
// rule set, for AI prompts. The point: the model reasons about real figures it's handed, instead
// of recalling fundamentals from training data (often stale or wrong).

const money = (n: number | null) => {
  if (n == null) return "n/a";
  const a = Math.abs(n), s = n < 0 ? "-" : "";
  return a >= 1e12 ? `${s}$${(a / 1e12).toFixed(2)}T` : a >= 1e9 ? `${s}$${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(0)}M` : `${s}$${Math.round(a)}`;
};
const pct = (n: number | null) => (n == null ? "n/a" : `${(n * 100).toFixed(1)}%`);

export function fundamentalsLine(m: FundamentalMetrics): string {
  const parts = [
    `TTM revenue ${money(m.ttm.revenue)} (${pct(m.revenueGrowthYoy)} vs a year ago; ${pct(m.revenueGrowth3y)}/yr over 3 yrs)`,
    `TTM net income ${money(m.ttm.netIncome)}, diluted EPS ${m.ttm.eps != null ? `$${m.ttm.eps.toFixed(2)}` : "n/a"} (${pct(m.epsGrowthYoy)} vs a year ago; ${pct(m.epsGrowth3y)}/yr over 3 yrs)`,
    `P/E ${m.pe != null ? m.pe.toFixed(1) : "n/a"}, PEG ${m.peg != null ? m.peg.toFixed(2) : "n/a"}`,
    `net margin ${pct(m.netMargin)}${m.netMarginTrend ? ` (${m.netMarginTrend.change >= 0 ? "+" : ""}${(m.netMarginTrend.change * 100).toFixed(1)} pts over 2 yrs)` : ""}${m.grossMargin != null ? `, gross margin ${pct(m.grossMargin)}` : ""}`,
    `free cash flow ${money(m.ttm.fcf)} TTM${m.fcfGrowing != null ? (m.fcfGrowing ? ", growing" : ", not growing") : ""}`,
    m.financial ? "financial company (debt/equity not meaningful)" : m.equityNegative ? "negative shareholders' equity" : `debt/equity ${m.debtToEquity != null ? m.debtToEquity.toFixed(2) : "n/a"}`,
  ];
  return parts.join("; ");
}

export function rulesLine(m: FundamentalMetrics, rules: FundamentalRuleSet = presetRuleSet("lynch_growth"), name = "Lynch growth"): string {
  const ev = evaluateRules(m, rules);
  if (ev.applicable === 0) return "";
  const word = { pass: "passes", near: "close", fail: "fails", na: "n/a" } as const;
  return `${name} rules: ${ev.passed} of ${ev.applicable} pass (${ev.results.map((r) => `${r.label} ${word[r.status]} at ${r.actual}`).join("; ")}).`;
}

export function fundamentalsBrief(m: FundamentalMetrics, asOf: string | null, rules?: { set: FundamentalRuleSet; name: string }): string {
  const rl = rulesLine(m, rules?.set, rules?.name);
  return `Financials from SEC filings${asOf ? ` (latest period ${asOf})` : ""}: ${fundamentalsLine(m)}.${rl ? `\n${rl}` : ""}\nThese numbers are verified. Use them for any statement about growth, valuation, margins, cash flow or debt, and don't contradict them.`;
}

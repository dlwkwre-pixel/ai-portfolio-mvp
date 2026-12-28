import type { FundamentalMetrics } from "./metrics";

// Fundamental rules a strategy can require of a stock, checked against the SEC numbers
// (lib/fundamentals/metrics.ts). Each check says pass / close / fail / not applicable, with
// the actual number and the target, so the reason is always visible.

export type RuleKey =
  | "peg_max"                 // P/E ÷ growth below a ceiling (Lynch: under 1)
  | "eps_growth_range"        // EPS growth per year within a band (Lynch: 20–50%)
  | "debt_equity_max"         // borrowings ÷ equity below a ceiling (Lynch: under ⅓)
  | "revenue_backs_earnings"  // revenue growing at least this share of EPS growth
  | "fcf_positive_growing"    // free cash flow positive and rising
  | "margins_stable";         // net margin not falling, and not swinging around

export type FundamentalRule = { key: RuleKey; enabled: boolean; min?: number; max?: number };
export type FundamentalRuleSet = { preset: PresetId | "custom"; rules: FundamentalRule[] };
export type PresetId = "lynch_growth";

export const RULE_INFO: Record<RuleKey, { label: string; why: string; params: ("min" | "max")[]; unit: "x" | "%" | "share" | "none" }> = {
  peg_max: { label: "PEG below", why: "Price relative to growth: under 1 means you aren't overpaying for it.", params: ["max"], unit: "x" },
  eps_growth_range: { label: "EPS growth per year", why: "Fast enough to matter, not so fast it can't last.", params: ["min", "max"], unit: "%" },
  debt_equity_max: { label: "Debt / equity below", why: "Little borrowing: the company can survive a bad stretch.", params: ["max"], unit: "x" },
  revenue_backs_earnings: { label: "Revenue backs earnings", why: "Profit growth comes from selling more, not only cost cuts or buybacks.", params: ["min"], unit: "share" },
  fcf_positive_growing: { label: "Free cash flow positive and growing", why: "Real cash, not just accounting profit, and more of it each year.", params: [], unit: "none" },
  margins_stable: { label: "Profit margins steady or improving", why: "Pricing power holds up; margins aren't eroding.", params: [], unit: "none" },
};

export const PRESETS: Record<PresetId, { name: string; blurb: string; rules: FundamentalRule[] }> = {
  lynch_growth: {
    name: "Lynch growth",
    blurb: "Peter Lynch's three rules (PEG under 1, 20–50% EPS growth, debt under ⅓ of equity) plus three quality checks: revenue backing the growth, growing free cash flow, steady margins.",
    rules: [
      { key: "peg_max", enabled: true, max: 1 },
      { key: "eps_growth_range", enabled: true, min: 0.2, max: 0.5 },
      { key: "debt_equity_max", enabled: true, max: 0.33 },
      { key: "revenue_backs_earnings", enabled: true, min: 0.5 },
      { key: "fcf_positive_growing", enabled: true },
      { key: "margins_stable", enabled: true },
    ],
  },
};

export function presetRuleSet(id: PresetId): FundamentalRuleSet {
  return { preset: id, rules: PRESETS[id].rules.map((r) => ({ ...r })) };
}

export type RuleStatus = "pass" | "near" | "fail" | "na";
export type RuleResult = { key: RuleKey; label: string; status: RuleStatus; actual: string; target: string; note?: string };
export type RuleEvaluation = { results: RuleResult[]; passed: number; applicable: number; near: number; verdict: "passes" | "close" | "fails" | "unknown" };

const pct = (n: number) => `${(n * 100).toFixed(Math.abs(n) < 0.1 ? 1 : 0)}%`;
const NEAR = 0.15;   // within 15% of a limit counts as close

export function evaluateRules(m: FundamentalMetrics, set: FundamentalRuleSet): RuleEvaluation {
  const results: RuleResult[] = [];
  for (const r of set.rules) {
    if (!r.enabled) continue;
    const info = RULE_INFO[r.key];
    const res = (status: RuleStatus, actual: string, target: string, note?: string) => results.push({ key: r.key, label: info.label, status, actual, target, note });
    switch (r.key) {
      case "peg_max": {
        const max = r.max ?? 1;
        const target = `under ${max}`;
        if (m.ttm.eps != null && m.ttm.eps <= 0) { res("fail", "no profit", target, "Losing money over the last year, so there's no P/E."); break; }
        if (m.peg == null) { res(m.growthForPeg && m.growthForPeg.value <= 0 ? "fail" : "na", m.growthForPeg && m.growthForPeg.value <= 0 ? "EPS shrinking" : "—", target); break; }
        res(m.peg <= max ? "pass" : m.peg <= max * (1 + NEAR) ? "near" : "fail", m.peg.toFixed(2), target,
          `P/E ${m.pe?.toFixed(1)} ÷ ${pct(m.growthForPeg!.value)} growth (${m.growthForPeg!.basis === "3y" ? "3-yr" : "last 12 mo"})`);
        break;
      }
      case "eps_growth_range": {
        const lo = r.min ?? 0.2, hi = r.max ?? 0.5;
        const g = m.epsGrowth3y ?? m.epsGrowthYoy;
        const target = `${pct(lo)}–${pct(hi)}`;
        if (g == null) { res(m.ttm.eps != null && m.ttm.eps <= 0 ? "fail" : "na", m.ttm.eps != null && m.ttm.eps <= 0 ? "losses" : "—", target); break; }
        const inside = g >= lo && g <= hi;
        const close = (g < lo && g >= lo * (1 - NEAR)) || (g > hi && g <= hi * (1 + NEAR));
        res(inside ? "pass" : close ? "near" : "fail", `${pct(g)}/yr`, target, m.epsGrowth3y == null ? "Based on the last 12 months (not enough annual history)." : g > hi ? "Very fast growth rarely lasts; expect it to slow." : undefined);
        break;
      }
      case "debt_equity_max": {
        const max = r.max ?? 0.33;
        const target = `under ${max}`;
        if (m.financial) { res("na", "n/a", target, "Banks and insurers borrow as their business; this check doesn't apply."); break; }
        if (m.equityNegative) { res("fail", "negative equity", target, "Liabilities exceed assets on the books."); break; }
        if (m.debtToEquity == null) { res("na", "—", target); break; }
        res(m.debtToEquity <= max ? "pass" : m.debtToEquity <= max * (1 + NEAR) ? "near" : "fail", m.debtToEquity.toFixed(2), target);
        break;
      }
      case "revenue_backs_earnings": {
        const share = r.min ?? 0.5;
        const e = m.epsGrowth3y ?? m.epsGrowthYoy, rev = m.revenueGrowth3y ?? m.revenueGrowthYoy;
        const target = `revenue ≥ ${Math.round(share * 100)}% of EPS growth`;
        if (e == null || rev == null) { res("na", "—", target); break; }
        if (e <= 0) { res("na", `rev ${pct(rev)} · EPS ${pct(e)}`, target, "Earnings are shrinking, so there is no growth to back up (the growth rule catches this)."); break; }
        const ratio = rev / e;
        res(rev > 0 && ratio >= share ? "pass" : rev > 0 && ratio >= share * (1 - NEAR * 2) ? "near" : "fail", `rev ${pct(rev)} · EPS ${pct(e)}`, target,
          rev <= 0 ? "Earnings up while sales fall: cost cuts or buybacks, which run out." : undefined);
        break;
      }
      case "fcf_positive_growing": {
        const target = "positive, rising";
        if (m.financial) { res("na", "n/a", target, "A bank's cash flow swings with deposits and loans."); break; }
        if (m.fcfPositive == null) { res("na", "—", target); break; }
        const latest = m.fcfAnnual.at(-1)?.value;
        const actual = m.ttm.fcf != null ? compact(m.ttm.fcf) : latest != null ? compact(latest) : "—";
        res(m.fcfPositive && m.fcfGrowing ? "pass" : m.fcfPositive ? "near" : "fail", actual, target,
          m.fcfPositive && !m.fcfGrowing ? "Positive, but not growing over 3 years." : !m.fcfPositive ? "Spending more cash than the business brings in." : undefined);
        break;
      }
      case "margins_stable": {
        const t = m.netMarginTrend;
        const target = "not falling";
        if (!t) { res("na", "—", target); break; }
        const actual = `${pct(t.last)} (${t.change >= 0 ? "+" : "−"}${(Math.abs(t.change) * 100).toFixed(1)} pts)`;
        const swingy = t.stdev > 0.05;
        res(t.change >= -0.01 && !swingy ? "pass" : t.change >= -0.03 ? "near" : "fail", actual, target,
          swingy ? "Margins swing a lot from quarter to quarter." : t.change < -0.01 ? "Margins slipping over the last 2 years." : undefined);
        break;
      }
    }
  }
  const applicable = results.filter((x) => x.status !== "na").length;
  const passed = results.filter((x) => x.status === "pass").length;
  const near = results.filter((x) => x.status === "near").length;
  const fails = results.filter((x) => x.status === "fail").length;
  // a pass needs most of the rules to actually be checkable (2 of 3 checked is not "passes all")
  const enough = applicable >= Math.max(Math.min(3, results.length), Math.ceil(results.length * 2 / 3));
  const verdict = applicable === 0 ? "unknown" : fails > 0 ? "fails" : !enough ? "unknown" : near === 0 ? "passes" : "close";
  return { results, passed, applicable, near, verdict };
}

function compact(n: number): string {
  const a = Math.abs(n), s = n < 0 ? "−" : "";
  return a >= 1e9 ? `${s}$${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(0)}M` : `${s}$${Math.round(a).toLocaleString()}`;
}

// Strategy JSON → a clean rule set (or null). Unknown keys and bad numbers are dropped.
export function parseRuleSet(raw: unknown): FundamentalRuleSet | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as { preset?: unknown; rules?: unknown };
  if (!Array.isArray(o.rules)) return null;
  const rules: FundamentalRule[] = [];
  for (const r of o.rules) {
    if (!r || typeof r !== "object") continue;
    const x = r as Record<string, unknown>;
    if (typeof x.key !== "string" || !(x.key in RULE_INFO)) continue;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= -10 && v <= 100 ? v : undefined);
    rules.push({ key: x.key as RuleKey, enabled: x.enabled !== false, min: num(x.min), max: num(x.max) });
  }
  if (rules.length === 0) return null;
  return { preset: o.preset === "lynch_growth" ? "lynch_growth" : "custom", rules };
}

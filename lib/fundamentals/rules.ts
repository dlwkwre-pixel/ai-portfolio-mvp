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
  | "margins_stable"          // net margin not falling, and not swinging around
  | "piotroski_min"           // Piotroski F-Score at least (of 9)
  | "altman_z_min"            // Altman Z-Score at least (3 = safe zone)
  | "roic_min"                // average return on invested capital at least
  | "fcf_positive_years";     // free cash flow positive in at least N of the last 5 years

export type FundamentalRule = { key: RuleKey; enabled: boolean; min?: number; max?: number };
export type FundamentalRuleSet = { preset: PresetId | "custom"; rules: FundamentalRule[] };
export type PresetId = "lynch_growth" | "piotroski" | "quality_compounder" | "altman_safe" | "quality_safety";

// Starting limits for a rule added by hand.
export const RULE_DEFAULTS: Record<RuleKey, FundamentalRule> = {
  peg_max: { key: "peg_max", enabled: true, max: 1 },
  eps_growth_range: { key: "eps_growth_range", enabled: true, min: 0.2, max: 0.5 },
  debt_equity_max: { key: "debt_equity_max", enabled: true, max: 0.33 },
  revenue_backs_earnings: { key: "revenue_backs_earnings", enabled: true, min: 0.5 },
  fcf_positive_growing: { key: "fcf_positive_growing", enabled: true },
  margins_stable: { key: "margins_stable", enabled: true },
  piotroski_min: { key: "piotroski_min", enabled: true, min: 7 },
  altman_z_min: { key: "altman_z_min", enabled: true, min: 3 },
  roic_min: { key: "roic_min", enabled: true, min: 0.15 },
  fcf_positive_years: { key: "fcf_positive_years", enabled: true, min: 5 },
};

export const RULE_INFO: Record<RuleKey, { label: string; why: string; params: ("min" | "max")[]; unit: "x" | "%" | "share" | "none" | "count"; suffix?: string }> = {
  peg_max: { label: "PEG below", why: "Price relative to growth: under 1 means you aren't overpaying for it.", params: ["max"], unit: "x" },
  eps_growth_range: { label: "EPS growth per year", why: "Fast enough to matter, not so fast it can't last.", params: ["min", "max"], unit: "%" },
  debt_equity_max: { label: "Debt / equity below", why: "Little borrowing: the company can survive a bad stretch.", params: ["max"], unit: "x" },
  revenue_backs_earnings: { label: "Revenue backs earnings", why: "Profit growth comes from selling more, not only cost cuts or buybacks.", params: ["min"], unit: "share" },
  fcf_positive_growing: { label: "Free cash flow positive and growing", why: "Real cash, not just accounting profit, and more of it each year.", params: [], unit: "none" },
  margins_stable: { label: "Profit margins steady or improving", why: "Pricing power holds up; margins aren't eroding.", params: [], unit: "none" },
  piotroski_min: { label: "Piotroski F-Score at least", why: "Nine yes/no tests of profitability, debt, liquidity, dilution and efficiency, this year vs last.", params: ["min"], unit: "count", suffix: "of 9" },
  altman_z_min: { label: "Altman Z-Score at least", why: "Bankruptcy risk from the balance sheet: 3+ is the safe zone, under 1.8 is distress.", params: ["min"], unit: "count" },
  roic_min: { label: "Return on invested capital at least", why: "Profit earned on every dollar of debt and equity, averaged over 5 years: the mark of a durable business.", params: ["min"], unit: "%" },
  fcf_positive_years: { label: "Free cash flow positive", why: "Cash left over after investment, year after year.", params: ["min"], unit: "count", suffix: "of last 5 yrs" },
};

export const PRESETS: Record<PresetId, { name: string; blurb: string; rules: FundamentalRule[] }> = {
  quality_safety: {
    name: "Quality + safety",
    blurb: "Quality compounders with a safe balance sheet: ROIC of 15%+ on average, free cash flow every year, steady margins, modest debt, and an Altman Z of 3+. Tested since 2018 it held 24–44 stocks and tracked the broad market's return.",
    rules: [
      { key: "roic_min", enabled: true, min: 0.15 },
      { key: "fcf_positive_years", enabled: true, min: 5 },
      { key: "margins_stable", enabled: true },
      { key: "debt_equity_max", enabled: true, max: 1 },
      { key: "altman_z_min", enabled: true, min: 3 },
    ],
  },
  piotroski: {
    name: "Piotroski F-Score",
    blurb: "Joseph Piotroski's nine accounting tests of a company getting stronger: profitable, cash-generative, less debt, better liquidity, no dilution, improving margins and efficiency. 7 or more of 9 is strong.",
    rules: [{ key: "piotroski_min", enabled: true, min: 7 }],
  },
  quality_compounder: {
    name: "Quality compounder",
    blurb: "Businesses that earn high returns on their capital year after year: ROIC of 15%+ on average, free cash flow every year, steady margins and modest debt.",
    rules: [
      { key: "roic_min", enabled: true, min: 0.15 },
      { key: "fcf_positive_years", enabled: true, min: 5 },
      { key: "margins_stable", enabled: true },
      { key: "debt_equity_max", enabled: true, max: 1 },
    ],
  },
  altman_safe: {
    name: "Altman safe zone",
    blurb: "Edward Altman's bankruptcy-risk score: a Z of 3 or more means a financially safe balance sheet. A good safety check alongside any growth strategy.",
    rules: [{ key: "altman_z_min", enabled: true, min: 3 }],
  },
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
      case "piotroski_min": {
        const min = r.min ?? 7;
        const pz = m.quality?.piotroski;
        const target = `${min}+ of 9`;
        if (!pz) { res("na", "—", target); break; }
        const scaled = (pz.score / pz.of) * 9;   // a test that couldn't be computed doesn't count against it
        const missed = pz.checks.filter((c) => !c.ok).map((c) => c.label.toLowerCase());
        res(scaled >= min ? "pass" : scaled >= min - 1 ? "near" : "fail", `${pz.score} of ${pz.of}`, target, missed.length ? `Missed: ${missed.join("; ")}.` : undefined);
        break;
      }
      case "altman_z_min": {
        const min = r.min ?? 3;
        const target = `${min}+`;
        if (m.financial) { res("na", "n/a", target, "The Z-Score isn't built for banks and insurers."); break; }
        const z = m.quality?.altmanZ;
        if (z == null) { res("na", "—", target); break; }
        res(z >= min ? "pass" : z >= min * (1 - NEAR) ? "near" : "fail", z.toFixed(2), target, z < 1.8 ? "In the distress zone (under 1.8)." : z < 3 ? "In the grey zone (1.8 to 3)." : undefined);
        break;
      }
      case "roic_min": {
        const min = r.min ?? 0.15;
        const target = `${pct(min)}+`;
        if (m.financial) { res("na", "n/a", target, "ROIC isn't meaningful for banks and insurers."); break; }
        const v = m.quality?.roicAvg;
        if (v == null) { res("na", "—", target); break; }
        res(v >= min ? "pass" : v >= min * (1 - NEAR) ? "near" : "fail", `${pct(v)} avg`, target, `Averaged over ${m.quality.roicYears} years.`);
        break;
      }
      case "fcf_positive_years": {
        const min = r.min ?? 5;
        const q = m.quality;
        const target = `${min} of last 5 yrs`;
        if (m.financial) { res("na", "n/a", target, "A bank's cash flow swings with deposits and loans."); break; }
        if (!q || q.fcfYears < 3) { res("na", "—", target); break; }
        const need = Math.min(min, q.fcfYears);
        res(q.fcfPositiveYears >= need ? "pass" : q.fcfPositiveYears >= need - 1 ? "near" : "fail", `${q.fcfPositiveYears} of ${q.fcfYears}`, target);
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
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= -10 && v <= 100 ? v : undefined);   // (F-Score 0–9, Z up to ~100)
    rules.push({ key: x.key as RuleKey, enabled: x.enabled !== false, min: num(x.min), max: num(x.max) });
  }
  if (rules.length === 0) return null;
  return { preset: typeof o.preset === "string" && o.preset in PRESETS ? (o.preset as PresetId) : "custom", rules };
}

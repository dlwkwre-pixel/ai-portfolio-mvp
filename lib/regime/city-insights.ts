// Market City: insight banners and each building's raw reading. Pure + tested
// (city-insights.test.ts). Rules are explicit thresholds on real readings; they describe
// CONDITIONS only, never trades. At most two show; if none fires, none shows.

import type { RegimeReadings } from "@/lib/market-data/regime";
import type { DimensionKey } from "./city-mapping";

export type Readings = Partial<RegimeReadings> | null | undefined;
export type Insight = { id: string; text: string; tone: "caution" | "positive" };

const n = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
const signed = (v: number, dp = 2) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(dp)}`;

// Ordered by priority: cautions first, then supportive conditions.
export const INSIGHT_RULES: { id: string; tone: Insight["tone"]; test: (r: NonNullable<Readings>) => string | null }[] = [
  { id: "inverted-curve", tone: "caution", test: (r) => n(r.yieldCurvePct) && r.yieldCurvePct < 0 ? `The yield curve is inverted (10y−2y ${signed(r.yieldCurvePct)} pts).` : null },
  { id: "wide-spreads", tone: "caution", test: (r) => n(r.hyOasBp) && r.hyOasBp >= 450 ? `Credit spreads are elevated (high-yield spread ${r.hyOasBp} bp).` : null },
  { id: "rising-unemployment", tone: "caution", test: (r) => n(r.unemploymentPct) && n(r.unemploymentPrevPct) && r.unemploymentPct - r.unemploymentPrevPct >= 0.2
      ? `Unemployment rose to ${r.unemploymentPct.toFixed(1)}% from ${r.unemploymentPrevPct.toFixed(1)}%.` : null },
  { id: "hot-inflation", tone: "caution", test: (r) => n(r.cpiYoyPct) && r.cpiYoyPct >= 3 ? `Inflation is above the 2% target (CPI ${r.cpiYoyPct.toFixed(1)}% a year).` : null },
  { id: "geo-tense", tone: "caution", test: (r) => n(r.geoPercentile) && r.geoPercentile >= 80 ? `World conflict activity is in the tensest fifth of the last 6 months (${ordinal(r.geoPercentile)} percentile).` : null },
  { id: "narrow-breadth", tone: "caution", test: (r) => n(r.breadthPct) && r.breadthPct <= 40 ? `Breadth is narrow: ${r.breadthPct}% of stocks rose.` : null },
  { id: "flat-curve", tone: "caution", test: (r) => n(r.yieldCurvePct) && r.yieldCurvePct >= 0 && r.yieldCurvePct < 0.25 ? `The yield curve is nearly flat (10y−2y ${signed(r.yieldCurvePct)} pts).` : null },
  { id: "tight-spreads", tone: "positive", test: (r) => n(r.hyOasBp) && r.hyOasBp <= 300 ? `Credit spreads are tight (high-yield spread ${r.hyOasBp} bp).` : null },
  { id: "broad-breadth", tone: "positive", test: (r) => n(r.breadthPct) && r.breadthPct >= 65 ? `Breadth is broad: ${r.breadthPct}% of stocks rose.` : null },
];

export function ordinal(v: number): string {
  const i = Math.round(v), t = i % 100;
  const s = t >= 11 && t <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[i % 10] ?? "th";
  return `${i}${s}`;
}

export function insightsFor(readings: Readings, max = 2): Insight[] {
  if (!readings) return [];
  const out: Insight[] = [];
  for (const rule of INSIGHT_RULES) {
    const text = rule.test(readings);
    if (text) out.push({ id: rule.id, text, tone: rule.tone });
    if (out.length >= max) break;
  }
  return out;
}

// The most useful raw reading for each building's chip (line 2). Falls back to the number inside
// the signal sentence when the readings field isn't there (older cached responses).
export function readingLine(key: DimensionKey, r: Readings, signals?: Record<string, string> | null): string | null {
  const s = (k: string) => (signals?.[k] && !/unavailable/i.test(signals[k]) ? signals[k].split(" — ")[0] : null);
  switch (key) {
    case "macro": return r && n(r.yieldCurvePct) ? `Curve ${signed(r.yieldCurvePct)} pts` : s("yieldCurve");
    case "growth": return r && n(r.breadthPct) ? `Breadth ${r.breadthPct}% up` : s("marketBreadth");
    case "volatility": return r && n(r.spyDailyMovePct) ? `SPY moved ±${r.spyDailyMovePct.toFixed(1)}% today` : null;
    // credit spread first; if that feed is down, the next input (Fed funds)
    case "liquidity": return r && n(r.hyOasBp) ? `HY spread ${r.hyOasBp} bp` : s("creditConditions") ?? (r && n(r.fedFundsPct) ? `Fed funds ${r.fedFundsPct.toFixed(2)}%` : null);
    case "inflation": return r && n(r.cpiYoyPct) ? `CPI ${r.cpiYoyPct.toFixed(1)}% a year` : s("inflation");
    case "geopolitical": return r && n(r.geoConflictSharePct) ? `Conflict ${r.geoConflictSharePct.toFixed(1)}% of events` : null;
  }
}

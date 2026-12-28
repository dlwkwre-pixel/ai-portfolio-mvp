// What an office shows, built once from the regime data and used twice: drawn on the 3D monitors
// and rendered as readable HTML when a monitor is clicked. Same words, same numbers.

import type { RegimeSnapshot } from "@/lib/market-data/regime";
import { DIM_INFO, DIM_WEIGHTS, SIGNAL_LABEL_MAP } from "@/app/components/market-regime-card";
import {
  DIMENSION_LABELS, DIMENSION_ORDER, bandColor, bandFor, beaconColor, dimensionMeaning,
  type DimensionKey,
} from "@/lib/regime/city-mapping";
import type { DimChange } from "@/lib/regime/city-changes";
import { ordinal } from "@/lib/regime/city-insights";

export type OfficeKey = DimensionKey | "tower";
export type MonitorId = "score" | "history" | "signals" | "feeds";

export type OfficeData = {
  key: OfficeKey;
  title: string;            // "Growth" / "Regime Tower"
  score: number;
  color: string;            // scene color for the score (also always written as a number + word)
  toneVar: string;          // the same, as a CSS token for HTML
  band: string;             // "Mixed" / "Constructive"
  meaning: string;
  change: string | null;    // "▼ 13 since Dec 27 (72 → 59)"
  history: { date: string; score: number }[];   // real saved days only
  signals: { label: string; value: string }[];
  feeds: { weightPct: number; points: number; total: number } | null;
  inputs: { key: DimensionKey; label: string; score: number; color: string; weightPct: number }[];  // tower only
  narrative: string | null;
  updated: string;          // "Updated 3:11 PM"
  // what the office's signature piece shows (real readings), and the sentence that says so
  decor: { curve: number | null; breadth: number | null; move: number | null; cpi: number | null; geoPct: number | null; dims: Record<string, number> };
  decorNote: string;
};

function decorFor(key: OfficeKey, regime: RegimeSnapshot, score: number): Pick<OfficeData, "decor" | "decorNote"> {
  const r = regime.readings;
  const decor = {
    curve: r?.yieldCurvePct ?? null, breadth: r?.breadthPct ?? null, move: r?.spyDailyMovePct ?? null,
    cpi: r?.cpiYoyPct ?? null, geoPct: r?.geoPercentile ?? null, dims: regime.dimensions as unknown as Record<string, number>,
  };
  const note: Record<OfficeKey, string> = {
    tower: "The model on the pedestal is the Regime Tower: each band lit in its part's color right now.",
    macro: decor.curve != null ? `The chalkboard curve is the real yield curve (10y−2y ${decor.curve >= 0 ? "+" : ""}${decor.curve.toFixed(2)} pts).` : "The chalkboard shows the yield curve when the data is in.",
    growth: decor.breadth != null ? `The wall board: ${decor.breadth}% of stocks rose today (green) vs fell (red).` : "The breadth board fills in when breadth data is in.",
    volatility: decor.move != null ? `The seismograph swings with today's SPY move (±${decor.move.toFixed(2)}%).` : "The seismograph rests when there's no market data.",
    liquidity: `The aquarium's water level is Liquidity's score (${score}%).`,
    inflation: decor.cpi != null ? `The thermometer is Inflation's score (${score}); the board shows CPI at ${decor.cpi.toFixed(1)}% a year.` : `The thermometer is Inflation's score (${score}).`,
    geopolitical: decor.geoPct != null ? `Map hotspots light up with world conflict activity (${ordinal(decor.geoPct)} percentile of the last 6 months).` : "The map lights up with world conflict activity.",
  };
  return { decor, decorNote: note[key] };
}

const BAND_WORD = { favorable: "Favorable", mixed: "Mixed", unfavorable: "Unfavorable" } as const;

// inputs that have no signal sentence of their own: read them from the raw readings
function rawFor(key: DimensionKey, regime: RegimeSnapshot): string {
  const r = regime.readings;
  if (key === "growth" && r?.spyRangePct != null) return `SPY at ${r.spyRangePct}% of its 52-week range`;
  if (key === "volatility" && r?.spyDailyMovePct != null) return `SPY moved ±${r.spyDailyMovePct.toFixed(2)}% today → proxy ${r.volProxy ?? "—"} (annualized ×0.7)`;
  return "Unavailable";
}

export function buildOfficeData({ key, regime, history, change, period, updated }: {
  key: OfficeKey;
  regime: RegimeSnapshot;
  history: { date: string; score: number; dimensions: Record<string, number> | null }[];
  change: DimChange | null;           // for this dimension (or the overall move for the tower)
  period: string | null;
  updated: string;
}): OfficeData {
  const signals = regime.signals as Record<string, string>;
  const dims = regime.dimensions as Record<string, number>;
  const clean = (v: string | undefined) => (v && !/unavailable/i.test(v) ? v : "Unavailable");
  const changeText = (c: { from: number; to: number; delta: number } | null, comparable = true, note?: string) =>
    !period ? null
      : !comparable ? `Not compared ${period}: ${note ?? "method changed"}`
      : !c || c.delta === 0 ? `No change ${period}`
      : `${c.delta > 0 ? "▲" : "▼"} ${Math.abs(c.delta)} ${period} (${c.from} → ${c.to})`;

  if (key === "tower") {
    return {
      key, title: "Regime Tower", score: regime.score, color: beaconColor(regime.level), band: regime.label,
      toneVar: regime.level === "risk-off" ? "var(--red)" : regime.level === "cautious" || regime.level === "defensive" ? "var(--amber)" : "var(--green)",
      meaning: `The overall market regime is ${regime.label}.`,
      change: changeText(change),
      history: history.map((h) => ({ date: h.date, score: h.score })),
      signals: Object.keys(signals).map((k) => ({ label: SIGNAL_LABEL_MAP[k] ?? k, value: clean(signals[k]) })),
      feeds: null,
      inputs: DIMENSION_ORDER.filter((k) => typeof dims[k] === "number").map((k) => ({
        key: k, label: DIMENSION_LABELS[k], score: dims[k], color: bandColor(dims[k]), weightPct: Math.round((DIM_WEIGHTS[k] ?? 0) * 100),
      })),
      narrative: regime.narrative,
      updated,
      ...decorFor(key, regime, regime.score),
    };
  }
  const score = dims[key];
  const info = DIM_INFO[key];
  const keys = Array.from(new Set((info?.components ?? []).map((c) => c.signalKey).filter((k): k is string => !!k)));
  const w = DIM_WEIGHTS[key] ?? 0;
  return {
    key, title: DIMENSION_LABELS[key], score, color: bandColor(score), band: BAND_WORD[bandFor(score)],
    toneVar: ({ favorable: "var(--green)", mixed: "var(--amber)", unfavorable: "var(--red)" } as const)[bandFor(score)],
    meaning: dimensionMeaning(key, score),
    change: changeText(change, change?.comparable ?? true, change?.note),
    history: history.filter((h) => typeof h.dimensions?.[key] === "number").map((h) => ({ date: h.date, score: h.dimensions![key] })),
    signals: [
      ...(info?.components ?? []).map((c) => ({ label: `${c.label} (${c.weight}%)`, value: c.signalKey ? clean(signals[c.signalKey]) : rawFor(key, regime) })),
      ...keys.filter((k) => !(info?.components ?? []).some((c) => c.signalKey === k)).map((k) => ({ label: SIGNAL_LABEL_MAP[k] ?? k, value: clean(signals[k]) })),
    ],
    feeds: { weightPct: Math.round(w * 100), points: Math.round(score * w * 10) / 10, total: regime.score },
    inputs: [],
    narrative: null,
    updated,
    ...decorFor(key, regime, score),
  };
}

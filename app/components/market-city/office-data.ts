// What an office shows, built once from the regime data and used twice: drawn on the 3D monitors
// and rendered as readable HTML when a monitor is clicked. Same words, same numbers.

import type { RegimeSnapshot } from "@/lib/market-data/regime";
import { DIM_INFO, DIM_WEIGHTS, SIGNAL_LABEL_MAP } from "@/app/components/market-regime-card";
import {
  DIMENSION_LABELS, DIMENSION_ORDER, bandColor, bandFor, beaconColor, dimensionMeaning,
  type DimensionKey,
} from "@/lib/regime/city-mapping";
import type { DimChange } from "@/lib/regime/city-changes";

export type OfficeKey = DimensionKey | "tower";
export type MonitorId = "score" | "history" | "signals" | "feeds";

export type OfficeData = {
  key: OfficeKey;
  title: string;            // "Growth" / "Regime Tower"
  score: number;
  color: string;            // scene color for the score (also always written as a number + word)
  band: string;             // "Mixed" / "Constructive"
  meaning: string;
  change: string | null;    // "▼ 13 since Dec 27 (72 → 59)"
  history: { date: string; score: number }[];   // real saved days only
  signals: { label: string; value: string }[];
  feeds: { weightPct: number; points: number; total: number } | null;
  inputs: { key: DimensionKey; label: string; score: number; color: string; weightPct: number }[];  // tower only
  narrative: string | null;
  updated: string;          // "Updated 3:11 PM"
};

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
    };
  }
  const score = dims[key];
  const info = DIM_INFO[key];
  const keys = Array.from(new Set((info?.components ?? []).map((c) => c.signalKey).filter((k): k is string => !!k)));
  const w = DIM_WEIGHTS[key] ?? 0;
  return {
    key, title: DIMENSION_LABELS[key], score, color: bandColor(score), band: BAND_WORD[bandFor(score)],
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
  };
}

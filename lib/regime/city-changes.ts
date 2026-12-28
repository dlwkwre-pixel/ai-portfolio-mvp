// Market City: what changed between two saved days. Pure + tested (city-changes.test.ts).
// Comparisons are always between the day shown and the previous SAVED day (days can be missing),
// and the period is stated in words. A dimension whose data source changed between the two days is
// not compared (its move would be the method, not the market).

import { DIMENSION_ORDER, type DimensionKey } from "./city-mapping";

export type DayPoint = { date: string; score: number; dimensions?: Record<string, number> | null };

// Method changes: comparisons that cross these dates are skipped for that dimension.
export const METHOD_BREAKS: { key: DimensionKey; date: string; note: string }[] = [
  // GDELT doc API → raw event files (the score had been stuck at the neutral 50 before this)
  { key: "geopolitical", date: "2026-12-28", note: "data source changed" },
  // the high-yield credit spread feed had a wrong FRED series id (always "Unavailable" → neutral)
  { key: "macro", date: "2026-12-28", note: "credit data fixed" },
  { key: "liquidity", date: "2026-12-28", note: "credit data fixed" },
];

export type DimChange = { key: DimensionKey; from: number; to: number; delta: number; comparable: boolean; note?: string };

export function previousDay<T extends DayPoint>(points: T[], date: string): T | null {
  let best: T | null = null;
  for (const p of points) if (p.date < date && (!best || p.date > best.date)) best = p;
  return best;
}

export function dimensionChanges(prev: DayPoint | null, cur: DayPoint | null): DimChange[] {
  if (!prev?.dimensions || !cur?.dimensions) return [];
  const out: DimChange[] = [];
  for (const key of DIMENSION_ORDER) {
    const from = prev.dimensions[key], to = cur.dimensions[key];
    if (typeof from !== "number" || typeof to !== "number") continue;
    const brk = METHOD_BREAKS.find((b) => b.key === key && b.date > prev.date && b.date <= cur.date);
    out.push({ key, from, to, delta: to - from, comparable: !brk, ...(brk ? { note: brk.note } : {}) });
  }
  return out;
}

// The biggest comparable move of at least `min` points (ties: the order of the score).
export function largestMove(changes: DimChange[], min = 1): DimChange | null {
  let best: DimChange | null = null;
  for (const c of changes) if (c.comparable && Math.abs(c.delta) >= min && (!best || Math.abs(c.delta) > Math.abs(best.delta))) best = c;
  return best;
}

const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// "since Dec 27" — or "since Dec 24 (4 days)" when days in between weren't saved.
export function periodLabel(prevDate: string, curDate: string): string {
  const days = Math.round((Date.parse(`${curDate}T00:00:00Z`) - Date.parse(`${prevDate}T00:00:00Z`)) / 86_400_000);
  return days > 1 ? `since ${fmt(prevDate)} (${days} days)` : `since ${fmt(prevDate)}`;
}

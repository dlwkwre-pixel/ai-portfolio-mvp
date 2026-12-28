import { describe, expect, it } from "vitest";
import { dimensionChanges, largestMove, periodLabel, previousDay } from "./city-changes";
import { insightsFor, ordinal, readingLine } from "./city-insights";

const dims = (o: Partial<Record<string, number>>) => ({ macro: 56, growth: 55, volatility: 85, liquidity: 56, inflation: 73, geopolitical: 25, ...o });

describe("city changes", () => {
  const days = [
    { date: "2026-12-24", score: 67, dimensions: dims({ growth: 77, geopolitical: 50 }) },
    { date: "2026-12-27", score: 66, dimensions: dims({ growth: 72, geopolitical: 50 }) },
    { date: "2026-12-28", score: 59, dimensions: dims({}) },
  ];

  it("compares with the previous saved day, skipping missing days", () => {
    expect(previousDay(days, "2026-12-28")?.date).toBe("2026-12-27");
    expect(previousDay(days, "2026-12-27")?.date).toBe("2026-12-24");
    expect(previousDay(days, "2026-12-24")).toBeNull();
  });

  it("skips a dimension whose data source changed between the two days", () => {
    const ch = dimensionChanges(days[1], days[2]);
    const geo = ch.find((c) => c.key === "geopolitical")!;
    expect(geo.comparable).toBe(false);
    expect(geo.delta).toBe(-25);
    // the largest real move is Growth, not the method change
    expect(largestMove(ch)).toMatchObject({ key: "growth", from: 72, to: 55, delta: -17 });
  });

  it("compares geopolitical normally on both sides of the break", () => {
    expect(dimensionChanges(days[0], days[1]).find((c) => c.key === "geopolitical")?.comparable).toBe(true);
    const after = [{ date: "2026-12-28", score: 59, dimensions: dims({}) }, { date: "2026-12-29", score: 60, dimensions: dims({ geopolitical: 30 }) }];
    expect(dimensionChanges(after[0], after[1]).find((c) => c.key === "geopolitical")).toMatchObject({ comparable: true, delta: 5 });
  });

  it("has no move when nothing changed, and nothing without history", () => {
    expect(largestMove(dimensionChanges(days[2], days[2]))).toBeNull();
    expect(dimensionChanges(null, days[2])).toEqual([]);
  });

  it("states the comparison period", () => {
    expect(periodLabel("2026-12-27", "2026-12-28")).toBe("since Dec 27");
    expect(periodLabel("2026-12-24", "2026-12-28")).toBe("since Dec 24 (4 days)");
  });
});

describe("city insights", () => {
  it("fires only explicit rules, cautions first, at most two", () => {
    const r = { cpiYoyPct: 3.7, geoPercentile: 81, hyOasBp: 290, breadthPct: 70, yieldCurvePct: 0.6 };
    expect(insightsFor(r).map((i) => i.id)).toEqual(["hot-inflation", "geo-tense"]);
    expect(insightsFor(r, 5).map((i) => i.id)).toEqual(["hot-inflation", "geo-tense", "tight-spreads", "broad-breadth"]);
  });

  it("shows nothing when no rule fires or there are no readings", () => {
    expect(insightsFor({ cpiYoyPct: 2.4, hyOasBp: 360, breadthPct: 55, yieldCurvePct: 0.8, geoPercentile: 50 })).toEqual([]);
    expect(insightsFor(null)).toEqual([]);
  });

  it("describes conditions, never trades", () => {
    const all = insightsFor({ yieldCurvePct: -0.4, hyOasBp: 520, unemploymentPct: 4.6, unemploymentPrevPct: 4.3, cpiYoyPct: 4, geoPercentile: 95, breadthPct: 30 }, 10);
    expect(all.length).toBe(6);
    for (const i of all) expect(i.text).not.toMatch(/\b(buy|sell|trim|add|reduce|hold|position)\b/i);
    expect(all[0].text).toBe("The yield curve is inverted (10y−2y −0.40 pts).");
  });

  it("builds each chip's second line from readings, falling back to the signal text", () => {
    expect(readingLine("liquidity", { hyOasBp: 312 })).toBe("HY spread 312 bp");
    expect(readingLine("macro", { yieldCurvePct: 0.62 })).toBe("Curve +0.62 pts");
    expect(readingLine("liquidity", null, { creditConditions: "HY OAS 312bps — normal" })).toBe("HY OAS 312bps");
    expect(readingLine("volatility", null, {})).toBeNull();
    expect(ordinal(81)).toBe("81st"); expect(ordinal(12)).toBe("12th"); expect(ordinal(93)).toBe("93rd");
  });
});

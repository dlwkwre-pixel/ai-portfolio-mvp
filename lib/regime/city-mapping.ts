// Market City: how regime scores become a city. Pure functions, no 3D, so the rules are easy to
// read and test (city-mapping.test.ts). Every visual means something:
//   building height + share of lit windows = the dimension's score (higher = more favorable)
//   building tint = the same score bands the regime card uses (65+ / 45–64 / under 45)
//   beacon color + weather = the overall regime level
// Scores are always shown as numbers too; nothing relies on color alone.

export type RegimeLevel = "risk-on" | "constructive" | "cautious" | "defensive" | "risk-off";
export type DimensionKey = "macro" | "growth" | "volatility" | "liquidity" | "inflation" | "geopolitical";
export type Weather = "clear" | "light-cloud" | "overcast" | "rain" | "storm";
export type ScoreBand = "favorable" | "mixed" | "unfavorable";

// Same cutoffs as lib/market-data/regime.ts levelFor() — the score → level rule lives there.
export const LEVEL_CUTOFFS: { level: RegimeLevel; min: number }[] = [
  { level: "risk-on", min: 72 },
  { level: "constructive", min: 57 },
  { level: "cautious", min: 42 },
  { level: "defensive", min: 27 },
  { level: "risk-off", min: 0 },
];
export function levelForScore(score: number): RegimeLevel {
  return (LEVEL_CUTOFFS.find((c) => score >= c.min) ?? LEVEL_CUTOFFS[LEVEL_CUTOFFS.length - 1]).level;
}

// The dimension bands the regime card already uses for its bars.
export function bandFor(score: number): ScoreBand {
  return score >= 65 ? "favorable" : score >= 45 ? "mixed" : "unfavorable";
}

export const DIMENSION_ORDER: DimensionKey[] = ["macro", "growth", "volatility", "liquidity", "inflation", "geopolitical"];

export const DIMENSION_LABELS: Record<DimensionKey, string> = {
  macro: "Macro", growth: "Growth", volatility: "Stability",
  liquidity: "Liquidity", inflation: "Inflation", geopolitical: "Geopolitical",
};

// Higher is more favorable for every dimension (see DimensionScores in lib/market-data/regime.ts),
// so the plain-English line always describes CONDITIONS, never the raw thing: Inflation 73 means
// inflation conditions are favorable, not that inflation is high.
const SUBJECT: Record<DimensionKey, string> = {
  macro: "Macro conditions (rates, yield curve, credit)",
  growth: "Growth momentum (trend, breadth, leadership)",
  volatility: "Market stability",
  liquidity: "Funding and credit conditions",
  inflation: "Inflation conditions",
  geopolitical: "The geopolitical backdrop",
};
export function dimensionMeaning(key: DimensionKey, score: number): string {
  const band = bandFor(score);
  const verdict = band === "favorable" ? "are favorable" : band === "mixed" ? "are mixed" : "are unfavorable";
  const subject = SUBJECT[key];
  // "The geopolitical backdrop is…" / "Market stability is…" read better singular
  const singular = key === "geopolitical" || key === "volatility";
  return `${subject} ${singular ? verdict.replace("are", "is") : verdict}`;
}

// ── geometry ──────────────────────────────────────────────────────────────────

export const MIN_HEIGHT = 1.2;   // low scores stay visible and clickable
export const MAX_HEIGHT = 5.2;
export function buildingHeight(score: number): number {
  const s = Math.max(0, Math.min(100, score));
  return MIN_HEIGHT + (MAX_HEIGHT - MIN_HEIGHT) * (s / 100);
}
export const TOWER_MIN = 3.2, TOWER_MAX = 8;
export function towerHeight(score: number): number {
  const s = Math.max(0, Math.min(100, score));
  return TOWER_MIN + (TOWER_MAX - TOWER_MIN) * (s / 100);
}

// Which windows are lit: exactly round(score% of them), spread deterministically so the same
// score always looks the same and the pattern doesn't read as a progress bar.
export function litWindows(total: number, score: number, seed = 1): boolean[] {
  const lit = Math.round(total * Math.max(0, Math.min(100, score)) / 100);
  const order = Array.from({ length: total }, (_, i) => i)
    .map((i) => ({ i, k: hash(i * 7919 + seed * 104729) }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.i);
  const out = new Array<boolean>(total).fill(false);
  for (let n = 0; n < lit; n++) out[order[n]] = true;
  return out;
}
function hash(n: number): number {
  const x = Math.sin(n) * 43758.5453;
  return x - Math.floor(x);
}

// ── level → sky ───────────────────────────────────────────────────────────────

export function weatherFor(level: RegimeLevel): Weather {
  return ({ "risk-on": "clear", constructive: "light-cloud", cautious: "overcast", defensive: "rain", "risk-off": "storm" } as const)[level];
}
export const WEATHER_LABEL: Record<Weather, string> = {
  clear: "Clear skies", "light-cloud": "Light clouds", overcast: "Overcast", rain: "Rain", storm: "Storm",
};

// 3D scene colors (materials and lights, not UI): the brand's green / amber / red score palette.
export const SCENE_COLORS = {
  favorable: "#22c55e",
  mixed: "#f59e0b",
  unfavorable: "#ef4444",
  level: { "risk-on": "#22c55e", constructive: "#4ade80", cautious: "#f59e0b", defensive: "#fb923c", "risk-off": "#ef4444" } as Record<RegimeLevel, string>,
} as const;
export function bandColor(score: number): string {
  return SCENE_COLORS[bandFor(score)];
}
export function beaconColor(level: RegimeLevel): string {
  return SCENE_COLORS.level[level];
}

// A dimension is "limited data" when the signals feeding it came back unavailable (e.g. the
// geopolitical feed fell back to the neutral 50).
export function isLimited(key: DimensionKey, signals: Record<string, string> | null | undefined, dataQuality?: string): boolean {
  const unavailable = (k: string) => !signals || !signals[k] || /unavailable/i.test(signals[k]);
  if (key === "geopolitical") return unavailable("geopolitical");
  if (dataQuality === "market-only" && (key === "macro" || key === "liquidity" || key === "inflation")) return true;
  if (key === "inflation") return unavailable("inflation") && unavailable("employment");
  return false;
}

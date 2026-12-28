import type { CompanyFundamentals, StatementPeriod } from "./sec";

// The numbers investors' rules are written in, computed from the SEC statements (pure:
// runs on the server for screening and in the browser with a live price for display).
//   TTM   trailing twelve months = the last four quarters added up
//   P/E   price ÷ TTM diluted EPS (none when earnings are negative)
//   PEG   P/E ÷ EPS growth in % (Lynch: under 1 means you aren't overpaying for the growth)
//   growth rates are compound annual (CAGR) over 3 fiscal years, which smooths one odd year

export type Trend = { first: number; last: number; change: number; stdev: number; points: number[] };

export type FundamentalMetrics = {
  price: number | null;
  shares: number | null;          // shares outstanding (for market cap)
  marketCap: number | null;
  ttm: { revenue: number | null; netIncome: number | null; eps: number | null; cfo: number | null; fcf: number | null; asOf: string | null };
  pe: number | null;
  peg: number | null;
  epsGrowth3y: number | null;     // fraction per year (0.25 = 25%)
  epsGrowthYoy: number | null;    // TTM vs the TTM a year earlier
  revenueGrowth3y: number | null;
  revenueGrowthYoy: number | null;
  growthForPeg: { value: number; basis: "3y" | "yoy" } | null;
  debtToEquity: number | null;
  equityNegative: boolean;
  fcfAnnual: { label: string; value: number }[];
  fcfPositive: boolean | null;
  fcfGrowing: boolean | null;     // latest year above three years earlier, and not falling the last year
  grossMargin: number | null;     // TTM
  operatingMargin: number | null;
  netMargin: number | null;
  netMarginTrend: Trend | null;   // rolling TTM net margin over the last ~2 years
  operatingMarginTrend: Trend | null;
  financial: boolean;
};

const DAY = 86_400_000;
const span = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY;

export function cagr(from: number | null, to: number | null, years: number): number | null {
  if (from == null || to == null || from <= 0 || to <= 0 || years <= 0) return null;
  return Math.pow(to / from, 1 / years) - 1;
}

// Quarters that follow one another without a gap, newest last.
function contiguous(qs: StatementPeriod[]): StatementPeriod[] {
  const out: StatementPeriod[] = [];
  for (let i = qs.length - 1; i >= 0; i--) {
    if (out.length && (span(qs[i].end, out[0].end) < 75 || span(qs[i].end, out[0].end) > 125)) break;
    out.unshift(qs[i]);
  }
  return out;
}

type Key = "revenue" | "netIncome" | "epsDiluted" | "cfo" | "fcf" | "operatingIncome" | "grossProfit";
function sum4(qs: StatementPeriod[], end: number, k: Key): number | null {
  if (end < 3) return null;
  let s = 0;
  for (let i = end - 3; i <= end; i++) { const v = qs[i][k]; if (v == null) return null; s += v; }
  return s;
}

function trend(points: number[]): Trend | null {
  if (points.length < 3) return null;
  const mean = points.reduce((a, b) => a + b, 0) / points.length;
  const stdev = Math.sqrt(points.reduce((a, b) => a + (b - mean) ** 2, 0) / points.length);
  return { first: points[0], last: points[points.length - 1], change: points[points.length - 1] - points[0], stdev, points };
}

export function computeMetrics(f: CompanyFundamentals, price: number | null): FundamentalMetrics {
  const qs = contiguous(f.quarterly);
  const last = qs.length - 1;
  const annual = f.annual;
  const lastA = annual.at(-1) ?? null;
  const useQ = qs.length >= 4;

  const ttm = {
    revenue: useQ ? sum4(qs, last, "revenue") : lastA?.revenue ?? null,
    netIncome: useQ ? sum4(qs, last, "netIncome") : lastA?.netIncome ?? null,
    eps: useQ ? sum4(qs, last, "epsDiluted") : lastA?.epsDiluted ?? null,
    cfo: useQ ? sum4(qs, last, "cfo") : lastA?.cfo ?? null,
    fcf: useQ ? sum4(qs, last, "fcf") : lastA?.fcf ?? null,
    asOf: useQ ? qs[last].end : lastA?.end ?? null,
  };
  if (useQ && ttm.revenue == null && lastA) { ttm.revenue = lastA.revenue; }

  // growth: 3 fiscal years (needs 4 annual points), and TTM vs a year earlier (needs 8 quarters)
  const a = annual.length >= 4 ? annual.slice(-4) : null;
  const yrs = a ? span(a[0].end, a[3].end) / 365.25 : 0;
  const epsGrowth3y = a ? cagr(a[0].epsDiluted, a[3].epsDiluted, yrs) : null;
  const revenueGrowth3y = a ? cagr(a[0].revenue, a[3].revenue, yrs) : null;
  const yoy = (k: Key) => {
    const now = sum4(qs, last, k), then = sum4(qs, last - 4, k);
    return now != null && then != null && then > 0 ? now / then - 1 : null;
  };
  const epsGrowthYoy = qs.length >= 8 ? yoy("epsDiluted") : null;
  const revenueGrowthYoy = qs.length >= 8 ? yoy("revenue") : (annual.length >= 2 && annual.at(-2)!.revenue ? (lastA!.revenue ?? 0) / annual.at(-2)!.revenue! - 1 : null);

  const pe = price != null && price > 0 && ttm.eps != null && ttm.eps > 0 ? price / ttm.eps : null;
  const growthForPeg = epsGrowth3y != null ? { value: epsGrowth3y, basis: "3y" as const } : epsGrowthYoy != null ? { value: epsGrowthYoy, basis: "yoy" as const } : null;
  const peg = pe != null && growthForPeg && growthForPeg.value > 0 ? pe / (growthForPeg.value * 100) : null;

  // debt vs equity at the latest balance sheet
  const bs = [...qs].reverse().find((p) => p.equity != null) ?? [...annual].reverse().find((p) => p.equity != null) ?? null;
  const equityNegative = bs?.equity != null && bs.equity <= 0;
  const debtToEquity = bs && bs.equity != null && bs.equity > 0 && bs.totalDebt != null ? bs.totalDebt / bs.equity : null;

  const fcfAnnual = annual.filter((p) => p.fcf != null).map((p) => ({ label: p.label, value: p.fcf! }));
  const fcfLast = fcfAnnual.at(-1)?.value ?? null;
  const fcfPositive = ttm.fcf != null ? ttm.fcf > 0 : fcfLast != null ? fcfLast > 0 : null;
  const fcfGrowing = fcfAnnual.length >= 4
    ? fcfAnnual.at(-1)!.value > fcfAnnual.at(-4)!.value && fcfAnnual.at(-1)!.value >= fcfAnnual.at(-2)!.value * 0.9
    : fcfAnnual.length >= 2 ? fcfAnnual.at(-1)!.value > fcfAnnual.at(-2)!.value : null;

  const margin = (k: Key) => {
    const v = useQ ? sum4(qs, last, k) : lastA?.[k] ?? null;
    // tiny revenue (pre-revenue companies) makes a margin meaningless
    return v != null && ttm.revenue && ttm.revenue > 0 && Math.abs(v / ttm.revenue) <= 5 ? v / ttm.revenue : null;
  };
  // rolling TTM margins: seasonality cancels out, so the trend is the business, not the calendar
  const rolling = (k: Key) => {
    const pts: number[] = [];
    for (let i = Math.max(3, last - 7); i <= last; i++) {
      const v = sum4(qs, i, k), r = sum4(qs, i, "revenue");
      if (v != null && r && r > 0 && Math.abs(v / r) <= 5) pts.push(v / r);
    }
    return trend(pts);
  };

  const shares = f.sharesOutstanding ?? qs[last]?.dilutedShares ?? lastA?.dilutedShares ?? null;
  return {
    price, shares, marketCap: price != null && shares ? price * shares : null,
    ttm, pe, peg, epsGrowth3y, epsGrowthYoy, revenueGrowth3y, revenueGrowthYoy, growthForPeg,
    debtToEquity, equityNegative, fcfAnnual, fcfPositive, fcfGrowing,
    grossMargin: f.financial ? null : margin("grossProfit"), operatingMargin: margin("operatingIncome"), netMargin: margin("netIncome"),
    netMarginTrend: rolling("netIncome"), operatingMarginTrend: rolling("operatingIncome"),
    financial: f.financial,
  };
}

// The same metrics at a different price (screens store price-free metrics and price them live).
export function withPrice(m: FundamentalMetrics, price: number | null): FundamentalMetrics {
  const pe = price != null && price > 0 && m.ttm.eps != null && m.ttm.eps > 0 ? price / m.ttm.eps : null;
  const peg = pe != null && m.growthForPeg && m.growthForPeg.value > 0 ? pe / (m.growthForPeg.value * 100) : null;
  return { ...m, price, pe, peg, marketCap: price != null && m.shares ? price * m.shares : null };
}

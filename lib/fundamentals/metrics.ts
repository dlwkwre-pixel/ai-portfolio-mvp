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
  quality: Quality;
  // for enterprise value and Greenblatt's Magic Formula
  ebitTtm?: number | null;        // operating income, last 12 months
  balance?: { debt: number | null; cash: number | null; equity: number | null };
};

// Piotroski F-Score, Altman Z, ROIC and cash-flow consistency, from the annual statements.
export type Quality = {
  piotroski: { score: number; of: number; checks: { label: string; ok: boolean }[] } | null;
  altmanZ: number | null;
  altmanParts: { base: number; totalLiabilities: number } | null;   // Z without the market-value term (repriced live)
  roicAvg: number | null;        // average return on invested capital, up to 5 fiscal years
  roicYears: number;
  fcfPositiveYears: number;      // of the last (up to) 5 fiscal years
  fcfYears: number;
};

function quality(f: CompanyFundamentals, price: number | null, shares: number | null): Quality {
  const a = f.annual;
  const a0 = a.at(-1), a1 = a.at(-2);
  // ── Piotroski: 9 yes/no checks, latest year vs the year before ──
  let piotroski: Quality["piotroski"] = null;
  if (a0 && a1) {
    const ratio = (x: number | null | undefined, y: number | null | undefined) => (x != null && y != null && y !== 0 ? x / y : null);
    const roa0 = ratio(a0.netIncome, a0.totalAssets), roa1 = ratio(a1.netIncome, a1.totalAssets);
    const lev0 = ratio(a0.totalDebt, a0.totalAssets), lev1 = ratio(a1.totalDebt, a1.totalAssets);
    const cr0 = ratio(a0.currentAssets, a0.currentLiabilities), cr1 = ratio(a1.currentAssets, a1.currentLiabilities);
    const gm0 = ratio(a0.grossProfit, a0.revenue), gm1 = ratio(a1.grossProfit, a1.revenue);
    const at0 = ratio(a0.revenue, a0.totalAssets), at1 = ratio(a1.revenue, a1.totalAssets);
    const raw: { label: string; ok: boolean | null }[] = [
      { label: "Profitable (return on assets above 0)", ok: roa0 != null ? roa0 > 0 : null },
      { label: "Cash from operations above 0", ok: a0.cfo != null ? a0.cfo > 0 : null },
      { label: "Return on assets improved", ok: roa0 != null && roa1 != null ? roa0 > roa1 : null },
      { label: "Cash flow above net income (quality earnings)", ok: a0.cfo != null && a0.netIncome != null ? a0.cfo > a0.netIncome : null },
      { label: "Less debt relative to assets", ok: lev0 != null && lev1 != null ? lev0 <= lev1 : null },
      { label: "Current ratio improved", ok: cr0 != null && cr1 != null ? cr0 > cr1 : null },
      { label: "No new shares issued", ok: a0.dilutedShares && a1.dilutedShares ? a0.dilutedShares <= a1.dilutedShares * 1.01 : null },
      { label: "Gross margin improved", ok: gm0 != null && gm1 != null ? gm0 > gm1 : null },
      { label: "Asset turnover improved", ok: at0 != null && at1 != null ? at0 > at1 : null },
    ];
    const checks = raw.filter((c): c is { label: string; ok: boolean } => c.ok != null);
    if (checks.length >= 7) piotroski = { score: checks.filter((c) => c.ok).length, of: checks.length, checks };
  }
  // ── Altman Z (manufacturing formula; not meaningful for banks and insurers) ──
  let altmanParts: Quality["altmanParts"] = null, altmanZ: number | null = null;
  // many companies never tag total liabilities: it's assets minus equity
  const liab = (p: StatementPeriod) => p.totalLiabilities ?? (p.totalAssets != null && p.equity != null ? p.totalAssets - p.equity : null);
  const bs = [...f.quarterly].reverse().find((p) => p.totalAssets && liab(p)) ?? (a0?.totalAssets && liab(a0) ? a0 : null);
  const tl = bs ? liab(bs) : null;
  if (!f.financial && bs && a0 && bs.totalAssets && tl && tl > 0 && bs.currentAssets != null && bs.currentLiabilities != null && bs.retainedEarnings != null && a0.operatingIncome != null && a0.revenue != null) {
    const ta = bs.totalAssets;
    const base = 1.2 * (bs.currentAssets - bs.currentLiabilities) / ta + 1.4 * bs.retainedEarnings / ta + 3.3 * a0.operatingIncome / ta + 1.0 * a0.revenue / ta;
    altmanParts = { base, totalLiabilities: tl };
    if (price != null && shares) altmanZ = base + 0.6 * (price * shares) / tl;
  }
  // ── ROIC: after-tax operating profit ÷ (debt + equity), each fiscal year ──
  const last5 = a.slice(-5);
  const roics = f.financial ? [] : last5
    .map((p) => (p.operatingIncome != null && p.equity != null && p.totalDebt != null && p.equity + p.totalDebt > 0 ? (p.operatingIncome * 0.79) / (p.equity + p.totalDebt) : null))
    .filter((x): x is number => x != null);
  const fcfs = last5.map((p) => p.fcf).filter((x): x is number => x != null);
  return {
    piotroski, altmanZ, altmanParts,
    roicAvg: roics.length >= 3 ? roics.reduce((x, y) => x + y, 0) / roics.length : null, roicYears: roics.length,
    fcfPositiveYears: fcfs.filter((x) => x > 0).length, fcfYears: fcfs.length,
  };
}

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

  // shares outstanding from the cover page, unless it's far from the diluted count the income
  // statement uses (a single share class reported, or a spin-off's odd first filing)
  const diluted = qs[last]?.dilutedShares ?? lastA?.dilutedShares ?? null;
  const cover = f.sharesOutstanding;
  const shares = cover && diluted ? (cover / diluted > 0.6 && cover / diluted < 1.6 ? cover : diluted) : cover ?? diluted;
  return {
    price, shares, marketCap: price != null && shares ? price * shares : null,
    ttm, pe, peg, epsGrowth3y, epsGrowthYoy, revenueGrowth3y, revenueGrowthYoy, growthForPeg,
    debtToEquity, equityNegative, fcfAnnual, fcfPositive, fcfGrowing,
    grossMargin: f.financial ? null : margin("grossProfit"), operatingMargin: margin("operatingIncome"), netMargin: margin("netIncome"),
    netMarginTrend: rolling("netIncome"), operatingMarginTrend: rolling("operatingIncome"),
    financial: f.financial,
    quality: quality(f, price, shares),
    ebitTtm: useQ ? sum4(qs, last, "operatingIncome") : lastA?.operatingIncome ?? null,
    balance: { debt: bs?.totalDebt ?? null, cash: bs?.cash ?? null, equity: bs?.equity ?? null },
  };
}

// Greenblatt's two numbers: earnings yield (operating profit ÷ enterprise value: how cheap) and
// return on capital (operating profit ÷ debt + equity: how good). Null when they can't be computed
// or don't apply (banks and insurers, negative capital).
export function magicInputs(m: FundamentalMetrics): { earningsYield: number; returnOnCapital: number } | null {
  if (m.financial || m.ebitTtm == null || !m.balance || m.marketCap == null) return null;
  const { debt, cash, equity } = m.balance;
  if (equity == null || equity <= 0) return null;
  const ev = m.marketCap + (debt ?? 0) - (cash ?? 0);
  const capital = (debt ?? 0) + equity;
  if (ev <= 0 || capital <= 0) return null;
  const earningsYield = m.ebitTtm / ev;
  // past 100% means the inputs disagree (a spin-off's first filings, a bad share count)
  if (earningsYield > 1) return null;
  return { earningsYield, returnOnCapital: m.ebitTtm / capital };
}

// The same metrics at a different price (screens store price-free metrics and price them live).
// `marketCap`: an exchange-computed value when known (it handles several share classes, which
// the filings' cover-page share count often doesn't).
export function withPrice(m: FundamentalMetrics, price: number | null, marketCap?: number | null): FundamentalMetrics {
  const pe = price != null && price > 0 && m.ttm.eps != null && m.ttm.eps > 0 ? price / m.ttm.eps : null;
  const peg = pe != null && m.growthForPeg && m.growthForPeg.value > 0 ? pe / (m.growthForPeg.value * 100) : null;
  const q = m.quality;
  const cap = marketCap && marketCap > 0 ? marketCap : price != null && m.shares ? price * m.shares : null;
  const altmanZ = q?.altmanParts && cap != null ? q.altmanParts.base + 0.6 * cap / q.altmanParts.totalLiabilities : null;
  return { ...m, price, pe, peg, marketCap: cap, quality: q ? { ...q, altmanZ } : q };
}

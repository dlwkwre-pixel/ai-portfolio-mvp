import { kvGet, kvSet } from "@/lib/kv";
import { BACKTEST_UNIVERSE } from "@/lib/backtest/universe";
import { getCompanyFundamentals, isOutdated, type CompanyFundamentals, type StatementPeriod } from "./sec";
import { computeMetrics } from "./metrics";
import { evaluateRules, type FundamentalRuleSet } from "./rules";
import { getUniverse } from "./screen-store";

// The stocks tested: today's S&P 500 + Nasdaq-100 (from the screener's universe) plus the older
// fixed backtest list. Still today's survivors, which the results say.
async function backtestTickers(): Promise<string[]> {
  const set = new Set<string>(BACKTEST_UNIVERSE);
  try {
    const u = await getUniverse(7 * DAY);
    for (const r of Object.values(u.rows)) if (r.sp500 || r.ndx) set.add(r.ticker);
  } catch { /* the fixed list alone */ }
  return [...set].sort();
}

// Would these fundamental rules have worked? Every quarter since 2018, check each stock using
// only the filings it had published by that day (point-in-time: a 10-K filed in February can't
// drive a January decision), buy the ones that pass in equal amounts, hold to the next quarter.
// Compared with SPY and with simply holding every stock in the list equally, so you can see
// whether the RULES added anything. Server-only.
//
// Honest limits, shown with the results: the list is today's well-known large caps (companies
// that failed or shrank aren't in it: survivorship bias), and numbers a company later restated
// appear in their restated form.

const DAY = 86_400_000;
const START = "2018-01";
const COST_PER_TRADE = 0.001;   // 0.1% of what changes hands at each rebalance

type MonthCloses = { at: string; closes: Record<string, number> };   // "YYYY-MM" → month-end adjusted close

// Month-end closes since 2016. Nasdaq's public history first (split-adjusted price, no daily
// cap), FMP as the fallback. Every line in a backtest uses the same kind of price, so the
// comparison is like for like (price returns; dividends aren't included in any line).
const BROWSER_UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", Accept: "application/json, text/plain, */*" };
const ETFS = new Set(["SPY", "QQQ", "IWM", "DIA", "VTI", "VOO"]);

function toMonthEnds(rows: { date: string; px: number }[]): Record<string, number> {
  const closes: Record<string, number> = {}, lastDay: Record<string, string> = {};
  for (const r of rows) {
    if (!r.date || !(r.px > 0)) continue;
    const m = r.date.slice(0, 7);
    if (!lastDay[m] || r.date > lastDay[m]) { lastDay[m] = r.date; closes[m] = r.px; }
  }
  return closes;
}

async function nasdaqHistory(ticker: string): Promise<Record<string, number> | null> {
  const today = new Date().toISOString().slice(0, 10);
  const res = await fetch(`https://api.nasdaq.com/api/quote/${encodeURIComponent(ticker.replace("-", "."))}/historical?assetclass=${ETFS.has(ticker) ? "etf" : "stocks"}&fromdate=2016-01-01&todate=${today}&limit=9999`, { headers: BROWSER_UA, cache: "no-store" });
  if (!res.ok) return null;
  const body = (await res.json()) as { data?: { tradesTable?: { rows?: { date: string; close: string }[] } } };
  const rows = (body.data?.tradesTable?.rows ?? []).map((r) => {
    const [mm, dd, yy] = r.date.split("/");
    return { date: `${yy}-${mm}-${dd}`, px: Number(r.close.replace(/[$,]/g, "")) };
  });
  return rows.length > 200 ? toMonthEnds(rows) : null;
}

async function fmpHistory(ticker: string): Promise<Record<string, number> | null> {
  const apiKey = process.env.FMP_API_KEY;
  if (!apiKey) return null;
  const res = await fetch(`https://financialmodelingprep.com/stable/historical-price-eod/full?symbol=${encodeURIComponent(ticker)}&from=2016-01-01&apikey=${apiKey}`, { cache: "no-store" });
  if (!res.ok) return null;
  const rows = (await res.json()) as { date?: string; close?: number }[];
  return Array.isArray(rows) && rows.length > 200 ? toMonthEnds(rows.map((r) => ({ date: r.date ?? "", px: r.close ?? 0 }))) : null;
}

export async function getMonthlyCloses(ticker: string, opts: { cacheOnly?: boolean } = {}): Promise<Record<string, number> | null> {
  const key = `pxm:v2:${ticker}`;
  const cached = await kvGet<MonthCloses>(key);
  if (cached && Date.now() - Date.parse(cached.at) < 7 * DAY) return cached.closes;
  if (opts.cacheOnly) return cached?.closes ?? null;
  try {
    const closes = (await nasdaqHistory(ticker).catch(() => null)) ?? (await fmpHistory(ticker).catch(() => null));
    if (!closes) return cached?.closes ?? null;
    await kvSet(key, { at: new Date().toISOString(), closes }, 60 * DAY);
    return closes;
  } catch {
    return cached?.closes ?? null;
  }
}

// What an investor could have known on `date`: only periods already filed.
function filedBy(p: StatementPeriod, kind: "annual" | "quarter"): string {
  if (p.filed) return p.filed;
  return new Date(Date.parse(`${p.end}T12:00:00Z`) + (kind === "annual" ? 75 : 45) * DAY).toISOString().slice(0, 10);
}
export function asOf(f: CompanyFundamentals, date: string): CompanyFundamentals {
  const annual = f.annual.filter((p) => filedBy(p, "annual") <= date).slice(-6);
  const quarterly = f.quarterly.filter((p) => filedBy(p, "quarter") <= date).slice(-12);
  const shares = quarterly.at(-1)?.dilutedShares ?? annual.at(-1)?.dilutedShares ?? null;
  return { ...f, annual, quarterly, sharesOutstanding: shares };
}

const addMonths = (ym: string, n: number) => {
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) - 1 + n;
  return `${y + Math.floor(m / 12)}-${String((((m % 12) + 12) % 12) + 1).padStart(2, "0")}`;
};

export type BacktestLine = { totalReturn: number; cagr: number; maxDrawdown: number };
export type BacktestResult = {
  start: string; end: string; years: number;
  points: { date: string; rules: number; rulesPlusClose: number; spy: number; universe: number }[];
  stats: { rules: BacktestLine; rulesPlusClose: BacktestLine; spy: BacktestLine; universe: BacktestLine };
  quarters: { date: string; held: string[]; close: string[] }[];
  universeSize: number; covered: number;
  avgHeld: number; quartersInCash: number;
};

function lineStats(values: number[], years: number): BacktestLine {
  let peak = values[0], dd = 0;
  for (const v of values) { peak = Math.max(peak, v); dd = Math.min(dd, v / peak - 1); }
  const total = values.at(-1)! / values[0] - 1;
  return { totalReturn: total, cagr: years > 0 ? Math.pow(1 + total, 1 / years) - 1 : 0, maxDrawdown: dd };
}

export async function runFundamentalBacktest(rules: FundamentalRuleSet, opts: { fetchBudgetMs?: number } = {}): Promise<BacktestResult | null> {
  const started = Date.now();
  const budget = opts.fetchBudgetMs ?? 0;
  const tickers = await backtestTickers();
  const canFetch = () => Date.now() - started < budget;

  const spy = await getMonthlyCloses("SPY", { cacheOnly: !canFetch() });
  if (!spy) return null;
  const data = new Map<string, { f: CompanyFundamentals; px: Record<string, number> }>();
  for (let i = 0; i < tickers.length; i += 12) {
    const batch = tickers.slice(i, i + 12);
    await Promise.all(batch.map(async (t) => {
      const [f, px] = await Promise.all([
        getCompanyFundamentals(t, { depth: "full", maxAgeMs: 30 * DAY, cacheOnly: !canFetch() }),
        getMonthlyCloses(t, { cacheOnly: !canFetch() }),
      ]);
      if (f && px && f.annual.length > 0) data.set(t, { f, px });
    }));
  }
  if (data.size < 10) return null;

  // quarterly rebalances: Jan / Apr / Jul / Oct, priced at the prior month-end close
  const lastMonth = Object.keys(spy).sort().at(-1)!;
  const rebal: string[] = [];
  for (let ym = START; ym <= lastMonth; ym = addMonths(ym, 3)) rebal.push(ym);
  const priceAt = (px: Record<string, number>, ym: string) => px[addMonths(ym, -1)] ?? null;
  const endPrice = (px: Record<string, number>, i: number) => (i + 1 < rebal.length ? priceAt(px, rebal[i + 1]) : px[lastMonth] ?? null);

  let vRules = 1, vClose = 1, vSpy = 1, vUni = 1;
  const points: BacktestResult["points"] = [{ date: `${rebal[0]}-01`, rules: 1, rulesPlusClose: 1, spy: 1, universe: 1 }];
  const quarters: BacktestResult["quarters"] = [];
  let prevRules = new Set<string>(), prevClose = new Set<string>();
  let heldSum = 0, cashQuarters = 0;

  for (let i = 0; i < rebal.length; i++) {
    const ym = rebal[i];
    const decisionDay = `${ym}-01`;
    const passes: string[] = [], close: string[] = [], tradable: string[] = [];
    for (const [t, d] of data) {
      const p0 = priceAt(d.px, ym), p1 = endPrice(d.px, i);
      if (!p0 || !p1) continue;
      tradable.push(t);
      const ev = evaluateRules(computeMetrics(asOf(d.f, decisionDay), p0), rules);
      if (ev.verdict === "passes") passes.push(t);
      else if (ev.verdict === "close") close.push(t);
    }
    const ret = (list: string[]) => list.length === 0 ? 0
      : list.reduce((s, t) => { const d = data.get(t)!; return s + endPrice(d.px, i)! / priceAt(d.px, ym)! - 1; }, 0) / list.length;
    const turnover = (prev: Set<string>, next: string[]) => {
      if (prev.size === 0 && next.length === 0) return 0;
      const n = new Set(next);
      const changed = [...prev].filter((t) => !n.has(t)).length + next.filter((t) => !prev.has(t)).length;
      return changed / Math.max(1, Math.max(prev.size, next.length));
    };
    const both = [...passes, ...close];
    // a quarter with nothing passing keeps the money in the S&P 500 (what an investor would do)
    const sp0 = priceAt(spy, ym), sp1 = endPrice(spy, i);
    const idle = sp0 && sp1 ? sp1 / sp0 - 1 : 0;
    vRules *= (1 + (passes.length ? ret(passes) : idle)) * (1 - COST_PER_TRADE * turnover(prevRules, passes));
    vClose *= (1 + (both.length ? ret(both) : idle)) * (1 - COST_PER_TRADE * turnover(prevClose, both));
    vUni *= 1 + ret(tradable);
    const s0 = priceAt(spy, ym), s1 = endPrice(spy, i);
    const spyRet = s0 && s1 ? s1 / s0 - 1 : 0;
    vSpy *= 1 + spyRet;
    prevRules = new Set(passes); prevClose = new Set(both);
    heldSum += passes.length;
    if (passes.length === 0) cashQuarters++;
    quarters.push({ date: decisionDay, held: passes.sort(), close: close.sort() });
    const endDate = i + 1 < rebal.length ? `${rebal[i + 1]}-01` : `${lastMonth}-28`;
    points.push({ date: endDate, rules: vRules, rulesPlusClose: vClose, spy: vSpy, universe: vUni });
  }

  const years = (Date.parse(points.at(-1)!.date) - Date.parse(points[0].date)) / (365.25 * DAY);
  const col = (k: "rules" | "rulesPlusClose" | "spy" | "universe") => points.map((p) => p[k]);
  return {
    start: points[0].date, end: points.at(-1)!.date, years,
    points,
    stats: { rules: lineStats(col("rules"), years), rulesPlusClose: lineStats(col("rulesPlusClose"), years), spy: lineStats(col("spy"), years), universe: lineStats(col("universe"), years) },
    quarters, universeSize: tickers.length, covered: data.size,
    avgHeld: quarters.length ? heldSum / quarters.length : 0, quartersInCash: cashQuarters,
  };
}

// Keep the backtest's inputs warm (full filings + monthly prices), stalest first, within a budget.
export async function refreshBacktestData(budgetMs: number): Promise<{ refreshed: number }> {
  const started = Date.now();
  let refreshed = 0;
  for (const t of ["SPY", ...(await backtestTickers())]) {
    if (Date.now() - started > budgetMs) break;
    const px = await kvGet<MonthCloses>(`pxm:v2:${t}`);
    const fund = t === "SPY" ? null : await kvGet<CompanyFundamentals>(`fundfull:v1:${t}`);
    const pxStale = !px || Date.now() - Date.parse(px.at) > 7 * DAY;
    const fStale = t !== "SPY" && (!fund || isOutdated(fund) || Date.now() - Date.parse(fund.fetchedAt) > 30 * DAY);
    if (!pxStale && !fStale) continue;
    if (pxStale) await getMonthlyCloses(t);
    if (fStale) await getCompanyFundamentals(t, { depth: "full", maxAgeMs: 30 * DAY });
    refreshed++;
    await new Promise((r) => setTimeout(r, 200));
  }
  return { refreshed };
}

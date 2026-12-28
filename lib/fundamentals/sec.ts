import { kvGet, kvSet } from "@/lib/kv";

// Company financial statements from SEC EDGAR (free, official, no key): the "companyfacts"
// API returns every number a US filer has tagged in its 10-Ks and 10-Qs. This turns that into
// clean annual and quarterly statements:
//   - concept names change over the years (SalesRevenueNet → RevenueFromContract…), so each
//     line tries several tags and merges them by period
//   - 10-Q cash flows are year-to-date, and Q4 is never filed on its own, so quarters are
//     derived by differencing (9 months − 6 months, full year − 9 months, …)
//   - restated numbers win, but each period keeps the date it was FIRST filed, so a backtest
//     can use only what was public at the time
// Server-only. Results are cached in KV for a day.

const SEC_HEADERS = { "User-Agent": "BuyTune/1.0 contact@buytune.io", Accept: "application/json" };
const DAY = 86_400_000;
const CACHE_VERSION = "v1";

export type StatementPeriod = {
  end: string;              // period end (YYYY-MM-DD)
  start: string | null;     // period start (flows)
  label: string;            // "FY2025" or "Sep '25"
  filed: string | null;     // first public filing date of this period's numbers
  // income statement
  revenue: number | null;
  grossProfit: number | null;
  operatingIncome: number | null;
  netIncome: number | null;
  epsDiluted: number | null;
  dilutedShares: number | null;
  // cash flow
  cfo: number | null;       // cash from operations
  capex: number | null;     // spent on property & equipment (positive number)
  fcf: number | null;       // cfo − capex
  // balance sheet (at period end)
  totalAssets: number | null;
  totalLiabilities: number | null;
  equity: number | null;
  cash: number | null;
  totalDebt: number | null; // borrowings (not leases or payables)
  currentAssets?: number | null;
  currentLiabilities?: number | null;
  retainedEarnings?: number | null;
};

export type CompanyFundamentals = {
  ticker: string;
  cik: number;
  name: string;
  annual: StatementPeriod[];     // oldest → newest, up to 6
  quarterly: StatementPeriod[];  // oldest → newest, up to 12
  sharesOutstanding: number | null;
  financial: boolean;            // bank / insurer / broker: debt, gross margin and cash flow read differently
  latestFiled: string | null;
  fetchedAt: string;
};

type Fact = { val: number; start?: string; end: string; form?: string; filed?: string; fy?: number; fp?: string };
type Facts = Record<string, Record<string, { units: Record<string, Fact[]> }>>;
type Entry = { val: number; start: string | null; end: string; filed: string; firstFiled: string };

const days = (a: string, b: string) => (Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY;
const nextDay = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) + DAY).toISOString().slice(0, 10);

// ── ticker → CIK ─────────────────────────────────────────────────────────────

type TickerMap = Record<string, { cik: number; title: string }>;
let tickerMemo: { at: number; map: TickerMap } | null = null;

export async function lookupCik(ticker: string): Promise<{ cik: number; title: string } | null> {
  const sym = ticker.toUpperCase().replace(/\./g, "-");
  if (!tickerMemo || Date.now() - tickerMemo.at > DAY) {
    let map = await kvGet<TickerMap>("sec:tickers:v1");
    if (!map) {
      const res = await fetch("https://www.sec.gov/files/company_tickers.json", { headers: SEC_HEADERS, cache: "no-store" });
      if (!res.ok) return null;
      const raw = (await res.json()) as Record<string, { cik_str: number; ticker: string; title: string }>;
      map = {};
      for (const e of Object.values(raw)) map[e.ticker.toUpperCase()] = { cik: e.cik_str, title: e.title };
      await kvSet("sec:tickers:v1", map, 7 * DAY);
    }
    tickerMemo = { at: Date.now(), map };
  }
  return tickerMemo.map[sym] ?? tickerMemo.map[ticker.toUpperCase()] ?? null;
}

// ── series extraction ────────────────────────────────────────────────────────

// Every reported value for one tag, one per (start, end): the latest filing's number (restated
// if it was), remembering when the period was first filed.
function entries(facts: Facts, concept: string, unit = "USD"): Entry[] {
  const list = facts["us-gaap"]?.[concept]?.units?.[unit];
  if (!list) return [];
  const byKey = new Map<string, Entry>();
  for (const f of list) {
    if (typeof f.val !== "number" || !f.end) continue;
    if (f.form && !/^(10-K|10-Q|10-KT|10-QT|20-F|40-F|8-K)/.test(f.form)) continue;
    const key = `${f.start ?? ""}|${f.end}`;
    const filed = f.filed ?? f.end;
    const cur = byKey.get(key);
    if (!cur) byKey.set(key, { val: f.val, start: f.start ?? null, end: f.end, filed, firstFiled: filed });
    else {
      if (filed > cur.filed) { cur.val = f.val; cur.filed = filed; }
      if (filed < cur.firstFiled) cur.firstFiled = filed;
    }
  }
  return [...byKey.values()];
}

type Series = Map<string, { val: number; start: string | null; filed: string }>;

// Flows (income, cash flow): full-year values and quarter values by period end. Quarters come
// straight from 3-month facts when filed, else from year-to-date differences.
// derive=false for averages (EPS, share counts): differences of those mean nothing.
function flowSeries(es: Entry[], derive = true): { annual: Series; quarter: Series } {
  const annual: Series = new Map(), quarter: Series = new Map();
  const durs = es.filter((e) => e.start);
  for (const e of durs) {
    const d = days(e.start!, e.end);
    if (d >= 350 && d <= 380) annual.set(e.end, { val: e.val, start: e.start, filed: e.firstFiled });
    else if (d >= 80 && d <= 120) quarter.set(e.end, { val: e.val, start: e.start, filed: e.firstFiled });
  }
  if (!derive) return { annual, quarter };
  // year-to-date chains share a start: 3 → 6 → 9 → 12 months
  const byStart = new Map<string, Entry[]>();
  for (const e of durs) byStart.set(e.start!, [...(byStart.get(e.start!) ?? []), e]);
  for (const chain of byStart.values()) {
    chain.sort((a, b) => a.end.localeCompare(b.end));
    for (let i = 1; i < chain.length; i++) {
      const a = chain[i - 1], b = chain[i];
      const gap = days(a.end, b.end);
      if (gap < 80 || gap > 120 || days(a.start!, a.end) < 80 || quarter.has(b.end)) continue;
      quarter.set(b.end, { val: b.val - a.val, start: nextDay(a.end), filed: b.firstFiled });
    }
  }
  return { annual, quarter };
}

// Balance sheet items: the value at each date.
function instantSeries(es: Entry[]): Series {
  const out: Series = new Map();
  for (const e of es) if (!e.start) out.set(e.end, { val: e.val, start: null, filed: e.firstFiled });
  return out;
}

// Several tags for one line: for each period, the first tag (most recently used tag first) that has it.
function merge(seriesList: Series[]): Series {
  const ranked = [...seriesList].filter((s) => s.size > 0)
    .sort((a, b) => Math.max(...[...b.keys()].map(Date.parse)) - Math.max(...[...a.keys()].map(Date.parse)));
  const out: Series = new Map();
  for (const s of ranked) for (const [k, v] of s) if (!out.has(k)) out.set(k, v);
  return out;
}

function flows(facts: Facts, concepts: string[], unit = "USD", derive = true) {
  const parts = concepts.map((c) => flowSeries(entries(facts, c, unit), derive));
  return { annual: merge(parts.map((p) => p.annual)), quarter: merge(parts.map((p) => p.quarter)) };
}
function instants(facts: Facts, concepts: string[]) {
  return merge(concepts.map((c) => instantSeries(entries(facts, c))));
}

// A balance value at (or within a few days before) a period end.
function at(s: Series, end: string): number | null {
  const exact = s.get(end);
  if (exact) return exact.val;
  let best: { d: number; v: number } | null = null;
  for (const [k, v] of s) {
    const d = days(k, end);
    if (d >= 0 && d <= 7 && (!best || d < best.d)) best = { d, v: v.val };
  }
  return best ? best.v : null;
}

// The value of the series entry closest in time to `end` (within ~6 months).
function nearest(s: Series, end: string): number | null {
  let best: { d: number; v: number } | null = null;
  for (const [k, v] of s) {
    const d = Math.abs(days(k, end));
    if (d <= 190 && (!best || d < best.d)) best = { d, v: v.val };
  }
  return best ? best.v : null;
}

// ── normalize ────────────────────────────────────────────────────────────────

const REVENUE = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet", "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueGoodsNet", "RevenuesNetOfInterestExpense"];

// depth "full" keeps ~14 years / 44 quarters (for point-in-time backtests); "recent" is what pages show.
export function normalizeFacts(ticker: string, cik: number, name: string, facts: Facts, depth: "recent" | "full" = "recent"): CompanyFundamentals {
  const revenue = flows(facts, REVENUE);
  const gross = flows(facts, ["GrossProfit"]);
  const cogs = flows(facts, ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"]);
  const opInc = flows(facts, ["OperatingIncomeLoss"]);
  const netInc = flows(facts, ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"]);
  const eps = flows(facts, ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted"], "USD/shares", false);
  const shares = flows(facts, ["WeightedAverageNumberOfDilutedSharesOutstanding"], "shares", false);
  const cfo = flows(facts, ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"]);
  const capex = flows(facts, ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PaymentsForCapitalImprovements"]);

  const assets = instants(facts, ["Assets"]);
  const liabilities = instants(facts, ["Liabilities"]);
  const equity = instants(facts, ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"]);
  const curAssets = instants(facts, ["AssetsCurrent"]);
  const curLiab = instants(facts, ["LiabilitiesCurrent"]);
  const retained = instants(facts, ["RetainedEarningsAccumulatedDeficit"]);
  const cash = instants(facts, ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "Cash"]);
  const ltNoncurrent = instants(facts, ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations"]);
  const ltCurrent = instants(facts, ["LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent", "DebtCurrent"]);
  const ltTotal = instants(facts, ["LongTermDebt"]);
  const shortTerm = instants(facts, ["ShortTermBorrowings", "CommercialPaper"]);
  const reportsDebt = ltNoncurrent.size + ltCurrent.size + ltTotal.size + shortTerm.size > 0;

  const debtAt = (end: string): number | null => {
    const nc = at(ltNoncurrent, end), cur = at(ltCurrent, end), tot = at(ltTotal, end), st = at(shortTerm, end) ?? 0;
    if (nc != null) return nc + (cur ?? 0) + st;
    if (tot != null) return tot + st;
    if (cur != null) return cur + st;
    // a company that never tags any borrowing has none
    return reportsDebt ? null : 0;
  };

  const period = (end: string, kind: "annual" | "quarter"): StatementPeriod => {
    const pick = (s: { annual: Series; quarter: Series }) => s[kind].get(end) ?? null;
    const r = pick(revenue), ni = pick(netInc);
    const g = pick(gross)?.val ?? (r && pick(cogs) ? r.val - pick(cogs)!.val : null);
    const c = pick(cfo)?.val ?? null, x = pick(capex)?.val ?? null;
    // share count: this period's, else the nearest full year's (Q4 has no quarter figure)
    const sh = pick(shares)?.val ?? nearest(shares.annual, end) ?? null;
    let e = pick(eps)?.val ?? null;
    // no quarter EPS filed (Q4): net income ÷ diluted shares
    if (e == null && ni && sh && sh > 0) e = ni.val / sh;
    const filedDates = [r?.filed, ni?.filed].filter((d): d is string => !!d).sort();
    const d = new Date(`${end}T12:00:00Z`);
    return {
      end, start: r?.start ?? ni?.start ?? null,
      label: kind === "annual" ? `FY${d.getUTCFullYear()}` : `${d.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })} '${String(d.getUTCFullYear()).slice(2)}`,
      filed: filedDates[0] ?? null,
      revenue: r?.val ?? null, grossProfit: g, operatingIncome: pick(opInc)?.val ?? null, netIncome: ni?.val ?? null,
      epsDiluted: e, dilutedShares: sh,
      cfo: c, capex: x != null ? Math.abs(x) : null, fcf: c != null ? c - Math.abs(x ?? 0) : null,
      totalAssets: at(assets, end), totalLiabilities: at(liabilities, end),
      currentAssets: at(curAssets, end), currentLiabilities: at(curLiab, end), retainedEarnings: at(retained, end), equity: at(equity, end), cash: at(cash, end), totalDebt: debtAt(end),
    };
  };

  const ends = (kind: "annual" | "quarter", n: number) => {
    const set = new Set<string>([...revenue[kind].keys(), ...netInc[kind].keys()]);
    // drop near-duplicate ends (52/53-week years land a few days apart)
    const sorted = [...set].sort();
    const kept: string[] = [];
    for (const e of sorted) if (!kept.length || days(kept[kept.length - 1], e) > 20) kept.push(e); else kept[kept.length - 1] = e;
    return kept.slice(-n);
  };

  const annual = ends("annual", depth === "full" ? 14 : 6).map((e) => period(e, "annual"));
  const quarterly = ends("quarter", depth === "full" ? 44 : 12).map((e) => period(e, "quarter"));
  splitAdjust([...annual, ...quarterly]);
  const sharesOut = (() => {
    const list = facts["dei"]?.["EntityCommonStockSharesOutstanding"]?.units?.["shares"] ?? [];
    // companies with several share classes (Mastercard, Alphabet) file one count per class on
    // the same date: add them up
    const latest = [...list].map((x) => x.end).sort().at(-1);
    if (!latest) return null;
    const byFiling = new Map<string, number>();
    for (const x of list) if (x.end === latest) byFiling.set(`${x.filed ?? ""}|${x.val}`, x.val);
    const total = [...byFiling.values()].reduce((a, b) => a + b, 0);
    return total > 0 ? total : null;
  })();
  const latestFiled = [...annual, ...quarterly].map((p) => p.filed).filter((d): d is string => !!d).sort().at(-1) ?? null;
  const g = facts["us-gaap"] ?? {};
  const financial = !!(g["Deposits"] || g["InterestAndDividendIncomeOperating"] || g["PremiumsEarnedNet"] || g["BrokerageCommissionsRevenue"]) && !g["GrossProfit"];
  return { ticker: ticker.toUpperCase(), cik, name, annual, quarterly, sharesOutstanding: sharesOut, financial, latestFiled, fetchedAt: new Date().toISOString() };
}

// Old periods keep the share count (and EPS) of the filing they came from, so a later split
// makes them look like a different company: 4.3B of profit at $3.85/share, then $0.17. Find
// each jump in diluted shares that looks like a split and restate everything before it.
const SPLITS = [1.5, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 40, 50];
function splitAdjust(periods: StatementPeriod[]): void {
  const withShares = periods.filter((p) => p.dilutedShares && p.dilutedShares > 0).sort((a, b) => a.end.localeCompare(b.end));
  for (let i = withShares.length - 1; i > 0; i--) {
    const r = withShares[i].dilutedShares! / withShares[i - 1].dilutedShares!;
    const big = r >= 1 ? r : 1 / r;
    if (big < 1.45) continue;
    const factor = SPLITS.find((f) => Math.abs(big - f) / f < 0.12);
    if (!factor) continue;
    const f = r >= 1 ? factor : 1 / factor;   // reverse split: fewer shares after
    const cutoff = withShares[i].end;
    for (const p of periods) {
      if (p.end >= cutoff) continue;
      if (p.dilutedShares) p.dilutedShares *= f;
      if (p.epsDiluted != null) p.epsDiluted /= f;
    }
    // the earlier list entries are now adjusted too; keep walking back for older splits
    for (let k = 0; k < i; k++) withShares[k] = periods.find((p) => p.end === withShares[k].end) ?? withShares[k];
  }
}

// ── fetch (cached) ───────────────────────────────────────────────────────────

// Cached before current assets / retained earnings were read (needed for Piotroski and Altman).
export function isOutdated(f: CompanyFundamentals): boolean {
  const last = f.annual.at(-1);
  return !!last && last.currentAssets === undefined;
}

export async function getCompanyFundamentals(ticker: string, opts: { maxAgeMs?: number; depth?: "recent" | "full"; cacheOnly?: boolean } = {}): Promise<CompanyFundamentals | null> {
  const depth = opts.depth ?? "recent";
  const sym = ticker.toUpperCase().replace(/[^A-Z0-9.\-]/g, "");
  if (!sym) return null;
  const key = `${depth === "full" ? "fundfull" : "fund"}:${CACHE_VERSION}:${sym}`;
  const cached = await kvGet<CompanyFundamentals>(key);
  if (cached && !isOutdated(cached) && Date.now() - Date.parse(cached.fetchedAt) < (opts.maxAgeMs ?? DAY)) return cached;
  if (opts.cacheOnly) return cached ?? null;
  const ref = await lookupCik(sym);
  if (!ref) return null;
  try {
    const res = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(ref.cik).padStart(10, "0")}.json`, { headers: SEC_HEADERS, cache: "no-store" });
    if (!res.ok) return cached ?? null;
    const body = (await res.json()) as { entityName?: string; facts?: Facts };
    const out = normalizeFacts(sym, ref.cik, body.entityName ?? ref.title, body.facts ?? {}, depth);
    if (out.annual.length === 0 && out.quarterly.length === 0) return cached ?? out;
    await kvSet(key, out, 30 * DAY);
    return out;
  } catch {
    return cached ?? null;
  }
}

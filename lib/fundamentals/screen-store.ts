import { kvGet, kvSet } from "@/lib/kv";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCompanyFundamentals } from "./sec";
import { computeMetrics, type FundamentalMetrics } from "./metrics";

// The screener's data: which stocks are covered (the universe) and each one's fundamentals,
// precomputed so a screen is one read, not hundreds of SEC calls. Server-only.
//
// Universe = S&P 500 (maintained list on GitHub, the reliable backbone) + Nasdaq-100 + every
// stock in any BuyTune portfolio or watchlist. Nasdaq's public screener adds prices and market
// caps for ~7,000 US stocks when it answers (it can block cloud IPs), which is also the path
// to covering everything later: widen `inScope`.

const DAY = 86_400_000;
const BROWSER_UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", Accept: "application/json, text/plain, */*" };

export type UniverseRow = { ticker: string; name: string; sector: string | null; price: number | null; marketCap: number | null; sp500: boolean; ndx: boolean };
export type Universe = { at: string; rows: Record<string, UniverseRow>; pricesFrom: "nasdaq" | "none" };
export type ScreenRow = { ticker: string; name: string; sector: string | null; metrics: FundamentalMetrics; latestFiled: string | null; fetchedAt: string };
export type ScreenStore = { at: string; rows: Record<string, ScreenRow> };

const num = (s: unknown) => {
  const n = Number(String(s ?? "").replace(/[$,%\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};
const normTicker = (t: string) => t.trim().toUpperCase().replace("/", "-").replace(/\.(?=[A-Z]$)/, "-");

export async function getUniverse(maxAgeMs = DAY): Promise<Universe> {
  const cached = await kvGet<Universe>("screen:universe:v1");
  if (cached && Date.now() - Date.parse(cached.at) < maxAgeMs) return cached;

  const rows: Record<string, UniverseRow> = {};
  const add = (t: string, patch: Partial<UniverseRow>) => {
    const k = normTicker(t);
    if (!/^[A-Z][A-Z0-9-]{0,7}$/.test(k)) return;
    rows[k] = { ...(rows[k] ?? { ticker: k, name: k, sector: null, price: null, marketCap: null, sp500: false, ndx: false }), ...patch, ticker: k };
  };

  // S&P 500
  try {
    const csv = await (await fetch("https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv", { cache: "no-store" })).text();
    for (const line of csv.split("\n").slice(1)) {
      const m = line.match(/^([^,]+),("[^"]*"|[^,]*),([^,]*),/);
      if (m) add(m[1], { name: m[2].replace(/^"|"$/g, ""), sector: m[3] || null, sp500: true });
    }
  } catch { /* keep going */ }

  // Nasdaq-100 + all-market prices (best effort)
  let pricesFrom: Universe["pricesFrom"] = "none";
  try {
    const nd = (await (await fetch("https://api.nasdaq.com/api/quote/list-type/nasdaq100", { headers: BROWSER_UA, cache: "no-store" })).json()) as { data?: { data?: { rows?: { symbol: string; companyName?: string }[] } } };
    for (const r of nd.data?.data?.rows ?? []) add(r.symbol, { ndx: true, ...(rows[normTicker(r.symbol)] ? {} : { name: (r.companyName ?? r.symbol).replace(/ Common Stock.*$| Class [A-Z].*$/, "") }) });
  } catch { /* keep going */ }
  try {
    const sc = (await (await fetch("https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=10000&offset=0&download=true", { headers: BROWSER_UA, cache: "no-store" })).json()) as { data?: { rows?: Record<string, string>[] } };
    const list = sc.data?.rows ?? [];
    if (list.length > 1000) {
      pricesFrom = "nasdaq";
      for (const r of list) {
        const k = normTicker(r.symbol ?? "");
        if (!rows[k]) continue;   // prices for the universe only (widen here to cover all stocks)
        rows[k] = { ...rows[k], price: num(r.lastsale), marketCap: num(r.marketCap), sector: rows[k].sector ?? (r.sector || null) };
      }
    }
  } catch { /* prices fall back to the price at refresh time */ }

  // every stock someone on BuyTune holds or watches
  try {
    const admin = createAdminClient();
    const [{ data: held }, { data: watched }] = await Promise.all([
      admin.from("holdings").select("ticker, company_name, asset_type").limit(5000),
      admin.from("watchlist").select("ticker, company_name").limit(5000),
    ]);
    for (const h of held ?? []) if (!["crypto", "cash", "manual", "option"].includes(String(h.asset_type ?? "").toLowerCase()) && h.ticker) add(h.ticker, rows[normTicker(h.ticker)] ? {} : { name: h.company_name ?? h.ticker });
    for (const w of watched ?? []) if (w.ticker) add(w.ticker, rows[normTicker(w.ticker)] ? {} : { name: w.company_name ?? w.ticker });
  } catch { /* fine */ }

  if (Object.keys(rows).length < 100 && cached) return cached;   // a source failed: keep yesterday's
  // Nasdaq didn't answer (it can block cloud IPs): carry the last known prices forward
  if (pricesFrom === "none" && cached) {
    for (const [k, r] of Object.entries(rows)) {
      const old = cached.rows[k];
      if (old?.price) rows[k] = { ...r, price: old.price, marketCap: old.marketCap };
    }
    if (cached.pricesFrom === "nasdaq") pricesFrom = "nasdaq";
  }
  const out: Universe = { at: new Date().toISOString(), rows, pricesFrom };
  await kvSet("screen:universe:v1", out, 7 * DAY);
  return out;
}

export async function getScreenStore(): Promise<ScreenStore> {
  return (await kvGet<ScreenStore>("screen:store:v1")) ?? { at: new Date(0).toISOString(), rows: {} };
}

// Refresh the stalest stocks in the universe (missing first, then oldest), within a time budget.
export async function refreshScreenStore(opts: { budgetMs: number; maxAgeMs?: number; concurrency?: number }): Promise<{ refreshed: number; failed: number; remaining: number; total: number }> {
  const started = Date.now();
  const universe = await getUniverse();
  const store = await getScreenStore();
  const maxAge = opts.maxAgeMs ?? 7 * DAY;
  const queue = Object.keys(universe.rows)
    .filter((t) => !store.rows[t] || Date.now() - Date.parse(store.rows[t].fetchedAt) > maxAge || (store.rows[t].metrics.ttm.asOf != null && (!store.rows[t].metrics.quality || !store.rows[t].metrics.balance)))
    .sort((a, b) => (store.rows[a] ? Date.parse(store.rows[a].fetchedAt) : 0) - (store.rows[b] ? Date.parse(store.rows[b].fetchedAt) : 0));
  let refreshed = 0, failed = 0, i = 0;
  const conc = opts.concurrency ?? 4;
  let lastSave = Date.now();
  while (i < queue.length && Date.now() - started < opts.budgetMs) {
    const batch = queue.slice(i, i + conc);
    i += batch.length;
    await Promise.all(batch.map(async (t) => {
      try {
        const f = await getCompanyFundamentals(t, { maxAgeMs: maxAge });
        const u = universe.rows[t];
        if (!f || (f.annual.length === 0 && f.quarterly.length === 0)) {
          // no SEC statements (ETF, foreign filer): remember so it isn't retried every run
          store.rows[t] = { ticker: t, name: u?.name ?? t, sector: u?.sector ?? null, metrics: emptyMetrics(), latestFiled: null, fetchedAt: new Date().toISOString() };
          failed++;
          return;
        }
        store.rows[t] = { ticker: t, name: u?.name && u.name !== t ? u.name : f.name, sector: u?.sector ?? null, metrics: computeMetrics(f, null), latestFiled: f.latestFiled, fetchedAt: new Date().toISOString() };
        refreshed++;
      } catch { failed++; }
    }));
    await new Promise((r) => setTimeout(r, 250));   // well under SEC's 10 requests/second
    if (Date.now() - lastSave > 20_000) { store.at = new Date().toISOString(); await kvSet("screen:store:v1", store, 60 * DAY); lastSave = Date.now(); }
  }
  store.at = new Date().toISOString();
  await kvSet("screen:store:v1", store, 60 * DAY);
  return { refreshed, failed, remaining: queue.length - i, total: Object.keys(universe.rows).length };
}

function emptyMetrics(): FundamentalMetrics {
  return {
    price: null, shares: null, marketCap: null, ttm: { revenue: null, netIncome: null, eps: null, cfo: null, fcf: null, asOf: null },
    pe: null, peg: null, epsGrowth3y: null, epsGrowthYoy: null, revenueGrowth3y: null, revenueGrowthYoy: null, growthForPeg: null,
    debtToEquity: null, equityNegative: false, fcfAnnual: [], fcfPositive: null, fcfGrowing: null,
    grossMargin: null, operatingMargin: null, netMargin: null, netMarginTrend: null, operatingMarginTrend: null, financial: false,
    quality: { piotroski: null, altmanZ: null, altmanParts: null, roicAvg: null, roicYears: 0, fcfPositiveYears: 0, fcfYears: 0 },
  };
}

// Recompute every row's metrics from the filings already cached (no SEC calls): for when the
// metrics gain a field and the store should catch up at once.
export async function rebuildScreenFromCache(): Promise<{ rebuilt: number }> {
  const store = await getScreenStore();
  let rebuilt = 0;
  const tickers = Object.keys(store.rows);
  for (let i = 0; i < tickers.length; i += 20) {
    await Promise.all(tickers.slice(i, i + 20).map(async (t) => {
      const f = await getCompanyFundamentals(t, { cacheOnly: true, maxAgeMs: Number.POSITIVE_INFINITY });
      if (!f || (f.annual.length === 0 && f.quarterly.length === 0)) return;
      store.rows[t] = { ...store.rows[t], metrics: computeMetrics(f, null), latestFiled: f.latestFiled };
      rebuilt++;
    }));
  }
  store.at = new Date().toISOString();
  await kvSet("screen:store:v1", store, 60 * DAY);
  return { rebuilt };
}

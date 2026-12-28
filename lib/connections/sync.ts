import type { Snaptrade } from "snaptrade-typescript-sdk";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAccountPositions, fetchAccountCash, fetchAccountActivities, fetchAccountReturnRate } from "./snaptrade";
import { reconstructValueSeries } from "./reconstruct";

// Version stamp written into synced snapshots' notes. Bump this whenever the rebuild
// logic changes shape (routing, return method, trimming): the background resync compares
// the stamp on the latest synced snapshot and forces a rebuild when it's outdated — so
// chart fixes self-apply on the next sync instead of waiting for a manual "Sync all now".
const REBUILD_VERSION = 10;
const REBUILD_NOTES = `Synced from brokerage (v${REBUILD_VERSION})`;

// Sync a linked portfolio's chart + return directly from the broker's data.
//
// SnapTrade's "Portfolio Performance" endpoints (return rates, balance history, custom
// reporting) are 403 on the free tier, so we CANNOT read the broker's own return or
// value history. We compute both from the endpoints that work everywhere — current
// positions + cash + activity history — plus FMP historical prices:
//
//  - RETURN: if the deposit history is clean (deposits reconcile with buys/value) we use
//    the net-deposit return, which matches Robinhood exactly (verified on a Roth: our
//    +14.66% vs RH +14.74%). If deposits are polluted with internal sweeps (Robinhood
//    reports cash sweeps as "contributions", e.g. $40k of "deposits" on a $1.1k account),
//    net-deposit is garbage, so we use a reconstructed Modified-Dietz windowed return
//    that only counts trade cash flows, never deposits.
//  - CHART: we reconstruct the real daily value by replaying trades against historical
//    market prices (reconstruct.ts), respecting the user's chart_start_date so they can
//    trim off an old loss. Falls back to a clean baseline→current line if price coverage
//    is poor. Either way this replaces the corrupt performance-index snapshots that made
//    the chart read ~$1.6k on an $859 account.
//
// The broker's own endpoints are still tried first, so this auto-upgrades to the exact
// broker figure if the paid add-on is ever enabled. Returns snapshots written.
export async function rebuildLinkedPortfolioHistory(
  st: Snaptrade, portfolioId: string, creds: Creds, accountId: string,
): Promise<number> {
  const admin = createAdminClient();
  const { data: p } = await admin
    .from("portfolios").select("chart_start_date, benchmark_symbol").eq("id", portfolioId).maybeSingle()
    .then((r) => r, () => ({ data: null }));
  const startDatePref = (p?.chart_start_date as string | null)?.slice(0, 10) || null;
  const benchSymbol = ((p?.benchmark_symbol as string | null) || "SPY").toUpperCase();

  // Drop external cash flows (they'd double-count against a value-based chart).
  await admin.from("cash_ledger").delete().eq("portfolio_id", portfolioId)
    .in("reason", ["deposit", "withdrawal", "adjustment_in", "adjustment_out", "fee"]).then((r) => r, () => ({}));

  // Account-level data (all work on every SnapTrade tier).
  const [allPositions, cash, allActivities] = await Promise.all([
    fetchAccountPositions(st, creds, accountId).catch(() => []),
    fetchAccountCash(st, creds, accountId).catch(() => 0),
    fetchAccountActivities(st, creds, accountId, 500).catch(() => []),
  ]);

  // One brokerage account can feed several portfolios (split by holding period). Which
  // slice of the account belongs to THIS portfolio?
  //  - The account's DEFAULT portfolio owns everything not claimed by another portfolio —
  //    including positions the user has fully sold out of. Round-trip trades are where
  //    realized gains live; excluding them made the chart+return miss most of the profit
  //    ("started with $400, up 23%" while we showed only current holdings' P&L).
  //  - A non-default (isolation) portfolio owns exactly its own tickers.
  const { data: myHoldings } = await admin.from("holdings").select("ticker").eq("portfolio_id", portfolioId)
    .then((r) => r, () => ({ data: null }));
  const myTickers = new Set((myHoldings ?? []).map((h) => String(h.ticker).toUpperCase()));
  const accountTickers = new Set(allPositions.map((p) => p.ticker.toUpperCase()));
  // Only filter when this portfolio is a strict subset (a real split); a 1:1 link holds
  // everything, so keep the whole account (also covers the not-yet-migrated case).
  const isSplit = myTickers.size > 0 && [...accountTickers].some((t) => !myTickers.has(t));

  const { data: link } = await admin.from("brokerage_account_links").select("default_portfolio_id, cash_portfolio_id")
    .eq("snaptrade_account_id", accountId).limit(1).maybeSingle().then((r) => r, () => ({ data: null }));
  const isDefaultTarget = link?.default_portfolio_id === portfolioId;
  // Cash can be routed independently of positions (same as a ticker can) — only fall back
  // to the position default when no cash-specific choice was ever saved.
  const isCashTarget = link?.cash_portfolio_id ? link.cash_portfolio_id === portfolioId : isDefaultTarget;

  // Tickers claimed by the account's OTHER portfolios (e.g. the isolated ACHR tracker).
  const otherTickers = new Set<string>();
  if (isSplit && isDefaultTarget) {
    const { data: others } = await admin.from("holdings").select("ticker, portfolio_id")
      .eq("brokerage_account_id", accountId).neq("portfolio_id", portfolioId)
      .then((r) => r, () => ({ data: null }));
    for (const h of others ?? []) otherTickers.add(String(h.ticker).toUpperCase());
  }

  const positions = !isSplit ? allPositions
    : isDefaultTarget ? allPositions.filter((p) => !otherTickers.has(p.ticker.toUpperCase()))
    : allPositions.filter((p) => myTickers.has(p.ticker.toUpperCase()));
  const activities = !isSplit ? allActivities
    : isDefaultTarget ? allActivities.filter((a) => !a.ticker || !otherTickers.has(a.ticker.toUpperCase()))
    : allActivities.filter((a) => a.ticker && myTickers.has(a.ticker.toUpperCase()));

  // Cash goes to whichever portfolio it's routed to (default, unless overridden).
  const includeCash = (!isSplit || isCashTarget) ? cash : 0;

  let positionsValue = 0, positionsCost = 0;
  for (const pos of positions) {
    positionsValue += pos.value || (pos.price != null ? pos.price * pos.shares : 0);
    if (pos.avgCost != null && pos.avgCost > 0) positionsCost += pos.avgCost * pos.shares;
  }
  const currentValue = Math.round((positionsValue + includeCash) * 100) / 100;
  if (currentValue <= 0) return 0;

  // Net-deposit stats → is the deposit history clean enough to trust? Deposits are
  // account-level, so this only applies to a 1:1 link (not a split, where deposits can't
  // be attributed to one side).
  let deposits = 0, withdrawals = 0, totalBuys = 0, earliestActivity: string | null = null;
  for (const a of activities) {
    const t = a.type.toLowerCase();
    const gross = Math.abs(a.amount) || Math.abs(a.units * a.price) || 0;
    if (t.includes("deposit") || t.includes("contribution")) deposits += gross;
    else if (t.includes("withdraw")) withdrawals += gross;
    if (t.includes("buy")) totalBuys += gross;
    const d = (a.date ?? "").slice(0, 10);
    if (d && (!earliestActivity || d < earliestActivity)) earliestActivity = d;
  }
  const netInvested = deposits - withdrawals;
  const netDepositPct = netInvested > 0 ? ((currentValue - netInvested) / netInvested) * 100 : null;
  // Clean = deposits reconcile: a plausible return, and deposits aren't wildly larger
  // than the money that actually bought stock or sits in the account (sweep pollution).
  // Never for a split (deposits can't be attributed to one side of the split).
  const depositsClean = !isSplit && netDepositPct != null && netDepositPct > -60 && netDepositPct < 1000
    && deposits <= 3 * (currentValue + totalBuys);

  // Reconstruction window. User's chosen start wins. Otherwise default to the last year
  // (avoids ancient distortion like long-closed options positions), but not before the
  // account's earliest activity if it's younger than that.
  const today = new Date().toISOString().slice(0, 10);
  const oneYearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  let startDate = startDatePref
    || (earliestActivity && earliestActivity > oneYearAgo ? earliestActivity : oneYearAgo);
  // A history that starts today (a brand-new account, or the user's start date is today) is
  // just today's value. Never invent earlier days: that used to push the start back 30 days
  // and carry today's balance across them, so a deposit made today showed up a month early.
  const startsToday = startDate >= today;
  if (startsToday) startDate = today;

  const recon = await reconstructValueSeries(positions, activities, includeCash, currentValue, startDate, today, benchSymbol);

  // Return = money-weighted total return, matching what Robinhood actually shows:
  //  - broker's own number if the paid tier ever exposes it;
  //  - a whole (1:1) account with clean deposits → (value − net deposits) / net deposits.
  //    Verified exact on a Roth: our 14.68% vs Robinhood 14.76%.
  //  - the DEFAULT slice of a split account → reconstructed Modified-Dietz over the
  //    window. It includes realized round-trip gains (the "+23%" kind of profit), which
  //    cost-basis-on-current-holdings misses entirely. Gated on real price coverage.
  //  - an isolation portfolio (non-default slice, e.g. one stock tracked alone) →
  //    cost-basis total return on its holdings — Robinhood's per-position number.
  const brokerReturn = await fetchAccountReturnRate(st, creds, accountId);
  let returnPct: number | null = brokerReturn;
  let returnMethod: string | null = brokerReturn != null ? "broker" : null;
  if (returnPct == null) {
    // Full-span deposit-free growth — the same index the chart's timeframe stats use, so
    // "All" and "1Y" can never disagree on the same window (money-weighted Dietz scored
    // late-arriving deposits harder and read +56% while the index said +42% — both true,
    // different questions, endlessly confusing side by side).
    let indexGrowthPct: number | null = null;
    if (recon.twrSeries.length >= 2) {
      const i0 = recon.twrSeries[0].value, i1 = recon.twrSeries[recon.twrSeries.length - 1].value;
      if (i0 > 0) indexGrowthPct = (i1 / i0 - 1) * 100;
    }
    if (!isSplit && depositsClean) { returnPct = netDepositPct!; returnMethod = "net-deposit"; }
    else if (isSplit && isDefaultTarget && recon.pricedCoverage >= 0.85 && indexGrowthPct != null) { returnPct = indexGrowthPct; returnMethod = "growth-index"; }
    else if (isSplit && isDefaultTarget && recon.pricedCoverage >= 0.85 && recon.returnPct != null) { returnPct = recon.returnPct; returnMethod = "money-weighted"; }
    else if (positionsCost > 0) { returnPct = ((positionsValue - positionsCost) / positionsCost) * 100; returnMethod = "cost-basis"; }
    else if (depositsClean) { returnPct = netDepositPct!; returnMethod = "net-deposit"; }
  }
  if (returnPct != null && Number.isFinite(returnPct)) {
    await admin.from("portfolios")
      .update({ broker_return_pct: Math.round(returnPct * 100) / 100, broker_return_as_of: new Date().toISOString() })
      .eq("id", portfolioId).then((r) => r, () => ({}));
  }

  // Value chart.
  const useRecon = !startsToday && recon.coverage >= 0.7 && recon.series.length >= 2;
  let series: Array<{ date: string; value: number }>;
  if (useRecon) {
    // Reconstruction fully defines the line → clean slate so no stale rows survive.
    await admin.from("portfolio_snapshots").delete().eq("portfolio_id", portfolioId).then((r) => r, () => ({}));
    series = recon.series;
    // Anchor the last point to the exact live value (FMP EOD can lag intraday).
    series[series.length - 1] = { date: series[series.length - 1].date, value: currentValue };
  } else {
    // Fallback: purge our synthetic rows + any implausible legacy row (corrupt index
    // values), then draw a baseline→current line whose growth equals the return above.
    await admin.from("portfolio_snapshots").delete().eq("portfolio_id", portfolioId).like("notes", "Synced from brokerage%").then((r) => r, () => ({}));
    await admin.from("portfolio_snapshots").delete().eq("portfolio_id", portfolioId)
      .gt("total_value", Math.round(currentValue * 1.6 * 100) / 100).then((r) => r, () => ({}));
    const rp = returnPct != null && Number.isFinite(returnPct) && returnPct > -100 ? returnPct : null;
    const baseVal = rp != null
      ? Math.round((currentValue / (1 + rp / 100)) * 100) / 100
      : (positionsCost > 0 ? Math.round(positionsCost * 100) / 100 : currentValue);
    series = startsToday ? [{ date: today, value: currentValue }] : [{ date: startDate, value: baseVal }, { date: today, value: currentValue }];
  }
  const rows = series.map((pt) => ({
    portfolio_id: portfolioId, total_value: Math.round(pt.value * 100) / 100, cash_balance: 0,
    snapshot_date: pt.date, notes: REBUILD_NOTES,
  }));
  for (let i = 0; i < rows.length; i += 500) {
    await admin.from("portfolio_snapshots").insert(rows.slice(i, i + 500)).then((r) => r, () => ({}));
  }

  // Store the "same deposits in the benchmark" mirror for the chart's comparison line
  // (rebasing an index to the starting value is meaningless on a deposit-funded chart).
  // Overwritten on every rebuild; empty when reconstruction couldn't produce one.
  await admin.from("chart_cache").upsert({
    cache_key: `benchmirror:${portfolioId}`,
    result: useRecon
      ? {
          symbol: benchSymbol, series: recon.benchSeries, benchReturnPct: recon.benchReturnPct, twrIndex: recon.twrSeries,
          // Health metrics for the user-facing confidence tooltip — surfaces the checks
          // the sync already runs so a confused user sees WHY the number is trustworthy.
          health: {
            method: returnMethod,
            coverage: Math.round(recon.coverage * 100) / 100,
            pricedCoverage: Math.round(recon.pricedCoverage * 100) / 100,
            verifiedAt: new Date().toISOString(),
          },
        }
      : { symbol: benchSymbol, series: [], benchReturnPct: null, twrIndex: [], health: { method: returnMethod, coverage: Math.round(recon.coverage * 100) / 100, pricedCoverage: Math.round(recon.pricedCoverage * 100) / 100, verifiedAt: new Date().toISOString() } },
    expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  }, { onConflict: "cache_key" }).then((r) => r, () => ({}));

  return rows.length;
}

type Creds = { userId: string; userSecret: string };

// Mirror brokerage-imported trades into holding_lots so tax features (basis, gains,
// harvesting) run on real lots for linked portfolios. Lots we create are stamped in
// notes and fully rebuilt each time — manual lots (from the manual trade flow) are
// never touched, and re-running can't duplicate. Skipped silently if the table is
// missing. Lots attach to the CURRENT holding row per ticker; fully-sold tickers have
// no holding to attach to (FK) and are skipped.
const BROKER_LOT_NOTES = "Imported from your brokerage.";

export async function rebuildHoldingLots(portfolioId: string): Promise<number> {
  const admin = createAdminClient();
  try {
    const [{ data: holdings }, { data: txns }] = await Promise.all([
      admin.from("holdings").select("id, ticker").eq("portfolio_id", portfolioId),
      admin.from("portfolio_transactions")
        .select("ticker, transaction_type, quantity, price_per_share, traded_at")
        .eq("portfolio_id", portfolioId).eq("notes", BROKER_LOT_NOTES)
        .order("traded_at", { ascending: true }),
    ]);
    if (!holdings || holdings.length === 0 || !txns || txns.length === 0) return 0;

    const holdingByTicker = new Map(holdings.map((h) => [String(h.ticker).toUpperCase(), h.id]));
    const rows: Record<string, unknown>[] = [];
    for (const t of txns) {
      const ticker = String(t.ticker ?? "").toUpperCase();
      const holdingId = holdingByTicker.get(ticker);
      const qty = Number(t.quantity), px = Number(t.price_per_share);
      const type = String(t.transaction_type ?? "").toLowerCase();
      if (!holdingId || !(qty > 0) || !(px > 0) || (type !== "buy" && type !== "sell")) continue;
      rows.push({
        holding_id: holdingId,
        portfolio_id: portfolioId,
        ticker,
        lot_type: type === "sell" ? "SELL" : "BUY",
        purchased_at: (t.traded_at ? String(t.traded_at) : new Date().toISOString()).slice(0, 10),
        shares: qty,
        price_per_share: px,
        notes: BROKER_LOT_NOTES,
      });
    }
    if (rows.length === 0) return 0;

    await admin.from("holding_lots").delete().eq("portfolio_id", portfolioId).eq("notes", BROKER_LOT_NOTES);
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await admin.from("holding_lots").insert(rows.slice(i, i + 500));
      if (error) return 0; // table missing / constraint — leave things as they were
    }
    return rows.length;
  } catch {
    return 0;
  }
}

// Import an account's new transaction activity into a target portfolio, deduped by
// activity id. Dividends/interest/deposits/withdrawals/fees → cash_ledger; buys/sells
// → portfolio_transactions. Skipped entirely if the dedup table is missing, so it can
// never double-count. Returns the number of rows imported.
export async function importAccountActivities(
  st: Snaptrade, userId: string, creds: Creds, accountId: string, targetPortfolioId: string,
): Promise<number> {
  const admin = createAdminClient();
  try {
    const activities = await fetchAccountActivities(st, creds, accountId);
    if (activities.length === 0) return 0;
    const { data: already, error: dedupErr } = await admin
      .from("brokerage_synced_activities").select("activity_id")
      .eq("user_id", userId).eq("provider", "snaptrade").in("activity_id", activities.map((a) => a.id));
    if (dedupErr) return 0; // table missing → skip, never import un-deduped

    const done = new Set((already ?? []).map((r) => r.activity_id));
    const cashRows: Record<string, unknown>[] = [];
    const txRows: Record<string, unknown>[] = [];
    const syncedIds: Record<string, unknown>[] = [];
    for (const a of activities) {
      if (done.has(a.id)) continue;
      const t = a.type.toLowerCase();
      const when = a.date ? new Date(a.date).toISOString() : new Date().toISOString();
      const gross = Math.abs(a.amount) || Math.abs(a.units * a.price) || 0;
      let handled = true;
      if (t.includes("buy") || t.includes("reinvest") || t === "rei") {
        txRows.push({ portfolio_id: targetPortfolioId, transaction_type: "buy", ticker: a.ticker, company_name: a.name, quantity: a.units || null, price_per_share: a.price || null, gross_amount: gross || null, fees: a.fee || 0, net_cash_impact: -(gross + (a.fee || 0)), notes: "Imported from your brokerage.", traded_at: when });
      } else if (t.includes("sell")) {
        txRows.push({ portfolio_id: targetPortfolioId, transaction_type: "sell", ticker: a.ticker, company_name: a.name, quantity: a.units ? Math.abs(a.units) : null, price_per_share: a.price || null, gross_amount: gross || null, fees: a.fee || 0, net_cash_impact: gross - (a.fee || 0), notes: "Imported from your brokerage.", traded_at: when });
      } else if (t.includes("div") || t.includes("interest")) {
        // Income — counts toward return and shows on the income page.
        if (gross > 0) cashRows.push({ portfolio_id: targetPortfolioId, amount: gross, direction: "IN", reason: "dividend", effective_at: when });
      } else if (t.includes("withdraw") || t.includes("contribution") || t.includes("deposit") || t.includes("transfer") || t.includes("fee")) {
        // External cash movement (deposit/withdrawal/fee/transfer). The broker's value
        // series already reflects these, so we do NOT book them as cash_ledger flows —
        // netting them out again distorts the return (TWR blows up on big flows vs a
        // small balance). Mark them seen so they aren't reprocessed.
      } else {
        handled = false;
      }
      if (handled) syncedIds.push({ user_id: userId, provider: "snaptrade", activity_id: a.id });
    }
    if (cashRows.length > 0) await admin.from("cash_ledger").insert(cashRows).then((r) => r, () => ({}));
    if (txRows.length > 0) await admin.from("portfolio_transactions").insert(txRows).then((r) => r, () => ({}));
    if (syncedIds.length > 0) await admin.from("brokerage_synced_activities").insert(syncedIds).then((r) => r, () => ({}));
    return cashRows.length + txRows.length;
  } catch {
    return 0;
  }
}

// Full auto-resync of one linked account (no review): reconcile positions in place
// (a held ticker updates wherever it lives; a new ticker lands in the default
// portfolio), set the default portfolio's cash, and import new activities. Does NOT
// delete holdings (mirror-delete is a separate, opt-in step). Used by the cron and
// the manual refresh.
//
// The holdings/cash/activity refresh is cheap and always runs. The chart+return rebuild
// (rebuildLinkedPortfolioHistory) fetches FMP price history and rewrites snapshots, so it
// is throttled: it only runs on `forceRebuild` (the manual "Sync all now" + daily cron)
// or when the last rebuild is older than 4h. This keeps the every-2-min AutoResync from
// burning the FMP quota / churning the DB while the live value stays fresh via quotes.
export async function resyncBrokerageAccount(
  st: Snaptrade, userId: string, creds: Creds, accountId: string, defaultPortfolioId: string,
  opts?: { forceRebuild?: boolean },
): Promise<{ updated: number; added: number; activities: number }> {
  const admin = createAdminClient();

  const { data: portfolios } = await admin.from("portfolios").select("id").eq("user_id", userId).eq("status", "active");
  const own = new Set((portfolios ?? []).map((p) => p.id));
  if (!own.has(defaultPortfolioId)) return { updated: 0, added: 0, activities: 0 };
  const pids = [...own];

  // Cash can be routed to a different portfolio than positions (same idea as per-ticker
  // routing below, but account-wide since cash isn't a per-ticker concept). Falls back to
  // the position default when never explicitly set, or not migrated yet.
  const { data: linkRow } = await admin.from("brokerage_account_links").select("cash_portfolio_id")
    .eq("user_id", userId).eq("provider", "snaptrade").eq("snaptrade_account_id", accountId)
    .maybeSingle().then((r) => r, () => ({ data: null }));
  const cashPortfolioId = linkRow?.cash_portfolio_id && own.has(linkRow.cash_portfolio_id)
    ? linkRow.cash_portfolio_id : defaultPortfolioId;

  // Route each ticker within THIS account's own holdings, so a ticker held in two linked
  // accounts (e.g. MSFT in both a taxable and a Roth) doesn't collapse into one portfolio.
  // Prefer the row already in this account's default portfolio when it's tagged in several.
  const homeByTicker: Record<string, { id: string; portfolio_id: string }> = {};
  if (pids.length > 0) {
    const { data: tagged } = await admin.from("holdings").select("id, ticker, portfolio_id")
      .eq("brokerage_account_id", accountId).in("portfolio_id", pids).then((r) => r, () => ({ data: null }));
    for (const h of tagged ?? []) {
      const t = String(h.ticker).toUpperCase();
      if (!homeByTicker[t] || h.portfolio_id === defaultPortfolioId) homeByTicker[t] = { id: h.id, portfolio_id: h.portfolio_id };
    }
  }

  const positions = await fetchAccountPositions(st, creds, accountId);
  const touchedPortfolios = new Set<string>();
  let updated = 0, added = 0;
  for (const p of positions) {
    const home = homeByTicker[p.ticker];
    const target = home && own.has(home.portfolio_id) ? home.portfolio_id : defaultPortfolioId;
    touchedPortfolios.add(target);
    // Match an existing row in the target (tagged, or a legacy untagged manual row).
    const { data: existing } = await admin.from("holdings").select("id").eq("portfolio_id", target).ilike("ticker", p.ticker).maybeSingle();
    if (existing) {
      await admin.from("holdings").update({ shares: p.shares, average_cost_basis: p.avgCost, company_name: p.name, asset_type: p.assetType, brokerage_account_id: accountId }).eq("id", existing.id)
        .then((r) => r, () => admin.from("holdings").update({ shares: p.shares, average_cost_basis: p.avgCost, company_name: p.name, asset_type: p.assetType }).eq("id", existing.id));
      updated++;
    } else {
      await admin.from("holdings").insert({ portfolio_id: target, ticker: p.ticker, company_name: p.name, asset_type: p.assetType, shares: p.shares, average_cost_basis: p.avgCost, brokerage_account_id: accountId })
        .then((r) => r, () => admin.from("holdings").insert({ portfolio_id: target, ticker: p.ticker, company_name: p.name, asset_type: p.assetType, shares: p.shares, average_cost_basis: p.avgCost }));
      added++;
    }
    // Clean up leaked duplicates: any OTHER row for this ticker tagged with THIS account in
    // a different portfolio (from the old global-routing bug). Only touches broker mirrors.
    await admin.from("holdings").delete().eq("brokerage_account_id", accountId).ilike("ticker", p.ticker).neq("portfolio_id", target).in("portfolio_id", pids).then((r) => r, () => ({}));
  }

  // Mirror-delete: a position fully sold at the broker disappears here too — otherwise a
  // stale holding row keeps inflating the live value. Strictly scoped to rows TAGGED with
  // this brokerage account (manual holdings are never touched), and `positions` comes
  // from a successful fetch (failures throw before this point), so an empty list means
  // the account is genuinely empty, not an API hiccup.
  const currentTickers = new Set(positions.map((p) => p.ticker.toUpperCase()));
  const { data: taggedRows } = await admin.from("holdings").select("id, ticker, portfolio_id")
    .eq("brokerage_account_id", accountId).in("portfolio_id", pids).then((r) => r, () => ({ data: null }));
  for (const h of taggedRows ?? []) {
    if (!currentTickers.has(String(h.ticker).toUpperCase())) {
      await admin.from("holdings").delete().eq("id", h.id).then((r) => r, () => ({}));
      if (h.portfolio_id) touchedPortfolios.add(h.portfolio_id);
    }
  }

  const cash = await fetchAccountCash(st, creds, accountId);
  await admin.from("portfolios").update({ cash_balance: cash }).eq("id", cashPortfolioId).eq("user_id", userId).then((r) => r, () => ({}));
  // NOTE: if the user redirects cash away from defaultPortfolioId (was this account's cash
  // home before), whatever figure is already sitting there is intentionally left untouched —
  // it may be stale-from-this-account, or it may belong to a manual entry or another linked
  // account that also targets that portfolio. Zeroing it blindly risks destroying real data;
  // safer to leave a possibly-stale number than guess wrong. Flag to the user if this matters.

  // Deposits/dividends/etc. belong in the same portfolio's cash_ledger as the cash itself —
  // otherwise that portfolio's return calc (which reads cash_ledger) sees a value change
  // with no matching flow record.
  const activities = await importAccountActivities(st, userId, creds, accountId, cashPortfolioId);

  // Rebuild the chart/return when forced, stale (>4h), or built by an older version of
  // the rebuild logic (version stamp in the synced snapshots' notes) — so chart fixes
  // self-apply on the next background sync instead of waiting for a manual "Sync all now".
  let shouldRebuild = opts?.forceRebuild ?? false;
  if (!shouldRebuild) {
    const { data: pr } = await admin.from("portfolios").select("broker_return_as_of").eq("id", defaultPortfolioId).maybeSingle().then((r) => r, () => ({ data: null }));
    const asOf = pr?.broker_return_as_of ? new Date(pr.broker_return_as_of as string).getTime() : 0;
    shouldRebuild = !asOf || Date.now() - asOf > 4 * 60 * 60 * 1000;
  }
  if (!shouldRebuild) {
    const { data: latest } = await admin.from("portfolio_snapshots").select("notes").eq("portfolio_id", defaultPortfolioId)
      .like("notes", "Synced from brokerage%").order("snapshot_date", { ascending: false }).limit(1).maybeSingle()
      .then((r) => r, () => ({ data: null }));
    if (latest && latest.notes !== REBUILD_NOTES) shouldRebuild = true;
  }
  if (shouldRebuild) {
    // Rebuild every portfolio this account feeds (a split account feeds several), each
    // from its own tickers. Discover them from the tagged holdings AND from the portfolios
    // touched this sync, so it works even before the brokerage_account_id column exists.
    const targets = new Set<string>([defaultPortfolioId, cashPortfolioId, ...touchedPortfolios]);
    const { data: fed } = await admin.from("holdings").select("portfolio_id").eq("brokerage_account_id", accountId)
      .then((r) => r, () => ({ data: null }));
    for (const row of fed ?? []) if (row.portfolio_id && own.has(row.portfolio_id)) targets.add(row.portfolio_id);
    for (const pid of targets) {
      await rebuildLinkedPortfolioHistory(st, pid, creds, accountId);
      await rebuildHoldingLots(pid); // tax lots from imported trades (best-effort)
    }
  }
  return { updated, added, activities };
}

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DigestTemplateData } from "@/lib/email/digest-template";
import { getFinnhubQuote } from "@/lib/market-data/finnhub";
import { calculateTwr } from "@/lib/portfolio/twr";
import { sanitizeSnapshots, isExternalCashFlow } from "@/lib/portfolio/benchmark";

// The digest's performance block (value, period return, all-time return), shared by the scheduled
// digest and the "send a test" email so the two can never disagree. Net of deposits:
//  - all-time: the broker's own return for linked portfolios, else TWR from snapshots + flows
//  - period: linked portfolios use the sync's deposit-free growth index; daily digests use live
//    quotes (close vs previous close), the way the broker shows "today"
// `quotedPrices` is filled with the prices fetched, so the caller can reuse them.
export async function computeDigestPerformance(opts: {
  admin: SupabaseClient;
  portfolioId: string;
  cashBalance: number;
  period: "day" | "week" | "month";
  periodStart: Date;
  quotedPrices: Record<string, number>;
}): Promise<DigestTemplateData["performance"]> {
  const { admin, portfolioId, cashBalance, period, periodStart, quotedPrices } = opts;
    const [{ data: snapsRaw }, { data: flowsRaw }, { data: holdingsForBasis }] = await Promise.all([
      admin
        .from("portfolio_snapshots")
        .select("total_value, snapshot_date")
        .eq("portfolio_id", portfolioId)
        .order("snapshot_date", { ascending: true })
        .limit(1000),
      admin
        .from("cash_ledger")
        .select("amount, direction, effective_at, reason")
        .eq("portfolio_id", portfolioId),
      admin
        .from("holdings")
        .select("ticker, shares, average_cost_basis")
        .eq("portfolio_id", portfolioId),
    ]);

    // Cost basis lets us trim the near-zero "reconstruction ramp-up" snapshots
    // exactly like the chart does (sanitizeSnapshots), so the email's net
    // return matches what the user sees on the chart.
    const totalCostBasis = (holdingsForBasis ?? []).reduce(
      (s, h) => s + Number(h.shares ?? 0) * Number(h.average_cost_basis ?? 0), 0
    );
    const rawSnaps = (snapsRaw ?? [])
      .map((s) => ({ snapshot_date: s.snapshot_date as string, total_value: Number(s.total_value) }))
      .filter((s) => Number.isFinite(s.total_value) && s.total_value > 0);
    const snaps = sanitizeSnapshots(rawSnaps, totalCostBasis);
    // Dividends/interest are return, not an external flow — netting them out like a
    // deposit would understate the return by the exact amount of dividend income received.
    const cashFlows = (flowsRaw ?? [])
      .filter((f) => isExternalCashFlow(f.reason as string | null))
      .map((f) => ({
        effective_at: f.effective_at as string,
        direction: (f.direction as string | null) ?? "IN",
        amount: Number(f.amount ?? 0),
      }));

    if (snaps.length > 0) {
      const latestVal = snaps[snaps.length - 1].total_value;

      // Net return since inception. For a linked portfolio, use the broker's OWN
      // return (authoritative); otherwise TWR from snapshots/flows.
      const { data: brRow } = await admin.from("portfolios").select("broker_return_pct").eq("id", portfolioId).maybeSingle().then((r) => r, () => ({ data: null }));
      const brokerReturnPct = brRow?.broker_return_pct != null ? Number(brRow.broker_return_pct) : null;
      const allTimeReturnPct = (brokerReturnPct != null && Number.isFinite(brokerReturnPct)) ? brokerReturnPct : calculateTwr(snaps, cashFlows);

      // Period net return: baseline = last snapshot on/before the period start
      let baselineIdx = -1;
      for (let i = 0; i < snaps.length; i++) {
        if (new Date(snaps[i].snapshot_date) <= periodStart) baselineIdx = i; else break;
      }
      if (baselineIdx < 0) baselineIdx = 0;
      const periodSnaps = snaps.slice(baselineIdx);
      const baselineVal = periodSnaps[0]?.total_value ?? null;
      let periodTwr = calculateTwr(periodSnaps, cashFlows);
      // Linked portfolios: snapshot TWR counts deposits as gains (external flows
      // aren't in cash_ledger for them). Use the deposit-free growth index the sync
      // stores with the chart, same as the chart's timeframe stats.
      if (brokerReturnPct != null) {
        try {
          const { data: mirrorRow } = await admin.from("chart_cache").select("result").eq("cache_key", `benchmirror:${portfolioId}`).maybeSingle();
          const twrIndex = (mirrorRow?.result as { twrIndex?: Array<{ date: string; value: number }> } | null)?.twrIndex;
          if (twrIndex && twrIndex.length >= 2) {
            const startKey = periodStart.toISOString().slice(0, 10);
            let idx0: number | null = null;
            for (const pt of twrIndex) { if (pt.date.slice(0, 10) <= startKey || idx0 === null) idx0 = pt.value; }
            const idx1 = twrIndex[twrIndex.length - 1].value;
            if (idx0 != null && idx0 > 0) periodTwr = (idx1 / idx0 - 1) * 100;
          }
        } catch { /* fall back to snapshot TWR */ }
      }
      // Daily digests: "today" is close vs the previous close from live quotes, the way the
      // broker shows it. The stored growth index is updated by the sync mid-afternoon (and not
      // at all on holidays), so it can't answer "how did I do today".
      let dayAbs: number | null = null;
      if (period === "day" && (holdingsForBasis ?? []).length > 0) {
        try {
          let prevValue = cashBalance, change = 0, quotedCost = 0, totalCost = 0;
          const rows = (holdingsForBasis ?? []).filter((h) => h.ticker && Number(h.shares) > 0);
          for (const h of rows) totalCost += Number(h.shares) * Number(h.average_cost_basis ?? 0);
          for (let i = 0; i < rows.length; i += 3) {
            await Promise.all(rows.slice(i, i + 3).map(async (h) => {
              const q = await getFinnhubQuote(h.ticker as string);
              if (!q || !(q.c > 0) || !(q.pc > 0)) {
                // no quote: count it as unchanged today (at cost) so one odd ticker doesn't sink the figure
                prevValue += Number(h.shares) * Number(h.average_cost_basis ?? 0);
                return;
              }
              quotedPrices[h.ticker as string] = q.c;
              const sh = Number(h.shares);
              prevValue += sh * q.pc;
              change += sh * (q.c - q.pc);
              quotedCost += sh * Number(h.average_cost_basis ?? 0);
            }));
            if (i + 3 < rows.length) await new Promise((r) => setTimeout(r, 300));
          }
          // trust it when most of the portfolio (by cost) has a live quote
          if (prevValue > 0 && (totalCost === 0 || quotedCost / totalCost >= 0.9)) { periodTwr = (change / prevValue) * 100; dayAbs = change; }
        } catch { /* keep the index-based figure */ }
      }
      // Deposit-neutral dollar gain implied by the net return over the period
      const periodReturnAbs = dayAbs ?? (baselineVal != null && periodTwr != null ? baselineVal * (periodTwr / 100) : null);

      return {
        totalValue: latestVal,
        weekReturnPct: periodTwr != null ? Math.round(periodTwr * 10) / 10 : null,
        weekReturnAbs: periodReturnAbs != null ? Math.round(periodReturnAbs) : null,
        allTimeReturnPct: allTimeReturnPct != null ? Math.round(allTimeReturnPct * 10) / 10 : null,
        inceptionDate: snaps[0].snapshot_date,
      };
    }
  return null;
}

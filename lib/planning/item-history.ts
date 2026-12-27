import { createAdminClient } from "@/lib/supabase/admin";
import { getBankTransactions, type BankTransaction } from "@/lib/connections/plaid";
import { kvGet, kvSet } from "@/lib/kv";

// Value over time for one balance sheet row, for the pop-up chart:
//  - "portfolio:{id}"  BuyTune portfolios → daily portfolio snapshots
//  - "linked:{acct}"   linked bank/card accounts → balances recorded on each sync, plus
//                      earlier days rebuilt from the account's own transactions (today's
//                      balance, walked back through everything that happened since)
//  - anything else     hand-entered items → every value they were saved with
// Server-only (service-role client); every path checks the row belongs to userId.

export type HistoryPoint = { date: string; value: number };
export type ItemHistory = { points: HistoryPoint[]; note: string | null };

const balKey = (userId: string, accountId: string) => `balhist:${userId}:${accountId}`;

// One point per account per day, written whenever a bank sync refreshes balances.
export async function recordBalancePoint(userId: string, accountId: string, value: number | null): Promise<void> {
  if (value === null || !Number.isFinite(value)) return;
  const key = balKey(userId, accountId);
  const days = (await kvGet<{ days?: Record<string, number> }>(key))?.days ?? {};
  days[new Date().toISOString().slice(0, 10)] = Math.round(value * 100) / 100;
  const kept = Object.keys(days).sort().slice(-1100);
  await kvSet(key, { days: Object.fromEntries(kept.map((d) => [d, days[d]])) }, 5 * 365 * 86_400_000);
}

// A month's sanity check: for each linked account with a recorded balance at both ends of the
// month, did the balance move by what its transactions add up to? A gap means the bank feed
// left something out (two paychecks went missing that way) or added something twice.
export type BalanceGap = { account: string; gap: number };
export async function findBalanceGaps(userId: string, year: number, month: number): Promise<BalanceGap[]> {
  try {
    const admin = createAdminClient();
    const { data: accts } = await admin.from("bank_accounts").select("account_id, name, mask, type").eq("user_id", userId).in("type", ["depository", "credit"]);
    if (!accts || accts.length === 0) return [];
    const startDay = new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10);  // last day of the month before
    const endDay = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);        // last day of this month
    const txns = await getBankTransactions(userId);
    const gaps: BalanceGap[] = [];
    for (const a of accts) {
      const days = (await kvGet<{ days?: Record<string, number> }>(balKey(userId, a.account_id)))?.days ?? {};
      const keys = Object.keys(days).sort();
      const from = keys.filter((d) => d <= startDay).at(-1);
      const to = keys.filter((d) => d <= endDay).at(-1);
      if (!from || !to || to <= from || to < endDay.slice(0, 8) + "25") continue; // need both ends of the month
      const flow = txns.filter((t) => t.accountId === a.account_id && !t.pending && t.date > from && t.date <= to)
        .reduce((sum, t) => sum + t.amount, 0);
      const expected = a.type === "credit" ? flow : -flow;
      const gap = (days[to] - days[from]) - expected;
      if (Math.abs(gap) >= 25) gaps.push({ account: `${a.name}${a.mask ? ` ··${a.mask}` : ""}`, gap: Math.round(gap * 100) / 100 });
    }
    return gaps;
  } catch {
    return [];
  }
}

// `bankTxns`: pass them in when looking up many accounts at once (read once, not per account).
export async function getItemHistory(userId: string, ref: string, bankTxns?: BankTransaction[]): Promise<ItemHistory> {
  const admin = createAdminClient();

  if (ref.startsWith("portfolio:")) {
    const id = ref.slice("portfolio:".length);
    const { data: own } = await admin.from("portfolios").select("id").eq("id", id).eq("user_id", userId).maybeSingle();
    if (!own) return { points: [], note: null };
    const { data } = await admin.from("portfolio_snapshots").select("snapshot_date, total_value")
      .eq("portfolio_id", id).order("snapshot_date", { ascending: true }).limit(5000);
    const byDay = new Map<string, number>();
    for (const r of data ?? []) byDay.set(String(r.snapshot_date).slice(0, 10), Number(r.total_value)); // last of the day wins
    return { points: [...byDay].map(([date, value]) => ({ date, value })), note: null };
  }

  if (ref.startsWith("linked:")) {
    const accountId = ref.slice("linked:".length);
    const { data: acct } = await admin.from("bank_accounts").select("type, balance_current")
      .eq("user_id", userId).eq("account_id", accountId).maybeSingle();
    if (!acct) return { points: [], note: null };
    const current = Number(acct.balance_current ?? 0);
    const isCredit = acct.type === "credit" || acct.type === "loan";
    const recorded = (await kvGet<{ days?: Record<string, number> }>(balKey(userId, accountId)))?.days ?? {};

    // Rebuild earlier days: walking back from today, undo each day's transactions. Plaid
    // amounts are + for money out, so a bank balance was higher before money left; a card's
    // balance owed was lower before a purchase.
    const txns = (bankTxns ?? await getBankTransactions(userId)).filter((t) => t.accountId === accountId && !t.pending && t.date);
    const today = new Date().toISOString().slice(0, 10);
    const byDate = new Map<string, number>();
    for (const t of txns) byDate.set(t.date, (byDate.get(t.date) ?? 0) + t.amount);
    const dates = [...byDate.keys()].filter((d) => d <= today).sort().reverse();
    const rebuilt = new Map<string, number>([[today, current]]);
    let bal = current;
    for (const d of dates) {
      // balance at the end of the day BEFORE d = balance at end of d with d's activity undone
      bal = isCredit ? bal - (byDate.get(d) ?? 0) : bal + (byDate.get(d) ?? 0);
      const prev = new Date(Date.parse(`${d}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
      rebuilt.set(prev, Math.round(Math.abs(bal) * 100) / 100);
    }
    // Recorded balances are the truth where they exist.
    for (const [d, v] of Object.entries(recorded)) rebuilt.set(d, Math.abs(v));
    const points = [...rebuilt].map(([date, value]) => ({ date, value })).sort((a, b) => a.date.localeCompare(b.date));
    const firstRecorded = Object.keys(recorded).sort()[0];
    return {
      points,
      note: points.length > 1 && (!firstRecorded || points[0].date < firstRecorded)
        ? `Earlier days are rebuilt from this account's transactions${firstRecorded ? `; from ${firstRecorded} on, they're the balances your bank reported` : ""}.`
        : null,
    };
  }

  const { data: own } = await admin.from("balance_sheet_items").select("id, value").eq("id", ref).eq("user_id", userId).maybeSingle();
  if (!own) return { points: [], note: null };
  const { data } = await admin.from("balance_sheet_item_history").select("value, recorded_at")
    .eq("item_id", ref).eq("user_id", userId).order("recorded_at", { ascending: true });
  const byDay = new Map<string, number>();
  for (const r of data ?? []) byDay.set(String(r.recorded_at).slice(0, 10), Number(r.value));
  const today = new Date().toISOString().slice(0, 10);
  if (!byDay.has(today)) byDay.set(today, Number(own.value));
  return {
    points: [...byDay].map(([date, value]) => ({ date, value })).sort((a, b) => a.date.localeCompare(b.date)),
    note: "Entered by hand: the chart moves each time you update the value.",
  };
}

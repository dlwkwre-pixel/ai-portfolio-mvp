import { createAdminClient } from "@/lib/supabase/admin";
import { getBankTransactions } from "@/lib/connections/plaid";
import { getItemHistory } from "@/lib/planning/item-history";

// Is the APY saved for a savings account still what the bank pays? Savings rates move with
// the Fed and banks change them often, so instead of a rate feed we read the account itself:
// the last interest deposit ÷ the average daily balance over the days it covers, compounded
// to a year, is the APY that was actually paid. Server-only.

export type ApyCheck = {
  ref: string;         // "linked:<account_id>" (the account_rates item_ref)
  label: string;
  saved: number;       // % saved by the user
  paid: number;        // % implied by the last interest payment
  paidOn: string;      // date of that payment
  interest: number;
  avgBalance: number;
};

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

export async function checkSavingsApy(userId: string, rates: Record<string, number>): Promise<ApyCheck[]> {
  const refs = Object.keys(rates).filter((r) => r.startsWith("linked:") && rates[r] > 0.05);
  if (refs.length === 0) return [];
  try {
    const admin = createAdminClient();
    const { data: accts } = await admin.from("bank_accounts").select("account_id, name, type").eq("user_id", userId).eq("type", "depository");
    const byId = new Map((accts ?? []).map((a) => [a.account_id as string, a.name as string]));
    const txns = await getBankTransactions(userId);
    const out: ApyCheck[] = [];
    for (const ref of refs) {
      const accountId = ref.slice("linked:".length);
      if (!byId.has(accountId)) continue;
      const interest = txns
        .filter((t) => t.accountId === accountId && !t.pending && t.amount < 0 && /interest/i.test(`${t.name} ${t.merchant ?? ""}`))
        .sort((a, b) => a.date.localeCompare(b.date));
      const last = interest.at(-1);
      if (!last) continue;
      const paidAt = Date.parse(`${last.date}T12:00:00Z`);
      if (Date.now() - paidAt > 45 * DAY) continue;   // stale: nothing recent to compare
      const prev = interest.at(-2);
      // the days this payment covers: since the last one, or since the start of its month
      const from = prev ? Date.parse(`${prev.date}T12:00:00Z`) : Date.UTC(Number(last.date.slice(0, 4)), Number(last.date.slice(5, 7)) - 1, 1, 12);
      const days = Math.round((paidAt - from) / DAY);
      if (days < 20 || days > 40) continue;

      // average end-of-day balance over those days (balances carried forward between points)
      const { points } = await getItemHistory(userId, ref, txns);
      const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
      if (sorted.length === 0) continue;
      let sum = 0, n = 0, k = 0, cur = sorted[0].value;
      for (let t = from; t < paidAt; t += DAY) {
        const d = iso(t);
        while (k < sorted.length && sorted[k].date <= d) { cur = sorted[k].value; k++; }
        sum += cur; n++;
      }
      const avg = n > 0 ? sum / n : 0;
      if (avg < 500) continue;   // too small for the rounding not to swamp the rate
      const amount = Math.abs(last.amount);
      const paid = (Math.pow(1 + amount / avg, 365 / days) - 1) * 100;
      if (!Number.isFinite(paid) || paid <= 0 || paid > 15) continue;
      out.push({ ref, label: byId.get(accountId) ?? "Savings", saved: rates[ref], paid: Math.round(paid * 100) / 100, paidOn: last.date, interest: amount, avgBalance: Math.round(avg) });
    }
    return out;
  } catch {
    return [];
  }
}

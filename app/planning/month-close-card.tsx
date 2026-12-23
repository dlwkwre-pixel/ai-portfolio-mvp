"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { CashFlowItem } from "./planning-actions";
import { closeCashFlowMonth, reopenCashFlowMonth } from "./planning-actions";
import AddTransactionForm from "./add-transaction-form";
import { Button } from "@/app/components/ui-primitives";
import { MONTH_NAMES } from "./planning-shared";

// The monthly ritual: once a month ends, check it's complete (pay recorded, statement in,
// bills recorded, nothing unsorted), see what you kept, decide where it goes, close it.

export type MonthCloseFacts = {
  balanceGaps?: { account: string; gap: number }[]; // recorded balance moves the bank's transactions don't explain
  year: number;
  month: number;
  income: number;
  expectedIncome: number;
  paychecksRecorded: number;
  spendingRecorded: number;
  spendingAssumed: number;
  setAside: number;        // this month's share of bills that aren't monthly
  unreviewedCount: number; // bank rows nobody has looked at, often posted after month end
  transactionCount: number;
  unrecordedCount: number;
  unsortedCount: number;
  unsortedTotal: number;
  saved: number;
};

export type MonthCloseRow = { period_year: number; period_month: number; income: number; spending: number; saved: number; closed_at: string };

type Check = { ok: boolean; text: string };

export default function MonthCloseCard({
  facts, closed, isPrivate, expenseItems, incomeItems, onGoToMonth,
}: {
  facts: MonthCloseFacts;
  closed: MonthCloseRow | null;
  isPrivate: boolean;
  expenseItems: CashFlowItem[];
  incomeItems: CashFlowItem[];
  onGoToMonth: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [addingSave, setAddingSave] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = MONTH_NAMES[facts.month - 1];
  const money = (n: number) => (isPrivate ? "••••" : `$${Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 0 })}`);

  const kept = facts.income - facts.spendingRecorded - facts.setAside - facts.spendingAssumed;
  // A finished month with every bank transaction reviewed and sorted closes itself, so
  // the history doesn't depend on remembering to tap Close.
  const autoTried = useRef(false);
  const readyToClose = !closed && facts.unreviewedCount === 0 && facts.unsortedCount === 0 && (facts.balanceGaps?.length ?? 0) === 0
    && (facts.paychecksRecorded > 0 || facts.transactionCount > 0);
  useEffect(() => {
    if (!readyToClose || autoTried.current) return;
    autoTried.current = true;
    close();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyToClose]);

  if (closed) {
    // Live numbers, not the snapshot from closing: bank rows can post days later.
    return (
      <div className="cfo-zone" style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", padding: "10px 14px", marginBottom: "10px", borderRadius: "var(--radius-lg)", border: "1px solid var(--green-border)", background: "var(--green-bg)" }}>
        <span style={{ fontSize: "var(--text-sm)", color: "var(--text-primary)", fontFamily: "var(--font-body)", flex: 1, minWidth: 0 }}>
          <strong>{name} closed ✓</strong> You kept <span style={{ fontFamily: "var(--font-mono)" }}>{money(kept)}</span>
          {facts.setAside > 0.5 && <>{" "}after <span style={{ fontFamily: "var(--font-mono)" }}>{money(facts.setAside)}</span> set aside for bills</>}.
          {facts.unreviewedCount > 0 && <>{` ${facts.unreviewedCount} bank transaction${facts.unreviewedCount !== 1 ? "s" : ""} still to review.`}</>}
        </span>
        {facts.unreviewedCount > 0 && <Button size="sm" onClick={onGoToMonth}>{`Review ${name}`}</Button>}
        <button type="button" disabled={pending}
          onClick={() => startTransition(async () => { await reopenCashFlowMonth(facts.year, facts.month); router.refresh(); })}
          style={{ background: "none", border: "none", color: "var(--text-secondary)", textDecoration: "underline", fontSize: "var(--text-xs)", fontFamily: "var(--font-body)", cursor: "pointer", minHeight: "32px" }}>
          Reopen
        </button>
      </div>
    );
  }

  const unallocated = kept - facts.saved;
  const checks: Check[] = [
    facts.paychecksRecorded > 0
      ? { ok: true, text: `Income recorded: ${money(facts.income)}` }
      : { ok: false, text: `No paychecks recorded, so this uses your expected ${money(facts.expectedIncome)}` },
    facts.transactionCount > 0
      ? { ok: true, text: `${facts.transactionCount} transaction${facts.transactionCount !== 1 ? "s" : ""} recorded` }
      : { ok: false, text: "No statement imported yet" },
    facts.unrecordedCount === 0
      ? { ok: true, text: "Every planned bill is recorded" }
      : facts.spendingAssumed > 0.5
        ? { ok: false, text: `${facts.unrecordedCount} planned bill${facts.unrecordedCount !== 1 ? "s" : ""} not recorded (${money(facts.spendingAssumed)} assumed)` }
        // A finished month: a bill with nothing recorded counts as not charged.
        : { ok: true, text: `${facts.unrecordedCount} planned bill${facts.unrecordedCount !== 1 ? "s" : ""} had no charge, so counted as $0` },
    facts.unsortedCount === 0
      ? { ok: true, text: "Everything is sorted" }
      : { ok: false, text: `${facts.unsortedCount} transaction${facts.unsortedCount !== 1 ? "s" : ""} not sorted (${money(facts.unsortedTotal)} not counted)` },
    ...(facts.balanceGaps ?? []).map((g) => ({
      ok: false,
      text: `${g.account}: the balance moved ${money(Math.abs(g.gap))} ${g.gap > 0 ? "more" : "less"} than its transactions explain, so a ${g.gap > 0 ? "deposit" : "charge"} may be missing. Add it if you can find it`,
    })),
  ];
  const allDone = checks.every((c) => c.ok);

  function close() {
    setError(null);
    startTransition(async () => {
      const res = await closeCashFlowMonth({
        year: facts.year, month: facts.month, income: facts.income,
        spending: facts.spendingRecorded + facts.setAside + facts.spendingAssumed, saved: facts.saved,
      });
      if (res.error) { setError(res.error); return; }
      router.refresh();
    });
  }

  return (
    <div className="cfo-zone" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", padding: "16px 20px", marginBottom: "10px", display: "flex", flexDirection: "column", gap: "12px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "10px", flexWrap: "wrap" }}>
        <div>
          <div style={{ fontFamily: "var(--font-display)", fontSize: "var(--text-base)", fontWeight: 700, color: "var(--text-primary)" }}>Close out {name}</div>
          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginTop: "2px" }}>
            A two-minute check that last month is complete, then decide what to do with what&apos;s left.
          </div>
        </div>
        <Button size="sm" onClick={onGoToMonth}>Review {name}</Button>
      </div>

      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "6px" }}>
        {checks.map((c, i) => (
          <li key={i} style={{ display: "flex", gap: "8px", alignItems: "flex-start", fontSize: "var(--text-sm)", color: "var(--text-secondary)", fontFamily: "var(--font-body)", lineHeight: 1.45 }}>
            <span aria-hidden="true" style={{ flexShrink: 0, width: "18px", height: "18px", borderRadius: "var(--radius-full)", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: "var(--text-2xs)", fontWeight: 700, marginTop: "1px",
              background: c.ok ? "var(--green-bg)" : "var(--amber-bg)", color: c.ok ? "var(--green)" : "var(--amber)", border: `1px solid ${c.ok ? "var(--green-border)" : "var(--amber)"}` }}>
              {c.ok ? "✓" : "!"}
            </span>
            <span><span className="bt-sr-only">{c.ok ? "Done: " : "To do: "}</span>{c.text}</span>
          </li>
        ))}
      </ul>

      <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "12px", display: "flex", flexDirection: "column", gap: "8px" }}>
        <div style={{ fontSize: "var(--text-sm)", color: "var(--text-secondary)", fontFamily: "var(--font-body)" }}>
          {kept >= 0 ? "You kept " : "You spent more than you made by "}
          <strong style={{ fontFamily: "var(--font-mono)", color: kept >= 0 ? "var(--green)" : "var(--red)", fontSize: "var(--text-base)" }}>{money(kept)}</strong>
          {facts.saved > 0 && <>{" "}· already moved <strong style={{ fontFamily: "var(--font-mono)", color: "var(--text-primary)" }}>{money(facts.saved)}</strong> to savings or investments</>}
        </div>
        {kept > 0 && unallocated > 1 && (
          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
            {`${money(unallocated)} hasn't been moved anywhere yet. Recording the transfer counts it as saved.`}
          </div>
        )}
        {addingSave ? (
          <AddTransactionForm selYear={facts.year} selMonth={facts.month} expenseItems={expenseItems} incomeItems={incomeItems}
            initialKind="save" lockKind onDone={() => setAddingSave(false)} />
        ) : (
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {kept > 0 && <Button size="sm" onClick={() => setAddingSave(true)}>Record a move to savings</Button>}
            <Button variant="primary" size="sm" onClick={close} disabled={pending}>
              {pending ? "Closing…" : allDone ? `Close ${name}` : `Close ${name} anyway`}
            </Button>
          </div>
        )}
        {error && <div role="alert" style={{ fontSize: "var(--text-xs)", color: "var(--red)", fontFamily: "var(--font-body)" }}>{error}</div>}
      </div>
    </div>
  );
}

"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import type { RefundSetup, RetirementContribution } from "./page";
import { contributionLimits } from "@/lib/tax/contribution-limits";
import { forecastRefund } from "@/lib/tax/refund-forecast";
import type { FilingStatus } from "@/lib/tax/estimator";

// New-year reset: the handful of things worth doing as one tax year ends and the next starts,
// with the numbers filled in — how far the 401(k) is from the new limit, IRA room left for the
// year that just ended (open until mid-April), whether withholding is too high, Roth eligibility.
// Ticks are remembered on this device only.

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

const subscribeStorage = (cb: () => void) => { window.addEventListener("storage", cb); return () => window.removeEventListener("storage", cb); };
const readStore = (key: string) => { try { return localStorage.getItem(key) ?? "[]"; } catch { return "[]"; } };
const parseIds = (raw: string): string[] => { try { const v: unknown = JSON.parse(raw); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; } };

type Item = { id: string; title: string; detail: string; href?: string; cta?: string; onClick?: () => void };

export default function ResetChecklist({ resetYear, refund, filing, contributions, investments, onOpenPacket, isPrivate = false }: {
  resetYear: number;                      // the year being started (e.g. 2027)
  refund: RefundSetup | null;
  filing: FilingStatus;
  contributions: RetirementContribution[]; // for the year that's ending
  investments: { shortTerm: number; longTerm: number; dividends: number };
  onOpenPacket: () => void;
  isPrivate?: boolean;
}) {
  const storeKey = `bt-reset-${resetYear}`;
  // Saved ticks, read after hydration (the server has no localStorage) — same HTML both sides.
  const saved = useSyncExternalStore(subscribeStorage, () => readStore(storeKey), () => "[]");
  const [override, setDone] = useState<string[] | null>(null);
  const done: string[] = override ?? parseIds(saved);
  const toggle = (id: string) => {
    const next = done.includes(id) ? done.filter((d) => d !== id) : [...done, id];
    setDone(next);
    try { localStorage.setItem(storeKey, JSON.stringify(next)); } catch { /* private mode */ }
  };
  const ph = (n: number) => (isPrivate ? "••••" : money(n));

  const prevYear = resetYear - 1;
  const next = contributionLimits(resetYear);
  const prev = contributionLimits(prevYear);
  const salary = refund?.salaryAnnual ?? 0;
  const pct = refund?.k401Pct ?? 0;
  const items: Item[] = [];

  // 401(k): what the current % puts in next year vs the new limit.
  if (salary > 0) {
    const planned = Math.min(salary * (pct / 100), next.k401);
    const room = next.k401 - planned;
    const maxPct = Math.ceil((next.k401 / salary) * 1000) / 10;
    items.push({
      id: "401k",
      title: room > 1 ? `401(k): ${ph(room)} of room in ${resetYear}` : `401(k): on track to max ${resetYear}`,
      detail: room > 1
        ? `The limit goes to ${ph(next.k401)} (was ${ph(prev.k401)}). At ${pct}% you'd put in ${ph(planned)}; about ${maxPct}% of pay maxes it out. Every extra 1% is ${ph(salary / 100)} a year (${ph(salary / 100 / 24)} a paycheck before tax). Age 50+ can add ${ph(next.k401CatchUp)} more.`
        : `${pct}% of ${ph(salary)} reaches the new ${ph(next.k401)} limit. Make sure payroll doesn't stop your match early if you hit it before December.`,
      href: "/planning?tab=overview", cta: "401(k) planner",
    });
  }

  // IRA for the year that's ending — contributions count until the April filing deadline.
  const iraIn = contributions.filter((c) => /ira/i.test(c.accountType)).reduce((s, c) => s + c.contributed, 0);
  const iraRoom = Math.max(0, prev.ira - iraIn);
  items.push({
    id: "ira-prev",
    title: iraRoom > 0 ? `${prevYear} IRA: ${ph(iraRoom)} still allowed` : `${prevYear} IRA: maxed`,
    detail: iraRoom > 0
      ? `You can still put up to ${ph(iraRoom)} in for ${prevYear} until April 15, ${resetYear}. Tell the broker it's a ${prevYear} contribution. The ${resetYear} limit is ${ph(next.ira)}.`
      : `Nice. ${resetYear}'s limit is ${ph(next.ira)}; spreading it over the year (about ${ph(next.ira / 12)} a month) is easiest.`,
  });

  // Roth eligibility at next year's income.
  if (salary > 0 && (filing === "single" || filing === "married_filing_jointly" || filing === "head_of_household")) {
    const band = filing === "married_filing_jointly" ? next.rothPhaseOut.married_filing_jointly : next.rothPhaseOut.single;
    const magi = salary - salary * (pct / 100);
    items.push({
      id: "roth",
      title: magi < band[0] ? "Roth IRA: you qualify" : magi < band[1] ? "Roth IRA: partly allowed" : "Roth IRA: over the income limit",
      detail: `For ${resetYear} the direct Roth limit phases out between ${ph(band[0])} and ${ph(band[1])} of income. Yours looks like about ${ph(magi)} after pre-tax 401(k).${magi >= band[1] ? " A backdoor Roth (non-deductible IRA, then convert) is the usual route." : ""}`,
    });
  }

  // Withholding: a big refund is an interest-free loan to the IRS.
  const stub = refund?.saved && Number(refund.saved.payDate.slice(0, 4)) === prevYear ? refund.saved : null;
  if (stub && refund) {
    const f = forecastRefund({ filing, stub, salaryAnnual: refund.salaryAnnual, k401Pct: refund.k401Pct, bonus: refund.bonus, investments });
    if (Math.abs(f.refund) > 500) {
      items.push({
        id: "w4",
        title: f.refund > 0 ? `W-4: you're over-withholding about ${ph(f.refund)}` : `W-4: you're under-withholding about ${ph(-f.refund)}`,
        detail: f.refund > 0
          ? `That's about ${ph(f.refund / 24)} a paycheck you could keep (or invest) during ${resetYear}. Lower it with a new W-4 through payroll — Step 4(b) deductions or Step 3 credits.`
          : `Add about ${ph(-f.refund / 24)} a paycheck in Step 4(c) of a new W-4 so ${resetYear} doesn't end with a bill.`,
      });
    }
  }

  items.push(
    { id: "stub", title: `Enter your first ${resetYear} paystub`, detail: `The refund forecast starts fresh each year. Once January's first check lands, add its numbers in the ${resetYear} Tax Center.` },
    { id: "budget", title: `Look over your ${resetYear} budget`, detail: "Raises, rent changes and new subscriptions: update the plan so the months ahead compare against the right numbers.", href: "/planning?tab=cashflow", cta: "Cash Flow" },
    { id: "packet", title: `Gather ${prevYear} tax forms`, detail: "W-2 and bank 1099s arrive by Jan 31, brokerage 1099s mid-February. The packet lists which ones to expect.", onClick: onOpenPacket, cta: "Open tax packet" },
  );

  const count = items.filter((i) => done.includes(i.id)).length;

  return (
    <div className="tax-card" style={{ background: "var(--card-bg)", border: "1px solid var(--card-border)", borderRadius: "var(--radius-lg)", padding: "16px 18px", marginBottom: "12px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "10px", flexWrap: "wrap", marginBottom: "8px" }}>
        <span style={{ fontFamily: "var(--font-display)", fontSize: "var(--text-base)", fontWeight: 700, color: "var(--text-primary)" }}>{`${resetYear} reset`}</span>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--text-tertiary)" }}>{`${count} of ${items.length} done`}</span>
      </div>
      {items.map((it) => {
        const checked = done.includes(it.id);
        return (
          <div key={it.id} style={{ display: "flex", gap: "10px", alignItems: "flex-start", padding: "9px 0", borderTop: "1px solid var(--border-subtle)" }}>
            <button type="button" onClick={() => toggle(it.id)} aria-pressed={checked} aria-label={checked ? `Mark "${it.title}" not done` : `Mark "${it.title}" done`}
              style={{ flex: "0 0 auto", width: "44px", height: "44px", margin: "-10px -6px -10px -10px", display: "grid", placeItems: "center", background: "none", border: "none", cursor: "pointer" }}>
              <span style={{ width: "20px", height: "20px", borderRadius: "var(--radius-sm)", border: `1.5px solid ${checked ? "var(--green)" : "var(--border)"}`, background: checked ? "var(--green)" : "transparent", color: "var(--bg-surface)", display: "grid", placeItems: "center", fontSize: "var(--text-xs)", fontWeight: 800 }}>{checked ? "✓" : ""}</span>
            </button>
            <div style={{ minWidth: 0, flex: 1, opacity: checked ? 0.55 : 1 }}>
              <div style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--text-primary)", fontFamily: "var(--font-body)", textDecoration: checked ? "line-through" : "none" }}>{it.title}</div>
              <div style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)", lineHeight: 1.5, marginTop: "2px" }}>{it.detail}</div>
              {it.cta && (it.href
                ? <Link href={it.href} style={{ display: "inline-flex", alignItems: "center", minHeight: "32px", fontSize: "var(--text-xs)", fontWeight: 600, color: "var(--brand-blue)", fontFamily: "var(--font-body)" }}>{it.cta}</Link>
                : <button type="button" onClick={it.onClick} style={{ minHeight: "32px", padding: 0, background: "none", border: "none", fontSize: "var(--text-xs)", fontWeight: 600, color: "var(--brand-blue)", fontFamily: "var(--font-body)", cursor: "pointer" }}>{it.cta}</button>)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

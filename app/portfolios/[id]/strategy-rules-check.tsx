"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { FundamentalRuleSet, RuleStatus } from "@/lib/fundamentals/rules";
import type { StockCheck } from "@/app/api/fundamentals/check/route";

// How each holding stands against the portfolio strategy's fundamental rules (from the
// companies' SEC filings): a verdict per stock, and the rules it misses, one tap from details.

const STATUS: Record<RuleStatus, { icon: string; color: string }> = {
  pass: { icon: "✓", color: "var(--green)" },
  near: { icon: "≈", color: "var(--amber)" },
  fail: { icon: "✕", color: "var(--red)" },
  na: { icon: "–", color: "var(--text-tertiary)" },
};

type Watch = Record<string, { quarters: { q: string; verdict: string; misses: string[] }[]; flagged: boolean }>;

// Long-term (lower tax rate) once held more than a year.
function taxLine(d: { first: string; last: string } | undefined): string | null {
  if (!d) return null;
  const lt = (iso: string) => { const x = new Date(`${iso}T12:00:00`); x.setFullYear(x.getFullYear() + 1); x.setDate(x.getDate() + 1); return x; };
  const fmt = (x: Date) => x.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const now = new Date();
  const first = lt(d.first), last = lt(d.last);
  if (last <= now) return "All shares held over a year: a sale is taxed at the lower long-term rate.";
  if (first > now) return `Held under a year: selling now is taxed like income. Long-term from ${fmt(first)}${d.first !== d.last ? ` (newest shares ${fmt(last)})` : ""}.`;
  return `Oldest shares are long-term; the newest turn long-term on ${fmt(last)}.`;
}

export default function StrategyRulesCheck({ strategyName, rules, stocks, watch = {}, heldDates = {} }: {
  strategyName: string;
  rules: FundamentalRuleSet;
  stocks: { ticker: string; price: number | null }[];
  watch?: Watch;
  heldDates?: Record<string, { first: string; last: string }>;
}) {
  const [results, setResults] = useState<StockCheck[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const key = JSON.stringify([rules, stocks.map((s) => s.ticker)]);

  useEffect(() => {
    let live = true;
    fetch("/api/fundamentals/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rules, stocks }) })
      .then(async (r) => {
        const body = (await r.json()) as { results?: StockCheck[]; error?: string };
        if (!live) return;
        if (!r.ok || !body.results) setError(body.error ?? "Couldn't check the holdings.");
        else setResults(body.results);
      })
      .catch(() => { if (live) setError("Couldn't check the holdings."); });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-check only when the rules or tickers change
  }, [key]);

  if (stocks.length === 0) return null;
  const checked = (results ?? []).filter((r) => r.evaluation && r.evaluation.applicable > 0);
  const failing = checked.filter((r) => r.evaluation!.verdict === "fails");
  const order = { fails: 0, close: 1, passes: 2, unknown: 3 } as const;
  const sorted = [...(results ?? [])].sort((a, b) => (a.evaluation ? order[a.evaluation.verdict] : 4) - (b.evaluation ? order[b.evaluation.verdict] : 4));

  const flagged = Object.entries(watch).filter(([, w]) => w.flagged);
  const history = (t: string) => (watch[t]?.quarters ?? []).slice(-4);

  return (
    <div style={{ background: "var(--card-bg)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", padding: "14px 16px", marginBottom: "12px" }}>
      {flagged.length > 0 && (
        <div style={{ marginBottom: "10px", padding: "10px 12px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-subtle)", borderLeft: "3px solid var(--amber)", background: "var(--bg-elevated)" }}>
          <div style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--text-primary)", fontFamily: "var(--font-body)" }}>{`Review: ${flagged.length} holding${flagged.length === 1 ? "" : "s"} failed the rules two quarters in a row`}</div>
          {flagged.map(([t, w]) => {
            const last = w.quarters.at(-1);
            const tax = taxLine(heldDates[t]);
            return (
              <div key={t} style={{ padding: "6px 0", borderTop: "1px solid var(--border-subtle)", marginTop: "6px" }}>
                <div style={{ fontSize: "var(--text-xs)", color: "var(--text-primary)", fontFamily: "var(--font-body)" }}>
                  <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>{t}</span>
                  {last?.misses.length ? ` misses ${last.misses.join(", ").toLowerCase()}` : ""}
                </div>
                {tax && <div style={{ fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", lineHeight: 1.45 }}>{tax}</div>}
              </div>
            );
          })}
          <div style={{ fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginTop: "6px", lineHeight: 1.45 }}>
            One bad quarter can be noise; two in a row is a pattern. Replace it, or keep it if you know why the numbers dipped.
          </div>
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "8px", flexWrap: "wrap" }}>
        <span style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--text-primary)", fontFamily: "var(--font-body)" }}>{`Holdings vs ${strategyName}'s rules`}</span>
        <Link href="/strategies" style={{ fontSize: "var(--text-xs)", color: "var(--brand-blue)", fontFamily: "var(--font-body)" }}>Edit rules</Link>
      </div>
      <div style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", margin: "2px 0 8px" }}>
        {results == null && !error ? "Reading each company's filings…"
          : error ? error
          : checked.length === 0 ? "None of these holdings have SEC financial statements to check (ETFs and funds don't)."
          : failing.length === 0 ? `All ${checked.length} checked holdings meet or come close to the rules.`
          : `${failing.length} of ${checked.length} checked holdings miss at least one rule. Worth a look before adding more.`}
      </div>
      <div style={{ fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginBottom: "4px" }}>
        Checked every night. A holding is flagged (with a notification) after failing two quarters in a row; each January you get a rebalance reminder.
      </div>
      {sorted.map((r) => {
        const ev = r.evaluation;
        const verdictColor = !ev ? "var(--text-tertiary)" : ev.verdict === "passes" ? "var(--green)" : ev.verdict === "close" ? "var(--amber)" : ev.verdict === "fails" ? "var(--red)" : "var(--text-tertiary)";
        const misses = ev ? ev.results.filter((x) => x.status === "fail").map((x) => x.label) : [];
        const expanded = open === r.ticker;
        return (
          <div key={r.ticker} style={{ borderTop: "1px solid var(--border-subtle)" }}>
            <button type="button" onClick={() => setOpen(expanded ? null : r.ticker)} disabled={!ev} aria-expanded={expanded}
              style={{ width: "100%", display: "grid", gridTemplateColumns: "64px minmax(0, 1fr) auto", gap: "8px", alignItems: "center", padding: "8px 0", minHeight: "44px", background: "none", border: "none", cursor: ev ? "pointer" : "default", textAlign: "left" }}>
              <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--text-primary)" }}>{r.ticker}</span>
              <span style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {!ev ? r.error ?? "—" : misses.length > 0 ? `Misses: ${misses.join(", ")}` : ev.near > 0 ? "Close on some rules" : ev.applicable === 0 ? "Not enough data" : "Meets every rule"}
              </span>
              <span style={{ display: "flex", alignItems: "center", gap: "6px", whiteSpace: "nowrap" }}>
                {history(r.ticker).length > 1 && (
                  <span aria-label="Last quarters" title={history(r.ticker).map((h) => `${h.q}: ${h.verdict}`).join(", ")} style={{ display: "inline-flex", gap: "2px" }}>
                    {history(r.ticker).map((h) => (
                      <span key={h.q} style={{ width: "6px", height: "6px", borderRadius: "50%", background: h.verdict === "fails" ? "var(--red)" : h.verdict === "close" ? "var(--amber)" : h.verdict === "passes" ? "var(--green)" : "var(--border)" }} />
                    ))}
                  </span>
                )}
                <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", fontWeight: 700, color: verdictColor }}>
                  {ev && ev.applicable > 0 ? `${ev.passed}/${ev.applicable}` : "—"}
                </span>
              </span>
            </button>
            {expanded && ev && (
              <div style={{ padding: "0 0 8px 8px" }}>
                {ev.results.map((x) => (
                  <div key={x.key} style={{ display: "grid", gridTemplateColumns: "18px minmax(0, 1fr) auto", gap: "8px", alignItems: "baseline", padding: "3px 0" }}>
                    <span style={{ color: STATUS[x.status].color, fontWeight: 800, fontFamily: "var(--font-mono)", textAlign: "center" }}>{STATUS[x.status].icon}</span>
                    <span style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)" }}>
                      {`${x.label} · ${x.target}`}
                      {x.note && <span style={{ display: "block", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)" }}>{x.note}</span>}
                    </span>
                    <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: STATUS[x.status].color, whiteSpace: "nowrap" }}>{x.actual}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

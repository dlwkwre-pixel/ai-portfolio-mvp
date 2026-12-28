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

export default function StrategyRulesCheck({ strategyName, rules, stocks }: {
  strategyName: string;
  rules: FundamentalRuleSet;
  stocks: { ticker: string; price: number | null }[];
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

  return (
    <div style={{ background: "var(--card-bg)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", padding: "14px 16px", marginBottom: "12px" }}>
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
              <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", fontWeight: 700, color: verdictColor, whiteSpace: "nowrap" }}>
                {ev && ev.applicable > 0 ? `${ev.passed}/${ev.applicable}` : "—"}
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

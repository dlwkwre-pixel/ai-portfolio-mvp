"use client";

import { useState } from "react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { Button } from "@/app/components/ui-primitives";
import type { BacktestResult } from "@/lib/fundamentals/backtest";

// "How would these rules have done?" A point-in-time backtest since 2018 (each quarter, only
// filings public by that day), against SPY and against owning every stock in the list equally.

const pct = (n: number) => `${n < 0 ? "−" : "+"}${Math.abs(n * 100).toFixed(1)}%`;
const LINES = [
  { key: "rules", label: "Stocks passing every rule", color: "var(--brand-blue)", dash: undefined, width: 2.5 },
  { key: "rulesPlusClose", label: "Passing + close", color: "var(--brand-blue)", dash: "5 4", width: 1.5 },
  { key: "spy", label: "S&P 500 (SPY)", color: "var(--text-secondary)", dash: undefined, width: 1.5 },
  { key: "universe", label: "Every stock in the list, equally", color: "var(--text-tertiary)", dash: "2 3", width: 1.5 },
] as const;

export default function FundamentalBacktest({ setId, label }: { setId: string; label?: string }) {
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [data, setData] = useState<BacktestResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showQuarters, setShowQuarters] = useState(false);

  const run = () => {
    setState("loading"); setError(null);
    fetch(`/api/fundamentals/backtest?set=${encodeURIComponent(setId)}`)
      .then(async (r) => {
        const body = (await r.json()) as BacktestResult & { error?: string };
        if (!r.ok || body.error) { setError(body.error ?? "The backtest failed."); setState("error"); return; }
        setData(body); setState("done");
      })
      .catch(() => { setError("The backtest failed."); setState("error"); });
  };

  if (state !== "done" || !data) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
        <Button size="sm" variant="ghost" onClick={run} disabled={state === "loading"}>
          {state === "loading" ? "Running the backtest…" : `How would ${label ?? "these rules"} have done since 2018?`}
        </Button>
        {error && <span style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>{error}</span>}
      </div>
    );
  }

  const s = data.stats;
  const beat = s.rules.cagr - s.spy.cagr;
  return (
    <div style={{ padding: "12px 14px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-subtle)", background: "var(--bg-elevated)" }}>
      <div style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--text-primary)", fontFamily: "var(--font-body)" }}>
        {`Since ${new Date(data.start).getFullYear()}: ${pct(s.rules.cagr)}/yr vs SPY ${pct(s.spy.cagr)}/yr`}
      </div>
      <div style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", margin: "2px 0 8px" }}>
        {`${beat >= 0 ? "Ahead of" : "Behind"} the S&P 500 by ${Math.abs(beat * 100).toFixed(1)} points a year. Held ${data.avgHeld.toFixed(1)} stocks on average${data.quartersInCash ? `; in ${data.quartersInCash} of ${data.quarters.length} quarters nothing passed, so the money sat in the S&P 500` : ""}.`}
      </div>
      <div style={{ height: "190px" }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data.points.map((p) => ({ ...p, date: p.date.slice(0, 7) }))} margin={{ top: 4, right: 6, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
            <XAxis dataKey="date" tickFormatter={(d: string) => d.slice(0, 4)} minTickGap={28} tick={{ fontFamily: "var(--font-mono)", fontSize: 9, fill: "var(--text-tertiary)" }} axisLine={false} tickLine={false} />
            <YAxis tickFormatter={(v: number) => `$${Math.round(v * 100)}`} width={40} tick={{ fontFamily: "var(--font-mono)", fontSize: 9, fill: "var(--text-tertiary)" }} axisLine={false} tickLine={false} />
            <Tooltip formatter={(v, name) => [`$${(Number(v) * 100).toFixed(0)}`, LINES.find((l) => l.key === name)?.label ?? String(name)]}
              contentStyle={{ background: "var(--card-bg)", border: "1px solid var(--border)", borderRadius: "8px", fontFamily: "var(--font-mono)", fontSize: "12px" }} />
            {LINES.map((l) => <Line key={l.key} type="monotone" dataKey={l.key} stroke={l.color} strokeWidth={l.width} strokeDasharray={l.dash} dot={false} isAnimationActive={false} />)}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <table style={{ width: "100%", borderCollapse: "collapse", marginTop: "6px" }}>
        <thead>
          <tr>{["", "Per year", "Total", "Worst drop"].map((h) => <th key={h} style={{ textAlign: h ? "right" : "left", padding: "4px 4px", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontWeight: 600, fontFamily: "var(--font-body)" }}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {LINES.map((l) => {
            const st = s[l.key];
            return (
              <tr key={l.key} style={{ borderTop: "1px solid var(--border-subtle)" }}>
                <td style={{ padding: "5px 4px", fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)" }}>
                  <span aria-hidden style={{ display: "inline-block", width: "12px", borderTop: `2px ${l.dash ? "dashed" : "solid"} ${l.color}`, marginRight: "6px", verticalAlign: "middle" }} />{`$100 in ${l.label.toLowerCase()}`}
                </td>
                <td style={{ textAlign: "right", padding: "5px 4px", fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: st.cagr >= 0 ? "var(--green)" : "var(--red)" }}>{pct(st.cagr)}</td>
                <td style={{ textAlign: "right", padding: "5px 4px", fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--text-primary)" }}>{`$${Math.round((1 + st.totalReturn) * 100)}`}</td>
                <td style={{ textAlign: "right", padding: "5px 4px", fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--red)" }}>{pct(st.maxDrawdown)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div style={{ marginTop: "6px" }}>
        <Button size="sm" variant="ghost" onClick={() => setShowQuarters((v) => !v)}>{showQuarters ? "Hide what it held" : "What it held each quarter"}</Button>
      </div>
      {showQuarters && (
        <div style={{ marginTop: "6px", maxHeight: "220px", overflowY: "auto" }}>
          {[...data.quarters].reverse().map((q) => (
            <div key={q.date} style={{ display: "grid", gridTemplateColumns: "64px minmax(0, 1fr)", gap: "8px", padding: "4px 0", borderTop: "1px solid var(--border-subtle)", fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)" }}>
              <span style={{ color: "var(--text-tertiary)" }}>{q.date.slice(0, 7)}</span>
              <span style={{ color: q.held.length ? "var(--text-primary)" : "var(--text-tertiary)" }}>{q.held.length ? q.held.join(", ") : "S&P 500 (nothing passed)"}</span>
            </div>
          ))}
        </div>
      )}
      <p style={{ margin: "8px 0 0", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", lineHeight: 1.5 }}>
        {`Each quarter uses only filings public by that day, buys passing stocks in equal amounts, and pays 0.1% on what changes. Returns are price-only for every line (no dividends), so they compare like for like; quarters with nothing passing hold the S&P 500. Tested on ${data.covered} stocks (today's S&P 500 and Nasdaq-100): companies that failed or shrank since 2018 aren't in the list (survivorship bias), and restated numbers appear restated. Past results don't promise future ones.`}
      </p>
    </div>
  );
}

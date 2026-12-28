"use client";

import { useEffect, useMemo, useState } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, CartesianGrid } from "recharts";
import type { CompanyFundamentals, StatementPeriod } from "@/lib/fundamentals/sec";
import { computeMetrics } from "@/lib/fundamentals/metrics";
import { evaluateRules, presetRuleSet, PRESETS, type FundamentalRuleSet, type RuleStatus } from "@/lib/fundamentals/rules";
import { listStrategyRuleSets } from "@/app/strategies/actions";
import { Button } from "@/app/components/ui-primitives";

// A company's income statement, balance sheet and cash flow straight from its SEC filings,
// with the ratios growth investors screen on (P/E, PEG, growth, debt/equity, FCF, margins).

type Tab = "income" | "balance" | "cash";
type Row = { label: string; key: keyof StatementPeriod | "netMargin" | "opMargin" | "grossMargin" | "de"; kind?: "money" | "eps" | "pct" | "ratio"; strong?: boolean };

const ROWS: Record<Tab, Row[]> = {
  income: [
    { label: "Revenue", key: "revenue", strong: true },
    { label: "Gross profit", key: "grossProfit" },
    { label: "Gross margin", key: "grossMargin", kind: "pct" },
    { label: "Operating income", key: "operatingIncome" },
    { label: "Operating margin", key: "opMargin", kind: "pct" },
    { label: "Net income", key: "netIncome", strong: true },
    { label: "Net margin", key: "netMargin", kind: "pct" },
    { label: "EPS (diluted)", key: "epsDiluted", kind: "eps", strong: true },
  ],
  balance: [
    { label: "Cash", key: "cash" },
    { label: "Total assets", key: "totalAssets", strong: true },
    { label: "Total liabilities", key: "totalLiabilities" },
    { label: "Debt (borrowings)", key: "totalDebt" },
    { label: "Shareholders' equity", key: "equity", strong: true },
    { label: "Debt / equity", key: "de", kind: "ratio" },
  ],
  cash: [
    { label: "Cash from operations", key: "cfo", strong: true },
    { label: "Capital spending", key: "capex" },
    { label: "Free cash flow", key: "fcf", strong: true },
  ],
};

const money = (n: number | null): string => {
  if (n == null || !Number.isFinite(n)) return "—";
  const a = Math.abs(n), sign = n < 0 ? "−" : "";
  if (a >= 1e12) return `${sign}$${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(a >= 1e11 ? 0 : 1)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(0)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(0)}K`;
  return `${sign}$${a.toFixed(0)}`;
};
const pct = (n: number | null, digits = 1) => (n == null || !Number.isFinite(n) ? "—" : `${n < 0 ? "−" : ""}${Math.abs(n * 100).toFixed(digits)}%`);

function cell(p: StatementPeriod, r: Row): { text: string; value: number | null } {
  const ratio = (a: number | null, b: number | null) => (a != null && b != null && b > 0 && Math.abs(a / b) <= 5 ? a / b : null);
  let v: number | null;
  switch (r.key) {
    case "netMargin": v = ratio(p.netIncome, p.revenue); break;
    case "opMargin": v = ratio(p.operatingIncome, p.revenue); break;
    case "grossMargin": v = ratio(p.grossProfit, p.revenue); break;
    case "de": v = p.totalDebt != null && p.equity != null && p.equity > 0 ? p.totalDebt / p.equity : null; break;
    default: { const raw = p[r.key]; v = typeof raw === "number" ? raw : null; }
  }
  const text = r.kind === "pct" ? pct(v) : r.kind === "ratio" ? (v == null ? "—" : v.toFixed(2)) : r.kind === "eps" ? (v == null ? "—" : `${v < 0 ? "−" : ""}$${Math.abs(v).toFixed(2)}`) : money(v);
  return { text, value: v };
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint: string; tone?: "up" | "down" | "warn" }) {
  const color = tone === "up" ? "var(--green)" : tone === "down" ? "var(--red)" : tone === "warn" ? "var(--amber)" : "var(--text-primary)";
  return (
    <div style={{ padding: "8px 10px", borderRadius: "var(--radius-md)", background: "var(--bg-elevated)", border: "1px solid var(--border-subtle)", minWidth: 0 }}>
      <div style={{ fontSize: "var(--text-2xs)", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>{label}</div>
      <div style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-base)", fontWeight: 700, color, marginTop: "2px" }}>{value}</div>
      <div style={{ fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginTop: "1px", lineHeight: 1.35 }}>{hint}</div>
    </div>
  );
}

const STATUS: Record<RuleStatus, { icon: string; color: string; word: string }> = {
  pass: { icon: "✓", color: "var(--green)", word: "Pass" },
  near: { icon: "≈", color: "var(--amber)", word: "Close" },
  fail: { icon: "✕", color: "var(--red)", word: "Fail" },
  na: { icon: "–", color: "var(--text-tertiary)", word: "n/a" },
};

export default function FinancialStatements({ ticker, price }: { ticker: string; price: number | null }) {
  // Rule sets to check against: the user's strategies that have fundamental rules, plus the presets.
  const [strategySets, setStrategySets] = useState<{ id: string; name: string; rules: FundamentalRuleSet }[]>([]);
  const [setChoice, setSetChoice] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    listStrategyRuleSets().then((s) => { if (live) setStrategySets(s); }).catch(() => {});
    return () => { live = false; };
  }, []);
  const [data, setData] = useState<CompanyFundamentals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [view, setView] = useState<"annual" | "quarterly">("annual");
  const [tab, setTab] = useState<Tab>("income");

  useEffect(() => {
    let live = true;
    fetch(`/api/fundamentals/${encodeURIComponent(ticker)}`)
      .then(async (r) => {
        const body = (await r.json()) as CompanyFundamentals & { error?: string };
        if (!live) return;
        if (!r.ok || body.error) { setData(null); setError(body.error ?? "Couldn't load the filings."); }
        else { setData(body); setError(null); }
        setLoadedFor(ticker);
      })
      .catch(() => { if (live) { setError("Couldn't load the filings."); setLoadedFor(ticker); } });
    return () => { live = false; };
  }, [ticker]);

  const m = useMemo(() => (data ? computeMetrics(data, price) : null), [data, price]);
  const choices = [
    ...strategySets.map((s) => ({ id: `s:${s.id}`, name: s.name, rules: s.rules })),
    ...(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((id) => ({ id: `p:${id}`, name: `${PRESETS[id].name} (preset)`, rules: presetRuleSet(id) })),
  ];
  const chosen = choices.find((c) => c.id === setChoice) ?? choices[0];
  const check = m && chosen ? evaluateRules(m, chosen.rules) : null;
  const loading = loadedFor !== ticker;
  const periods = data ? (view === "annual" ? data.annual : data.quarterly.slice(-8)) : [];

  const chart = periods.map((p) => tab === "income"
    ? { label: p.label, a: p.revenue, b: p.netIncome }
    : tab === "cash" ? { label: p.label, a: p.cfo, b: p.fcf }
    : { label: p.label, a: p.equity, b: p.totalDebt });
  const legend = tab === "income" ? ["Revenue", "Net income"] : tab === "cash" ? ["Cash from operations", "Free cash flow"] : ["Equity", "Debt"];

  return (
    <div style={{ margin: "6px 18px 12px", padding: "14px 16px", borderRadius: "var(--radius-lg)", background: "var(--card-bg)", border: "1px solid var(--border-subtle)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "8px", flexWrap: "wrap", marginBottom: "10px" }}>
        <span style={{ fontSize: "var(--text-2xs)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.12em", color: "var(--text-muted)", fontFamily: "var(--font-body)" }}>Financial statements</span>
        {data && (
          <a href={`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${data.cik}&type=10-&dateb=&owner=include&count=40`} target="_blank" rel="noopener noreferrer"
            style={{ fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
            {`From SEC filings${data.latestFiled ? ` · latest ${new Date(`${data.latestFiled}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}`}
          </a>
        )}
      </div>

      {loading && <div style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", padding: "8px 0" }}>Reading the filings…</div>}
      {!loading && error && <div style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", padding: "4px 0" }}>{error}</div>}

      {!loading && data && m && (
        <>
          {/* the ratios */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(132px, 1fr))", gap: "6px", marginBottom: "12px" }}>
            <Stat label="P/E" value={m.pe != null ? m.pe.toFixed(1) : "—"} hint={m.ttm.eps != null && m.ttm.eps <= 0 ? "No profit over the last year" : `Price ÷ ${m.ttm.eps != null ? `$${m.ttm.eps.toFixed(2)}` : "—"} EPS (TTM)`} />
            <Stat label="PEG" value={m.peg != null ? m.peg.toFixed(2) : "—"} tone={m.peg == null ? undefined : m.peg < 1 ? "up" : m.peg > 2 ? "warn" : undefined}
              hint={m.growthForPeg ? `P/E ÷ ${pct(m.growthForPeg.value, 0)} EPS growth (${m.growthForPeg.basis === "3y" ? "3-yr" : "1-yr"})` : "Needs positive earnings growth"} />
            <Stat label="EPS growth" value={pct(m.epsGrowth3y)} tone={m.epsGrowth3y == null ? undefined : m.epsGrowth3y >= 0 ? "up" : "down"} hint={`Per year, 3 yrs · last 12 mo ${pct(m.epsGrowthYoy, 0)}`} />
            <Stat label="Revenue growth" value={pct(m.revenueGrowth3y)} tone={m.revenueGrowth3y == null ? undefined : m.revenueGrowth3y >= 0 ? "up" : "down"} hint={`Per year, 3 yrs · last 12 mo ${pct(m.revenueGrowthYoy, 0)}`} />
            <Stat label="Debt / equity" value={m.financial ? "n/a" : m.equityNegative ? "neg. equity" : m.debtToEquity != null ? m.debtToEquity.toFixed(2) : "—"}
              tone={m.financial || m.debtToEquity == null ? (m.equityNegative ? "warn" : undefined) : m.debtToEquity <= 0.33 ? "up" : m.debtToEquity > 1 ? "warn" : undefined}
              hint={m.financial ? "Not meaningful for banks and insurers" : "Borrowings ÷ shareholders' equity"} />
            <Stat label="Free cash flow" value={money(m.ttm.fcf)} tone={m.fcfPositive == null ? undefined : m.fcfPositive ? "up" : "down"}
              hint={m.fcfGrowing == null ? "Last 12 months" : m.fcfGrowing ? "Last 12 months · growing" : "Last 12 months · not growing"} />
            <Stat label="F-Score" value={m.quality?.piotroski ? `${m.quality.piotroski.score} / ${m.quality.piotroski.of}` : "—"}
              tone={m.quality?.piotroski ? (m.quality.piotroski.score / m.quality.piotroski.of >= 7 / 9 ? "up" : m.quality.piotroski.score / m.quality.piotroski.of <= 3 / 9 ? "down" : undefined) : undefined}
              hint="Piotroski: 9 tests of getting stronger" />
            <Stat label="Altman Z" value={m.financial ? "n/a" : m.quality?.altmanZ != null ? m.quality.altmanZ.toFixed(2) : "—"}
              tone={m.quality?.altmanZ == null ? undefined : m.quality.altmanZ >= 3 ? "up" : m.quality.altmanZ < 1.8 ? "down" : "warn"}
              hint={m.financial ? "Not built for banks and insurers" : "Bankruptcy risk: 3+ safe, under 1.8 distress"} />
            <Stat label="ROIC" value={m.quality?.roicAvg != null ? pct(m.quality.roicAvg) : "—"} tone={m.quality?.roicAvg == null ? undefined : m.quality.roicAvg >= 0.15 ? "up" : m.quality.roicAvg < 0.05 ? "down" : undefined}
              hint={m.quality?.roicAvg != null ? `Return on capital, ${m.quality.roicYears}-yr average` : "Return on invested capital"} />
            <Stat label="Net margin" value={pct(m.netMargin)} tone={m.netMarginTrend == null ? undefined : m.netMarginTrend.change >= 0 ? "up" : "down"}
              hint={m.netMarginTrend ? `${m.netMarginTrend.change >= 0 ? "Up" : "Down"} ${pct(Math.abs(m.netMarginTrend.change))} over 2 yrs` : "Last 12 months"} />
          </div>

          {/* rule check */}
          {check && (
            <div style={{ marginBottom: "12px", padding: "10px 12px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-subtle)", background: "var(--bg-elevated)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "6px" }}>
                <span style={{ fontSize: "var(--text-sm)", fontWeight: 700, fontFamily: "var(--font-body)", color: check.verdict === "passes" ? "var(--green)" : check.verdict === "close" ? "var(--amber)" : check.verdict === "fails" ? "var(--text-primary)" : "var(--text-tertiary)" }}>
                  {check.applicable === 0 ? "Not enough data to check" : `Passes ${check.passed} of ${check.applicable}${check.near ? ` · ${check.near} close` : ""}`}
                </span>
                <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
                  Rules
                  <select value={chosen.id} onChange={(e) => setSetChoice(e.target.value)}
                    style={{ minHeight: "36px", maxWidth: "200px", padding: "0 8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border)", background: "var(--card-bg)", color: "var(--text-primary)", fontSize: "var(--text-xs)", fontFamily: "var(--font-body)" }}>
                    {choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
              </div>
              {check.results.map((r) => (
                <div key={r.key} style={{ display: "grid", gridTemplateColumns: "20px minmax(0, 1fr) auto", gap: "8px", alignItems: "baseline", padding: "5px 0", borderTop: "1px solid var(--border-subtle)" }}>
                  <span aria-label={STATUS[r.status].word} style={{ color: STATUS[r.status].color, fontWeight: 800, fontFamily: "var(--font-mono)", textAlign: "center" }}>{STATUS[r.status].icon}</span>
                  <span style={{ minWidth: 0 }}>
                    <span style={{ fontSize: "var(--text-xs)", color: "var(--text-primary)", fontFamily: "var(--font-body)", fontWeight: 600 }}>{r.label}</span>
                    <span style={{ fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>{` · ${r.target}`}</span>
                    {r.note && <span style={{ display: "block", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", lineHeight: 1.4 }}>{r.note}</span>}
                  </span>
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: STATUS[r.status].color, whiteSpace: "nowrap" }}>{r.actual}</span>
                </div>
              ))}
              {strategySets.length === 0 && (
                <div style={{ fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginTop: "6px" }}>
                  Add fundamental rules to a strategy (Strategies → your strategy) to check stocks against your own limits.
                </div>
              )}
            </div>
          )}

          {/* view controls */}
          <div style={{ display: "flex", justifyContent: "space-between", gap: "8px", flexWrap: "wrap", marginBottom: "8px" }}>
            <div role="group" aria-label="Statement" style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
              {([["income", "Income"], ["balance", "Balance sheet"], ["cash", "Cash flow"]] as const).map(([k, l]) => (
                <Button key={k} size="sm" variant={tab === k ? "primary" : "ghost"} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</Button>
              ))}
            </div>
            <div role="group" aria-label="Period" style={{ display: "flex", gap: "4px" }}>
              {([["annual", "Annual"], ["quarterly", "Quarterly"]] as const).map(([k, l]) => (
                <Button key={k} size="sm" variant={view === k ? "primary" : "ghost"} aria-pressed={view === k} onClick={() => setView(k)}>{l}</Button>
              ))}
            </div>
          </div>

          {/* chart */}
          {periods.length > 1 && (
            <div style={{ height: "150px", marginBottom: "6px" }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chart} margin={{ top: 4, right: 4, left: 0, bottom: 0 }} barGap={2}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontFamily: "var(--font-mono)", fontSize: 9, fill: "var(--text-tertiary)" }} axisLine={false} tickLine={false} interval={0} />
                  <YAxis tickFormatter={(v: number) => money(v).replace("$", "")} width={44} tick={{ fontFamily: "var(--font-mono)", fontSize: 9, fill: "var(--text-tertiary)" }} axisLine={false} tickLine={false} />
                  <Tooltip formatter={(v, name) => [money(Number(v)), name === "a" ? legend[0] : legend[1]]}
                    contentStyle={{ background: "var(--card-bg)", border: "1px solid var(--border)", borderRadius: "8px", fontFamily: "var(--font-mono)", fontSize: "12px" }} />
                  <Bar dataKey="a" fill="var(--brand-blue)" fillOpacity={0.35} radius={[3, 3, 0, 0]} />
                  <Bar dataKey="b" radius={[3, 3, 0, 0]}>
                    {chart.map((d, i) => <Cell key={i} fill={tab === "balance" ? "var(--amber)" : (d.b ?? 0) < 0 ? "var(--red)" : "var(--green)"} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          <div style={{ display: "flex", gap: "14px", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginBottom: "8px" }}>
            <span><span aria-hidden style={{ display: "inline-block", width: "8px", height: "8px", borderRadius: "2px", background: "var(--brand-blue)", opacity: 0.5, marginRight: "5px" }} />{legend[0]}</span>
            <span><span aria-hidden style={{ display: "inline-block", width: "8px", height: "8px", borderRadius: "2px", background: tab === "balance" ? "var(--amber)" : "var(--green)", marginRight: "5px" }} />{legend[1]}</span>
          </div>

          {/* table: first column sticks while the periods scroll sideways */}
          <div style={{ overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
            <table style={{ borderCollapse: "collapse", width: "100%", minWidth: `${130 + periods.length * 78}px` }}>
              <thead>
                <tr>
                  <th style={{ position: "sticky", left: 0, background: "var(--card-bg)", textAlign: "left", padding: "5px 6px", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontWeight: 600, fontFamily: "var(--font-body)" }} />
                  {periods.map((p) => (
                    <th key={p.end} title={`Period ending ${p.end}${p.filed ? `, filed ${p.filed}` : ""}`} style={{ textAlign: "right", padding: "5px 6px", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontWeight: 600, fontFamily: "var(--font-mono)", whiteSpace: "nowrap" }}>{p.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ROWS[tab].map((r) => (
                  <tr key={r.label} style={{ borderTop: "1px solid var(--border-subtle)" }}>
                    <td style={{ position: "sticky", left: 0, background: "var(--card-bg)", padding: "6px", fontSize: "var(--text-xs)", color: r.strong ? "var(--text-primary)" : "var(--text-secondary)", fontWeight: r.strong ? 600 : 400, fontFamily: "var(--font-body)", whiteSpace: "nowrap" }}>{r.label}</td>
                    {periods.map((p) => {
                      const c = cell(p, r);
                      return (
                        <td key={p.end} style={{ textAlign: "right", padding: "6px", fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)", whiteSpace: "nowrap", fontWeight: r.strong ? 600 : 400,
                          color: c.value != null && c.value < 0 && r.kind !== "ratio" ? "var(--red)" : "var(--text-primary)" }}>
                          {c.text}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p style={{ margin: "8px 0 0", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", lineHeight: 1.5 }}>
            {`As filed with the SEC (restated where a later filing corrected them; split-adjusted). Quarters missing from a filing, like Q4, are worked out from the full year.${data.financial ? " For banks and insurers, debt and cash flow work differently, so read those with care." : ""}`}
          </p>
        </>
      )}
    </div>
  );
}

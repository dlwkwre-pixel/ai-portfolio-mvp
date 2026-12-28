"use client";

import { useEffect, useState } from "react";
import { Button } from "@/app/components/ui-primitives";
import { PRESETS } from "@/lib/fundamentals/rules";
import { listStrategyRuleSets } from "@/app/strategies/actions";
import type { ScreenHit, ScreenResponse } from "@/app/api/fundamentals/screen/route";
import FundamentalBacktest from "./fundamental-backtest";

// "Which stocks pass my rules?" Screens the covered stocks (S&P 500, Nasdaq-100, everything
// on BuyTune portfolios and watchlists) against a strategy's fundamental rules or a preset,
// using their SEC financials. Tapping a stock opens it in Research.

const SCOPES = [["sp500", "S&P 500"], ["ndx", "Nasdaq-100"], ["mine", "Your stocks"], ["all", "All covered"]] as const;
const pct = (n: number | null) => (n == null ? "—" : `${n < 0 ? "−" : ""}${Math.abs(n * 100).toFixed(0)}%`);
const cap = (n: number | null) => (n == null ? "" : n >= 1e12 ? `$${(n / 1e12).toFixed(1)}T` : n >= 1e9 ? `$${(n / 1e9).toFixed(0)}B` : `$${(n / 1e6).toFixed(0)}M`);

export default function RuleScreener({ onOpen }: { onOpen: (ticker: string) => void }) {
  const [sets, setSets] = useState<{ id: string; name: string }[]>([
    ...(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((id) => ({ id: `p:${id}`, name: `${PRESETS[id].name} (preset)` })),
    { id: "p:magic_formula", name: "Magic Formula (ranking)" },
  ]);
  const [setId, setSetId] = useState("p:lynch_growth");
  const [scope, setScope] = useState<string>("sp500");
  const [data, setData] = useState<ScreenResponse | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const key = `${setId}|${scope}`;

  useEffect(() => {
    let live = true;
    listStrategyRuleSets().then((list) => {
      if (!live || list.length === 0) return;
      setSets((cur) => [...list.map((s) => ({ id: `s:${s.id}`, name: s.name })), ...cur.filter((c) => c.id.startsWith("p:"))]);
      setSetId(`s:${list[0].id}`);
    }).catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    let live = true;
    fetch(`/api/fundamentals/screen?set=${encodeURIComponent(setId)}&scope=${scope}&limit=120`)
      .then(async (r) => {
        const body = (await r.json()) as ScreenResponse;
        if (live) { setData(r.ok ? body : { ...body, hits: [], counts: { checked: 0, passes: 0, close: 0 }, coverage: 0, asOf: "", pricedLive: false }); setLoadedKey(`${setId}|${scope}`); }
      })
      .catch(() => { if (live) { setData(null); setLoadedKey(`${setId}|${scope}`); } });
    return () => { live = false; };
  }, [setId, scope]);

  const loading = loadedKey !== key;
  const hits = data?.hits ?? [];
  const magic = data?.mode === "magic";
  const top = hits.filter((h) => h.verdict === "passes" || h.verdict === "close");
  const shown: ScreenHit[] = showAll ? hits : magic ? hits.slice(0, 30) : top.length > 0 ? top.slice(0, 25) : hits.slice(0, 10);

  return (
    <div style={{ marginBottom: "28px", padding: "14px 16px", borderRadius: "var(--radius-lg)", background: "var(--card-bg)", border: "1px solid var(--border-subtle)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "8px", flexWrap: "wrap" }}>
        <span style={{ fontFamily: "var(--font-display)", fontSize: "var(--text-base)", fontWeight: 700, color: "var(--text-primary)" }}>Stocks that pass your rules</span>
        <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
          Rules
          <select value={setId} onChange={(e) => setSetId(e.target.value)}
            style={{ minHeight: "36px", maxWidth: "220px", padding: "0 8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border)", background: "var(--bg-elevated)", color: "var(--text-primary)", fontSize: "var(--text-xs)", fontFamily: "var(--font-body)" }}>
            {sets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      </div>
      <div role="group" aria-label="Which stocks" style={{ display: "flex", gap: "4px", flexWrap: "wrap", margin: "8px 0" }}>
        {SCOPES.map(([k, l]) => <Button key={k} size="sm" variant={scope === k ? "primary" : "ghost"} aria-pressed={scope === k} onClick={() => { setScope(k); setShowAll(false); }}>{l}</Button>)}
      </div>

      <div style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginBottom: "6px" }}>
        {loading ? "Screening…"
          : !data || data.error ? (data?.error ?? "Couldn't run the screen.")
          : data.counts.checked === 0 ? (data.coverage === 0 ? "The screener's financials are still loading for the first time. Check back shortly." : "No stocks with SEC financials in this group yet.")
          : magic ? `Greenblatt's Magic Formula: ${data.counts.checked} companies ranked by earnings yield (cheap) plus return on capital (good); best combined rank first. Banks and insurers are left out.${data.pricedLive ? "" : " Prices may be a day old."}`
          : `${data.counts.passes} pass every rule, ${data.counts.close} come close, out of ${data.counts.checked} checked.${data.pricedLive ? "" : " Prices may be a day old."}`}
      </div>

      {!loading && shown.map((h) => {
        const color = h.verdict === "passes" ? "var(--green)" : h.verdict === "close" ? "var(--amber)" : "var(--text-tertiary)";
        return (
          <button key={h.ticker} type="button" onClick={() => onOpen(h.ticker)}
            style={{ width: "100%", display: "grid", gridTemplateColumns: "64px minmax(0, 1fr) auto", gap: "4px 10px", alignItems: "center", padding: "8px 0", minHeight: "44px", borderTop: "1px solid var(--border-subtle)", background: "none", borderLeft: "none", borderRight: "none", borderBottom: "none", cursor: "pointer", textAlign: "left" }}>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--text-primary)" }}>{h.ticker}</span>
            <span style={{ minWidth: 0 }}>
              <span style={{ display: "block", fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {`${h.name}${h.marketCap ? ` · ${cap(h.marketCap)}` : ""}`}
              </span>
              <span style={{ display: "block", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-mono)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {h.magic
                  ? `earnings yield ${pct(h.magic.earningsYield)} · return on capital ${pct(h.magic.returnOnCapital)} · PEG ${h.peg != null ? h.peg.toFixed(2) : "—"}`
                  : `PEG ${h.peg != null ? h.peg.toFixed(2) : "—"} · EPS ${pct(h.epsGrowth)}/yr · rev ${pct(h.revenueGrowth)}/yr · D/E ${h.debtToEquity != null ? h.debtToEquity.toFixed(2) : "—"}`}
                {h.misses.length > 0 && <span style={{ fontFamily: "var(--font-body)" }}>{` · misses ${h.misses.join(", ")}`}</span>}
              </span>
            </span>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", fontWeight: 700, color: h.magic ? "var(--text-primary)" : color, whiteSpace: "nowrap" }}>{h.magic ? `#${h.magic.rank}` : `${h.passed}/${h.applicable}`}</span>
          </button>
        );
      })}

      {!loading && hits.length > shown.length && (
        <Button size="sm" variant="ghost" onClick={() => setShowAll(true)}>{`Show all ${hits.length} ranked`}</Button>
      )}
      {!loading && data && data.counts.checked > 0 && !magic && (
        <div style={{ marginTop: "10px" }}>
          <FundamentalBacktest key={setId} setId={setId} label={sets.find((x) => x.id === setId)?.name.replace(" (preset)", "")} />
        </div>
      )}
      {!loading && data && data.counts.checked > 0 && (
        <p style={{ margin: "8px 0 0", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", lineHeight: 1.5 }}>
          {`From each company's SEC filings (${data.coverage} companies covered, refreshed weekly). A screen narrows the list; it isn't a buy signal. Open a stock to see every rule and the full statements.`}
        </p>
      )}
    </div>
  );
}

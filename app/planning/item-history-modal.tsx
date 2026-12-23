"use client";

import { useEffect, useMemo, useState } from "react";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { getBalanceItemHistory } from "./planning-actions";

// A balance sheet row's value over time, opened by clicking the row. Same periods as the
// net worth chart; a period starts from the last known value before it.

const PERIODS = [
  { label: "1W", days: 7, text: "past week" },
  { label: "1M", days: 30, text: "past month" },
  { label: "3M", days: 90, text: "past 3 months" },
  { label: "6M", days: 182, text: "past 6 months" },
  { label: "YTD", days: -1, text: "this year" },
  { label: "1Y", days: 365, text: "past year" },
  { label: "All", days: 0, text: "since tracking began" },
];

const money = (n: number) => `$${Math.round(n).toLocaleString()}`;
const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export type HistoryTarget = { ref: string; label: string; isLiability: boolean };

export default function ItemHistoryModal({ target, onClose, isPrivate }: { target: HistoryTarget; onClose: () => void; isPrivate: boolean }) {
  const [data, setData] = useState<{ points: { date: string; value: number }[]; note: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState(30);
  const [openedAt] = useState(() => Date.now());

  useEffect(() => {
    let live = true;
    getBalanceItemHistory(target.ref).then((r) => {
      if (!live) return;
      if (r.error) setError(r.error); else setData(r);
    }).catch(() => live && setError("Couldn't load the history."));
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { live = false; window.removeEventListener("keydown", onKey); };
  }, [target.ref, onClose]);

  const shown = useMemo(() => {
    const pts = data?.points ?? [];
    if (days === 0) return pts;
    const cutoff = days === -1 ? `${new Date(openedAt).getFullYear()}-01-01` : new Date(openedAt - days * 86_400_000).toISOString().slice(0, 10);
    const inRange = pts.filter((p) => p.date >= cutoff);
    const before = pts.filter((p) => p.date < cutoff).at(-1);
    return before ? [before, ...inRange] : inRange;
  }, [data, days, openedAt]);

  const first = shown[0]?.value ?? 0;
  const last = shown[shown.length - 1]?.value ?? 0;
  const change = last - first;
  // For a debt, going down is the good direction.
  const good = target.isLiability ? change <= 0 : change >= 0;
  const color = good ? "var(--green)" : "var(--red)";
  const period = PERIODS.find((p) => p.days === days)?.text ?? "";

  return (
    <div role="dialog" aria-modal="true" aria-label={`${target.label} over time`} onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(10,20,15,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: "16px" }}>
      <div onClick={(e) => e.stopPropagation()}
        style={{ width: "100%", maxWidth: "620px", background: "var(--card-bg)", border: "1px solid var(--card-border)", borderRadius: "var(--radius-lg)", padding: "18px 18px 14px", boxShadow: "0 20px 50px rgba(0,0,0,0.25)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px" }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>{target.label}</div>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: "26px", fontWeight: 700, color: "var(--text-primary)", marginTop: "2px" }}>{isPrivate ? "••••••" : money(last)}</div>
            {shown.length >= 2 && (
              <div style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color, marginTop: "2px" }}>
                {isPrivate ? "" : `${change >= 0 ? "+" : "−"}${money(Math.abs(change))} `}
                {first > 0 ? `(${change >= 0 ? "+" : "−"}${Math.abs((change / first) * 100).toFixed(1)}%) ` : ""}
                <span style={{ color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>{period}</span>
              </div>
            )}
          </div>
          <button type="button" onClick={onClose} aria-label="Close"
            style={{ minWidth: "44px", minHeight: "44px", border: "none", background: "transparent", color: "var(--text-tertiary)", fontSize: "20px", cursor: "pointer" }}>×</button>
        </div>

        <div role="group" aria-label="Time period" style={{ display: "flex", gap: "2px", padding: "2px", margin: "12px 0 10px", width: "fit-content", maxWidth: "100%", overflowX: "auto", background: "var(--surface-005)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-md)" }}>
          {PERIODS.map((p) => (
            <button key={p.label} type="button" aria-pressed={days === p.days} onClick={() => setDays(p.days)}
              style={{ minWidth: "38px", minHeight: "32px", padding: "0 9px", borderRadius: "var(--radius-sm)", border: "none", cursor: "pointer", flexShrink: 0, fontSize: "var(--text-2xs)", fontWeight: 600, fontFamily: "var(--font-mono)",
                background: days === p.days ? "rgba(14,165,160,0.18)" : "transparent", color: days === p.days ? "var(--brand-blue)" : "var(--text-muted)" }}>
              {p.label}
            </button>
          ))}
        </div>

        {error ? (
          <p style={{ fontSize: "var(--text-sm)", color: "var(--red)", fontFamily: "var(--font-body)" }}>{error}</p>
        ) : !data ? (
          <div style={{ height: "200px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>Loading…</div>
        ) : shown.length < 2 ? (
          <div style={{ height: "120px", display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
            {(data.points.length ?? 0) >= 2 ? "No history in this period yet. Try a longer one." : "Not enough history yet. The chart fills in as this balance changes."}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={200}>
            <AreaChart data={shown} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="itemHistGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={good ? "#16a34a" : "#dc4444"} stopOpacity={0.18} />
                  <stop offset="95%" stopColor={good ? "#16a34a" : "#dc4444"} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
              <XAxis dataKey="date" tickFormatter={day} minTickGap={28} tick={{ fontFamily: "var(--font-mono)", fontSize: 9, fill: "var(--text-tertiary)" }} axisLine={false} tickLine={false} />
              <YAxis domain={["auto", "auto"]} width={isPrivate ? 28 : 54} axisLine={false} tickLine={false}
                tickFormatter={(v: number) => isPrivate ? "•••" : Math.abs(v) >= 1000 ? `$${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `$${Math.round(v)}`}
                tick={{ fontFamily: "var(--font-mono)", fontSize: 9, fill: "var(--text-tertiary)" }} />
              <Tooltip labelFormatter={(l) => day(String(l))}
                formatter={(v) => [isPrivate ? "••••••" : money(typeof v === "number" ? v : 0), target.label]}
                contentStyle={{ background: "var(--card-bg)", border: "1px solid var(--border)", borderRadius: "8px", fontFamily: "var(--font-mono)", fontSize: "12px" }} />
              <Area type="stepAfter" dataKey="value" stroke={good ? "#16a34a" : "#dc4444"} strokeWidth={2} fill="url(#itemHistGrad)" dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        )}
        {data?.note && <p style={{ margin: "8px 0 0", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", lineHeight: 1.5 }}>{data.note}</p>}
      </div>
    </div>
  );
}

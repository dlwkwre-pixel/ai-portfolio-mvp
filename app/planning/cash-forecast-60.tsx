"use client";

import { useMemo, useState } from "react";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, ReferenceDot, CartesianGrid } from "recharts";

// The next 60 days of cash, day by day: today's balance, paychecks on their schedule, bills on
// their usual day, everyday spending at the budget's daily pace. The lowest point minus the
// emergency cushion is what's safe to invest today.

export type CashEvent = { date: string; amount: number; label: string }; // + in, − out

const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.round(Math.abs(n)).toLocaleString()}`;
const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export default function CashForecast60({ start, events, dailySpend, cushion, accountLabel, isPrivate }: {
  start: number;           // cash on hand today
  events: CashEvent[];     // paychecks and scheduled bills in the window
  dailySpend: number;      // everyday spending per day
  cushion: number;         // emergency fund to keep
  accountLabel: string;
  isPrivate: boolean;
}) {
  const [today] = useState(() => new Date());
  const { series, low, ahead } = useMemo(() => {
    const byDate = new Map<string, CashEvent[]>();
    for (const e of events) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
    const out: { date: string; balance: number; note: string }[] = [];
    let bal = start;
    let lowPt = { date: "", balance: Infinity };
    for (let i = 0; i <= 60; i++) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const todays = byDate.get(iso) ?? [];
      if (i > 0) bal -= dailySpend;
      for (const e of todays) bal += e.amount;
      out.push({ date: iso, balance: Math.round(bal), note: todays.map((e) => `${e.label} ${money(e.amount)}`).join(", ") });
      if (bal < lowPt.balance) lowPt = { date: iso, balance: bal };
    }
    const upcoming = events.filter((e) => Math.abs(e.amount) >= 50).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);
    return { series: out, low: lowPt, ahead: upcoming };
  }, [events, start, dailySpend, today]);

  const safe = Math.max(0, low.balance - cushion);
  const ph = (n: number) => (isPrivate ? "••••" : money(n));

  return (
    <div className="cfo-zone" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", padding: "16px 20px", marginBottom: "10px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px", flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>Next 60 days of cash</div>
          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginTop: "2px" }}>{accountLabel}</div>
        </div>
        <div style={{ display: "flex", gap: "22px", flexWrap: "wrap" }}>
          <div>
            <div style={{ fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>Lowest point</div>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-lg)", fontWeight: 700, color: low.balance < cushion ? "var(--amber)" : "var(--text-primary)" }}>{ph(low.balance)}</div>
            <div style={{ fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>{low.date ? day(low.date) : ""}</div>
          </div>
          <div>
            <div style={{ fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>Safe to invest today</div>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-lg)", fontWeight: 700, color: safe > 0 ? "var(--green)" : "var(--text-secondary)" }}>{ph(safe)}</div>
            <div style={{ fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>{`keeps ${ph(cushion)} cushion`}</div>
          </div>
        </div>
      </div>
      <div style={{ height: "180px", marginTop: "10px" }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={series} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="cash60" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#0ea5a0" stopOpacity={0.2} /><stop offset="95%" stopColor="#0ea5a0" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
            <XAxis dataKey="date" tickFormatter={day} minTickGap={30} tick={{ fontFamily: "var(--font-mono)", fontSize: 9, fill: "var(--text-tertiary)" }} axisLine={false} tickLine={false} />
            <YAxis domain={["auto", "auto"]} width={isPrivate ? 28 : 54} axisLine={false} tickLine={false}
              tickFormatter={(v: number) => (isPrivate ? "•••" : Math.abs(v) >= 1000 ? `$${(v / 1000).toFixed(0)}k` : `$${v}`)}
              tick={{ fontFamily: "var(--font-mono)", fontSize: 9, fill: "var(--text-tertiary)" }} />
            <Tooltip labelFormatter={(l) => day(String(l))}
              formatter={(v, _n, item) => [isPrivate ? "••••" : money(Number(v)), (item?.payload as { note?: string })?.note || "Balance"]}
              contentStyle={{ background: "var(--card-bg)", border: "1px solid var(--border)", borderRadius: "8px", fontFamily: "var(--font-mono)", fontSize: "12px" }} />
            {cushion > 0 && <ReferenceLine y={cushion} stroke="var(--amber)" strokeDasharray="4 4" label={{ value: "cushion", position: "insideTopRight", fill: "var(--text-tertiary)", fontSize: 10 }} />}
            <Area type="monotone" dataKey="balance" stroke="#0ea5a0" strokeWidth={2} fill="url(#cash60)" dot={false} />
            {low.date && <ReferenceDot x={low.date} y={Math.round(low.balance)} r={4} fill="var(--amber)" stroke="none" />}
          </AreaChart>
        </ResponsiveContainer>
      </div>
      {ahead.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", marginTop: "8px", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-mono)" }}>
          {ahead.map((e, i) => (
            <span key={i}>{`${day(e.date)} ${e.label} `}<span style={{ color: e.amount >= 0 ? "var(--green)" : "var(--text-secondary)" }}>{isPrivate ? "••••" : `${e.amount >= 0 ? "+" : ""}${money(e.amount)}`}</span></span>
          ))}
        </div>
      )}
      <p style={{ margin: "8px 0 0", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", lineHeight: 1.5 }}>
        {`Everyday spending is counted at about ${ph(dailySpend)}/day from your budget; paychecks and bills land on their usual days. Money you move to investing isn't in this, so this is what's free to move.`}
      </p>
    </div>
  );
}

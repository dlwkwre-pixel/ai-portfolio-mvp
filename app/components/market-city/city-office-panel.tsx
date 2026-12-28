"use client";

import type { MonitorId, OfficeData } from "./office-data";

// A monitor's content as readable HTML (opened by clicking a monitor in the office): the same
// words and numbers the screen shows, at text size, for keyboard and screen-reader users too.

const TITLES: Record<MonitorId, string> = {
  score: "Score, meaning and change",
  history: "History",
  signals: "Underlying signals",
  feeds: "How this feeds the regime score",
};

export default function CityOfficePanel({ data, monitor, onClose, onPick }: {
  data: OfficeData;
  monitor: MonitorId;
  onClose: () => void;
  onPick: (m: MonitorId) => void;
}) {
  const order: MonitorId[] = ["score", "history", "signals", "feeds"];
  const tone = (c: string) => ({ color: c });
  let body: React.ReactNode;
  if (monitor === "score") {
    body = (
      <>
        <div style={{ display: "flex", alignItems: "baseline", gap: "8px" }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: "28px", fontWeight: 700, ...tone(data.color) }}>{data.score}</span>
          <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-tertiary)" }}>/100</span>
          <span style={{ fontWeight: 700, ...tone(data.color) }}>{data.band}</span>
        </div>
        <p>{data.meaning}{data.narrative ? ` ${data.narrative}` : ""}</p>
        <p style={{ fontFamily: "var(--font-mono)", color: "var(--text-secondary)" }}>{data.change ?? "No earlier saved day to compare with yet."}</p>
      </>
    );
  } else if (monitor === "history") {
    body = data.history.length < 2 ? <p>History builds as days are saved.</p> : (
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-xs)" }}>
        <caption style={{ textAlign: "left", color: "var(--text-tertiary)", fontSize: "var(--text-2xs)", paddingBottom: "4px" }}>{`${data.title}, last ${Math.min(30, data.history.length)} saved days (newest first)`}</caption>
        <tbody>
          {data.history.slice(-30).reverse().map((h) => (
            <tr key={h.date} style={{ borderTop: "1px solid var(--border-subtle)" }}>
              <td style={{ padding: "3px 0", color: "var(--text-secondary)" }}>{new Date(`${h.date}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</td>
              <td style={{ padding: "3px 0", textAlign: "right", fontFamily: "var(--font-mono)" }}>{h.score}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  } else if (monitor === "signals") {
    body = (
      <dl style={{ margin: 0 }}>
        {data.signals.map((s) => (
          <div key={s.label} style={{ display: "grid", gridTemplateColumns: "minmax(110px, 40%) 1fr", gap: "8px", padding: "4px 0", borderTop: "1px solid var(--border-subtle)" }}>
            <dt style={{ color: "var(--text-tertiary)" }}>{s.label}</dt>
            <dd style={{ margin: 0, fontFamily: "var(--font-mono)", color: /unavailable/i.test(s.value) ? "var(--text-tertiary)" : "var(--text-primary)" }}>{s.value}</dd>
          </div>
        ))}
      </dl>
    );
  } else {
    body = data.key === "tower" ? (
      <>
        {data.inputs.map((i) => (
          <div key={i.key} style={{ display: "grid", gridTemplateColumns: "90px 40px 1fr 34px", alignItems: "center", gap: "8px", padding: "3px 0" }}>
            <span>{i.label}</span>
            <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-tertiary)" }}>{`${i.weightPct}%`}</span>
            <span style={{ height: "8px", borderRadius: "var(--radius-full)", background: "var(--bg-elevated)", overflow: "hidden" }}><span style={{ display: "block", height: "100%", width: `${i.score}%`, background: i.color }} /></span>
            <span style={{ fontFamily: "var(--font-mono)", textAlign: "right", ...tone(i.color) }}>{i.score}</span>
          </div>
        ))}
        <p style={{ fontFamily: "var(--font-mono)" }}>{`Weighted together = ${data.score}/100`}</p>
      </>
    ) : (
      <>
        <p style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-base)" }}>{`${data.score} × ${data.feeds!.weightPct}% = ${data.feeds!.points.toFixed(1)}`}</p>
        <p>{`That's ${data.feeds!.points.toFixed(1)} of the ${data.feeds!.total} points in the overall score. Its band in the Regime Tower is ${data.feeds!.weightPct}% of the tower's height and glows in this part's color.`}</p>
      </>
    );
  }
  return (
    <div className="city-overlay city-office-panel" role="dialog" aria-label={`${data.title}: ${TITLES[monitor]}`}>
      <div className="city-overlay-h">
        <strong>{`${data.title} · ${TITLES[monitor]}`}</strong>
        <button type="button" onClick={onClose} aria-label="Close" className="bt-btn bt-btn-ghost bt-btn-sm">✕</button>
      </div>
      <div role="tablist" aria-label="Monitors" style={{ display: "flex", gap: "4px", flexWrap: "wrap", margin: "8px 0" }}>
        {order.map((m) => (
          <button key={m} type="button" role="tab" aria-selected={m === monitor} onClick={() => onPick(m)} className="city-part" style={{ minHeight: "32px" }}>{TITLES[m]}</button>
        ))}
      </div>
      <div style={{ fontSize: "var(--text-xs)", color: "var(--text-primary)", lineHeight: 1.6 }}>{body}</div>
      <p className="muted" style={{ marginTop: "8px" }}>{data.updated}</p>
    </div>
  );
}

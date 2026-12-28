"use client";

import { useEffect, useRef } from "react";
import type { MonitorId, OfficeData } from "./office-data";

// A monitor, blown up: clicking a screen in the office opens that same screen as a big monitor
// over the city — same bezel, same dark screen, same type — at a size anyone can read. The four
// screens are the buttons on the bottom bezel. Real HTML text, so it reads for keyboard and
// screen-reader users too. Close with ✕ (top right), Escape, or a click outside.

const TITLES: Record<MonitorId, string> = {
  score: "Score",
  history: "History",
  signals: "Signals",
  feeds: "Feeds the score",
};
const HEADINGS: Record<MonitorId, (d: OfficeData) => string> = {
  score: (d) => d.title.toUpperCase(),
  history: () => "LAST 30 SAVED DAYS",
  signals: (d) => (d.key === "tower" ? "ALL SIGNALS" : "WHAT GOES INTO IT"),
  feeds: (d) => (d.key === "tower" ? "THE SIX INPUTS" : "HOW THIS FEEDS THE REGIME SCORE"),
};

const bandTone = (s: number) => (s >= 65 ? "var(--green)" : s >= 45 ? "var(--amber)" : "var(--red)");

function HistoryChart({ d }: { d: OfficeData }) {
  const pts = d.history.slice(-30);
  if (pts.length < 2) return <p className="mon-sub">History builds as days are saved.</p>;
  const W = 640, H = 230, x0 = 34, x1 = W - 8, y0 = 8, y1 = H - 24;
  const X = (i: number) => x0 + (x1 - x0) * i / (pts.length - 1), Y = (s: number) => y1 - (y1 - y0) * s / 100;
  const fmt = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const last = pts[pts.length - 1];
  return (
    <figure style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${d.title} over the last ${pts.length} saved days, from ${pts[0].score} on ${fmt(pts[0].date)} to ${last.score} on ${fmt(last.date)}`}>
        <rect x={x0} y={Y(100)} width={x1 - x0} height={Y(65) - Y(100)} fill="var(--green)" opacity={0.08} />
        <rect x={x0} y={Y(65)} width={x1 - x0} height={Y(45) - Y(65)} fill="var(--amber)" opacity={0.08} />
        <rect x={x0} y={Y(45)} width={x1 - x0} height={Y(0) - Y(45)} fill="var(--red)" opacity={0.08} />
        {[0, 45, 65, 100].map((s) => (
          <g key={s}>
            <line x1={x0} x2={x1} y1={Y(s)} y2={Y(s)} stroke="var(--dark-panel-line)" />
            <text x={x0 - 6} y={Y(s) + 4} textAnchor="end" fontSize="11" fill="var(--dark-panel-muted)" fontFamily="var(--font-mono)">{s}</text>
          </g>
        ))}
        <polyline points={pts.map((p, i) => `${X(i)},${Y(p.score)}`).join(" ")} fill="none" stroke={bandTone(last.score)} strokeWidth={2.5} strokeLinejoin="round" />
        {pts.map((p, i) => <circle key={p.date} cx={X(i)} cy={Y(p.score)} r={i === pts.length - 1 ? 4.5 : 2.2} fill={bandTone(p.score)}><title>{`${fmt(p.date)}: ${p.score}`}</title></circle>)}
        <text x={x0} y={H - 6} fontSize="11" fill="var(--dark-panel-muted)" fontFamily="var(--font-body)">{fmt(pts[0].date)}</text>
        <text x={x1} y={H - 6} textAnchor="end" fontSize="11" fill="var(--dark-panel-muted)" fontFamily="var(--font-body)">{fmt(last.date)}</text>
      </svg>
      <details className="mon-details">
        <summary>Every day as a list</summary>
        <div className="mon-list">
          {pts.slice().reverse().map((h) => (
            <div key={h.date} className="mon-row"><span>{fmt(h.date)}</span><span className="mon-num" style={{ color: bandTone(h.score) }}>{h.score}</span></div>
          ))}
        </div>
      </details>
    </figure>
  );
}

function Screen({ d, m }: { d: OfficeData; m: MonitorId }) {
  if (m === "score") {
    const at = (s: number) => `${Math.max(0, Math.min(100, s))}%`;
    return (
      <div className="mon-score">
        <div style={{ display: "flex", alignItems: "flex-end", gap: "20px", flexWrap: "wrap" }}>
          <div className="mon-num" style={{ fontSize: "clamp(56px, 12vw, 96px)", lineHeight: 0.9, fontWeight: 700, color: d.toneVar }}>
            {d.score}<span style={{ fontSize: "0.3em", color: "var(--dark-panel-muted)", fontWeight: 500 }}>/100</span>
          </div>
          <div style={{ flex: "1 1 220px", minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: "var(--text-base)", color: d.toneVar }}>{d.band}</div>
            <p className="mon-text">{d.meaning}</p>
          </div>
        </div>
        {d.narrative && <p className="mon-text" style={{ marginTop: "12px" }}>{d.narrative}</p>}
        <p className="mon-num mon-sub" style={{ marginTop: "14px" }}>{d.change ?? "No earlier saved day to compare with yet."}</p>
        <div className="mon-scale" aria-hidden>
          <span style={{ left: 0, width: "45%", background: "var(--red)" }} />
          <span style={{ left: "45%", width: "20%", background: "var(--amber)" }} />
          <span style={{ left: "65%", width: "35%", background: "var(--green)" }} />
          <i style={{ left: at(d.score) }} />
        </div>
        <div className="mon-scale-ticks mon-num" aria-hidden><span>0</span><span style={{ left: "45%" }}>45</span><span style={{ left: "65%" }}>65</span><span style={{ left: "100%", transform: "translateX(-100%)" }}>100</span></div>
      </div>
    );
  }
  if (m === "history") return <HistoryChart d={d} />;
  if (m === "signals") {
    return (
      <dl style={{ margin: 0 }}>
        {d.signals.map((s) => (
          <div key={s.label} className="mon-row mon-sig">
            <dt>{s.label}</dt>
            <dd className="mon-num" style={{ color: /unavailable/i.test(s.value) ? "var(--dark-panel-muted)" : "var(--dark-panel-text)" }}>{s.value}</dd>
          </div>
        ))}
      </dl>
    );
  }
  if (d.key === "tower") {
    return (
      <div>
        {d.inputs.map((i) => (
          <div key={i.key} className="mon-input">
            <span>{i.label}</span>
            <span className="mon-num mon-sub">{`${i.weightPct}%`}</span>
            <span className="mon-bar"><span style={{ width: `${i.score}%`, background: bandTone(i.score) }} /></span>
            <span className="mon-num" style={{ textAlign: "right", fontWeight: 700, color: bandTone(i.score) }}>{i.score}</span>
          </div>
        ))}
        <p className="mon-num" style={{ marginTop: "12px" }}>{`Weighted together = ${d.score}/100`}</p>
      </div>
    );
  }
  const f = d.feeds!;
  return (
    <div>
      <p className="mon-num" style={{ fontSize: "clamp(22px, 5vw, 34px)", margin: "4px 0" }}>{`${d.score} × ${f.weightPct}% = ${f.points.toFixed(1)}`}</p>
      <p className="mon-sub">{`of the ${f.total} points in the overall score`}</p>
      <div className="mon-bar" style={{ height: "18px", margin: "16px 0" }} aria-hidden>
        <span style={{ width: `${f.points}%`, background: d.toneVar }} />
        <span style={{ width: `${Math.max(0, f.total - f.points)}%`, background: "rgba(255,255,255,0.22)" }} />
      </div>
      <p className="mon-text">{`Its band in the Regime Tower is ${f.weightPct}% of the tower's height and glows in this part's color. Higher is better for every part, so a high score here pushes the overall regime toward risk-on.`}</p>
    </div>
  );
}

export default function CityOfficePanel({ data, monitor, onClose, onPick, still = false }: {
  data: OfficeData;
  monitor: MonitorId;
  onClose: () => void;
  onPick: (m: MonitorId) => void;
  still?: boolean;
}) {
  const order: MonitorId[] = data.key === "tower" ? ["score", "feeds", "history", "signals"] : ["score", "history", "signals", "feeds"];
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeRef.current?.focus({ preventScroll: true }); }, []);
  return (
    <div className="mon-backdrop" onClick={onClose}>
      <style>{`
        .mon-backdrop { position: absolute; inset: 0; z-index: 66; display: flex; align-items: center; justify-content: center; padding: 14px; background: rgba(4,10,12,0.55); backdrop-filter: blur(3px); }
        /* the bezel and close knob are the device itself (matching the 3D monitors), not page chrome */
        .mon { position: relative; width: min(760px, 100%); max-height: 100%; display: flex; flex-direction: column; padding: 14px 14px 10px; border-radius: 18px;
          background: linear-gradient(180deg, #23292d, #14191c); box-shadow: 0 30px 80px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.08); animation: mon-in 220ms cubic-bezier(.2,.8,.2,1); }
        @keyframes mon-in { from { transform: scale(0.88) translateY(12px); opacity: 0; } to { transform: none; opacity: 1; } }
        .mon.still { animation: none; }
        .mon-glass { position: relative; flex: 1; min-height: 0; overflow-y: auto; border-radius: 8px; background: var(--dark-panel); color: var(--dark-panel-text); font-family: var(--font-body);
          box-shadow: inset 0 0 0 1px rgba(255,255,255,0.05), inset 0 0 40px rgba(0,0,0,0.35); }
        .mon-head { position: sticky; top: 0; display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 18px; background: rgba(255,255,255,0.05); border-bottom: 1px solid var(--dark-panel-line); font-size: var(--text-xs); }
        .mon-head strong { font-family: var(--font-display); letter-spacing: 0.06em; font-size: var(--text-sm); }
        .mon-body { padding: 16px 18px 18px; font-size: var(--text-sm); line-height: 1.55; }
        .mon-num { font-family: var(--font-mono); }
        .mon-sub { color: var(--dark-panel-muted); margin: 0; }
        .mon-text { margin: 4px 0 0; color: var(--dark-panel-text); }
        .mon-row { display: flex; justify-content: space-between; gap: 12px; padding: 7px 0; border-top: 1px solid var(--dark-panel-line); }
        .mon-sig { display: grid; grid-template-columns: minmax(120px, 38%) 1fr; }
        .mon-sig dt { color: var(--dark-panel-muted); } .mon-sig dd { margin: 0; }
        .mon-input { display: grid; grid-template-columns: 96px 44px 1fr 40px; align-items: center; gap: 10px; padding: 6px 0; }
        .mon-bar { display: flex; height: 10px; border-radius: 999px; background: rgba(255,255,255,0.08); overflow: hidden; }
        .mon-bar > span { display: block; height: 100%; }
        .mon-scale { position: relative; height: 10px; margin-top: 22px; border-radius: 999px; overflow: visible; }
        .mon-scale > span { position: absolute; top: 0; height: 100%; }
        .mon-scale > span:first-child { border-radius: 999px 0 0 999px; } .mon-scale > span:nth-child(3) { border-radius: 0 999px 999px 0; }
        .mon-scale > i { position: absolute; top: -9px; width: 0; height: 0; transform: translateX(-7px); border-left: 7px solid transparent; border-right: 7px solid transparent; border-top: 9px solid var(--dark-panel-text); }
        .mon-scale-ticks { position: relative; height: 18px; margin-top: 4px; font-size: var(--text-2xs); color: var(--dark-panel-muted); }
        .mon-scale-ticks > span { position: absolute; top: 0; }
        .mon-details { margin-top: 10px; } .mon-details summary { cursor: pointer; color: var(--dark-panel-muted); font-size: var(--text-xs); min-height: 28px; }
        .mon-list { columns: 2; column-gap: 24px; font-size: var(--text-xs); }
        .mon-close { position: absolute; top: -12px; right: -12px; width: 40px; height: 40px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.18); background: #2b3236; color: var(--dark-panel-text); font-size: 18px; cursor: pointer; box-shadow: 0 6px 16px rgba(0,0,0,0.4); }
        .mon-close:hover { background: #3a4348; } .mon-close:focus-visible { outline: 2px solid var(--brand-blue); outline-offset: 2px; }
        .mon-bezel { display: flex; align-items: center; justify-content: center; gap: 6px; padding-top: 10px; flex-wrap: wrap; }
        .mon-key { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 12px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.04); color: var(--dark-panel-muted); font-family: var(--font-body); font-size: var(--text-2xs); font-weight: 600; cursor: pointer; }
        .mon-key i { width: 6px; height: 6px; border-radius: 999px; background: rgba(255,255,255,0.18); }
        .mon-key[aria-selected="true"] { color: var(--dark-panel-text); border-color: rgba(255,255,255,0.25); }
        .mon-key[aria-selected="true"] i { background: var(--dark-panel-green); box-shadow: 0 0 6px var(--dark-panel-green); }
        .mon-key:focus-visible { outline: 2px solid var(--brand-blue); outline-offset: 1px; }
        @media (max-width: 560px) { .mon { padding: 10px 10px 8px; border-radius: 14px; } .mon-close { top: -8px; right: -8px; } .mon-body { padding: 12px 14px 14px; } .mon-list { columns: 1; } .mon-input { grid-template-columns: 80px 36px 1fr 30px; gap: 6px; } }
      `}</style>
      <div className={`mon${still ? " still" : ""}`} role="dialog" aria-modal="true" aria-label={`${data.title} monitor: ${TITLES[monitor]}`} onClick={(e) => e.stopPropagation()}>
        <button ref={closeRef} type="button" className="mon-close" onClick={onClose} aria-label="Close monitor">✕</button>
        <div className="mon-glass">
          <div className="mon-head">
            <strong>{HEADINGS[monitor](data)}</strong>
            <span className="mon-sub">{monitor === "score" ? data.updated : data.title}</span>
          </div>
          <div className="mon-body"><Screen d={data} m={monitor} /></div>
        </div>
        <div className="mon-bezel" role="tablist" aria-label="Screens">
          {order.map((m) => (
            <button key={m} type="button" role="tab" aria-selected={m === monitor} className="mon-key" onClick={() => onPick(m)}><i aria-hidden />{TITLES[m]}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

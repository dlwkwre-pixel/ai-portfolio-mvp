"use client";

import { useEffect } from "react";
import type { RegimeLevel } from "@/lib/regime/city-mapping";

// The last ~30 days under the city: scrub (or play) to see the regime on any day. The city follows
// the chosen day: tower, beacon, weather and every building (per-day dimension scores are stored).

export type TimelinePoint = { date: string; level: RegimeLevel; score: number; label: string; dimensions: Record<string, number> | null };

const LEVEL_TONE: Record<RegimeLevel, string> = {
  "risk-on": "var(--green)", constructive: "var(--green)", cautious: "var(--amber)", defensive: "var(--amber)", "risk-off": "var(--red)",
};
const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export default function CityTimeline({ points, index, onIndex, playing, onPlay, still }: {
  points: TimelinePoint[];
  index: number;
  onIndex: (i: number) => void;
  playing: boolean;
  onPlay: (on: boolean) => void;
  still: boolean;   // reduced motion: no autoplay animation
}) {
  const last = points.length - 1;
  // play: step a day every 450 ms, stopping on today
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      if (index >= last) { onPlay(false); return; }
      onIndex(index + 1);
    }, 450);
    return () => clearInterval(t);
  }, [playing, index, last, onIndex, onPlay]);

  if (points.length < 2) return null;
  const scores = points.map((p) => p.score);
  const avg = (n: number) => { const xs = scores.slice(-n); return Math.round(xs.reduce((a, b) => a + b, 0) / xs.length); };
  const p = points[index];

  return (
    <div style={{ padding: "10px 18px 4px", borderTop: "1px solid var(--border-subtle)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "6px" }}>
        <div style={{ fontSize: "var(--text-2xs)", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.06em", fontFamily: "var(--font-body)" }}>
          {`${points.length}-day trend`}
        </div>
        <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
          {[15, 30].filter((n) => points.length >= Math.min(n, 2)).map((n) => (
            <span key={n} style={{ fontSize: "var(--text-2xs)", padding: "3px 8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", background: "var(--bg-elevated)", color: "var(--text-muted)", fontFamily: "var(--font-body)" }}>
              {`${n}D avg `}<span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, color: "var(--text-primary)" }}>{avg(n)}</span>
            </span>
          ))}
          {!still && (
            <button type="button" onClick={() => { if (!playing && index >= last) onIndex(0); onPlay(!playing); }} className="bt-btn bt-btn-ghost bt-btn-sm" aria-pressed={playing}>
              {playing ? "Pause" : "Play"}
            </button>
          )}
        </div>
      </div>
      {/* bars: height + color by that day's score/level; tap one to jump there */}
      <div style={{ display: "flex", gap: "2px", alignItems: "flex-end", height: "22px" }} aria-hidden>
        {points.map((pt, i) => (
          <button key={pt.date} type="button" tabIndex={-1} onClick={() => { onPlay(false); onIndex(i); }} title={`${day(pt.date)}: ${pt.label} ${pt.score}`}
            style={{ flex: 1, minWidth: "3px", height: `${Math.round(5 + (pt.score / 100) * 17)}px`, borderRadius: "2px", border: "none", padding: 0, cursor: "pointer",
              background: LEVEL_TONE[pt.level], opacity: i === index ? 1 : 0.45, outline: i === index ? "1px solid var(--text-primary)" : "none" }} />
        ))}
      </div>
      <input type="range" min={0} max={last} value={index} onChange={(e) => { onPlay(false); onIndex(Number(e.target.value)); }}
        aria-label="Day" aria-valuetext={`${day(p.date)}: ${p.label}, ${p.score} out of 100`}
        style={{ width: "100%", accentColor: "var(--brand-blue)", minHeight: "28px", margin: "2px 0 0" }} />
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
        <span>{day(points[0].date)}</span>
        <span style={{ color: "var(--text-secondary)" }}>
          {index === last ? "Today" : day(p.date)}{" · "}
          <span style={{ color: LEVEL_TONE[p.level], fontWeight: 600 }}>{p.label}</span>{" "}
          <span style={{ fontFamily: "var(--font-mono)" }}>{p.score}</span>
        </span>
        <span>Today</span>
      </div>
    </div>
  );
}

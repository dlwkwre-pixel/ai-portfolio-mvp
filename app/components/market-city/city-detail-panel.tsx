"use client";

import { useState } from "react";
import type { RegimeSnapshot } from "@/lib/market-data/regime";
import { DIM_INFO, DIM_WEIGHTS, SignalRow } from "@/app/components/market-regime-card";
import {
  DIMENSION_LABELS, DIMENSION_ORDER, WEATHER_LABEL, bandFor, dimensionMeaning, weatherFor,
  type DimensionKey,
} from "@/lib/regime/city-mapping";
import type { CitySelection } from "./market-city-scene";

// What opens when a building (or the Regime Tower) is picked: everything the classic card shows
// for it, reusing the card's own content (DIM_INFO, weights, signal "learn" rows). Side panel on
// desktop, bottom sheet on phones (CSS below).

const BAND_TONE = { favorable: "var(--green)", mixed: "var(--amber)", unfavorable: "var(--red)" } as const;
const BAND_WORD = { favorable: "Favorable", mixed: "Mixed", unfavorable: "Unfavorable" } as const;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginTop: "12px" }}>
      <div style={{ fontSize: "var(--text-2xs)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--text-muted)", marginBottom: "6px", fontFamily: "var(--font-body)" }}>{title}</div>
      {children}
    </div>
  );
}

export default function CityDetailPanel({ selection, regime, limited, onClose, onReset, viewingDate = null }: {
  selection: CitySelection;
  regime: RegimeSnapshot;
  viewingDate?: string | null;   // the city is showing a past day; these details are today's
  limited: Partial<Record<DimensionKey, boolean>>;
  onClose: () => void;
  onReset: () => void;
}) {
  const [activeSignal, setActiveSignal] = useState<string | null>(null);
  const signals = regime.signals as Record<string, string>;
  const dims = regime.dimensions as Record<string, number>;
  const signalRows = (keys: string[]) => keys.filter((k) => signals[k] !== undefined).map((k) => (
    <SignalRow key={k} signalKey={k} value={String(signals[k])} active={activeSignal === k} onClick={() => setActiveSignal(activeSignal === k ? null : k)} />
  ));

  let body: React.ReactNode;
  let heading: string, score: number, tone: string, sub: string;
  if (selection === "tower") {
    heading = "Regime Tower"; score = regime.score;
    tone = regime.level === "risk-off" ? "var(--red)" : regime.level === "cautious" || regime.level === "defensive" ? "var(--amber)" : "var(--green)";
    sub = `${regime.label} · ${WEATHER_LABEL[weatherFor(regime.level)]}`;
    const m = regime.modifiers;
    body = (
      <>
        <p style={{ margin: "8px 0 0", fontSize: "var(--text-xs)", color: "var(--text-secondary)", lineHeight: 1.6 }}>{regime.narrative}</p>
        <Section title="How the score is calculated">
          {DIMENSION_ORDER.filter((k) => typeof dims[k] === "number").map((k) => {
            const w = DIM_WEIGHTS[k] ?? 0, sc = dims[k];
            return (
              <div key={k} style={{ display: "grid", gridTemplateColumns: "78px 26px 12px 34px 12px 1fr", alignItems: "center", gap: "4px", fontSize: "var(--text-xs)", padding: "2px 0" }}>
                <span style={{ color: "var(--text-secondary)" }}>{DIMENSION_LABELS[k]}</span>
                <span style={{ fontFamily: "var(--font-mono)", textAlign: "right", color: BAND_TONE[bandFor(sc)] }}>{sc}</span>
                <span style={{ color: "var(--text-muted)", textAlign: "center" }}>×</span>
                <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-muted)" }}>{`${Math.round(w * 100)}%`}</span>
                <span style={{ color: "var(--text-muted)", textAlign: "center" }}>=</span>
                <span style={{ fontFamily: "var(--font-mono)", fontWeight: 600, color: "var(--text-primary)" }}>{(Math.round(sc * w * 10) / 10).toFixed(1)}</span>
              </div>
            );
          })}
          <div style={{ marginTop: "4px", paddingTop: "4px", borderTop: "1px solid var(--border-subtle)", textAlign: "right", fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", fontWeight: 700, color: tone }}>{`= ${regime.score} / 100`}</div>
        </Section>
        {(m.positionSizingDelta !== 0 || m.cashAllocationDelta !== 0 || m.convictionDelta !== 0) && (
          <Section title="What it changes in AI recommendations">
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              {m.positionSizingDelta !== 0 && <span className="city-chip">{`Position sizing ${m.positionSizingDelta > 0 ? "+" : ""}${m.positionSizingDelta}%`}</span>}
              {m.cashAllocationDelta !== 0 && <span className="city-chip">{`Cash target ${m.cashAllocationDelta > 0 ? "+" : ""}${m.cashAllocationDelta}%`}</span>}
              {m.convictionDelta !== 0 && <span className="city-chip">{`Conviction bar ${m.convictionDelta > 0 ? "+" : ""}${m.convictionDelta}%`}</span>}
            </div>
          </Section>
        )}
        <Section title="Underlying signals · tap to learn">{signalRows(Object.keys(signals))}</Section>
        <p style={{ margin: "10px 0 0", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)" }}>
          {regime.dataQuality === "market-only" ? "FRED macro data unavailable, so macro signals are missing."
            : regime.dataQuality === "partial" ? "Some extended signals unavailable."
            : `Updated ${new Date(regime.calculatedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })} · refreshes every 4h`}
        </p>
      </>
    );
  } else {
    const info = DIM_INFO[selection];
    score = dims[selection];
    const band = bandFor(score);
    tone = BAND_TONE[band];
    heading = DIMENSION_LABELS[selection];
    sub = `${BAND_WORD[band]}${limited[selection] ? " · limited data" : ""}`;
    const w = DIM_WEIGHTS[selection] ?? 0;
    const keys = Array.from(new Set((info?.components ?? []).map((c) => c.signalKey).filter((k): k is string => !!k)));
    body = (
      <>
        <p style={{ margin: "8px 0 0", fontSize: "var(--text-sm)", color: "var(--text-primary)", fontWeight: 600 }}>{dimensionMeaning(selection, score)}</p>
        {info && <p style={{ margin: "4px 0 0", fontSize: "var(--text-xs)", color: "var(--text-secondary)", lineHeight: 1.6 }}>{info.desc}</p>}
        {limited[selection] && (
          <p style={{ margin: "6px 0 0", fontSize: "var(--text-xs)", color: "var(--amber)", lineHeight: 1.5 }}>
            The data feeding this was unavailable, so it sits at a neutral score until the feed is back.
          </p>
        )}
        {info && (
          <Section title="What goes into it">
            {info.components.map((c) => (
              <div key={c.label} style={{ display: "flex", gap: "6px", alignItems: "flex-start", fontSize: "var(--text-xs)", padding: "2px 0" }}>
                <span className="city-chip" style={{ fontFamily: "var(--font-mono)" }}>{`${c.weight}%`}</span>
                <span style={{ color: "var(--text-secondary)" }}>
                  {c.label}
                  {c.signalKey && signals[c.signalKey] && <span style={{ color: "var(--text-tertiary)" }}>{` · ${signals[c.signalKey]}`}</span>}
                </span>
              </div>
            ))}
          </Section>
        )}
        <Section title="Its share of the overall score">
          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)" }}>
            <span style={{ fontFamily: "var(--font-mono)" }}>{`${score} × ${Math.round(w * 100)}% = `}</span>
            <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, color: "var(--text-primary)" }}>{(Math.round(score * w * 10) / 10).toFixed(1)}</span>
            {` of the ${regime.score} points`}
          </div>
        </Section>
        {keys.length > 0 && <Section title="Signals · tap to learn">{signalRows(keys)}</Section>}
      </>
    );
  }

  return (
    <div className="city-panel" role="dialog" aria-label={`${heading} details`}>
      <style>{`
        .city-panel { position: absolute; top: 12px; right: 12px; bottom: 12px; width: min(360px, calc(100% - 24px)); overflow-y: auto;
          background: var(--card-bg); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: 14px 16px;
          box-shadow: 0 10px 40px rgba(0,0,0,0.35); font-family: var(--font-body); z-index: 50; }
        .city-chip { flex-shrink: 0; font-size: var(--text-2xs); padding: 2px 8px; border-radius: var(--radius-full); background: var(--bg-elevated); border: 1px solid var(--border-subtle); color: var(--text-secondary); }
        @media (max-width: 640px) {
          .city-panel { top: auto; left: 0; right: 0; bottom: 0; width: auto; max-height: 64%; border-radius: var(--radius-lg) var(--radius-lg) 0 0; }
        }
      `}</style>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
        <div>
          <div style={{ fontSize: "var(--text-2xs)", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.06em" }}>{selection === "tower" ? "Overall" : "Dimension"}</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: "8px" }}>
            <span style={{ fontFamily: "var(--font-display)", fontSize: "18px", fontWeight: 700, color: "var(--text-primary)" }}>{heading}</span>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-base)", fontWeight: 700, color: tone }}>{selection === "tower" ? `${score}/100` : score}</span>
          </div>
          <div style={{ fontSize: "var(--text-xs)", color: tone }}>{sub}</div>
        </div>
        <div style={{ display: "flex", gap: "6px" }}>
          <button type="button" onClick={onReset} className="bt-btn bt-btn-ghost bt-btn-sm">Reset view</button>
          <button type="button" onClick={onClose} aria-label="Close details" className="bt-btn bt-btn-ghost bt-btn-sm">✕</button>
        </div>
      </div>
      {viewingDate && (
        <p style={{ margin: "8px 0 0", padding: "6px 8px", borderRadius: "var(--radius-sm)", background: "var(--bg-elevated)", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)" }}>
          {`These details are today's. The city is showing ${new Date(`${viewingDate}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}.`}
        </p>
      )}
      {body}
    </div>
  );
}

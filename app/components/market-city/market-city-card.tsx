"use client";

import { Component, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import dynamic from "next/dynamic";
import type { RegimeSnapshot } from "@/lib/market-data/regime";
import MarketRegimeCard from "@/app/components/market-regime-card";
import CityDetailPanel from "./city-detail-panel";
import type { CitySelection } from "./market-city-scene";
import {
  DIMENSION_LABELS, DIMENSION_ORDER, WEATHER_LABEL, bandFor, dimensionMeaning, isLimited, weatherFor,
  type DimensionKey, type RegimeLevel,
} from "@/lib/regime/city-mapping";

// Market Regime as a 3D city ("City"), with the original card one tap away ("Simple"). The
// choice is remembered on this device. Everything that's text lives here as real HTML (label,
// score, narrative, last update, legend); the canvas only draws the city.

const MarketCityScene = dynamic(() => import("./market-city-scene"), {
  ssr: false,
  loading: () => <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--dark-panel-muted, #a8b8af)", fontSize: "var(--text-xs)", fontFamily: "var(--font-body)" }}>Building the city…</div>,
});

const VIEW_KEY = "bt-regime-view";
const subscribe = (cb: () => void) => { window.addEventListener("storage", cb); window.addEventListener(VIEW_KEY, cb); return () => { window.removeEventListener("storage", cb); window.removeEventListener(VIEW_KEY, cb); }; };
// Simple stays the default until the City's detail panels ship (step 2); then flip to "city".
const DEFAULT_VIEW: "city" | "simple" = "simple";
const readView = (): "city" | "simple" => { try { const v = localStorage.getItem(VIEW_KEY); return v === "city" || v === "simple" ? v : DEFAULT_VIEW; } catch { return DEFAULT_VIEW; } };
const writeView = (v: "city" | "simple") => { try { localStorage.setItem(VIEW_KEY, v); } catch { /* storage blocked */ } window.dispatchEvent(new Event(VIEW_KEY)); };

const LEVEL_TONE: Record<RegimeLevel, string> = {
  "risk-on": "var(--green)", constructive: "var(--green)", cautious: "var(--amber)", defensive: "var(--amber)", "risk-off": "var(--red)",
};
const BAND_TONE = { favorable: "var(--green)", mixed: "var(--amber)", unfavorable: "var(--red)" } as const;

function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function ViewToggle({ view }: { view: "city" | "simple" }) {
  return (
    <div role="group" aria-label="Market regime view" style={{ display: "inline-flex", padding: "2px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", background: "var(--bg-elevated)" }}>
      {(["city", "simple"] as const).map((v) => (
        <button key={v} type="button" aria-pressed={view === v} onClick={() => writeView(v)}
          style={{ minHeight: "32px", padding: "0 12px", borderRadius: "var(--radius-sm)", border: "none", background: view === v ? "rgba(14,165,160,0.14)" : "transparent", color: view === v ? "var(--brand-blue)" : "var(--text-secondary)", fontFamily: "var(--font-body)", fontSize: "var(--text-xs)", fontWeight: 600, cursor: "pointer" }}>
          {v === "city" ? "City" : "Simple"}
        </button>
      ))}
    </div>
  );
}

export default function MarketRegimePanel() {
  const view = useSyncExternalStore(subscribe, readView, () => DEFAULT_VIEW);
  const [glOk] = useState(() => typeof window === "undefined" || webglAvailable());
  const [regime, setRegime] = useState<RegimeSnapshot | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [nowMs] = useState(() => Date.now());
  // interaction
  const [selected, setSelected] = useState<CitySelection | null>(null);
  const [hovered, setHovered] = useState<CitySelection | null>(null);
  const [touched, setTouched] = useState(false);           // the person has dragged: no more drift
  const [reduced] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  const [onScreen, setOnScreen] = useState(true);
  const [tabVisible, setTabVisible] = useState(true);
  const stageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0.05 });
    io.observe(el);
    return () => io.disconnect();
  }, [loaded, view, regime]);   // the stage exists once the city is showing
  useEffect(() => {
    const onVis = () => setTabVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setSelected(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  useEffect(() => {
    let live = true;
    fetch("/api/market/regime").then((r) => r.json()).then((d) => { if (live && d?.level) setRegime(d as RegimeSnapshot); })
      .catch(() => {}).finally(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, []);

  const simple = (
    <div>
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "6px" }}>{glOk && <ViewToggle view="simple" />}</div>
      <MarketRegimeCard />
    </div>
  );
  if (view === "simple" || !glOk) return simple;
  if (!loaded) {
    return <div className="bt-card" style={{ padding: "14px 16px", fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>Loading market regime…</div>;
  }
  if (!regime) return simple;

  const tone = LEVEL_TONE[regime.level];
  const signals = regime.signals as Record<string, string>;
  const dims = DIMENSION_ORDER
    .filter((k) => typeof (regime.dimensions as Record<string, number>)[k] === "number")
    .map((k) => ({ key: k as DimensionKey, score: (regime.dimensions as Record<string, number>)[k], limited: isLimited(k, signals, regime.dataQuality) }));
  const ageH = (nowMs - Date.parse(regime.calculatedAt)) / 3_600_000;
  const stale = ageH > 8;

  return (
    <div style={{ background: "var(--card-bg)", border: "1px solid var(--card-border)", borderRadius: "var(--radius-lg)", overflow: "hidden" }}>
      {/* header: all the words, as real text */}
      <div style={{ padding: "14px 18px 10px", display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px", flexWrap: "wrap" }}>
        <div style={{ minWidth: 0, flex: "1 1 260px" }}>
          <div style={{ fontSize: "var(--text-2xs)", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.06em", fontFamily: "var(--font-body)" }}>Market Regime</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: "8px" }}>
            <span style={{ fontSize: "20px", fontFamily: "var(--font-display)", fontWeight: 700, color: tone }}>{regime.label}</span>
            <span style={{ fontSize: "var(--text-sm)", fontFamily: "var(--font-mono)", color: tone }}>{`${regime.score}/100`}</span>
            <span style={{ fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>{`· ${WEATHER_LABEL[weatherFor(regime.level)]}`}</span>
          </div>
          <p style={{ margin: "4px 0 0", fontSize: "var(--text-xs)", color: "var(--text-secondary)", lineHeight: 1.55, fontFamily: "var(--font-body)" }}>{regime.narrative}</p>
          <div style={{ marginTop: "4px", fontSize: "var(--text-2xs)", color: stale ? "var(--amber)" : "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
            {`Updated ${new Date(regime.calculatedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}${stale ? " · may be out of date" : " · refreshes every 4h"}`}
            {regime.dataQuality !== "full" && ` · ${regime.dataQuality === "market-only" ? "macro data unavailable" : "some signals unavailable"}`}
          </div>
        </div>
        <ViewToggle view="city" />
      </div>

      {/* the city */}
      <div ref={stageRef} style={{ position: "relative", height: "clamp(380px, 58vw, 520px)", background: "var(--dark-panel)", touchAction: "pan-y" }}>
        <SceneBoundary fallback={<div style={{ padding: "16px", color: "var(--text-secondary)", fontSize: "var(--text-xs)" }}>The city couldn&apos;t load on this device. <button type="button" onClick={() => writeView("simple")} style={{ background: "none", border: "none", color: "var(--brand-blue)", cursor: "pointer", fontSize: "inherit" }}>Use the simple view</button></div>}>
          <MarketCityScene score={regime.score} level={regime.level} label={regime.label} dimensions={dims}
            selected={selected} hovered={hovered} onSelect={(sel) => { setSelected(sel); setTouched(true); }} onHover={setHovered}
            active={onScreen && tabVisible} drift={!touched && !reduced} onInteract={() => setTouched(true)} reduced={reduced} />
        </SceneBoundary>
        {!selected && (
          <div aria-hidden style={{ position: "absolute", left: "12px", bottom: "10px", fontSize: "var(--text-2xs)", color: "rgba(232,242,236,0.7)", fontFamily: "var(--font-body)", pointerEvents: "none" }}>
            Tap a building to see why · drag to turn
          </div>
        )}
        {selected && (
          <CityDetailPanel selection={selected} regime={regime}
            limited={Object.fromEntries(dims.map((d) => [d.key, d.limited]))}
            onClose={() => setSelected(null)} onReset={() => setSelected(null)} />
        )}
      </div>

      {/* legend + the numbers, so nothing depends on the picture or on color */}
      <div style={{ padding: "10px 18px 14px" }}>
        {/* the buildings as real buttons: keyboard + screen readers reach every one, and the
            numbers never depend on the picture */}
        <div role="group" aria-label="Regime parts" style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "8px" }}>
          <button type="button" aria-pressed={selected === "tower"} aria-label={`Overall: ${regime.label}, ${regime.score} out of 100`}
            onClick={() => setSelected(selected === "tower" ? null : "tower")} className="city-part">
            Overall <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, color: tone }}>{regime.score}</span>
          </button>
          {dims.map((d) => (
            <button key={d.key} type="button" aria-pressed={selected === d.key}
              aria-label={`${DIMENSION_LABELS[d.key]}: ${d.score} out of 100. ${dimensionMeaning(d.key, d.score)}${d.limited ? ". Limited data" : ""}`}
              onClick={() => setSelected(selected === d.key ? null : d.key)} onMouseEnter={() => setHovered(d.key)} onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(d.key)} onBlur={() => setHovered(null)} className="city-part">
              {DIMENSION_LABELS[d.key]}{" "}
              <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, color: BAND_TONE[bandFor(d.score)] }}>{d.score}</span>
              {d.limited && <span style={{ color: "var(--text-tertiary)" }}> · limited</span>}
            </button>
          ))}
          <style>{`.city-part { min-height: 36px; padding: 0 10px; border-radius: var(--radius-full); border: 1px solid var(--border-subtle); background: var(--bg-elevated); color: var(--text-secondary); font-family: var(--font-body); font-size: var(--text-xs); cursor: pointer; }
            .city-part[aria-pressed="true"] { border-color: var(--brand-blue); background: rgba(14,165,160,0.12); color: var(--text-primary); }
            .city-part:focus-visible { outline: 2px solid var(--brand-blue); outline-offset: 2px; }`}</style>
        </div>
        <details>
          <summary style={{ cursor: "pointer", fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", minHeight: "28px" }}>How to read this</summary>
          <ul style={{ margin: "6px 0 0", paddingLeft: "18px", fontSize: "var(--text-xs)", color: "var(--text-secondary)", lineHeight: 1.6, fontFamily: "var(--font-body)" }}>
            <li>The tall tower in the middle is the overall score; its beacon and the weather show the overall mood (clear, light clouds, overcast, rain, storm).</li>
            <li>Each surrounding building is one part of the score. Taller with more lit windows means more favorable. Higher is better for every part, so Inflation 73 means inflation conditions are favorable.</li>
            <li>Roof color: <span style={{ color: "var(--green)" }}>green 65+</span>, <span style={{ color: "var(--amber)" }}>amber 45–64</span>, <span style={{ color: "var(--red)" }}>red under 45</span>. Drag to turn the city; tap a building (or a button above) for the details.</li>
          </ul>
        </details>
      </div>
    </div>
  );
}

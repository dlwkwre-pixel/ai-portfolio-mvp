"use client";

import { Component, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import dynamic from "next/dynamic";
import type { RegimeSnapshot } from "@/lib/market-data/regime";
import MarketRegimeCard from "@/app/components/market-regime-card";
import CityDetailPanel from "./city-detail-panel";
import CityTimeline, { type TimelinePoint } from "./city-timeline";
import type { CitySelection } from "./city-scene";
import { dimensionChanges, largestMove, periodLabel, previousDay } from "@/lib/regime/city-changes";
import { insightsFor, readingLine } from "@/lib/regime/city-insights";
import CityOfficePanel from "./city-office-panel";
import { buildOfficeData, type MonitorId } from "./office-data";
import {
  DIMENSION_LABELS, DIMENSION_ORDER, WEATHER_LABEL, bandFor, dimensionMeaning, isLimited, levelForScore, weatherFor,
  type DimensionKey, type RegimeLevel,
} from "@/lib/regime/city-mapping";

// Market Regime as a 3D city ("City"), with the original card one tap away ("Simple"). The
// choice is remembered on this device. Everything that's text lives here as real HTML (label,
// score, narrative, last update, legend); the canvas only draws the city.

const MarketCityScene = dynamic(() => import("./city-scene"), {
  ssr: false,
  loading: () => <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--dark-panel-muted, #a8b8af)", fontSize: "var(--text-xs)", fontFamily: "var(--font-body)" }}>Building the city…</div>,
});

const VIEW_KEY = "bt-regime-view";
const subscribe = (cb: () => void) => { window.addEventListener("storage", cb); window.addEventListener(VIEW_KEY, cb); return () => { window.removeEventListener("storage", cb); window.removeEventListener(VIEW_KEY, cb); }; };
// City is the default now that it shows everything the classic card does (details, signals,
// trend); a viewer's own choice is remembered.
const DEFAULT_VIEW: "city" | "simple" = "city";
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

// Eases displayed scores toward their targets (~350 ms) so scrubbing days feels like the city
// changing, not jumping; instant when motion is reduced. Ends exactly on the target values.
function useEased(target: number[], reduced: boolean): number[] {
  const [shown, setShown] = useState(target);
  const shownRef = useRef(shown);
  const key = target.join(",");
  useEffect(() => {
    if (reduced) return;
    const to = key.split(",").map(Number);
    let raf = 0;
    const start = performance.now();
    const from = shownRef.current;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / 350), e = 1 - Math.pow(1 - k, 3);
      const next = to.map((v, i) => (k >= 1 ? v : (from[i] ?? v) + (v - (from[i] ?? v)) * e));
      shownRef.current = next;
      setShown(next);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [key, reduced]);
  // reduced motion: no easing, just the values
  return reduced ? target : shown;
}

export default function MarketRegimePanel() {
  const view = useSyncExternalStore(subscribe, readView, () => DEFAULT_VIEW);
  const [glOk] = useState(() => typeof window === "undefined" || webglAvailable());
  const [regime, setRegime] = useState<RegimeSnapshot | null>(null);
  const [history, setHistory] = useState<TimelinePoint[]>([]);
  const [dayIdx, setDayIdx] = useState<number | null>(null);   // null = today
  const [playing, setPlaying] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [nowMs] = useState(() => Date.now());
  // interaction
  const [selected, setSelected] = useState<CitySelection | null>(null);
  const [hovered, setHovered] = useState<CitySelection | null>(null);
  const [touched, setTouched] = useState(false);           // the person has dragged: no more drift
  const [reduced] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  const [onScreen, setOnScreen] = useState(true);
  const [overlay, setOverlay] = useState<"changes" | "legend" | null>(null);
  // offices: clicking a building glides to it, fades, and opens its office
  const [office, setOffice] = useState<CitySelection | null>(null);
  const [monitor, setMonitor] = useState<MonitorId | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [fade, setFade] = useState(false);
  const [entering, setEntering] = useState(false);   // camera pushing in toward the glass
  const [arriving, setArriving] = useState(false);   // camera backing out after an office
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  // warm the office code in the background once the city is up, so the first fly-in has no wait
  useEffect(() => {
    if (!loaded) return;
    const id = window.setTimeout(() => { void import("./city-office"); }, 2500);
    return () => window.clearTimeout(id);
  }, [loaded]);
  const later = (ms: number, fn: () => void) => { timers.current.push(window.setTimeout(fn, ms)); };
  const timelineRef = useRef<HTMLDivElement>(null);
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
    if (!selected && !overlay && !office) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // one layer at a time: monitor / details, then the office, then the city's own overlays
      if (monitor) setMonitor(null);
      else if (detailsOpen) setDetailsOpen(false);
      else if (office) {
        setFade(true); setDetailsOpen(false);
        timers.current.push(
          window.setTimeout(() => { setOffice(null); setArriving(!reduced); }, 180),
          window.setTimeout(() => setFade(false), 360),
          window.setTimeout(() => { setSelected(null); setArriving(false); }, reduced ? 360 : 1350),
        );
      }
      else { setSelected(null); setOverlay(null); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, overlay, office, monitor, detailsOpen, reduced]);

  useEffect(() => {
    let live = true;
    fetch("/api/market/regime").then((r) => r.json()).then((d) => { if (live && d?.level) setRegime(d as RegimeSnapshot); })
      .catch(() => {}).finally(() => { if (live) setLoaded(true); });
    fetch("/api/market/regime/history").then((r) => r.json()).then((d) => { if (live && Array.isArray(d)) setHistory(d as TimelinePoint[]); }).catch(() => {});
    return () => { live = false; };
  }, []);

  // Days for the timeline: stored history, with today = the live reading.
  const points: TimelinePoint[] = useMemo(() => {
    if (!regime) return history;
    const today = { date: regime.calculatedAt.slice(0, 10), level: regime.level, score: regime.score, label: regime.label, dimensions: regime.dimensions as unknown as Record<string, number> };
    const past = history.filter((h) => h.date < today.date);
    return [...past.slice(-29), today];
  }, [regime, history]);
  const lastIdx = points.length - 1;
  const idx = dayIdx == null || dayIdx > lastIdx ? lastIdx : dayIdx;
  const point = points[idx] ?? null;
  const viewingPast = !!point && idx < lastIdx;
  const target = [point?.score ?? 0, ...DIMENSION_ORDER.map((k) => point?.dimensions?.[k] ?? (regime?.dimensions as Record<string, number> | undefined)?.[k] ?? 50)];
  const eased = useEased(target, reduced);

  // what the open office shows (today's data), rebuilt only when its inputs change
  const officeData = useMemo(() => {
    if (!office || !regime) return null;
    const todayPt = points[points.length - 1];
    const prevPt = todayPt ? previousDay(points, todayPt.date) : null;
    const per = prevPt && todayPt ? periodLabel(prevPt.date, todayPt.date) : null;
    const ch = office === "tower"
      ? (prevPt && todayPt ? { key: "macro" as DimensionKey, from: prevPt.score, to: todayPt.score, delta: todayPt.score - prevPt.score, comparable: true } : null)
      : dimensionChanges(prevPt, todayPt).find((c) => c.key === office) ?? null;
    const updated = `Updated ${new Date(regime.calculatedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
    return buildOfficeData({ key: office, regime, history: points, change: ch, period: per, updated });
  }, [office, regime, points]);

  // built once in the background after load so the first office opens instantly
  const prewarm = useMemo(() => (regime ? buildOfficeData({ key: "tower", regime, history: points, change: null, period: null, updated: "" }) : null), [regime, points]);
  const officeOrder: CitySelection[] = ["tower", ...DIMENSION_ORDER];
  // approach (0.85s) → push into the glass (0.65s) → a quick fade into the room's warm light →
  // inside, the camera settles from the corner into the desk view (2s). Reduced motion: just a fade.
  const enterOffice = (k: CitySelection) => {
    setSelected(k); setTouched(true); setPlaying(false); setOverlay(null); setMonitor(null); setDetailsOpen(false); setArriving(false);
    if (reduced) {
      setFade(true);
      later(200, () => setOffice(k));
      later(3500, () => setFade(false));
      return;
    }
    void import("./city-office");                 // make sure the room's code is loaded by the cut
    later(850, () => setEntering(true));
    later(1300, () => setFade(true));             // the glass: fade starts just before the push ends
    later(1480, () => { setOffice(k); setEntering(false); });
    later(4500, () => setFade(false));            // safety net; normally onOfficeShown lifts it
  };
  const exitOffice = () => {
    setFade(true); setMonitor(null); setDetailsOpen(false);
    later(180, () => { setOffice(null); setArriving(!reduced); });
    later(360, () => setFade(false));
    later(reduced ? 360 : 1350, () => { setSelected(null); setArriving(false); });
  };
  const stepOffice = (dir: 1 | -1) => {
    if (!office) return;
    const i = officeOrder.indexOf(office), next = officeOrder[(i + dir + officeOrder.length) % officeOrder.length];
    setFade(true); setMonitor(null); setDetailsOpen(false);
    later(200, () => { setOffice(next); setSelected(next); });
    later(3500, () => setFade(false));            // safety net; onOfficeShown lifts it as soon as it's ready
  };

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
  // the day on screen (today unless scrubbed); limited-data flags only mean something for today
  const dayLevel = point?.level ?? regime.level;
  const dims = DIMENSION_ORDER
    .filter((k) => typeof (regime.dimensions as Record<string, number>)[k] === "number")
    .map((k) => ({ key: k as DimensionKey, score: point?.dimensions?.[k] ?? (regime.dimensions as Record<string, number>)[k], limited: !viewingPast && isLimited(k, signals, regime.dataQuality) }));
  const sceneDims = dims.map((d) => ({ ...d, score: Math.round(eased[1 + DIMENSION_ORDER.indexOf(d.key)] ?? d.score) }));
  const sceneScore = Math.round(eased[0] ?? regime.score);
  const ageH = (nowMs - Date.parse(regime.calculatedAt)) / 3_600_000;
  const stale = ageH > 8;
  const updatedTime = new Date(regime.calculatedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

  // what changed: the day on screen vs the previous SAVED day (method changes excluded)
  const prev = point ? previousDay(points, point.date) : null;
  const allChanges = point ? dimensionChanges(prev, point) : [];
  const moves = allChanges.filter((c) => c.comparable && Math.abs(c.delta) >= 1);
  const biggest = largestMove(allChanges);
  const period = prev && point ? periodLabel(prev.date, point.date) : null;
  const skipped = allChanges.filter((c) => !c.comparable);
  // insight rules run on today's raw readings only
  const insights = viewingPast ? [] : insightsFor(regime.readings);
  const readingLines = Object.fromEntries(DIMENSION_ORDER.map((k) => [k, viewingPast ? null : readingLine(k, regime.readings, signals)]));
  const resetAll = () => { setSelected(null); setOverlay(null); setDayIdx(null); setPlaying(false); };

  return (
    <div style={{ background: "var(--card-bg)", border: "1px solid var(--card-border)", borderRadius: "var(--radius-lg)", overflow: "hidden" }}>
      {/* header: all the words, as real text */}
      <div style={{ padding: "14px 18px 10px", display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px", flexWrap: "wrap" }}>
        <div style={{ minWidth: 0, flex: "1 1 260px" }}>
          <div style={{ fontSize: "var(--text-2xs)", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.06em", fontFamily: "var(--font-body)" }}>Market Regime</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: "8px" }}>
            <span style={{ fontSize: "20px", fontFamily: "var(--font-display)", fontWeight: 700, color: tone }}>{regime.label}</span>
            <span style={{ fontSize: "var(--text-sm)", fontFamily: "var(--font-mono)", color: tone }}>{`${regime.score}/100`}</span>
            <span style={{ fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>{`· ${WEATHER_LABEL[weatherFor(viewingPast && point ? levelForScore(point.score) : regime.level)]}`}</span>
          </div>
          {viewingPast && point && (
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginTop: "4px", fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)" }}>
              <span>
                {`City showing ${new Date(`${point.date}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}: `}
                <span style={{ color: LEVEL_TONE[dayLevel], fontWeight: 600 }}>{point.label}</span>{" "}
                <span style={{ fontFamily: "var(--font-mono)" }}>{point.score}</span>
              </span>
              <button type="button" onClick={() => { setDayIdx(null); setPlaying(false); }} className="bt-btn bt-btn-ghost bt-btn-sm">Back to today</button>
            </div>
          )}
          <p style={{ margin: "4px 0 0", fontSize: "var(--text-xs)", color: "var(--text-secondary)", lineHeight: 1.55, fontFamily: "var(--font-body)" }}>{regime.narrative}</p>
          <div style={{ marginTop: "4px", fontSize: "var(--text-2xs)", color: stale ? "var(--amber)" : "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
            {`Updated ${new Date(regime.calculatedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}${stale ? " · may be out of date" : " · refreshes every 4h"}`}
            {regime.dataQuality !== "full" && ` · ${regime.dataQuality === "market-only" ? "macro data unavailable" : "some signals unavailable"}`}
          </div>
        </div>
        <ViewToggle view="city" />
      </div>

      {/* what changed + up to two condition insights (real text; never trade advice) */}
      {(biggest || insights.length > 0 || (skipped.length > 0 && period)) && (
        <div className="city-banners" aria-live="polite">
          {biggest && period && (
            <div className="city-banner">
              <span className="city-banner-k">What changed</span>
              <span>{`${DIMENSION_LABELS[biggest.key]} `}<span style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>{`${biggest.from} → ${biggest.to}`}</span>{` ${period}`}</span>
            </div>
          )}
          {!biggest && period && <div className="city-banner"><span className="city-banner-k">What changed</span><span>{`No part moved ${period}`}</span></div>}
          {insights.map((i) => (
            <div key={i.id} className="city-banner">
              <span className="city-banner-k" style={{ color: i.tone === "caution" ? "var(--amber)" : "var(--green)" }}>{i.tone === "caution" ? "Watch" : "Supportive"}</span>
              <span>{i.text}</span>
            </div>
          ))}
        </div>
      )}

      {/* the city */}
      <div ref={stageRef} className="city-stage" style={{ position: "relative", background: "var(--dark-panel)", touchAction: "pan-y" }}>
        <SceneBoundary fallback={<div style={{ padding: "16px", color: "var(--text-secondary)", fontSize: "var(--text-xs)" }}>The city couldn&apos;t load on this device. <button type="button" onClick={() => writeView("simple")} style={{ background: "none", border: "none", color: "var(--brand-blue)", cursor: "pointer", fontSize: "inherit" }}>Use the simple view</button></div>}>
          <MarketCityScene score={sceneScore} level={viewingPast ? levelForScore(point!.score) : regime.level} label={viewingPast ? point!.label : regime.label} dimensions={sceneDims}
            changes={moves.map((c) => ({ key: c.key, delta: c.delta, from: c.from, to: c.to }))} changeLabel={period} readings={readingLines}
            updatedLabel={viewingPast ? new Date(`${point!.date}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : `Updated ${updatedTime}`}
            selected={selected} hovered={hovered} onSelect={enterOffice} onHover={setHovered} office={officeData} onMonitor={setMonitor} entering={entering} arriving={arriving} onOfficeShown={() => setFade(false)} prewarm={prewarm}
            active={onScreen && tabVisible} drift={!touched && !reduced} onInteract={() => setTouched(true)} reduced={reduced} />
        </SceneBoundary>
        {/* office toolbar: back, previous / next building, the full details */}
        {office && officeData && (
          <div className="city-office-bar" role="toolbar" aria-label={`${officeData.title} office`}>
            <button type="button" onClick={exitOffice} className="city-ob-btn" aria-label="Back to the city">←<span className="city-ob-wide"> City</span></button>
            <span className="city-ob-title">{officeData.title}<span style={{ fontFamily: "var(--font-mono)", marginLeft: "6px" }}>{officeData.score}</span></span>
            <span style={{ flex: 1 }} />
            <button type="button" onClick={() => stepOffice(-1)} className="city-ob-btn" aria-label="Previous building">‹</button>
            <button type="button" onClick={() => stepOffice(1)} className="city-ob-btn" aria-label="Next building">›</button>
            <button type="button" onClick={() => { setMonitor(null); setDetailsOpen(!detailsOpen); }} aria-pressed={detailsOpen} className="city-ob-btn">Details</button>
          </div>
        )}
        {office && officeData && !monitor && !detailsOpen && (
          <div className="city-office-hint">{`${officeData.decorNote} Click a monitor to read it.`}</div>
        )}
        {office && officeData && monitor && (
          <CityOfficePanel data={officeData} monitor={monitor} onClose={() => setMonitor(null)} onPick={setMonitor} still={reduced} />
        )}
        {/* the pass through the glass: a quick fade into a warm, dim glow (lamp light, not a white flash) */}
        <div aria-hidden className={`city-fade${fade ? " on" : ""}`} style={{ transition: `opacity ${reduced ? 0 : fade ? 160 : 320}ms ease` }}>
          <span>Opening the office…</span>
        </div>
        {/* dock */}
        {!selected && !office && (
          <div className="city-dock" role="toolbar" aria-label="City controls">
            <button type="button" onClick={() => { setSelected(null); setOverlay(null); }}><span className="l">Overview</span><span className="s">Overview</span></button>
            <button type="button" aria-pressed={overlay === "changes"} onClick={() => setOverlay(overlay === "changes" ? null : "changes")}><span className="l">What changed</span><span className="s">Changes</span></button>
            <button type="button" onClick={() => { setOverlay(null); timelineRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" }); timelineRef.current?.querySelector<HTMLInputElement>("input[type=range]")?.focus({ preventScroll: true }); }}><span className="l">30-day trend</span><span className="s">Trend</span></button>
            <button type="button" aria-pressed={overlay === "legend"} onClick={() => setOverlay(overlay === "legend" ? null : "legend")}><span className="l">Legend</span><span className="s">Legend</span></button>
            <button type="button" onClick={resetAll}><span className="l">Reset view</span><span className="s">Reset</span></button>
          </div>
        )}
        {overlay === "changes" && !selected && (
          <div className="city-overlay" role="dialog" aria-label="What changed">
            <div className="city-overlay-h"><strong>What changed</strong><button type="button" onClick={() => setOverlay(null)} aria-label="Close" className="bt-btn bt-btn-ghost bt-btn-sm">✕</button></div>
            {!period && <p>No earlier saved day to compare with yet.</p>}
            {period && (
              <>
                <p className="muted">{`${point ? new Date(`${point.date}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "Today"} compared ${period}. Beams in the city mark the parts that moved.`}</p>
                {allChanges.map((c) => (
                  <div key={c.key} className="city-row">
                    <span>{DIMENSION_LABELS[c.key]}</span>
                    <span style={{ fontFamily: "var(--font-mono)" }}>{`${c.from} → ${c.to}`}</span>
                    <span style={{ fontFamily: "var(--font-mono)", color: !c.comparable ? "var(--text-tertiary)" : c.delta > 0 ? "var(--green)" : c.delta < 0 ? "var(--red)" : "var(--text-tertiary)" }}>
                      {!c.comparable ? c.note : c.delta === 0 ? "no change" : `${c.delta > 0 ? "▲" : "▼"} ${Math.abs(c.delta)}`}
                    </span>
                  </div>
                ))}
                {prev && <div className="city-row" style={{ borderTop: "1px solid var(--border-subtle)", marginTop: "4px", paddingTop: "6px" }}><span>Overall</span><span style={{ fontFamily: "var(--font-mono)" }}>{`${prev.score} → ${point?.score}`}</span><span /></div>}
              </>
            )}
          </div>
        )}
        {overlay === "legend" && !selected && (
          <div className="city-overlay" role="dialog" aria-label="Legend">
            <div className="city-overlay-h"><strong>How to read the city</strong><button type="button" onClick={() => setOverlay(null)} aria-label="Close" className="bt-btn bt-btn-ghost bt-btn-sm">✕</button></div>
            <p className="muted">Shows real data</p>
            <ul>
              <li><strong>Height</strong>: the score (taller = more favorable; higher is better for every part).</li>
              <li><strong>Glass and edge light color</strong>: <span style={{ color: "var(--green)" }}>green 65+</span>, <span style={{ color: "var(--amber)" }}>amber 45–64</span>, <span style={{ color: "var(--red)" }}>red under 45</span>.</li>
              <li><strong>Regime Tower bands</strong>: one per part, bottom to top Macro → Geopolitical, each as tall as its weight in the score (28 / 22 / 18 / 14 / 8 / 10%), lit in that part&apos;s color. The beacon is the overall level.</li>
              <li><strong>Beams</strong>: only on parts that moved since the previous saved day: <span style={{ color: "var(--green)" }}>green ▲ up</span>, <span style={{ color: "var(--red)" }}>red ▼ down</span>; taller = bigger move.</li>
              <li><strong>Trains</strong>: each part&apos;s line into the tower, because it feeds the overall score. Train color = that part&apos;s score color. Parts don&apos;t affect each other.</li>
              <li><strong>Labels</strong>: name, score and the most useful raw reading.</li>
              <li><strong>Weather</strong>: the overall level: clear (Risk-On), light clouds (Constructive), overcast (Cautious), rain (Defensive), storm (Risk-Off).</li>
              <li><strong>Offices</strong>: step into any building. Its signature piece (aquarium, seismograph, map…) shows a real reading, and the room&apos;s mood follows its score.</li>
            </ul>
            <p className="muted">Decoration only</p>
            <ul><li>Lit windows, cars, streetlights, flowing water, the turning globe and the slow camera drift.</li></ul>
            <p className="muted">{`Updated ${updatedTime}. The data refreshes every 4 hours.`}</p>
          </div>
        )}
        {office && detailsOpen && (
          <CityDetailPanel selection={office} regime={regime} viewingDate={null}
            limited={Object.fromEntries(dims.map((d) => [d.key, d.limited]))}
            onClose={() => setDetailsOpen(false)} onReset={exitOffice} />
        )}
      </div>

      <div ref={timelineRef} />
      <CityTimeline points={points} index={idx} onIndex={(i) => setDayIdx(i >= lastIdx ? null : i)} playing={playing} onPlay={setPlaying} still={reduced} />

      {/* legend + the numbers, so nothing depends on the picture or on color */}
      <div style={{ padding: "10px 18px 14px" }}>
        {/* the buildings as real buttons: keyboard + screen readers reach every one, and the
            numbers never depend on the picture */}
        <div role="group" aria-label="Regime parts" style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "8px" }}>
          <button type="button" aria-pressed={office === "tower"} aria-label={`Overall: ${point?.label ?? regime.label}, ${point?.score ?? regime.score} out of 100. Opens the Regime Tower's top floor`}
            onClick={() => (office === "tower" ? exitOffice() : enterOffice("tower"))} className="city-part">
            Overall <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, color: viewingPast ? LEVEL_TONE[dayLevel] : tone }}>{point?.score ?? regime.score}</span>
          </button>
          {dims.map((d) => (
            <button key={d.key} type="button" aria-pressed={office === d.key}
              aria-label={`${DIMENSION_LABELS[d.key]}: ${d.score} out of 100. ${dimensionMeaning(d.key, d.score)}${d.limited ? ". Limited data" : ""}. Opens its office`}
              onClick={() => (office === d.key ? exitOffice() : enterOffice(d.key))} onMouseEnter={() => setHovered(d.key)} onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(d.key)} onBlur={() => setHovered(null)} className="city-part">
              {DIMENSION_LABELS[d.key]}{" "}
              <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, color: BAND_TONE[bandFor(d.score)] }}>{d.score}</span>
              {d.limited && <span style={{ color: "var(--text-tertiary)" }}> · limited</span>}
            </button>
          ))}
          <style>{`
            .city-stage { height: clamp(440px, 56vw, 560px); }
            .city-fade { position: absolute; inset: 0; z-index: 70; pointer-events: none; opacity: 0; display: flex; align-items: center; justify-content: center;
              background: radial-gradient(circle at 50% 58%, color-mix(in oklab, var(--amber) 38%, var(--dark-panel)), var(--dark-panel) 70%); }
            .city-fade.on { opacity: 1; }
            .city-fade span { color: var(--dark-panel-text); font-family: var(--font-body); font-size: var(--text-xs); opacity: 0; }
            /* only if opening takes a moment (a first visit on a slower machine) */
            .city-fade.on span { animation: city-fade-note 0.3s ease 0.6s forwards; }
            @keyframes city-fade-note { to { opacity: 0.8; } }
            @media (max-width: 560px) { .city-stage { height: min(560px, 72vh); min-height: 460px; } }
            .city-banners { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 18px 10px; }
            .city-banner { display: flex; gap: 8px; align-items: baseline; padding: 6px 10px; border-radius: var(--radius-md); background: var(--bg-elevated); border: 1px solid var(--border-subtle); font-size: var(--text-xs); color: var(--text-secondary); font-family: var(--font-body); line-height: 1.4; }
            .city-banner-k { flex-shrink: 0; font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); }
            .city-dock { position: absolute; left: 50%; bottom: 10px; transform: translateX(-50%); display: flex; gap: 2px; padding: 4px; border-radius: var(--radius-full); background: rgba(9,20,26,0.78); border: 1px solid rgba(255,255,255,0.12); backdrop-filter: blur(6px); z-index: 60; max-width: calc(100% - 16px); }
            .city-dock button { min-height: 44px; padding: 0 12px; border: none; border-radius: var(--radius-full); background: transparent; color: #e6f0ee; font-family: var(--font-body); font-size: var(--text-xs); font-weight: 600; cursor: pointer; white-space: nowrap; }
            .city-dock button:hover, .city-dock button[aria-pressed="true"] { background: rgba(255,255,255,0.12); }
            .city-dock button:focus-visible { outline: 2px solid var(--brand-blue); outline-offset: 1px; }
            .city-dock .s { display: none; }
            @media (max-width: 560px) {
              .city-dock { left: 8px; right: 8px; transform: none; max-width: none; justify-content: space-between; }
              .city-dock .l { display: none; } .city-dock .s { display: inline; }
              .city-dock button { flex: 1 1 0; padding: 0 2px; font-size: var(--text-2xs); }
              .city-banners { padding: 0 12px 8px; } .city-banner { font-size: var(--text-2xs); padding: 5px 8px; }
            }
            .city-overlay { position: absolute; left: 12px; bottom: 66px; width: min(360px, calc(100% - 24px)); max-height: calc(100% - 80px); overflow-y: auto; z-index: 61; background: var(--card-bg); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: 12px 14px; box-shadow: 0 10px 40px rgba(0,0,0,0.35); font-family: var(--font-body); font-size: var(--text-xs); color: var(--text-secondary); line-height: 1.55; }
            .city-overlay p { margin: 6px 0; } .city-overlay ul { margin: 2px 0 6px; padding-left: 16px; }
            .city-overlay .muted { color: var(--text-tertiary); font-size: var(--text-2xs); text-transform: none; }
            .city-overlay-h { display: flex; justify-content: space-between; align-items: center; color: var(--text-primary); font-size: var(--text-sm); }
            .city-row { display: grid; grid-template-columns: 1fr auto 96px; gap: 8px; padding: 2px 0; }
            .city-row > span:last-child { text-align: right; }
            .city-office-bar { position: absolute; top: 10px; left: 10px; right: 10px; display: flex; align-items: center; gap: 6px; z-index: 62; padding: 4px; border-radius: var(--radius-full); background: rgba(9,20,26,0.78); border: 1px solid rgba(255,255,255,0.12); backdrop-filter: blur(6px); }
            .city-ob-btn { min-height: 40px; min-width: 40px; padding: 0 12px; border: none; border-radius: var(--radius-full); background: rgba(255,255,255,0.08); color: #e6f0ee; font-family: var(--font-body); font-size: var(--text-xs); font-weight: 600; cursor: pointer; }
            .city-ob-btn:hover, .city-ob-btn[aria-pressed="true"] { background: rgba(255,255,255,0.18); }
            .city-ob-btn:focus-visible { outline: 2px solid var(--brand-blue); outline-offset: 1px; }
            .city-ob-title { color: #eef5f3; font-family: var(--font-body); font-size: var(--text-sm); font-weight: 700; padding: 0 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
            @media (max-width: 560px) { .city-ob-wide { display: none; } .city-ob-btn { padding: 0 10px; min-width: 44px; min-height: 44px; } .city-office-bar { gap: 4px; } }
            .city-office-hint { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); z-index: 61; padding: 6px 12px; border-radius: var(--radius-lg); background: rgba(9,20,26,0.72); color: #dfe9e6; font-family: var(--font-body); font-size: var(--text-2xs); line-height: 1.45; text-align: center; width: max-content; max-width: calc(100% - 24px); pointer-events: none; }
            .city-part { min-height: 36px; padding: 0 10px; border-radius: var(--radius-full); border: 1px solid var(--border-subtle); background: var(--bg-elevated); color: var(--text-secondary); font-family: var(--font-body); font-size: var(--text-xs); cursor: pointer; }
            .city-part[aria-pressed="true"] { border-color: var(--brand-blue); background: rgba(14,165,160,0.12); color: var(--text-primary); }
            .city-part:focus-visible { outline: 2px solid var(--brand-blue); outline-offset: 2px; }`}</style>
        </div>
        <details>
          <summary style={{ cursor: "pointer", fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", minHeight: "28px" }}>How to read this</summary>
          <ul style={{ margin: "6px 0 0", paddingLeft: "18px", fontSize: "var(--text-xs)", color: "var(--text-secondary)", lineHeight: 1.6, fontFamily: "var(--font-body)" }}>
            <li>The banded tower in the plaza is the overall score; each band is one part, sized by its weight. Its beacon is the overall level.</li>
            <li>Each landmark around it is one part of the score. Taller means more favorable. Higher is better for every part, so Inflation 73 means inflation conditions are favorable.</li>
            <li>Glass and edge-light color: <span style={{ color: "var(--green)" }}>green 65+</span>, <span style={{ color: "var(--amber)" }}>amber 45–64</span>, <span style={{ color: "var(--red)" }}>red under 45</span>. Beams mark parts that moved since the previous saved day. Drag to turn the city; tap a building (or a button above) for the details. The Legend in the city explains everything else.</li>
          </ul>
        </details>
      </div>
    </div>
  );
}

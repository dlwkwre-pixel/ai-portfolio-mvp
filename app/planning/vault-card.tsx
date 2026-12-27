"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import type { VaultPile } from "./vault-scene";
import { assignSlots, centerSlot, moveTo } from "./vault-layout";
import { getVaultLayout, saveVaultLayout, getVaultTimeline, getVaultGoals } from "./planning-actions";
import type { VaultGoal } from "./vault-jars";
import { startAmbience } from "./vault-sound";
import Link from "next/link";
import type { WeatherNow } from "@/app/api/weather/route";

// The vault: a 3D office of what you own and owe. three.js loads in its own chunk after the
// page, so the rest of the page isn't held up by it. Tapping a pile (or picking it from
// "Center on") glides the camera to it and shows its numbers.

const VaultScene = dynamic(() => import("./vault-scene"), {
  ssr: false,
  loading: () => (
    <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-tertiary)", fontSize: "var(--text-xs)", fontFamily: "var(--font-body)" }}>
      Opening the vault…
    </div>
  ),
});

const money = (n: number) => `$${Math.round(n).toLocaleString()}`;
// Tidy (pallets) or messy (cash all over the floor), remembered on this device.
const MESSY_KEY = "bt-vault-messy";
const subscribeMessy = (cb: () => void) => { window.addEventListener("storage", cb); window.addEventListener("bt-vault-messy", cb); return () => { window.removeEventListener("storage", cb); window.removeEventListener("bt-vault-messy", cb); }; };
const readMessy = () => { try { return localStorage.getItem(MESSY_KEY) === "1"; } catch { return false; } };
const writeMessy = (on: boolean) => { try { localStorage.setItem(MESSY_KEY, on ? "1" : "0"); } catch { /* storage blocked */ } window.dispatchEvent(new Event("bt-vault-messy")); };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export default function VaultCard({ layoutKey, piles, netWorth, onSelect, isPrivate, title = "Net worth vault", summary, hint, tintByChange = false, highWater = null, timelapse = false, showGoals = false }: {
  layoutKey: string;                  // which vault's arrangement to load/save ("networth", "portfolio:<id>")
  piles: VaultPile[];
  netWorth: number;
  onSelect?: (p: VaultPile) => void;  // "See chart" for the focused pile
  isPrivate: boolean;
  title?: string;
  summary?: string;   // replaces the "owned / owed" line
  hint?: string;      // replaces the how-to line under the scene
  tintByChange?: boolean; // color stacks by gain/loss (positions)
  highWater?: number | null; // highest net worth on record: matching it brings out the butler
  timelapse?: boolean; // offer "Replay the year" (pile ids must be item-history refs)
  showGoals?: boolean; // savings goals as jars on the back bench
}) {
  const [focusId, setFocusId] = useState<string | null>(null);
  const messy = useSyncExternalStore(subscribeMessy, readMessy, () => false);
  // Ambient sound: off on every visit; on only after a tap (browsers require one anyway).
  const [sound, setSound] = useState(false);
  // Live weather outside the windows. The location is asked for once (on tap), rounded to
  // ~10 km, and remembered on this device.
  const [weather, setWeather] = useState<WeatherNow | null>(null);
  const [weatherNote, setWeatherNote] = useState<string | null>(null);
  const loadWeather = (lat: number, lon: number) => {
    fetch(`/api/weather?lat=${lat}&lon=${lon}`).then((r) => (r.ok ? r.json() : null)).then((w: WeatherNow | null) => { if (w) setWeather(w); }).catch(() => {});
  };
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("bt-vault-weather-loc") ?? "null") as { lat: number; lon: number } | null;
      if (saved) loadWeather(saved.lat, saved.lon);
    } catch { /* no saved location */ }
  }, []);
  const askWeather = () => {
    if (!navigator.geolocation) { setWeatherNote("This browser can't share a location."); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = { lat: Math.round(pos.coords.latitude * 10) / 10, lon: Math.round(pos.coords.longitude * 10) / 10 };
        try { localStorage.setItem("bt-vault-weather-loc", JSON.stringify(loc)); } catch { /* ok */ }
        setWeatherNote(null);
        loadWeather(loc.lat, loc.lon);
      },
      () => setWeatherNote("Location wasn't shared, so the windows keep their usual sky."),
      { maximumAge: 3_600_000, timeout: 10_000 },
    );
  };
  // Moments: the butler at an all-time high (once per visit), a shower of bills when the
  // total crossed a $25k mark since this device last opened the vault.
  const [celebrate] = useState(() => {
    if (typeof window === "undefined") return { newHigh: false, milestone: false };
    let milestone = false, newHigh = false;
    try {
      const key = `bt-vault-seen:${layoutKey}`;
      const last = Number(localStorage.getItem(key));
      if (last > 0 && Math.floor(netWorth / 25000) > Math.floor(last / 25000)) milestone = true;
      localStorage.setItem(key, String(netWorth));
      if (highWater != null && netWorth > 0 && netWorth >= highWater - 1 && !sessionStorage.getItem(`bt-vault-butler:${layoutKey}`)) {
        newHigh = true;
        sessionStorage.setItem(`bt-vault-butler:${layoutKey}`, "1");
      }
    } catch { /* storage blocked: no celebrations, nothing breaks */ }
    return { newHigh, milestone };
  });
  // The user's arrangement of piles (saved to their account) and the arrange mode.
  const [saved, setSaved] = useState<(string | null)[] | null>(null);
  const [arranging, setArranging] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    getVaultLayout(layoutKey).then((order) => { if (live && order) setSaved(order); }).catch(() => {});
    return () => { live = false; };
  }, [layoutKey]);
  const assetIds = piles.filter((p) => !p.owed && p.value > 0).sort((a, b) => b.value - a.value).map((p) => p.id);
  const layout = assignSlots(assetIds, saved);
  const commit = (next: (string | null)[]) => { setSaved(next); void saveVaultLayout(layoutKey, next); };
  const tapPile = (p: VaultPile) => {
    if (!arranging) { setFocusId((cur) => (cur === p.id ? null : p.id)); return; }
    if (p.owed) return; // the ledgers stay by the back wall
    if (!picked) { setPicked(p.id); return; }
    if (picked !== p.id) commit(moveTo(layout, picked, layout.indexOf(p.id)));
    setPicked(null);
  };
  const tapSlot = (slot: number) => {
    if (!picked) { const id = layout[slot]; if (id) setPicked(id); return; }
    commit(moveTo(layout, picked, slot));
    setPicked(null);
  };
  useEffect(() => {
    if (!sound) return;
    return startAmbience(weather?.condition ?? null);
  }, [sound, weather?.condition]);

  // Goal jars (Planning → Goals), loaded once.
  const [goals, setGoals] = useState<VaultGoal[]>([]);
  const [goalFocus, setGoalFocus] = useState<VaultGoal | null>(null);
  useEffect(() => {
    if (!showGoals) return;
    let live = true;
    getVaultGoals().then((g) => { if (live) setGoals(g); }).catch(() => {});
    return () => { live = false; };
  }, [showGoals]);

  // Time-lapse: the year replayed month by month from each pile's history.
  const [lapse, setLapse] = useState<{ months: string[]; values: Record<string, number[]> } | null>(null);
  const [lapseIdx, setLapseIdx] = useState(0);
  const [lapseState, setLapseState] = useState<"off" | "loading" | "playing" | "paused">("off");
  const [lapseYear] = useState(() => new Date().getFullYear());
  const [lapseNote, setLapseNote] = useState<string | null>(null);
  const startLapse = () => {
    setFocusId(null); setArranging(false); setPicked(null);
    if (lapse) { setLapseIdx(0); setLapseState("playing"); return; }
    setLapseState("loading"); setLapseNote(null);
    getVaultTimeline(piles.map((p) => p.id), lapseYear).then((t) => {
      if (t.error || t.months.length === 0 || Object.keys(t.values).length === 0) {
        setLapseState("off"); setLapseNote(t.error ?? `No history for ${lapseYear} yet, so there's nothing to replay.`); return;
      }
      setLapse({ months: t.months, values: t.values }); setLapseIdx(0); setLapseState("playing");
    }).catch(() => { setLapseState("off"); setLapseNote("Couldn't load the year. Try again in a moment."); });
  };
  useEffect(() => {
    if (lapseState !== "playing" || !lapse) return;
    const t = setInterval(() => {
      setLapseIdx((i) => {
        if (i >= lapse.months.length - 1) { setLapseState("paused"); return i; }
        return i + 1;
      });
    }, 700);
    return () => clearInterval(t);
  }, [lapseState, lapse]);
  const lapsing = lapseState === "playing" || lapseState === "paused";
  const scenePiles: VaultPile[] = lapsing && lapse
    ? piles.map((p) => ({ ...p, value: lapse.values[p.id]?.[lapseIdx] ?? p.value, change: undefined, dayChange: undefined }))
    : piles;
  const lapseTotal = scenePiles.reduce((s, p) => s + (p.owed ? -p.value : p.value), 0);
  // One scale for the whole replay (the year's biggest value), so stacks grow and shrink
  // month to month instead of the biggest always looking the same size.
  const lapseMax = lapsing && lapse
    ? Math.max(1, ...piles.map((p) => p.value), ...Object.values(lapse.values).flat())
    : null;

  const owned = piles.filter((p) => !p.owed).reduce((s, p) => s + p.value, 0);
  const owed = piles.filter((p) => p.owed).reduce((s, p) => s + p.value, 0);
  const focused = piles.find((p) => p.id === focusId) ?? null;
  // "owed" in the header: fly to the debts, biggest first, the next one on each tap.
  const debtsList = piles.filter((p) => p.owed && p.value > 0).sort((a, b) => b.value - a.value);
  const showNextDebt = () => {
    setArranging(false); setPicked(null); setLapseState("off"); setGoalFocus(null);
    const at = debtsList.findIndex((d) => d.id === focusId);
    setFocusId(debtsList[(at + 1) % debtsList.length].id);
  };
  const sorted = [...piles].filter((p) => p.value > 0).sort((a, b) => b.value - a.value);

  return (
    <div style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", overflow: "hidden", marginBottom: "10px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap", padding: "14px 18px" }}>
        <div>
          <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>{title}</div>
          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)", marginTop: "2px" }}>
            {isPrivate ? "Everything you own and owe, in 3D." : <>
              <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-primary)", fontWeight: 700 }}>{money(netWorth)}</span>
              {summary ? ` · ${summary}` : <>
                {` · ${money(owned)} owned, `}
                {debtsList.length > 0 ? (
                  <button type="button" onClick={showNextDebt} title={debtsList.length > 1 ? "Tap again for the next one" : "Show it in the vault"}
                    style={{ padding: 0, border: "none", background: "none", color: "var(--red)", fontFamily: "inherit", fontSize: "inherit", textDecoration: "underline", textDecorationStyle: "dotted", textUnderlineOffset: "3px", cursor: "pointer", minHeight: "28px" }}>
                    {`${money(owed)} owed`}
                  </button>
                ) : `${money(owed)} owed`}
              </>}
            </>}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
        {weather ? (
          <span title="Live weather outside the vault's windows" style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)", padding: "0 4px" }}>
            {`${{ clear: "☀", clouds: "☁", fog: "🌫", rain: "🌧", snow: "❄", storm: "⛈" }[weather.condition]} ${weather.condition[0].toUpperCase()}${weather.condition.slice(1)}${weather.tempF != null ? ` · ${weather.tempF}°F` : ""}`}
          </span>
        ) : (
          <button type="button" onClick={askWeather}
            style={{ minHeight: "36px", padding: "0 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", background: "var(--bg-elevated)", color: "var(--text-secondary)", fontFamily: "var(--font-body)", fontSize: "var(--text-xs)", fontWeight: 600, cursor: "pointer" }}>
            Live weather
          </button>
        )}
        <button type="button" aria-pressed={sound} onClick={() => setSound((v) => !v)} title="Fire, clock and the weather outside"
          style={{ minHeight: "36px", padding: "0 12px", borderRadius: "var(--radius-sm)", border: `1px solid ${sound ? "var(--brand-blue)" : "var(--border-subtle)"}`, background: sound ? "rgba(14,165,160,0.14)" : "var(--bg-elevated)", color: sound ? "var(--brand-blue)" : "var(--text-secondary)", fontFamily: "var(--font-body)", fontSize: "var(--text-xs)", fontWeight: 600, cursor: "pointer" }}>
          {sound ? "🔊 Sound on" : "🔈 Sound"}
        </button>
        <div role="group" aria-label="How the cash sits" style={{ display: "inline-flex", padding: "2px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", background: "var(--bg-elevated)" }}>
          {([["Tidy", false], ["Messy", true]] as const).map(([label, on]) => (
            <button key={label} type="button" aria-pressed={messy === on} onClick={() => writeMessy(on)}
              style={{ minHeight: "32px", padding: "0 10px", borderRadius: "var(--radius-sm)", border: "none", background: messy === on ? "rgba(14,165,160,0.14)" : "transparent", color: messy === on ? "var(--brand-blue)" : "var(--text-secondary)", fontFamily: "var(--font-body)", fontSize: "var(--text-xs)", fontWeight: 600, cursor: "pointer" }}>
              {label}
            </button>
          ))}
        </div>
        {timelapse && (
          <button type="button" onClick={lapsing ? () => setLapseState("off") : startLapse} disabled={lapseState === "loading"}
            style={{ minHeight: "36px", padding: "0 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", background: "var(--bg-elevated)", color: "var(--text-secondary)", fontFamily: "var(--font-body)", fontSize: "var(--text-xs)", fontWeight: 600, cursor: "pointer", opacity: lapseState === "loading" ? 0.6 : 1 }}>
            {lapseState === "loading" ? "Loading the year…" : lapsing ? "Back to today" : `Replay ${lapseYear}`}
          </button>
        )}
        <button type="button" aria-pressed={arranging} onClick={() => { setArranging((a) => !a); setPicked(null); setFocusId(null); setLapseState("off"); }}
          style={{ minHeight: "36px", padding: "0 12px", borderRadius: "var(--radius-sm)", border: `1px solid ${arranging ? "var(--brand-blue)" : "var(--border-subtle)"}`, background: arranging ? "rgba(14,165,160,0.14)" : "var(--bg-elevated)", color: arranging ? "var(--brand-blue)" : "var(--text-secondary)", fontFamily: "var(--font-body)", fontSize: "var(--text-xs)", fontWeight: 600, cursor: "pointer" }}>
          {arranging ? "Done arranging" : "Arrange"}
        </button>
        <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
          Center on
          <select value={focusId ?? ""} onChange={(e) => setFocusId(e.target.value || null)}
            style={{ minHeight: "36px", maxWidth: "220px", padding: "0 8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", background: "var(--bg-elevated)", color: "var(--text-primary)", fontFamily: "var(--font-body)", fontSize: "var(--text-xs)" }}>
            <option value="">Everything</option>
            {sorted.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        </div>
      </div>
      {/* taller on phones held upright, so the room isn't a thin strip */}
      <div style={{ position: "relative", height: "clamp(340px, 62vh, 560px)", background: "var(--dark-panel)", touchAction: "none" }}>
        <VaultScene piles={scenePiles} onSelect={tapPile} focusId={arranging ? picked : focusId}
          layout={layout} arranging={arranging} onSlotTap={tapSlot}
          newHigh={celebrate.newHigh && !lapsing} milestone={celebrate.milestone && !lapsing} weather={weather?.condition ?? null}
          isPrivate={isPrivate} tintByChange={tintByChange} messy={messy} scaleMax={lapseMax} showLabels={lapsing}
          goals={lapsing || arranging ? [] : goals} onGoalSelect={(g) => { setFocusId(null); setGoalFocus(g); }} />
        {goalFocus && !arranging && !lapsing && !focused && (
          <div style={{ position: "absolute", left: "12px", top: "12px", maxWidth: "calc(100% - 24px)", padding: "12px 14px", borderRadius: "var(--radius-md)", background: "rgba(18,11,7,0.88)", border: "1px solid rgba(201,162,74,0.45)", color: "#f4ead8", fontFamily: "var(--font-body)", boxShadow: "0 8px 24px rgba(0,0,0,0.35)" }}>
            <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "#c9a24a" }}>{`Goal · ${goalFocus.name}`}</div>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: "20px", fontWeight: 700, marginTop: "2px" }}>
              {isPrivate ? "••••" : `${money(goalFocus.current)} of ${money(goalFocus.target)}`}
            </div>
            <div style={{ fontSize: "var(--text-xs)", marginTop: "2px", color: "#bfae92" }}>
              {goalFocus.current >= goalFocus.target ? "Done. The jar's full." : (() => {
                const left = goalFocus.target - goalFocus.current;
                const months = goalFocus.year ? Math.max(1, (goalFocus.year - new Date().getFullYear()) * 12 + (12 - new Date().getMonth())) : null;
                return `${isPrivate ? "••••" : money(left)} to go${months ? ` · about ${isPrivate ? "••••" : money(left / months)}/mo to finish by ${goalFocus.year}` : ""}`;
              })()}
            </div>
            <div style={{ display: "flex", gap: "8px", marginTop: "10px", flexWrap: "wrap" }}>
              <Link href="/planning/goals" style={{ minHeight: "36px", display: "inline-flex", alignItems: "center", padding: "0 12px", borderRadius: "var(--radius-sm)", border: "1px solid #c9a24a", background: "#c9a24a", color: "#1a0f08", fontWeight: 700, fontSize: "var(--text-xs)", fontFamily: "var(--font-body)", textDecoration: "none" }}>Open goals</Link>
              <button type="button" onClick={() => setGoalFocus(null)}
                style={{ minHeight: "36px", padding: "0 12px", borderRadius: "var(--radius-sm)", border: "1px solid rgba(244,234,216,0.35)", background: "transparent", color: "#f4ead8", fontSize: "var(--text-xs)", fontFamily: "var(--font-body)", cursor: "pointer" }}>
                Close
              </button>
            </div>
          </div>
        )}
        {lapsing && lapse && (
          <div aria-live="polite" style={{ position: "absolute", left: "12px", right: "12px", bottom: "12px", padding: "10px 14px", borderRadius: "var(--radius-md)", background: "rgba(18,11,7,0.88)", border: "1px solid rgba(201,162,74,0.45)", color: "#f4ead8", fontFamily: "var(--font-body)", display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 160px" }}>
              <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "#c9a24a" }}>
                {`${MONTHS[Number(lapse.months[lapseIdx].slice(5, 7)) - 1]} ${lapse.months[lapseIdx].slice(0, 4)}${lapseIdx === lapse.months.length - 1 && lapseYear === new Date().getFullYear() ? " (today)" : ""}`}
              </div>
              <div style={{ fontFamily: "var(--font-mono)", fontSize: "20px", fontWeight: 700 }}>{isPrivate ? "••••••" : money(lapseTotal)}</div>
            </div>
            <input type="range" min={0} max={lapse.months.length - 1} value={lapseIdx} aria-label="Month"
              onChange={(e) => { setLapseIdx(Number(e.target.value)); setLapseState("paused"); }}
              style={{ flex: "2 1 160px", accentColor: "#c9a24a", minHeight: "32px" }} />
            <button type="button" onClick={() => { if (lapseState === "playing") setLapseState("paused"); else { if (lapseIdx >= lapse.months.length - 1) setLapseIdx(0); setLapseState("playing"); } }}
              style={{ minHeight: "36px", minWidth: "72px", padding: "0 12px", borderRadius: "var(--radius-sm)", border: "1px solid #c9a24a", background: "#c9a24a", color: "#1a0f08", fontWeight: 700, fontSize: "var(--text-xs)", fontFamily: "var(--font-body)", cursor: "pointer" }}>
              {lapseState === "playing" ? "Pause" : lapseIdx >= lapse.months.length - 1 ? "Replay" : "Play"}
            </button>
          </div>
        )}
        {arranging && (
          <div style={{ position: "absolute", left: "12px", top: "12px", right: "12px", padding: "10px 12px", borderRadius: "var(--radius-md)", background: "rgba(18,11,7,0.88)", border: "1px solid rgba(201,162,74,0.45)", color: "#f4ead8", fontFamily: "var(--font-body)", fontSize: "var(--text-xs)", display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <span style={{ flex: 1, minWidth: "180px" }}>
              {picked ? `Now tap where ${piles.find((p) => p.id === picked)?.label ?? "it"} should go: another stack (they swap) or a gold spot.` : "Tap a stack to pick it up."}
            </span>
            {saved && (
              <button type="button" onClick={() => { commit(assignSlots(assetIds, null)); setPicked(null); }}
                style={{ minHeight: "32px", padding: "0 10px", borderRadius: "var(--radius-sm)", border: "1px solid rgba(244,234,216,0.35)", background: "transparent", color: "#f4ead8", fontSize: "var(--text-xs)", fontFamily: "var(--font-body)", cursor: "pointer" }}>
                Reset to biggest first
              </button>
            )}
          </div>
        )}
        {focused && !arranging && (
          <div style={{ position: "absolute", left: "12px", top: "12px", maxWidth: "calc(100% - 24px)", padding: "12px 14px", borderRadius: "var(--radius-md)", background: "rgba(18,11,7,0.88)", border: "1px solid rgba(201,162,74,0.45)", color: "#f4ead8", fontFamily: "var(--font-body)", boxShadow: "0 8px 24px rgba(0,0,0,0.35)" }}>
            <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "#c9a24a" }}>{focused.label}</div>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: "22px", fontWeight: 700, marginTop: "2px" }}>
              {isPrivate ? "••••••" : `${focused.owed ? "−" : ""}${money(focused.value)}`}
            </div>
            <div style={{ fontSize: "var(--text-xs)", marginTop: "2px", display: "flex", gap: "10px", flexWrap: "wrap" }}>
              {!isPrivate && focused.change != null && (
                <span style={{ color: focused.change >= 0 ? "var(--dark-panel-green)" : "#ff8a7a" }}>{`${focused.change >= 0 ? "+" : ""}${focused.change.toFixed(1)}%`}</span>
              )}
              {!isPrivate && focused.dayChange != null && Math.abs(focused.dayChange) >= 1 && (
                <span style={{ color: focused.dayChange >= 0 ? "var(--dark-panel-green)" : "#ff8a7a" }}>{`${focused.dayChange >= 0 ? "+" : "−"}${money(Math.abs(focused.dayChange))} today`}</span>
              )}
              {!isPrivate && !focused.owed && owned > 0 && <span style={{ color: "#bfae92" }}>{`${Math.round((focused.value / owned) * 100)}% of what you own`}</span>}
            </div>
            <div style={{ display: "flex", gap: "8px", marginTop: "10px", flexWrap: "wrap" }}>
              {onSelect && (
                <button type="button" onClick={() => onSelect(focused)}
                  style={{ minHeight: "36px", padding: "0 12px", borderRadius: "var(--radius-sm)", border: "1px solid #c9a24a", background: "#c9a24a", color: "#1a0f08", fontWeight: 700, fontSize: "var(--text-xs)", fontFamily: "var(--font-body)", cursor: "pointer" }}>
                  See chart
                </button>
              )}
              {!focused.owed && layout.indexOf(focused.id) !== centerSlot(assetIds.length) && (
                <button type="button" onClick={() => commit(moveTo(layout, focused.id, centerSlot(assetIds.length)))}
                  style={{ minHeight: "36px", padding: "0 12px", borderRadius: "var(--radius-sm)", border: "1px solid rgba(201,162,74,0.6)", background: "transparent", color: "#e8cf8e", fontSize: "var(--text-xs)", fontFamily: "var(--font-body)", cursor: "pointer" }}>
                  Put in the middle
                </button>
              )}
              <button type="button" onClick={() => setFocusId(null)}
                style={{ minHeight: "36px", padding: "0 12px", borderRadius: "var(--radius-sm)", border: "1px solid rgba(244,234,216,0.35)", background: "transparent", color: "#f4ead8", fontSize: "var(--text-xs)", fontFamily: "var(--font-body)", cursor: "pointer" }}>
                Back to everything
              </button>
            </div>
          </div>
        )}
      </div>
      {lapseNote && <p style={{ margin: 0, padding: "8px 18px 0", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>{lapseNote}</p>}
      {weatherNote && <p style={{ margin: 0, padding: "8px 18px 0", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>{weatherNote}</p>}
      <p style={{ margin: 0, padding: "8px 18px 12px", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
        {hint ?? "Drag to turn all the way around, pinch or scroll to zoom. Point at a stack to see what it is; tap it (or pick one above) to center on it."}
      </p>
    </div>
  );
}

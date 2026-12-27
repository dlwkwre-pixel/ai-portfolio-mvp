"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import type { VaultPile } from "./vault-scene";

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

export default function VaultCard({ piles, netWorth, onSelect, isPrivate, title = "Net worth vault", summary, hint, tintByChange = false }: {
  piles: VaultPile[];
  netWorth: number;
  onSelect?: (p: VaultPile) => void;  // "See chart" for the focused pile
  isPrivate: boolean;
  title?: string;
  summary?: string;   // replaces the "owned / owed" line
  hint?: string;      // replaces the how-to line under the scene
  tintByChange?: boolean; // color stacks by gain/loss (positions)
}) {
  const [focusId, setFocusId] = useState<string | null>(null);
  const owned = piles.filter((p) => !p.owed).reduce((s, p) => s + p.value, 0);
  const owed = piles.filter((p) => p.owed).reduce((s, p) => s + p.value, 0);
  const focused = piles.find((p) => p.id === focusId) ?? null;
  const sorted = [...piles].filter((p) => p.value > 0).sort((a, b) => b.value - a.value);

  return (
    <div style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", overflow: "hidden", marginBottom: "10px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap", padding: "14px 18px" }}>
        <div>
          <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>{title}</div>
          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)", marginTop: "2px" }}>
            {isPrivate ? "Everything you own and owe, in 3D." : <>
              <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-primary)", fontWeight: 700 }}>{money(netWorth)}</span>
              {summary ? ` · ${summary}` : ` · ${money(owned)} owned, ${money(owed)} owed`}
            </>}
          </div>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
          Center on
          <select value={focusId ?? ""} onChange={(e) => setFocusId(e.target.value || null)}
            style={{ minHeight: "36px", maxWidth: "220px", padding: "0 8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", background: "var(--bg-elevated)", color: "var(--text-primary)", fontFamily: "var(--font-body)", fontSize: "var(--text-xs)" }}>
            <option value="">Everything</option>
            {sorted.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
      </div>
      <div style={{ position: "relative", height: "min(460px, 64vh)", background: "var(--dark-panel)", touchAction: "none" }}>
        <VaultScene piles={piles} onSelect={(p) => setFocusId((cur) => (cur === p.id ? null : p.id))} focusId={focusId}
          isPrivate={isPrivate} tintByChange={tintByChange} />
        {focused && (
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
              <button type="button" onClick={() => setFocusId(null)}
                style={{ minHeight: "36px", padding: "0 12px", borderRadius: "var(--radius-sm)", border: "1px solid rgba(244,234,216,0.35)", background: "transparent", color: "#f4ead8", fontSize: "var(--text-xs)", fontFamily: "var(--font-body)", cursor: "pointer" }}>
                Back to everything
              </button>
            </div>
          </div>
        )}
      </div>
      <p style={{ margin: 0, padding: "8px 18px 12px", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
        {hint ?? "Drag to turn all the way around, pinch or scroll to zoom. Tap a stack (or pick one above) to center on it."}
      </p>
    </div>
  );
}

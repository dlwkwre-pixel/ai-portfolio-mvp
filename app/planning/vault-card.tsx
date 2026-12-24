"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Button } from "@/app/components/ui-primitives";
import type { VaultPile } from "./vault-scene";

// The net worth vault: a 3D warehouse of what you own and owe. three.js only downloads when
// someone opens it, so the Balance Sheet stays fast.

const VaultScene = dynamic(() => import("./vault-scene"), {
  ssr: false,
  loading: () => (
    <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-tertiary)", fontSize: "var(--text-xs)", fontFamily: "var(--font-body)" }}>
      Opening the vault…
    </div>
  ),
});

const money = (n: number) => `$${Math.round(n).toLocaleString()}`;

export default function VaultCard({ piles, netWorth, onSelect, isPrivate, title = "Net worth vault", summary, hint }: {
  piles: VaultPile[];
  netWorth: number;
  onSelect?: (p: VaultPile) => void;
  isPrivate: boolean;
  title?: string;
  summary?: string;   // replaces the "on the floor / in the red zone" line
  hint?: string;      // replaces the how-to line under the scene
}) {
  const [open, setOpen] = useState(false);
  const owned = piles.filter((p) => !p.owed).reduce((s, p) => s + p.value, 0);
  const owed = piles.filter((p) => p.owed).reduce((s, p) => s + p.value, 0);

  return (
    <div style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", overflow: "hidden", marginBottom: "10px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap", padding: "14px 18px" }}>
        <div>
          <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>{title}</div>
          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)", marginTop: "2px" }}>
            {isPrivate ? "Everything you own and owe, in 3D." : <>
              <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-primary)", fontWeight: 700 }}>{money(netWorth)}</span>
              {summary ? ` · ${summary}` : ` · ${money(owned)} on the floor, ${money(owed)} in the red zone`}
            </>}
          </div>
        </div>
        <Button size="sm" onClick={() => setOpen((o) => !o)} style={{ minHeight: "44px" }}>{open ? "Close the vault" : "Open the vault"}</Button>
      </div>
      {open && (
        <>
          <div style={{ height: "min(460px, 70vh)", background: "var(--dark-panel)", touchAction: "none" }}>
            <VaultScene piles={piles} onSelect={onSelect ?? (() => {})} isPrivate={isPrivate} />
          </div>
          <p style={{ margin: 0, padding: "8px 18px 12px", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
            {hint ?? "Drag to turn, pinch or scroll to zoom. Each stack of cash is sized to the account; tap one to see it over time."}
          </p>
        </>
      )}
    </div>
  );
}

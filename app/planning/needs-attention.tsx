"use client";

import Link from "next/link";

// Everything in Cash Flow that needs a look, in one list at the top: transactions to review,
// charges with no bucket, a bank that needs logging into again or hasn't synced, balance
// gaps, a paycheck that looks late. Nothing to do → nothing shown.

export type AttentionItem = {
  id: string;
  tone: "warn" | "info";
  text: string;
  action?: { label: string; onClick?: () => void; href?: string };
};

export default function NeedsAttention({ items }: { items: AttentionItem[] }) {
  if (items.length === 0) return null;
  return (
    <div className="cfo-zone" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderLeft: "3px solid var(--amber)", borderRadius: "var(--radius-lg)", padding: "12px 16px", marginBottom: "10px" }}>
      <div style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--text-primary)", fontFamily: "var(--font-body)", marginBottom: "6px" }}>
        {`Needs attention (${items.length})`}
      </div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        {items.map((it) => (
          <div key={it.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", padding: "6px 0", borderTop: "1px solid var(--border-subtle)", flexWrap: "wrap" }}>
            <span style={{ display: "flex", alignItems: "baseline", gap: "8px", fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)", lineHeight: 1.5, flex: "1 1 220px" }}>
              <span aria-hidden style={{ color: it.tone === "warn" ? "var(--amber)" : "var(--brand-blue)" }}>●</span>
              {it.text}
            </span>
            {it.action && (it.action.href ? (
              <Link href={it.action.href} style={{ fontSize: "var(--text-xs)", fontWeight: 600, color: "var(--brand-blue)", fontFamily: "var(--font-body)", minHeight: "32px", display: "inline-flex", alignItems: "center" }}>
                {it.action.label}
              </Link>
            ) : (
              <button type="button" onClick={it.action.onClick}
                style={{ minHeight: "32px", padding: "0 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", background: "var(--bg-elevated)", color: "var(--text-secondary)", fontSize: "var(--text-xs)", fontWeight: 600, fontFamily: "var(--font-body)", cursor: "pointer" }}>
                {it.action.label}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

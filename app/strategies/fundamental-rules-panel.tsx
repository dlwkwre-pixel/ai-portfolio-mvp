"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { StrategyCard } from "./types";
import { saveStrategyRules } from "./actions";
import { Button } from "@/app/components/ui-primitives";
import FundamentalBacktest from "@/app/research/fundamental-backtest";
import { PRESETS, RULE_INFO, RULE_DEFAULTS, parseRuleSet, presetRuleSet, type FundamentalRule, type FundamentalRuleSet, type RuleKey } from "@/lib/fundamentals/rules";

// The strategy's checks on a company's real financials (from its SEC filings): pick a preset
// like Lynch growth, switch rules on or off, and tune the limits.

const toInput = (r: FundamentalRule, p: "min" | "max") => {
  const v = r[p];
  if (v == null) return "";
  return RULE_INFO[r.key].unit === "%" || RULE_INFO[r.key].unit === "share" ? String(Math.round(v * 1000) / 10) : String(v);
};
const fromInput = (r: FundamentalRule, raw: string): number | undefined => {
  const n = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(n)) return undefined;
  return RULE_INFO[r.key].unit === "%" || RULE_INFO[r.key].unit === "share" ? n / 100 : n;
};

export default function FundamentalRulesPanel({ card }: { card: StrategyCard }) {
  const router = useRouter();
  const saved = parseRuleSet(card.latest_version?.scanner_bounds_json?.fundamental_rules ?? null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<FundamentalRuleSet | null>(saved);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [pending, startTransition] = useTransition();

  const val = (r: FundamentalRule, p: "min" | "max") => inputs[`${r.key}.${p}`] ?? toInput(r, p);
  const update = (key: string, patch: Partial<FundamentalRule>) =>
    setDraft((d) => (d ? { preset: "custom", rules: d.rules.map((r) => (r.key === key ? { ...r, ...patch } : r)) } : d));

  const save = (next: FundamentalRuleSet | null) => {
    setMsg(null);
    // fold the typed numbers into the rules
    const typed = Object.keys(inputs).length > 0;
    const set = next && {
      ...next,
      preset: typed ? "custom" as const : next.preset,
      rules: next.rules.map((r) => {
        const out = { ...r };
        for (const p of RULE_INFO[r.key].params) {
          const raw = inputs[`${r.key}.${p}`];
          if (raw !== undefined) out[p] = fromInput(r, raw);
        }
        return out;
      }),
    };
    startTransition(async () => {
      const res = await saveStrategyRules(card.id, set);
      if (res.error) { setMsg({ text: res.error, ok: false }); return; }
      setMsg({ text: set ? "Saved. Research and your holdings now check stocks against these rules." : "Rules removed.", ok: true });
      setInputs({});
      if (!set) setDraft(null);
      router.refresh();
    });
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
        style={{ display: "flex", alignItems: "center", gap: "6px", padding: "7px 14px", minHeight: "36px", borderRadius: "var(--radius-xl)", border: "1px solid rgba(14,165,160,0.22)", background: "rgba(14,165,160,0.06)", color: "var(--brand-blue)", fontFamily: "var(--font-body)", fontSize: "var(--text-xs)", fontWeight: 600, cursor: "pointer" }}>
        {saved ? `Fundamental rules · ${saved.rules.filter((r) => r.enabled).length} on${saved.preset !== "custom" ? ` (${PRESETS[saved.preset].name})` : ""}` : "Add fundamental rules"}
      </button>
    );
  }

  const field: React.CSSProperties = { width: "72px", minHeight: "36px", padding: "0 8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border)", background: "var(--bg-elevated)", color: "var(--text-primary)", fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)" };

  return (
    <div style={{ padding: "14px 16px", borderRadius: "var(--radius-lg)", border: "1px solid var(--border-subtle)", background: "var(--card-bg)", display: "flex", flexDirection: "column", gap: "10px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "8px", flexWrap: "wrap" }}>
        <span style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--text-primary)", fontFamily: "var(--font-body)" }}>Fundamental rules</span>
        <button type="button" onClick={() => setOpen(false)} style={{ background: "none", border: "none", color: "var(--text-tertiary)", fontSize: "var(--text-xs)", cursor: "pointer", minHeight: "32px" }}>Close</button>
      </div>
      <p style={{ margin: 0, fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)", lineHeight: 1.5 }}>
        Checks on each company&apos;s real numbers from its SEC filings. Stocks get a pass, close or fail on each, with the actual figure shown.
      </p>

      {!draft ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          {(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((id) => (
            <div key={id} style={{ padding: "10px 12px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-subtle)", background: "var(--bg-elevated)" }}>
              <div style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--text-primary)", fontFamily: "var(--font-body)" }}>{PRESETS[id].name}</div>
              <div style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)", margin: "3px 0 8px", lineHeight: 1.5 }}>{PRESETS[id].blurb}</div>
              <Button size="sm" variant="primary" onClick={() => setDraft(presetRuleSet(id))}>Start from {PRESETS[id].name}</Button>
            </div>
          ))}
        </div>
      ) : (
        <>
          {draft.rules.map((r) => {
            const info = RULE_INFO[r.key];
            const unit = info.unit === "%" || info.unit === "share" ? "%" : info.unit === "x" ? "×" : info.suffix ?? "";
            return (
              <div key={r.key} style={{ display: "flex", alignItems: "flex-start", gap: "10px", padding: "8px 0", borderTop: "1px solid var(--border-subtle)", opacity: r.enabled ? 1 : 0.55 }}>
                <input type="checkbox" checked={r.enabled} onChange={(e) => update(r.key, { enabled: e.target.checked })} aria-label={`Use ${info.label}`}
                  style={{ width: "20px", height: "20px", marginTop: "2px", accentColor: "var(--brand-blue)", flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--text-primary)", fontFamily: "var(--font-body)" }}>{info.label}</div>
                  <div style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", lineHeight: 1.45 }}>{info.why}</div>
                  {info.params.length > 0 && (
                    <div style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "6px", flexWrap: "wrap", fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)" }}>
                      {info.params.map((p, i) => (
                        <label key={p} style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                          {i > 0 ? "to" : info.unit === "share" || (p === "min" && info.params.length === 1) ? "at least" : p === "min" ? "from" : "under"}
                          <input inputMode="decimal" disabled={!r.enabled} value={val(r, p)} onChange={(e) => setInputs((x) => ({ ...x, [`${r.key}.${p}`]: e.target.value }))} style={field} />
                          {unit}
                        </label>
                      ))}
                      {info.unit === "share" && <span>of EPS growth</span>}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {(() => {
            const missing = (Object.keys(RULE_INFO) as RuleKey[]).filter((k) => !draft.rules.some((r) => r.key === k));
            if (missing.length === 0) return null;
            return (
              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", borderTop: "1px solid var(--border-subtle)", paddingTop: "8px" }}>
                Add a rule
                <select value="" onChange={(e) => {
                  const k = e.target.value as RuleKey;
                  if (k) setDraft((d) => (d ? { preset: "custom", rules: [...d.rules, { ...RULE_DEFAULTS[k] }] } : d));
                }}
                  style={{ minHeight: "36px", maxWidth: "260px", padding: "0 8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border)", background: "var(--bg-elevated)", color: "var(--text-primary)", fontSize: "var(--text-xs)", fontFamily: "var(--font-body)" }}>
                  <option value="">Choose…</option>
                  {missing.map((k) => <option key={k} value={k}>{RULE_INFO[k].label}</option>)}
                </select>
              </label>
            );
          })()}
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            <Button variant="primary" disabled={pending} onClick={() => save(draft)}>{pending ? "Saving…" : "Save rules"}</Button>
            {saved && <Button variant="ghost" disabled={pending} onClick={() => save(null)}>Remove rules</Button>}
            {!saved && <Button variant="ghost" onClick={() => setDraft(null)}>Back</Button>}
            <Button variant="ghost" onClick={() => { setDraft(null); setInputs({}); }}>Choose a different preset</Button>
          </div>
        </>
      )}
      {msg && <div style={{ fontSize: "var(--text-xs)", color: msg.ok ? "var(--green)" : "var(--red)", fontFamily: "var(--font-body)" }}>{msg.text}</div>}
      {saved && <FundamentalBacktest key={JSON.stringify(saved)} setId={`s:${card.id}`} label="this strategy's rules" />}
    </div>
  );
}

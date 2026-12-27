"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { listMerchantRules, updateMerchantRule, deleteMerchantRule, type MerchantRule } from "./planning-actions";

// Every "always sort this merchant into that bucket" rule the app has learned, in one list:
// change where a merchant goes, or forget the rule. Rules come from "remember" when sorting
// a transaction; the next sync sorts that merchant automatically.

type Bucket = { id: string; label: string; type: string };

export default function MerchantRulesCard({ buckets }: { buckets: Bucket[] }) {
  const [open, setOpen] = useState(false);
  const [rules, setRules] = useState<MerchantRule[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let alive = true;
    listMerchantRules().then((r) => { if (!alive) return; setRules(r.rules); if (r.error) setError(r.error); });
    return () => { alive = false; };
  }, []);

  const byId = useMemo(() => new Map(buckets.map((b) => [b.id, b])), [buckets]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (rules ?? []).filter((r) => !q || r.merchant.includes(q) || (byId.get(r.itemId)?.label ?? "").toLowerCase().includes(q));
  }, [rules, query, byId]);

  if (rules === null || rules.length === 0) return null;

  const change = (id: string, itemId: string) => {
    const before = rules;
    setRules(rules.map((r) => (r.id === id ? { ...r, itemId } : r)));
    startTransition(async () => {
      const res = await updateMerchantRule(id, itemId);
      if (res.error) { setRules(before); setError(res.error); }
    });
  };
  const remove = (id: string) => {
    const before = rules;
    setRules(rules.filter((r) => r.id !== id));
    startTransition(async () => {
      const res = await deleteMerchantRule(id);
      if (res.error) { setRules(before); setError(res.error); }
    });
  };

  const expense = buckets.filter((b) => b.type === "expense");
  const income = buckets.filter((b) => b.type === "income");
  const nice = (key: string) => key.replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <div className="cfo-zone" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", padding: "14px 20px", marginBottom: "10px" }}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        style={{ display: "flex", width: "100%", justifyContent: "space-between", alignItems: "center", gap: "10px", background: "none", border: "none", padding: 0, cursor: "pointer", minHeight: "36px", textAlign: "left" }}>
        <span>
          <span style={{ display: "block", fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--text-primary)", fontFamily: "var(--font-body)" }}>{`Auto-sort rules (${rules.length})`}</span>
          <span style={{ display: "block", fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>Merchants the app files for you automatically. Change where one goes, or forget it.</span>
        </span>
        <span aria-hidden style={{ color: "var(--text-tertiary)", fontSize: "var(--text-sm)", transform: open ? "rotate(180deg)" : "none", transition: "transform 160ms ease" }}>▾</span>
      </button>

      {open && (
        <div style={{ marginTop: "10px", opacity: pending ? 0.7 : 1, transition: "opacity 120ms" }}>
          {error && <div style={{ fontSize: "var(--text-xs)", color: "var(--red)", fontFamily: "var(--font-body)", marginBottom: "8px" }}>{error}</div>}
          {rules.length > 8 && (
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a merchant or bucket"
              style={{ width: "100%", minHeight: "40px", padding: "0 12px", borderRadius: "var(--radius-md)", border: "1px solid var(--border)", background: "var(--bg-elevated)", color: "var(--text-primary)", fontSize: "var(--text-sm)", fontFamily: "var(--font-body)", marginBottom: "8px", boxSizing: "border-box" }} />
          )}
          {shown.map((r) => (
            <div key={r.id} style={{ display: "flex", alignItems: "center", gap: "8px", padding: "6px 0", borderTop: "1px solid var(--border-subtle)", flexWrap: "wrap" }}>
              <span style={{ flex: "1 1 140px", fontSize: "var(--text-sm)", color: "var(--text-primary)", fontFamily: "var(--font-body)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nice(r.merchant)}</span>
              <span aria-hidden style={{ color: "var(--text-tertiary)", fontSize: "var(--text-xs)" }}>→</span>
              <select value={r.itemId} onChange={(e) => change(r.id, e.target.value)} aria-label={`Bucket for ${nice(r.merchant)}`}
                style={{ flex: "1 1 150px", minHeight: "36px", padding: "0 8px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border)", background: "var(--bg-elevated)", color: "var(--text-primary)", fontSize: "var(--text-xs)", fontFamily: "var(--font-body)" }}>
                {!byId.has(r.itemId) && <option value={r.itemId}>(deleted bucket)</option>}
                {expense.length > 0 && <optgroup label="Spending">{expense.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</optgroup>}
                {income.length > 0 && <optgroup label="Income">{income.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</optgroup>}
              </select>
              <button type="button" onClick={() => remove(r.id)} aria-label={`Forget the rule for ${nice(r.merchant)}`}
                style={{ minHeight: "36px", padding: "0 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", background: "transparent", color: "var(--text-tertiary)", fontSize: "var(--text-xs)", fontWeight: 600, fontFamily: "var(--font-body)", cursor: "pointer" }}>
                Forget
              </button>
            </div>
          ))}
          {shown.length === 0 && <div style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", padding: "6px 0" }}>No rule matches that.</div>}
          <p style={{ margin: "8px 0 0", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", lineHeight: 1.5 }}>
            Changing a rule affects new transactions from now on; ones already sorted stay where they are.
          </p>
        </div>
      )}
    </div>
  );
}

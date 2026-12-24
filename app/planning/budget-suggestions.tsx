"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/app/components/ui-primitives";
import { applyBudgetSuggestions } from "./planning-actions";

// "Suggest my budget": monthly lines whose plan is well off what they typically run. Typical
// = the median of recent finished months, so one unusual month (holiday shopping) doesn't
// move it. Each suggestion can be taken on its own; nothing changes until they tap.

export type BudgetSuggestion = {
  id: string;
  label: string;
  current: number;
  suggested: number;
  months: { label: string; amount: number }[];
};

const money = (n: number) => `$${Math.round(n).toLocaleString()}`;

export default function BudgetSuggestions({ suggestions, isPrivate }: { suggestions: BudgetSuggestion[]; isPrivate: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<string | null>(null);
  const shown = suggestions.filter((s) => !hidden.has(s.id));
  if (shown.length === 0 && !msg) return null;
  const ph = (n: number) => (isPrivate ? "••••" : money(n));

  function apply(list: BudgetSuggestion[]) {
    setMsg(null);
    startTransition(async () => {
      const res = await applyBudgetSuggestions(list.map((s) => ({ id: s.id, amount: s.suggested })));
      if (res.error) { setMsg(res.error); return; }
      setHidden((h) => new Set([...h, ...list.map((s) => s.id)]));
      setMsg(`Updated ${res.applied} budget line${res.applied === 1 ? "" : "s"} from this month on. Earlier months keep their old budget.`);
      router.refresh();
    });
  }

  return (
    <div className="cfo-zone" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", padding: "16px 20px", marginBottom: "10px", display: "flex", flexDirection: "column", gap: "10px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "10px", flexWrap: "wrap" }}>
        <div>
          <div style={{ fontFamily: "var(--font-display)", fontSize: "var(--text-base)", fontWeight: 700, color: "var(--text-primary)" }}>Suggested budget</div>
          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginTop: "2px", lineHeight: 1.5 }}>
            These lines usually run well above or below their budget. Typical is the middle of your last few months, so one unusual month doesn&apos;t count against you.
          </div>
        </div>
        {shown.length > 1 && <Button size="sm" onClick={() => apply(shown)} disabled={pending} style={{ minHeight: "44px" }}>{pending ? "Updating…" : "Use all"}</Button>}
      </div>
      {shown.map((s) => (
        <div key={s.id} style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", padding: "8px 0", borderTop: "1px solid var(--border-subtle)" }}>
          <div style={{ flex: "1 1 220px", minWidth: 0 }}>
            <div style={{ fontSize: "var(--text-sm)", color: "var(--text-primary)", fontFamily: "var(--font-body)", fontWeight: 600 }}>
              {s.label}{" "}
              <span style={{ fontFamily: "var(--font-mono)", fontWeight: 500, color: "var(--text-secondary)" }}>{ph(s.current)} → {ph(s.suggested)}</span>
            </div>
            <div style={{ fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-mono)", marginTop: "2px" }}>
              {s.months.map((m) => `${m.label} ${ph(m.amount)}`).join(" · ")}
            </div>
          </div>
          <Button size="sm" onClick={() => apply([s])} disabled={pending} style={{ minHeight: "40px" }}>{`Use ${ph(s.suggested)}`}</Button>
          <button type="button" onClick={() => setHidden((h) => new Set([...h, s.id]))}
            style={{ minHeight: "40px", padding: "0 10px", border: "none", background: "none", color: "var(--text-tertiary)", fontSize: "var(--text-xs)", fontFamily: "var(--font-body)", cursor: "pointer" }}>
            Keep {ph(s.current)}
          </button>
        </div>
      ))}
      {msg && <p role="status" style={{ margin: 0, fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)" }}>{msg}</p>}
    </div>
  );
}

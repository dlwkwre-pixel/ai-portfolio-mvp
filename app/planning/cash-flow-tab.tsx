"use client";

import { useState, useTransition, useMemo, useEffect } from "react";
import { useRouter } from "next/navigation";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine } from "recharts";
import type { CashFlowItem, ExpenseActual, BudgetHistoryEntry, NetWorthSnapshot } from "./planning-actions";
import {
  addCashFlowItem, updateCashFlowItem, deleteCashFlowItem, setCashFlowItemCategory,
  syncForecastToActuals,
  markCashFlowItemPaid, clearCashFlowItemPaid, updateSurplusAllocation,
} from "./planning-actions";
import type { ImportedItem } from "@/app/api/planning/import/route";
import {
  fmt, fmtFull, toMonthly, getEffectiveBudgetEntry,
  LineItemRow, AddItemRow, sectionHeadStyle,
  MONTH_NAMES, normLabel, categoryOf, EXPENSE_CATEGORIES, getCategoryForExpense,
} from "./planning-shared";
import { computeAvailableToInvest, nextOccurrenceOnOrAfter, toDateOnly } from "@/lib/planning/cash-flow-forecast";
import { computeMonthIncome, findRecurringCharges, isSavingsAdjustment, priceAlertId, recentPaycheck, recordedIncomeByMonth, type CashFlowTransaction } from "@/lib/planning/transactions";
import UnrecordedBills, { type UnrecordedLine } from "./unrecorded-bills";
import MonthCloseCard, { type MonthCloseRow } from "./month-close-card";
import RecurringChargesCard from "./recurring-charges-card";
import UnusualChargesCard from "./unusual-charges-card";
import { findUnusualCharges } from "@/lib/planning/unusual-charges";
import LeftoverPlan from "./leftover-plan";
import IncomePlanNote from "./income-plan-note";
import { likelyPaycheckSource } from "@/lib/planning/pay-schedule";
import type { RatedAccount } from "@/lib/planning/money-priorities";
import StickyMonthBar from "./sticky-month-bar";
import { billPlanForMonth, fundLedger, intervalMonths, monthsSinceDue, nextDueMonth } from "@/lib/planning/frequency";
import SinkingFunds, { type SinkingFund } from "./sinking-funds";
import BillScheduleEditor from "./bill-schedule-editor";
import PaceGuide, { type PaceData } from "./pace-guide";
import MoneyStory from "./money-story";
import BankSyncNote, { type BankLinkInfo } from "./bank-sync-note";
import BudgetSuggestions, { type BudgetSuggestion } from "./budget-suggestions";
import NeedsAttention, { type AttentionItem } from "./needs-attention";
import CashForecast60, { type CashEvent } from "./cash-forecast-60";
import MerchantRulesCard from "./merchant-rules-card";
import AddTransactionForm from "./add-transaction-form";
import { deleteImportBatch, updateTransactionBucket, deleteTransaction, dismissUnusualCharges, getApyChecks, setAccountRate } from "./planning-actions";
import type { ApyCheck } from "@/lib/planning/apy-check";
import TransactionImportPanel, { type ImportSavedSummary } from "./transaction-import-panel";
import MonthTransactions from "./month-transactions";

// ── Budget grouping (statement → budget-line preview) ──────────────────────

type BudgetGroupRow = {
  id: string;              // unique key: category or "sub:<normLabel>"
  label: string;           // display label (editable)
  category: string;        // bucket name
  amount: number;          // editable monthly total
  merchants: { label: string; amount: number }[];
  isSubscription: boolean;
  selected: boolean;
  existingId: string | null;      // matching existing budget item id
  existingAmount: number | null;
  existingLabel: string | null;
  // Only set for rows sourced from groupForBudgetFromActuals — undefined for
  // statement-parsed rows, which don't have a logging-history concept.
  monthsElapsed?: number;
  monthsWithData?: number;
};

function groupForBudget(items: ImportedItem[], existingItems: CashFlowItem[]): BudgetGroupRow[] {
  const catMap = new Map<string, { amount: number; merchants: { label: string; amount: number }[] }>();
  const subMap = new Map<string, { amount: number; origLabel: string }>();

  for (const item of items) {
    if (item.type === "income") continue;
    const monthly = toMonthly(item.amount, item.frequency);
    const cat = categoryOf(item);
    if (cat === "Subscriptions") {
      const norm = normLabel(item.label);
      const prev = subMap.get(norm);
      subMap.set(norm, { amount: (prev?.amount ?? 0) + monthly, origLabel: prev?.origLabel ?? item.label });
    } else {
      const g = catMap.get(cat) ?? { amount: 0, merchants: [] };
      g.amount += monthly;
      g.merchants.push({ label: item.label, amount: monthly });
      catMap.set(cat, g);
    }
  }

  function findExisting(cat: string, label?: string): CashFlowItem | undefined {
    if (label) {
      const n = normLabel(label);
      const byLabel = existingItems.find((i) => normLabel(i.label) === n);
      if (byLabel) return byLabel;
    }
    return existingItems.find((i) => categoryOf(i) === cat);
  }

  const catRows: BudgetGroupRow[] = Array.from(catMap.entries()).map(([cat, { amount, merchants }]) => {
    const ex = findExisting(cat);
    return {
      id: cat,
      label: cat,
      category: cat,
      amount: Math.round(amount),
      merchants,
      isSubscription: false,
      selected: !ex,
      existingId: ex?.id ?? null,
      existingAmount: ex ? toMonthly(ex.amount, ex.frequency) : null,
      existingLabel: ex?.label ?? null,
    };
  });

  const subRows: BudgetGroupRow[] = Array.from(subMap.entries()).map(([norm, { amount, origLabel }]) => {
    const ex = existingItems.find((i) => normLabel(i.label) === norm);
    return {
      id: `sub:${norm}`,
      label: origLabel,
      category: "Subscriptions",
      amount: Math.round(amount * 100) / 100,
      merchants: [],
      isSubscription: true,
      selected: !ex,
      existingId: ex?.id ?? null,
      existingAmount: ex ? toMonthly(ex.amount, ex.frequency) : null,
      existingLabel: ex?.label ?? null,
    };
  });

  return [...catRows, ...subRows].sort((a, b) => {
    if (a.isSubscription !== b.isSubscription) return a.isSubscription ? 1 : -1;
    return a.label.localeCompare(b.label);
  });
}


// ── Shared budget review table ──────────────────────────────────────────────
// Used by both AiImportPanel (statement paste) and ActualsRefreshPanel (already-
// logged actuals) — kept as one presentational component parameterized by copy so
// neither flow's very different data-entry mechanics (paste+parse vs. synchronous
// DB aggregation) leak into the other's state machine.

type BudgetReviewTableProps = {
  rows: BudgetGroupRow[];
  onUpdateRow: (idx: number, patch: Partial<BudgetGroupRow>) => void;
  onSubmit: () => void;
  submitting: boolean;
  submitLabel: (selectedCount: number) => string;
  existingBannerText?: (existingCount: number) => string;
  secondaryAction?: { label: string; onClick: () => void };
};

function BudgetReviewTable({ rows, onUpdateRow, onSubmit, submitting, submitLabel, existingBannerText, secondaryAction }: BudgetReviewTableProps) {
  const selectedCount = rows.filter((r) => r.selected).length;
  const existingCount = rows.filter((r) => r.existingId).length;

  return (
    <>
      {existingCount > 0 && existingBannerText && (
        <div style={{ padding: "8px 12px", borderRadius: "var(--radius-md)", background: "var(--card-bg)", border: "1px solid var(--card-border)", fontSize: "11px", color: "oklch(0.65 0.18 195)", fontFamily: "var(--font-body)" }}>
          {existingBannerText(existingCount)}
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: "1px" }}>
        <div style={{ display: "grid", gridTemplateColumns: "28px 1fr 100px", padding: "4px 6px", borderBottom: "1px solid var(--border-subtle)" }}>
          {["", "Category / Item", "Monthly ($)"].map((h, i) => (
            <span key={i} style={{ fontSize: "10px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", textTransform: "uppercase", letterSpacing: "0.06em", textAlign: i === 2 ? "right" : "left" }}>{h}</span>
          ))}
        </div>

        {rows.map((row, idx) => {
          // A caution, not a block — total/monthsElapsed can't tell "genuinely
          // biannual expense" from "normally-monthly, just under-logged," so flag
          // sparse coverage and let the user judge whether to trust the average.
          const lowCoverage = row.monthsElapsed !== undefined && row.monthsWithData !== undefined
            && row.monthsElapsed > 0 && row.monthsWithData / row.monthsElapsed < 0.5;
          const delta = row.existingAmount != null ? row.amount - row.existingAmount : null;
          // Only worth calling out the matched item's own name when it differs from
          // this row's label (paste flow: category "Food & Dining" -> item "Groceries").
          // Actuals-flow rows always have label === existingLabel, so this naturally
          // stays quiet there — the delta line below already says what changed.
          const showExistingNote = row.existingId && row.existingLabel && row.label !== row.existingLabel;
          return (
            <div key={row.id} style={{
              borderBottom: "1px solid var(--border-subtle)",
              opacity: row.selected ? 1 : 0.45,
              background: row.existingId ? "rgba(63,174,74,0.03)" : "transparent",
            }}>
              <div style={{ display: "grid", gridTemplateColumns: "28px 1fr 100px", alignItems: "center", padding: "7px 6px", gap: "8px" }}>
                <input type="checkbox" checked={row.selected} onChange={() => onUpdateRow(idx, { selected: !row.selected })}
                  style={{ accentColor: "var(--brand-blue)", cursor: "pointer" }} />
                <div style={{ minWidth: 0 }}>
                  <input
                    value={row.label}
                    onChange={(e) => onUpdateRow(idx, { label: e.target.value })}
                    style={{ background: "transparent", border: "1px solid transparent", borderRadius: "4px", color: "var(--text-primary)", fontFamily: "var(--font-body)", fontSize: "12px", fontWeight: 500, padding: "2px 4px", width: "100%", outline: "none", boxSizing: "border-box" }}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "var(--brand-blue)")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "transparent")}
                  />
                  <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                    {row.isSubscription ? (
                      <span style={{ fontSize: "10px", color: "var(--text-muted)", fontFamily: "var(--font-body)" }}>Subscription</span>
                    ) : row.merchants.length > 0 ? (
                      <span style={{ fontSize: "10px", color: "var(--text-muted)", fontFamily: "var(--font-body)" }}>
                        {row.merchants.slice(0, 3).map((m) => m.label).join(", ")}{row.merchants.length > 3 ? ` +${row.merchants.length - 3} more` : ""}
                      </span>
                    ) : null}
                    {showExistingNote && (
                      <span style={{ fontSize: "10px", color: "oklch(0.65 0.18 195)", fontFamily: "var(--font-body)" }}>
                        · exists: {row.existingLabel} ${row.existingAmount?.toLocaleString(undefined, { maximumFractionDigits: 0 })}/mo
                      </span>
                    )}
                    {lowCoverage && (
                      <span title="This average may reflect sparse or inconsistent logging, not a real recurring cadence" style={{ fontSize: "9px", fontWeight: 700, color: "#f59e0b", background: "rgba(245,158,11,0.1)", border: "1px solid rgba(245,158,11,0.3)", borderRadius: "999px", padding: "1px 6px" }}>
                        {row.monthsWithData} of {row.monthsElapsed} mo logged
                      </span>
                    )}
                  </div>
                </div>
                <div>
                  <input
                    type="number" min={0} step={0.01}
                    value={row.amount}
                    onChange={(e) => onUpdateRow(idx, { amount: Number(e.target.value) })}
                    style={{ background: "transparent", border: "1px solid transparent", borderRadius: "4px", color: "var(--text-primary)", fontFamily: "var(--font-mono)", fontSize: "12px", padding: "2px 4px", width: "100%", textAlign: "right", outline: "none", boxSizing: "border-box" }}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "var(--brand-blue)")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "transparent")}
                  />
                  {delta !== null && Math.round(delta) !== 0 && (
                    <div style={{ fontSize: "9px", fontFamily: "var(--font-mono)", textAlign: "right", marginTop: "2px", color: delta > 0 ? "oklch(0.65 0.18 25)" : "oklch(0.72 0.19 145)" }}>
                      was {fmt(row.existingAmount!)} ({delta > 0 ? "+" : "−"}{fmt(Math.abs(delta))})
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" onClick={onSubmit} disabled={submitting || selectedCount === 0}
          style={{ padding: "7px 16px", borderRadius: "var(--radius-md)", border: "none", background: selectedCount === 0 ? "var(--border-subtle)" : "var(--brand-blue)", color: selectedCount === 0 ? "var(--text-tertiary)" : "#fff", fontFamily: "var(--font-body)", fontSize: "12px", fontWeight: 600, cursor: selectedCount === 0 ? "default" : "pointer" }}>
          {submitting ? "Saving…" : submitLabel(selectedCount)}
        </button>
        {secondaryAction && (
          <button type="button" onClick={secondaryAction.onClick}
            style={{ padding: "7px 12px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-subtle)", background: "transparent", color: "var(--text-secondary)", fontFamily: "var(--font-body)", fontSize: "12px", cursor: "pointer" }}>
            {secondaryAction.label}
          </button>
        )}
        <span style={{ fontSize: "11px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginLeft: "auto" }}>
          {selectedCount} of {rows.length} selected
        </span>
      </div>
    </>
  );
}

// ── AI Import Panel (paste a statement) ─────────────────────────────────────

type AiImportPanelProps = {
  existingItems: CashFlowItem[];
  onAdd: (rows: BudgetGroupRow[]) => Promise<void>;
};

function AiImportPanel({ existingItems, onAdd }: AiImportPanelProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"paste" | "review" | "done">("paste");
  const [rawText, setRawText] = useState("");
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [allParsed, setAllParsed] = useState<ImportedItem[]>([]);
  const [preview, setPreview] = useState<BudgetGroupRow[]>([]);
  const [adding, setAdding] = useState(false);
  const [addedCount, setAddedCount] = useState<number | null>(null);

  async function handleParse() {
    if (!rawText.trim()) return;
    setParsing(true);
    setParseError(null);
    try {
      const res = await fetch("/api/planning/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: rawText, mode: "statement" }),
      });
      const data = await res.json() as { items?: ImportedItem[]; error?: string };
      if (!res.ok || data.error) { setParseError(data.error ?? "Something went wrong."); return; }
      if (!data.items || data.items.length === 0) {
        setParseError("No expense items detected. Try pasting more of your statement.");
        return;
      }
      const merged = [...allParsed, ...data.items];
      setAllParsed(merged);
      setPreview(groupForBudget(merged, existingItems));
      setRawText("");
      setStep("review");
    } catch {
      setParseError("Network error — please try again.");
    } finally {
      setParsing(false);
    }
  }

  async function handleAdd() {
    const selected = preview.filter((r) => r.selected);
    if (selected.length === 0) return;
    setAdding(true);
    try {
      await onAdd(selected);
      setAddedCount(selected.length);
      setStep("done");
      router.refresh();
    } finally {
      setAdding(false);
    }
  }

  function reset() {
    setOpen(false); setStep("paste"); setRawText(""); setAllParsed([]);
    setPreview([]); setParseError(null); setAddedCount(null);
  }

  function updateRow(idx: number, patch: Partial<BudgetGroupRow>) {
    setPreview((prev) => prev.map((r, i) => i === idx ? { ...r, ...patch } : r));
  }

  if (!open) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
        <button
          type="button"
          onClick={() => { setOpen(true); setStep("paste"); setAddedCount(null); }}
          style={{
            display: "flex", alignItems: "center", gap: "6px",
            padding: "7px 14px", borderRadius: "var(--radius-md)",
            border: "1px dashed var(--border-subtle)", background: "transparent",
            color: "var(--text-tertiary)", fontFamily: "var(--font-body)",
            fontSize: "12px", cursor: "pointer", width: "100%", justifyContent: "center",
            transition: "border-color 0.15s, color 0.15s",
          }}
          onMouseEnter={(e) => { const b = e.currentTarget; b.style.color = "var(--text-secondary)"; b.style.borderColor = "var(--text-tertiary)"; }}
          onMouseLeave={(e) => { const b = e.currentTarget; b.style.color = "var(--text-tertiary)"; b.style.borderColor = "var(--border-subtle)"; }}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
            <path d="M8 2v8M5 7l3 3 3-3M2 11v1.5A1.5 1.5 0 003.5 14h9a1.5 1.5 0 001.5-1.5V11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
          Import new statement to set budget
        </button>
        <p style={{ fontSize: "10.5px", color: "var(--text-muted)", fontFamily: "var(--font-body)", margin: 0, textAlign: "center" }}>
          Paste a statement Atlas hasn&apos;t seen yet — creates or updates budget items from scratch.
        </p>
      </div>
    );
  }

  return (
    <div style={{ background: "var(--card-bg)", border: "1px solid var(--card-border)", borderRadius: "var(--radius-lg)", padding: "16px 20px", display: "flex", flexDirection: "column", gap: "14px" }}>

      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <span style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-primary)", fontFamily: "var(--font-body)" }}>Budget Setup from Statement</span>
          <p style={{ fontSize: "11px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", margin: "2px 0 0" }}>
            {step === "paste"
              ? "Atlas groups spending by category and estimates monthly targets. Existing budget items won't be touched."
              : `${allParsed.length} transactions analyzed across ${allParsed.length > 0 ? "your statement(s)" : "0 statements"}.`}
          </p>
        </div>
        <button type="button" onClick={reset}
          style={{ background: "none", border: "none", color: "var(--text-tertiary)", cursor: "pointer", padding: "2px", fontSize: "18px", lineHeight: 1, flexShrink: 0 }}>
          ×
        </button>
      </div>

      {/* Done state */}
      {step === "done" && (
        <div style={{ textAlign: "center", padding: "12px 0" }}>
          <div style={{ fontSize: "20px", marginBottom: "6px", color: "var(--green)" }}>✓</div>
          <p style={{ fontSize: "13px", color: "var(--green)", fontFamily: "var(--font-body)", margin: 0, fontWeight: 600 }}>
            {addedCount} budget item{addedCount !== 1 ? "s" : ""} added
          </p>
          <button type="button" onClick={reset}
            style={{ marginTop: "10px", fontSize: "11px", color: "var(--text-tertiary)", background: "none", border: "none", cursor: "pointer", textDecoration: "underline", fontFamily: "var(--font-body)" }}>
            Done
          </button>
        </div>
      )}

      {/* Review step */}
      {step === "review" && (
        <BudgetReviewTable
          rows={preview}
          onUpdateRow={updateRow}
          onSubmit={handleAdd}
          submitting={adding}
          submitLabel={(n) => `Add ${n} to Budget`}
          existingBannerText={(n) => `${n} categor${n !== 1 ? "ies" : "y"} already in your budget — pre-deselected. Re-check to update its amount instead of adding a duplicate.`}
          secondaryAction={{ label: "+ Add Another Statement", onClick: () => setStep("paste") }}
        />
      )}

      {/* Paste step */}
      {step === "paste" && (
        <>
          {allParsed.length > 0 && (
            <div style={{ padding: "6px 10px", borderRadius: "var(--radius-md)", background: "var(--card-bg)", border: "1px solid var(--card-border)", fontSize: "11px", color: "var(--green)", fontFamily: "var(--font-body)" }}>
              {allParsed.length} transactions already loaded — paste another statement to add to the mix.
            </div>
          )}
          <textarea
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder={"Paste a credit card or bank statement — CSV export, copied transactions, or plain text. Atlas groups charges by category automatically."}
            rows={6}
            style={{ width: "100%", boxSizing: "border-box", background: "var(--bg-elevated)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-md)", color: "var(--text-primary)", fontFamily: "var(--font-body)", fontSize: "12px", padding: "10px 12px", resize: "vertical", outline: "none", lineHeight: 1.6 }}
            onFocus={(e) => (e.currentTarget.style.borderColor = "var(--brand-blue)")}
            onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-subtle)")}
          />
          {parseError && <p style={{ fontSize: "12px", color: "var(--red)", fontFamily: "var(--font-body)", margin: 0 }}>{parseError}</p>}
          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
            <button type="button" onClick={handleParse} disabled={parsing || !rawText.trim()}
              style={{ padding: "7px 16px", borderRadius: "var(--radius-md)", border: "none", background: !rawText.trim() || parsing ? "var(--border-subtle)" : "var(--brand-blue)", color: !rawText.trim() || parsing ? "var(--text-tertiary)" : "#fff", fontFamily: "var(--font-body)", fontSize: "12px", fontWeight: 600, cursor: !rawText.trim() || parsing ? "default" : "pointer" }}>
              {parsing ? "Analyzing…" : "Analyze with Atlas"}
            </button>
            {allParsed.length > 0 && (
              <button type="button" onClick={() => setStep("review")}
                style={{ padding: "7px 12px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-subtle)", background: "transparent", color: "var(--text-secondary)", fontFamily: "var(--font-body)", fontSize: "12px", cursor: "pointer" }}>
                Back to Review
              </button>
            )}
            <span style={{ fontSize: "11px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
              {rawText.length > 0 ? `${rawText.length} chars` : "Max 8,000 characters"}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

// Categories whose budget lines are bills: the same amount each month, paid once.
const FIXED_BILL_CATEGORIES = new Set(["Housing", "Utilities", "Insurance", "Subscriptions", "Childcare"]);

// ── 50/30/20 framework ──────────────────────────────────────────────────────
// Maps each expense category into Needs vs Wants. Savings is the residual
// (income − needs − wants). Heuristic by design — Food & Dining leans grocery
// (a need); "Other" is treated as discretionary.
type SpendBucket = "needs" | "wants";
const CATEGORY_BUCKET: Record<string, SpendBucket> = {
  Housing: "needs",
  Transportation: "needs",
  "Food & Dining": "needs",
  Healthcare: "needs",
  Insurance: "needs",
  Utilities: "needs",
  Childcare: "needs",
  Entertainment: "wants",
  Travel: "wants",
  Fitness: "wants",
  Subscriptions: "wants",
  Shopping: "wants",
  Other: "wants",
};
function bucketForCategory(category: string): SpendBucket {
  return CATEGORY_BUCKET[category] ?? "wants";
}

// ── Cash Flow OS ─────────────────────────────────────────────────────────────

const CF_CAT_COLORS: Record<string, string> = {
  "Housing":        "oklch(0.5 0.16 195)",
  "Transportation": "oklch(0.62 0.20 306)",
  "Food & Dining":  "oklch(0.74 0.19 56)",
  "Healthcare":     "oklch(0.68 0.18 163)",
  "Fitness":        "oklch(0.65 0.21 143)",
  "Insurance":      "oklch(0.60 0.14 219)",
  "Utilities":      "oklch(0.74 0.17 97)",
  "Entertainment":  "oklch(0.62 0.24 328)",
  "Travel":         "oklch(0.70 0.18 198)",
  "Subscriptions":  "oklch(0.62 0.19 270)",
  "Shopping":       "oklch(0.68 0.17 15)",
  "Childcare":      "oklch(0.72 0.17 42)",
  "Other":          "oklch(0.55 0.05 258)",
};

function cfPolarToCart(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function cfArcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const gap = 2.0;
  const s = startDeg + gap / 2;
  const e = Math.min(endDeg - gap / 2, startDeg + 359.4);
  if (e <= s + 0.1) return "";
  const start = cfPolarToCart(cx, cy, r, s);
  const end   = cfPolarToCart(cx, cy, r, e);
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${e - s > 180 ? 1 : 0} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function BillCalendar({ cashFlowItems, year, month }: { cashFlowItems: CashFlowItem[]; year: number; month: number }) {
  const [tip, setTip] = useState<string | null>(null);
  const itemsWithDay = cashFlowItems.filter(i => i.due_day != null || i.due_day_2 != null);
  if (itemsWithDay.length === 0) return (
    <p style={{ fontSize: "11px", color: "var(--text-muted)", fontFamily: "var(--font-body)", margin: 0 }}>
      Set a due day on any income or expense item to see it here.
    </p>
  );
  const daysInMonth = new Date(year, month, 0).getDate();
  const firstDow = new Date(year, month - 1, 1).getDay();
  const dayMap = new Map<number, CashFlowItem[]>();
  // Clamp into the real month (e.g. due_day=31 lands on the 28th/29th/30th in a
  // shorter month) instead of silently dropping the day entirely.
  const addOnDay = (rawDay: number, item: CashFlowItem) => {
    const d = Math.min(rawDay, daysInMonth);
    if (!dayMap.has(d)) dayMap.set(d, []);
    dayMap.get(d)!.push(item);
  };
  for (const item of itemsWithDay) {
    if (item.due_day != null) addOnDay(item.due_day, item);
    if (item.frequency === "semimonthly" && item.due_day_2 != null) addOnDay(item.due_day_2, item);
  }
  const cells: (number | null)[] = [...Array(firstDow).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7 !== 0) cells.push(null);
  const today = new Date();
  const isNow = today.getFullYear() === year && today.getMonth() + 1 === month;
  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: "3px", marginBottom: "2px" }}>
        {["Su","Mo","Tu","We","Th","Fr","Sa"].map(d => (
          <div key={d} style={{ textAlign: "center", fontSize: "10px", fontWeight: 700, color: "var(--text-muted)", fontFamily: "var(--font-body)", paddingBottom: "2px" }}>{d}</div>
        ))}
        {cells.map((day, i) => {
          const items = day ? (dayMap.get(day) ?? []) : [];
          const isToday = isNow && day === today.getDate();
          return (
            <div key={i}
              onMouseEnter={() => items.length > 0 && setTip(items.map(it => `${it.label}: ${fmtFull(it.frequency === "annual" ? it.amount / 12 : it.amount)}/mo`).join(" · "))}
              onMouseLeave={() => setTip(null)}
              style={{
                minHeight: "26px", borderRadius: "4px", padding: "2px 1px",
                background: isToday ? "rgba(63,174,74,0.1)" : items.length > 0 ? "rgba(255,255,255,0.03)" : "transparent",
                border: isToday ? "1px solid rgba(63,174,74,0.3)" : "1px solid transparent",
                cursor: items.length > 0 ? "default" : "default",
              }}>
              {day && (
                <>
                  <div style={{ textAlign: "center", fontSize: "10px", fontFamily: "var(--font-mono)", color: isToday ? "oklch(0.65 0.18 195)" : "var(--text-tertiary)" }}>{day}</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "1px", marginTop: "1px" }}>
                    {items.map((it, j) => (
                      <div key={j} style={{ height: "3px", borderRadius: "2px", background: it.type === "income" ? "oklch(0.72 0.19 145)" : "oklch(0.65 0.18 25)" }} />
                    ))}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
      {tip && (
        <div style={{ marginTop: "6px", fontSize: "11px", color: "var(--text-secondary)", fontFamily: "var(--font-body)", padding: "6px 10px", background: "var(--surface-004)", borderRadius: "6px" }}>{tip}</div>
      )}
      <div style={{ display: "flex", gap: "12px", marginTop: "8px" }}>
        <span style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "10px", color: "var(--text-muted)", fontFamily: "var(--font-body)" }}>
          <span style={{ width: "8px", height: "3px", borderRadius: "2px", display: "inline-block", background: "oklch(0.72 0.19 145)" }} /> Income
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "10px", color: "var(--text-muted)", fontFamily: "var(--font-body)" }}>
          <span style={{ width: "8px", height: "3px", borderRadius: "2px", display: "inline-block", background: "oklch(0.65 0.18 25)" }} /> Expense
        </span>
      </div>
    </div>
  );
}

function FiftyThirtyTwenty({
  needsMonthly, wantsMonthly, incomeMonthly, isPrivate,
}: {
  needsMonthly: number; wantsMonthly: number; incomeMonthly: number; isPrivate: boolean;
}) {
  const ph = (v: string) => (isPrivate ? "••••" : v);
  const savingsMonthly = incomeMonthly - needsMonthly - wantsMonthly;
  const pctOf = (v: number) => (incomeMonthly > 0 ? (v / incomeMonthly) * 100 : 0);

  const rows = [
    {
      key: "needs", label: "Needs", target: 50, value: needsMonthly, pct: pctOf(needsMonthly),
      good: (p: number) => p <= 52, warn: (p: number) => p <= 60,
      hint: "Housing, food, transport, insurance, utilities, healthcare, childcare",
    },
    {
      key: "wants", label: "Wants", target: 30, value: wantsMonthly, pct: pctOf(wantsMonthly),
      good: (p: number) => p <= 32, warn: (p: number) => p <= 40,
      hint: "Entertainment, travel, fitness, subscriptions, other discretionary",
    },
    {
      key: "savings", label: "Savings", target: 20, value: savingsMonthly, pct: pctOf(savingsMonthly),
      good: (p: number) => p >= 20, warn: (p: number) => p >= 10,
      hint: "What's left after needs and wants — invest it or pay down debt",
    },
  ];

  function statusColor(r: typeof rows[number]): string {
    if (r.good(r.pct)) return "oklch(0.72 0.19 145)";   // green
    if (r.warn(r.pct)) return "oklch(0.75 0.18 70)";    // amber
    return "oklch(0.65 0.18 25)";                        // red
  }

  if (incomeMonthly <= 0) return null;

  const onTrack = rows.filter((r) => r.good(r.pct)).length;
  const verdict = onTrack === 3
    ? "Textbook balance — you're hitting all three targets."
    : onTrack === 0
    ? "Your split is off the 50/30/20 guide on every front. Start with the largest gap."
    : `${onTrack} of 3 on target. ${rows.find((r) => !r.good(r.pct))?.label} is the one to work on.`;

  return (
    <div style={{ background: "var(--bg-card)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg, 14px)", padding: "16px 18px", marginBottom: "14px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "14px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span style={{ fontFamily: "var(--font-display)", fontSize: "13px", fontWeight: 700, color: "var(--text-primary)" }}>50 / 30 / 20 Balance</span>
        </div>
        <span style={{ fontSize: "10px", color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.05em" }}>% of income</span>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "13px" }}>
        {rows.map((r) => {
          const color = statusColor(r);
          const barPct = Math.min(100, Math.max(0, r.pct));
          const targetMarker = Math.min(100, r.target);
          return (
            <div key={r.key}>
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: "5px" }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: "8px" }}>
                  <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>{r.label}</span>
                  <span style={{ fontSize: "10px", color: "var(--text-tertiary)" }}>target {r.target}%</span>
                </div>
                <div style={{ display: "flex", alignItems: "baseline", gap: "8px" }}>
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: "13px", fontWeight: 700, color }}>{ph(`${r.pct.toFixed(0)}%`)}</span>
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: "10px", color: "var(--text-tertiary)" }}>{ph(fmt(Math.round(r.value)))}/mo</span>
                </div>
              </div>
              {/* Bar with target marker */}
              <div style={{ position: "relative", height: "7px", background: "var(--bg-elevated, rgba(255,255,255,0.05))", borderRadius: "4px", overflow: "hidden" }}>
                <div style={{ position: "absolute", inset: 0, width: `${barPct}%`, background: color, borderRadius: "4px", transition: "width 0.4s ease" }} />
              </div>
              <div style={{ position: "relative", height: "0" }}>
                <div style={{ position: "absolute", top: "-9px", left: `calc(${targetMarker}% - 1px)`, width: "2px", height: "11px", background: "var(--text-secondary)", opacity: 0.55 }} title={`Target ${r.target}%`} />
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ marginTop: "13px", paddingTop: "11px", borderTop: "1px solid var(--border-subtle)", fontSize: "11px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
        {verdict}
      </div>
    </div>
  );
}

// ── Cash-flow Sankey ───────────────────────────────────────────────────────────
// The classic budget flow: one income source fanning out to every spending category
// plus savings, with ribbon thickness = dollars. Colored by 50/30/20 bucket.
const SANKEY_BUCKET_COLOR: Record<string, string> = {
  needs: "oklch(0.62 0.15 250)", wants: "oklch(0.66 0.16 300)", savings: "oklch(0.72 0.18 150)",
};
function CashFlowSankey({ income, leaves, isPrivate, highlightedCat, onToggleCat }: {
  income: number;
  leaves: { label: string; amount: number; bucket: "needs" | "wants" | "savings"; color?: string }[];
  isPrivate: boolean;
  highlightedCat: string | null;
  onToggleCat: (label: string) => void;
}) {
  const ph = (v: string) => (isPrivate ? "••••" : v);
  const fmtMo = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
  const positive = leaves.filter((l) => l.amount > 0).sort((a, b) => (a.bucket === b.bucket ? b.amount - a.amount : a.bucket === "savings" ? 1 : b.bucket === "savings" ? -1 : 0));
  const total = positive.reduce((s, l) => s + l.amount, 0);
  if (total <= 0 || positive.length === 0) return null;

  const VB_W = 1000, padY = 8, rowGap = 8, MIN_BAND = 18;
  const n = positive.length;
  const sxRight = 230;            // income node right edge
  const txLeft = 660;            // leaf node left edge
  const nodeW = 16;
  const midx = (sxRight + txLeft) / 2;

  // Each band is proportional to its dollars, but floored to MIN_BAND so tiny categories
  // (e.g. Insurance $15) are still a visible band and their labels don't collide. The income
  // node grows to match the summed bands; the % shown in each label stays the true share.
  const baseH = Math.max(240, n * 30);
  const bandH = positive.map((l) => Math.max(MIN_BAND, (l.amount / total) * baseH));
  const usableH = bandH.reduce((s, h) => s + h, 0) + rowGap * (n - 1);
  const VB_H = usableH + padY * 2;

  // Each category is one horizontal band flowing from the income node to its leaf node.
  let cursor = padY;
  const segs = positive.map((l, i) => {
    const h = bandH[i];
    const ty0 = cursor, ty1 = cursor + h;
    const sy0 = cursor, sy1 = cursor + h;
    cursor += h + rowGap;
    return { ...l, ty0, ty1, sy0, sy1, h };
  });
  const incTop = padY, incBot = segs[segs.length - 1].sy1;

  // De-collide labels: tiny flows (e.g. Insurance $15) sit only a few px apart and their
  // text overlaps. Nudge each label down so neighbors are at least MIN_LABEL_GAP apart,
  // while the ribbon + node stay at their true proportional positions.
  const MIN_LABEL_GAP = 15;
  let lastLabelY = -Infinity;
  const labeled = segs.map((s) => {
    let labelY = (s.ty0 + s.ty1) / 2;
    if (labelY - lastLabelY < MIN_LABEL_GAP) labelY = lastLabelY + MIN_LABEL_GAP;
    lastLabelY = labelY;
    return { ...s, labelY };
  });

  return (
    <div className="cfo-zone" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", padding: "16px 18px", marginBottom: "10px", animationDelay: "70ms" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "10px", flexWrap: "wrap", marginBottom: "2px" }}>
        <span style={{ fontFamily: "var(--font-display)", fontSize: "13px", fontWeight: 700, color: "var(--text-primary)" }}>Where your money flows</span>
        <span style={{ fontSize: "11px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>{ph(fmtMo(income))}/mo in</span>
      </div>
      <div style={{ fontSize: "10.5px", color: "var(--text-muted)", fontFamily: "var(--font-body)", marginBottom: "12px" }}>
        A quick-glance overview — for budget-vs-actual detail, see the breakdown below; to edit amounts, see the list further down. Click a category to highlight it (shared with the breakdown below).
      </div>
      <svg width="100%" viewBox={`0 0 ${VB_W} ${VB_H}`} style={{ display: "block", overflow: "visible" }} preserveAspectRatio="xMidYMid meet">
        {/* Income node */}
        <rect x={sxRight - nodeW} y={incTop} width={nodeW} height={Math.max(1, incBot - incTop)} rx="3" fill="var(--text-secondary)" opacity="0.85" />
        <text x={sxRight - nodeW - 8} y={(incTop + incBot) / 2} textAnchor="end" dominantBaseline="middle" style={{ fontFamily: "var(--font-body)", fontWeight: 700, fontSize: "13px", fill: "var(--text-primary)" }}>Income</text>
        {/* Links + leaf nodes + labels — clickable, sharing highlight state with the donut/list below */}
        {labeled.map((s, i) => {
          const color = s.color ?? SANKEY_BUCKET_COLOR[s.bucket];
          const path = `M${sxRight},${s.sy0.toFixed(1)} C${midx},${s.sy0.toFixed(1)} ${midx},${s.ty0.toFixed(1)} ${txLeft},${s.ty0.toFixed(1)} L${txLeft},${s.ty1.toFixed(1)} C${midx},${s.ty1.toFixed(1)} ${midx},${s.sy1.toFixed(1)} ${sxRight},${s.sy1.toFixed(1)} Z`;
          const isHl = highlightedCat === s.label;
          return (
            <g key={i}
              onClick={() => onToggleCat(s.label)}
              style={{ cursor: "pointer", opacity: highlightedCat && !isHl ? 0.35 : 1, transition: "opacity 0.2s" }}
            >
              <path d={path} fill={color} opacity="0.26" />
              <rect x={txLeft} y={s.ty0} width={nodeW} height={Math.max(1, s.h)} rx="3" fill={color} style={isHl ? { filter: `drop-shadow(0 0 5px ${color})` } : undefined} />
              <text x={txLeft + nodeW + 8} y={s.labelY} dominantBaseline="middle" style={{ fontFamily: "var(--font-body)", fontSize: "12px", fill: "var(--text-secondary)" }}>
                {s.label}
                <tspan style={{ fontFamily: "var(--font-mono)", fill: "var(--text-tertiary)", fontSize: "11px" }}> · {ph(fmtMo(s.amount))} ({Math.round((s.amount / total) * 100)}%)</tspan>
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// ── Monthly Spend Trend ─────────────────────────────────────────────────────
// A net-worth-style history chart for total monthly spending, so month-to-month
// swings are visible at a glance. Each month blends real logged actuals with the
// budgeted amount for anything not yet logged that month — the same basis as the
// KPI strip, so a number here means what it means up top. The in-progress current
// month is excluded (it would always read as a dip); months with nothing logged
// are skipped; the window is capped to the most recent 18 months.
function MonthlySpendChart({
  expenseActuals, cashFlowItems, budgetHistory, isPrivate,
}: {
  expenseActuals: ExpenseActual[];
  cashFlowItems: CashFlowItem[];
  budgetHistory: BudgetHistoryEntry[];
  isPrivate: boolean;
}) {
  const expenseItems = useMemo(() => cashFlowItems.filter((i) => i.type === "expense"), [cashFlowItems]);

  type Row = { label: string; spend: number | null; soFar?: number | null };
  const { rows, avg, delta, firstLabel, current } = useMemo(() => {
    const empty = { rows: [] as Row[], avg: 0, delta: null as number | null, firstLabel: "", current: null as null | { label: string; spent: number; dayFrac: number } };
    const logged = expenseActuals.filter((a) => a.cash_flow_item_id != null);
    if (logged.length === 0) return empty;

    const idx = new Map<string, number>();
    for (const a of logged) idx.set(`${a.cash_flow_item_id}|${a.period_year}|${a.period_month}`, a.actual_amount);

    const periods = logged.map((a) => a.period_year * 12 + (a.period_month - 1));
    const now = new Date();
    const nowPeriod = now.getFullYear() * 12 + now.getMonth();
    let from = Math.min(...periods);
    const to = Math.min(Math.max(...periods), nowPeriod - 1); // drop the in-progress month
    if (to < from) return empty;
    if (to - from > 17) from = to - 17;

    const out: Row[] = [];
    for (let p = from; p <= to; p++) {
      const y = Math.floor(p / 12);
      const m = (p % 12) + 1;
      let spend = 0, loggedCount = 0;
      for (const item of expenseItems) {
        const line = billPlanForMonth(item, getEffectiveBudgetEntry(budgetHistory, item.id, y, m), y, m);
        const actual = idx.get(`${item.id}|${y}|${m}`);
        // Past months only: a planned bill with nothing recorded didn't happen ($0), but a
        // non-monthly bill's share is still set aside.
        if (actual !== undefined) { spend += line.countActual(actual); loggedCount++; }
        else if (line.periodic && !line.askForPayment) spend += line.assumed;
      }
      if (loggedCount === 0) continue; // nothing logged this month — skip rather than show a pure projection
      out.push({ label: `${MONTH_NAMES[m - 1].slice(0, 3)} ’${String(y).slice(2)}`, spend: Math.round(spend) });
    }

    const average = out.length > 0 ? out.reduce((s, r) => s + (r.spend ?? 0), 0) / out.length : 0;
    const change = out.length >= 2 ? (out[out.length - 1].spend ?? 0) - (out[0].spend ?? 0) : null;

    // The month in progress, as what's actually been recorded so far (no assumed amounts):
    // drawn as a dashed "so far" segment off the last full month, never as a finished month.
    const cy = now.getFullYear(), cm = now.getMonth() + 1;
    let spentSoFar = 0, anyCurrent = false;
    for (const item of expenseItems) {
      const actual = idx.get(`${item.id}|${cy}|${cm}`);
      if (actual === undefined) continue;
      anyCurrent = true;
      spentSoFar += billPlanForMonth(item, getEffectiveBudgetEntry(budgetHistory, item.id, cy, cm), cy, cm).countActual(actual);
    }
    let currentInfo: { label: string; spent: number; dayFrac: number } | null = null;
    if (anyCurrent && out.length > 0) {
      const label = `${MONTH_NAMES[cm - 1].slice(0, 3)} so far`;
      out[out.length - 1].soFar = out[out.length - 1].spend;
      out.push({ label, spend: null, soFar: Math.round(spentSoFar) });
      currentInfo = { label: MONTH_NAMES[cm - 1], spent: spentSoFar, dayFrac: now.getDate() / new Date(cy, cm, 0).getDate() };
    }
    return { rows: out, avg: average, delta: change, firstLabel: out[0]?.label ?? "", current: currentInfo };
  }, [expenseActuals, expenseItems, budgetHistory]);

  const complete = rows.filter((r) => r.spend !== null);
  if (complete.length < 2) return null;

  const ph = (v: string) => (isPrivate ? "••••" : v);
  const latest = complete[complete.length - 1];
  const up = (delta ?? 0) > 0;
  const accent = "oklch(0.65 0.18 25)"; // spend — same red family as the Expenses KPI
  const tickInterval = rows.length > 8 ? Math.floor(rows.length / 6) : 0;

  return (
    <div className="cfo-zone" style={{
      background: "var(--bg-surface)", border: "1px solid var(--border-subtle)",
      borderRadius: "var(--radius-lg)", padding: "20px", marginTop: "10px", animationDelay: "140ms",
    }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "12px", marginBottom: "14px" }}>
        <div>
          <div style={{ fontSize: "10px", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginBottom: "4px" }}>{current ? "Monthly spend · last full month" : "Monthly Spend"}</div>
          <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: "26px", color: "var(--text-primary)", lineHeight: 1.1 }}>
            {ph(fmt(latest.spend ?? 0))}
            <span style={{ fontSize: "11px", color: "var(--text-tertiary)", fontWeight: 500, marginLeft: "7px", fontFamily: "var(--font-body)" }}>{latest.label}</span>
          </div>
          {delta != null && (
            <div style={{ fontSize: "12px", fontFamily: "var(--font-mono)", color: up ? "var(--red)" : "var(--green)", marginTop: "4px" }}>
              {up ? "▲" : "▼"} {ph(fmt(Math.abs(delta)))} {ph(`since ${firstLabel}`)}
            </div>
          )}
        </div>
        <div>
          <div style={{ fontSize: "10px", fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginBottom: "3px" }}>Avg / mo</div>
          <div style={{ fontFamily: "var(--font-mono)", fontWeight: 600, fontSize: "15px", color: "var(--text-secondary)" }}>{ph(fmt(Math.round(avg)))}</div>
        </div>
      </div>
      {current && avg > 0 && (
        <p style={{ margin: "0 0 12px", fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontFamily: "var(--font-body)", lineHeight: 1.5 }}>
          {`${current.label} so far: `}
          <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-primary)" }}>{ph(fmt(Math.round(current.spent)))}</span>
          {`, ${Math.round((current.spent / avg) * 100)}% of a typical month, with ${Math.round(current.dayFrac * 100)}% of the month gone. Fixed bills like rent land early, so a high number mid-month isn't always a problem — the Pace check above splits that out.`}
        </p>
      )}

      <ResponsiveContainer width="100%" height={160}>
        <AreaChart data={rows} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="cfoSpendGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={accent} stopOpacity={0.18} />
              <stop offset="95%" stopColor={accent} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" vertical={false} />
          <XAxis dataKey="label" interval={tickInterval} tick={{ fontFamily: "var(--font-mono)", fontSize: 9, fill: "var(--text-tertiary)" }} axisLine={false} tickLine={false} />
          <YAxis
            tickFormatter={(v) => isPrivate ? "•••" : "$" + (Math.abs(v) >= 1000 ? (v / 1000).toFixed(1) + "k" : String(v))}
            tick={{ fontFamily: "var(--font-mono)", fontSize: 9, fill: "var(--text-tertiary)" }}
            axisLine={false} tickLine={false} width={isPrivate ? 28 : 46}
          />
          <Tooltip
            contentStyle={{ background: "var(--bg-overlay, #0d1829)", border: "1px solid var(--border)", borderRadius: "8px", fontFamily: "var(--font-mono)", fontSize: "12px" }}
            labelStyle={{ color: "var(--text-secondary)" }}
            formatter={(value, name) => [isPrivate ? "••••" : fmt(typeof value === "number" ? value : 0), name === "soFar" ? "Spent so far" : "Spent"]}
          />
          <ReferenceLine y={avg} stroke="var(--text-tertiary)" strokeDasharray="4 4" strokeOpacity={0.5} />
          <Area type="monotone" dataKey="spend" stroke={accent} strokeWidth={2} fill="url(#cfoSpendGrad)" dot={{ r: 2, fill: accent }} connectNulls={false} />
          <Area type="monotone" dataKey="soFar" stroke={accent} strokeWidth={2} strokeDasharray="5 4" fill="none" dot={{ r: 3, fill: "var(--bg-surface)", stroke: accent, strokeWidth: 2 }} connectNulls={false} />
        </AreaChart>
      </ResponsiveContainer>

      <p style={{ fontSize: "10px", color: "var(--text-muted)", fontFamily: "var(--font-body)", margin: "8px 0 0", lineHeight: 1.5 }}>
        {`Logged actuals blended with budgeted amounts for anything not yet logged that month, the same basis as the KPIs above. Dashed line is your ${ph(fmt(Math.round(avg)))}/mo average; the dashed end point is this month so far (recorded spending only).`}
      </p>
    </div>
  );
}

// "This month | Year to date" switch for a section that can show either.
type SectionRange = "month" | "ytd";
function RangeSwitch({ value, onChange, monthLabel }: { value: SectionRange; onChange: (v: SectionRange) => void; monthLabel: string }) {
  return (
    <div role="group" aria-label="Period" style={{ display: "inline-flex", background: "var(--surface-005)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-md)", padding: "2px", gap: "2px", flexShrink: 0 }}>
      {([["month", monthLabel], ["ytd", "Year to date"]] as const).map(([v, label]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
          style={{ minHeight: "32px", padding: "0 10px", borderRadius: "var(--radius-sm)", border: "none", cursor: "pointer", fontSize: "var(--text-2xs)", fontWeight: 700, fontFamily: "var(--font-body)",
            background: value === v ? "rgba(14,165,160,0.18)" : "transparent", color: value === v ? "var(--brand-blue)" : "var(--text-muted)" }}>
          {label}
        </button>
      ))}
    </div>
  );
}

// Section heading for the month flow: 1 Money in → 2 Money out → 3 Left over, then
// Insights and the plan. Numbered steps are the "do this month" path; unnumbered ones
// are reference/setup.
function CfSectionTitle({ step, title, hint }: { step?: string; title: string; hint: string }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: "10px", margin: "22px 2px 10px" }}>
      {step && (
        <span aria-hidden="true" style={{ flexShrink: 0, width: "24px", height: "24px", borderRadius: "var(--radius-full)", border: "1px solid var(--border-subtle)", background: "var(--bg-surface)", display: "inline-flex", alignItems: "center", justifyContent: "center", fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--brand-blue)", marginTop: "1px" }}>
          {step}
        </span>
      )}
      <div style={{ minWidth: 0 }}>
        <h3 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "var(--text-lg)", fontWeight: 700, color: "var(--text-primary)", lineHeight: 1.3 }}>{title}</h3>
        <p style={{ margin: "2px 0 0", fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", lineHeight: 1.5 }}>{hint}</p>
      </div>
    </div>
  );
}

// One Budget vs. Actual category, opened: the transactions (and logged totals) behind its
// number for the period on screen.
function CategoryTransactions({ cat, transactions, expenseActuals, drillRange, isPrivate }: {
  cat: { label: string; items: CashFlowItem[] };
  transactions: CashFlowTransaction[];
  expenseActuals: ExpenseActual[];
  drillRange: { from: number; to: number } | null;
  isPrivate: boolean;
}) {
  const ph = (v: string) => (isPrivate ? "••••" : v);
  const [showAll, setShowAll] = useState(false);
  if (!drillRange) {
    return <p style={{ margin: "8px 0 2px", fontSize: "11px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>Switch to Monthly, YTD or Annual to see the transactions.</p>;
  }
  const ids = new Set(cat.items.map((i) => i.id));
  const lineLabel = new Map(cat.items.map((i) => [i.id, i.label]));
  const inRange = (y: number, m: number) => { const p = y * 12 + (m - 1); return p >= drillRange.from && p <= drillRange.to; };
  const rows = transactions
    .filter((t) => t.direction === "out" && t.cash_flow_item_id && ids.has(t.cash_flow_item_id) && inRange(t.period_year, t.period_month) && !isSavingsAdjustment(t))
    .sort((a, b) => b.txn_date.localeCompare(a.txn_date));
  // Amounts logged without transactions ("Paid", "Not charged", a typed-in total).
  const logged = expenseActuals.filter((a) => a.source !== "transactions" && a.cash_flow_item_id && ids.has(a.cash_flow_item_id) && inRange(a.period_year, a.period_month));
  const total = rows.reduce((s, t) => s + t.amount, 0) + logged.reduce((s, a) => s + a.actual_amount, 0);
  const shown = showAll ? rows : rows.slice(0, 25);
  const multiLine = cat.items.length > 1;
  const line = (key: string, date: string, name: string, amount: number, sub?: string) => (
    <div key={key} style={{ display: "flex", justifyContent: "space-between", gap: "10px", padding: "5px 0", borderTop: "1px solid var(--border-subtle)", fontSize: "11.5px", fontFamily: "var(--font-body)" }}>
      <span style={{ minWidth: 0, color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-tertiary)", marginRight: "8px" }}>{date}</span>
        {name}
        {sub && <span style={{ color: "var(--text-tertiary)" }}>{` · ${sub}`}</span>}
      </span>
      <span style={{ fontFamily: "var(--font-mono)", color: amount < 0 ? "var(--green)" : "var(--text-primary)", flexShrink: 0 }}>
        {amount < 0 ? `−${ph(fmtFull(Math.abs(amount)))}` : ph(fmtFull(amount))}
      </span>
    </div>
  );
  return (
    <div onClick={(e) => e.stopPropagation()} style={{ marginTop: "8px", cursor: "default" }}>
      {rows.length === 0 && logged.length === 0 ? (
        <p style={{ margin: 0, fontSize: "11px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>Nothing recorded in this category for this period yet.</p>
      ) : (
        <>
          {shown.map((t) => line(t.id, `${MONTH_NAMES[t.period_month - 1].slice(0, 3)} ${Number(t.txn_date.slice(8, 10))}`, t.merchant, t.amount, multiLine ? lineLabel.get(t.cash_flow_item_id!) : undefined))}
          {logged.map((a) => line(a.id, MONTH_NAMES[a.period_month - 1].slice(0, 3), a.notes ?? "Logged total", a.actual_amount, lineLabel.get(a.cash_flow_item_id!)))}
          {rows.length > shown.length && (
            <button type="button" onClick={() => setShowAll(true)}
              style={{ minHeight: "32px", background: "none", border: "none", padding: 0, color: "var(--brand-blue)", fontSize: "11px", fontWeight: 600, fontFamily: "var(--font-body)", cursor: "pointer" }}>
              {`Show all ${rows.length}`}
            </button>
          )}
          <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 0 0", borderTop: "1px solid var(--border-subtle)", fontSize: "11.5px", fontWeight: 600, fontFamily: "var(--font-body)", color: "var(--text-primary)" }}>
            <span>{`${rows.length + logged.length} item${rows.length + logged.length === 1 ? "" : "s"}`}</span>
            <span style={{ fontFamily: "var(--font-mono)" }}>{ph(fmtFull(total))}</span>
          </div>
        </>
      )}
    </div>
  );
}


export default function CashFlowOS({
  cashFlowItems, expenseActuals, transactions = [], monthCloses = [], bankLink = null, netWorthHistory = [], dismissedAlerts = [], investedByMonth = {}, bonusPlan = null, ratedDebts = [], budgetHistory, effectiveIncome, monthlyExpenses,
  monthlySavings, savingsRate, cashFlowFinnInsight, isPrivate, guided = false,
  liquidAssets, emergencyFundMonths, surplusToInvestPct, emergencyFundExpenseBasis, k401EmployeeMonthly = 0,
}: {
  cashFlowItems: CashFlowItem[]; expenseActuals: ExpenseActual[];
  transactions?: CashFlowTransaction[];
  monthCloses?: MonthCloseRow[];
  bankLink?: BankLinkInfo | null;
  dismissedAlerts?: string[];
  investedByMonth?: Record<string, number>; // "YYYY-MM" → net moved into investing (bank sync)
  bonusPlan?: { net: number; month: number; startPeriod: number } | null; // annual bonus, after tax
  ratedDebts?: RatedAccount[];
  netWorthHistory?: NetWorthSnapshot[];
  budgetHistory: BudgetHistoryEntry[];
  effectiveIncome: number; monthlyExpenses: number; monthlySavings: number;
  savingsRate: number; cashFlowFinnInsight: string; isPrivate: boolean; guided?: boolean;
  liquidAssets: number;
  emergencyFundMonths: number;    // 6 | 9 | 12, shared with plan-401k-section.tsx
  surplusToInvestPct: number;     // 0-100, see updateSurplusAllocation
  emergencyFundExpenseBasis: number; // effectiveExpenses — matches Plan401kSection's basis, NOT the narrower monthlyExpenses prop above
  k401EmployeeMonthly?: number;    // employee 401(k) deferral planning-client subtracts from income items to get effectiveIncome
}) {
  const router = useRouter();
  const now = new Date();
  const [selYear, setSelYear] = useState(now.getFullYear());
  const [selMonth, setSelMonth] = useState(now.getMonth() + 1);
  const [expandedCats, setExpandedCats] = useState<Set<string>>(new Set());
  const [highlightedCat, setHighlightedCat] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [importSuccess, setImportSuccess] = useState<(ImportSavedSummary & { undone?: boolean }) | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [syncMsg, setSyncMsg] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  const [editingIncome, setEditingIncome] = useState(false);
  const [viewMode, setViewModeState] = useState<"monthly" | "annual" | "ytd" | "average">("monthly");
  // Money in, Budget vs. Actual and "where it went" each have their own month / year-to-date
  // switch; the top switch sets all three.
  const [incomeRange, setIncomeRange] = useState<SectionRange>("month");
  const [bvaRange, setBvaRange] = useState<SectionRange>("month");
  const [storyRange, setStoryRange] = useState<SectionRange>("month");
  // Always open on the month: a page restored from the browser's back/forward cache (or a
  // reopened app) would otherwise come back on whatever was picked last time.
  useEffect(() => {
    const reset = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setViewModeState("monthly"); setIncomeRange("month"); setBvaRange("month"); setStoryRange("month");
    };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  const setViewMode = (m: "monthly" | "annual" | "ytd" | "average") => {
    setViewModeState(m);
    const r: SectionRange | null = m === "ytd" ? "ytd" : m === "monthly" ? "month" : null;
    if (r) { setIncomeRange(r); setBvaRange(r); setStoryRange(r); }
  };
  const [insightTab, setInsightTab] = useState<"trend" | "recurring" | "plan" | "calendar">("trend");
  const [addingIncome, setAddingIncome] = useState(false);

  const ytdMonths = selYear < now.getFullYear() ? 12 : now.getMonth() + 1;
  const mult = viewMode === "annual" ? 12 : viewMode === "ytd" ? ytdMonths : 1;
  const ph = (v: string) => isPrivate ? "••••" : v;
  const expenseItems = cashFlowItems.filter(i => i.type === "expense");
  const incomeItems  = cashFlowItems.filter(i => i.type === "income");

  function getActual(itemId: string) {
    return expenseActuals.find(
      a => a.cash_flow_item_id === itemId && a.period_year === selYear && a.period_month === selMonth
    );
  }
  function getHistory(itemId: string) {
    return expenseActuals
      .filter(a => a.cash_flow_item_id === itemId)
      .sort((a, b) => b.period_year !== a.period_year ? b.period_year - a.period_year : b.period_month - a.period_month)
      .slice(0, 6);
  }
  function forecastedMonthly(item: CashFlowItem) {
    return toMonthly(item.amount, item.frequency);
  }

  const isCurrentMonth = selYear === now.getFullYear() && selMonth === (now.getMonth() + 1);
  const daysInSelMonth = new Date(selYear, selMonth, 0).getDate();

  // Pre-indexed actual lookups by item+period — used by both the single-period actuals
  // blend below and the (intentionally uncapped) multi-month Average view, which would
  // otherwise re-scan the full expenseActuals array per item per month.
  const actualsIndex = useMemo(() => {
    const idx = new Map<string, number>();
    for (const a of expenseActuals) {
      if (a.cash_flow_item_id) idx.set(`${a.cash_flow_item_id}|${a.period_year}|${a.period_month}`, a.actual_amount);
    }
    return idx;
  }, [expenseActuals]);

  // What one budget line means in one month: an ordinary monthly amount, or a bill that
  // repeats every N months (set aside monthly, or counted when paid) — see frequency.ts.
  function rawLineFor(item: CashFlowItem, y: number, m: number) {
    return billPlanForMonth(item, getEffectiveBudgetEntry(budgetHistory, item.id, y, m), y, m);
  }
  // Funds with no due date (travel): a month counts its share plus any spending beyond what
  // the fund had built up, so a big trip isn't hidden behind a $35 share. See fundLedger.
  const fundStart = (item: CashFlowItem): number | null => {
    const starts = budgetHistory.filter((h) => h.item_id === item.id && h.frequency === item.frequency)
      .map((h) => h.effective_year * 12 + (h.effective_month - 1));
    return starts.length > 0 ? Math.min(...starts) : null;
  };
  const fundCache = new Map<string, ReturnType<typeof fundLedger>>();
  function fundFor(item: CashFlowItem, period: number) {
    const start = fundStart(item);
    if (start === null || period < start) return null;
    const cached = fundCache.get(item.id);
    if (cached && cached.has(period)) return cached.get(period)!;
    const end = Math.max(period, now.getFullYear() * 12 + now.getMonth());
    const ledger = fundLedger(start, end,
      (p) => rawLineFor(item, Math.floor(p / 12), (p % 12) + 1).plan,
      (p) => actualsIndex.get(`${item.id}|${Math.floor(p / 12)}|${(p % 12) + 1}`));
    fundCache.set(item.id, ledger);
    return ledger.get(period) ?? null;
  }
  function lineFor(item: CashFlowItem, y: number, m: number) {
    const line = rawLineFor(item, y, m);
    if (!line.periodic || line.due !== null) return line;
    const f = fundFor(item, y * 12 + (m - 1));
    return f ? { ...line, countActual: () => f.counted } : line;
  }

  // Spread bills (insurance every 6 months…) as sinking funds: the monthly set-aside to move
  // to savings, and what should be saved toward each by now.
  const sinkingFunds: SinkingFund[] = expenseItems.flatMap((i) => {
    const line = lineFor(i, selYear, selMonth);
    const n = intervalMonths(i.frequency);
    if (!line.periodic || !n || i.bill_mode === "when_paid") return [];
    const since = monthsSinceDue(i, selYear, selMonth);
    // No due date: a running balance. It starts the month this schedule took effect, so
    // earlier charges (a flight before the fund existed) don't count against it.
    let flexible: SinkingFund["flexible"] = null;
    if (since === null) {
      const f = fundFor(i, selYear * 12 + (selMonth - 1));
      flexible = f ? { balance: f.balance, spent: f.spent, overage: f.overage } : null;
    }
    return [{
      id: i.id, label: i.label, perMonth: line.plan, bill: line.paymentAmount, everyMonths: n,
      shouldHave: since === null ? null : since * line.plan,
      next: nextDueMonth(i, selYear, selMonth),
      dueThisMonth: line.due === true,
      flexible,
    }];
  });

  // Which months the Budget vs. Actual numbers cover, so a category's transaction list matches.
  // Months Budget vs. Actual covers. Year to date counts only months with something recorded,
  // so months before tracking began don't pile up as unspent budget.
  const bvaMonths = useMemo(() => {
    const sel = selYear * 12 + (selMonth - 1);
    if (bvaRange === "month") return [sel];
    const tracked = new Set(expenseActuals.filter((a) => a.period_year === selYear).map((a) => a.period_year * 12 + (a.period_month - 1)));
    const months: number[] = [];
    for (let p = selYear * 12; p <= sel; p++) if (tracked.has(p) || p === sel) months.push(p);
    return months;
  }, [bvaRange, expenseActuals, selYear, selMonth]);
  const bvaLabel = bvaMonths.length > 1
    ? `${MONTH_NAMES[(bvaMonths[0] % 12)].slice(0, 3)}–${MONTH_NAMES[selMonth - 1].slice(0, 3)} ${selYear}`
    : `${MONTH_NAMES[selMonth - 1]} ${selYear}`;
  // Which months the Budget vs. Actual numbers cover, so a category's transaction list matches.
  const drillRange = { from: bvaMonths[0], to: bvaMonths[bvaMonths.length - 1] };
  const catData = useMemo(() => {
    return EXPENSE_CATEGORIES.map(cat => {
      const items = expenseItems.filter(i => categoryOf(i) === cat.label);
      let budgeted = 0, actual = 0;
      for (const p of bvaMonths) {
        const y = Math.floor(p / 12), m = (p % 12) + 1;
        for (const i of items) {
          const line = lineFor(i, y, m);
          budgeted += line.plan;
          // A periodic bill's payment counts the way its schedule says (spread → amount/N).
          const a = expenseActuals.find(x => x.cash_flow_item_id === i.id && x.period_year === y && x.period_month === m);
          if (a) actual += line.countActual(a.actual_amount);
        }
      }
      return { ...cat, items, budgeted, actual };
    // Keep categories with spending but a $0 budget (e.g. a line created from an import) —
    // unplanned spending is exactly what Budget vs. Actual needs to show.
    }).filter(c => c.budgeted > 0 || c.actual !== 0).sort((a, b) => b.budgeted - a.budgeted || b.actual - a.actual);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cashFlowItems, expenseActuals, budgetHistory, bvaMonths]);

  const totalBudgeted = catData.reduce((s, c) => s + c.budgeted, 0);

  // Sums the actual-if-logged/budgeted-fallback blend for expense items across
  // [periodFrom, periodTo] inclusive (period = year*12 + (month-1), so ranges work
  // across year boundaries). Shared by every KPI-strip view mode (Monthly/YTD/Annual/
  // Average) so "how did I actually do" means the same thing everywhere — only the
  // date range differs. Also returns the pure-budgeted total for the same range, so
  // callers can show a "vs budget" delta without a second pass over the data.
  function sumBlendedExpenses(periodFrom: number, periodTo: number) {
    let blendedTotal = 0, budgetedTotal = 0, recordedTotal = 0, assumedTotal = 0, setAsideTotal = 0, fullyLoggedMonths = 0, anyLogged = false;
    const nowPeriodForBlend = now.getFullYear() * 12 + now.getMonth();
    const monthCount = periodTo - periodFrom + 1;
    for (let p = periodFrom; p <= periodTo; p++) {
      const y = Math.floor(p / 12);
      const m = (p % 12) + 1;
      let loggedCount = 0;
      let monthBudgeted = 0;
      const monthBlended = expenseItems.reduce((s, item) => {
        const line = lineFor(item, y, m);
        monthBudgeted += line.plan;
        const actual = actualsIndex.get(`${item.id}|${y}|${m}`);
        if (actual !== undefined) {
          const counted = line.countActual(actual);
          loggedCount++; anyLogged = true; recordedTotal += counted; return s + counted;
        }
        // A periodic bill in a month it isn't due: its share is set aside, not "missing".
        if (line.periodic && !line.askForPayment) { loggedCount++; setAsideTotal += line.assumed; return s + line.assumed; }
        // A finished month with nothing recorded for a planned bill: it didn't happen. Only
        // the current (or a future) month assumes the plan for what hasn't come through yet.
        if (p < nowPeriodForBlend) { loggedCount++; return s; }
        assumedTotal += line.assumed;
        return s + line.assumed;
      }, 0);
      if (expenseItems.length > 0 && loggedCount === expenseItems.length) fullyLoggedMonths++;
      blendedTotal += monthBlended;
      budgetedTotal += monthBudgeted;
    }
    return { blendedTotal, budgetedTotal, recordedTotal, assumedTotal, setAsideTotal, monthCount, fullyLoggedMonths, anyLogged };
  }

  // The last time an income line's plan changed (a raise), as YYYY-MM-01 — earlier
  // paychecks describe the old pay. Ignores the "2000-01" baseline row.
  function planChangeDate(itemId: string): string | undefined {
    const changes = budgetHistory.filter((h) => h.item_id === itemId && h.effective_year > 2000)
      .map((h) => `${h.effective_year}-${String(h.effective_month).padStart(2, "0")}-01`).sort();
    return changes[changes.length - 1];
  }
  // A raise in the last 3 months makes recent averages describe the old pay.
  function planChangedRecently(itemId: string): boolean {
    const d = new Date(now.getFullYear(), now.getMonth() - 3, 1);
    const cutoff = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
    const changed = planChangeDate(itemId);
    return !!changed && changed >= cutoff;
  }
  // Income for a month = expected (effectiveIncome) adjusted by what was actually recorded:
  // paychecks assigned to an income source replace that source's expected amount, unassigned
  // income (a Marketplace sale) is added on top. See computeMonthIncome for the rules.
  const incomeSources = useMemo(
    () => incomeItems.map(i => ({ id: i.id, label: i.label, planMonthly: toMonthly(i.amount, i.frequency), frequency: i.frequency, perCheck: i.amount, recentPerCheck: recentPaycheck(transactions, i.id, now, planChangeDate(i.id)) ?? undefined })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cashFlowItems, transactions],
  );
  // Expected take-home for a month uses the income plan in effect then: a raise re-bases
  // the months after it, not the ones before. (401(k) is scaled with the pay.)
  function expectedIncomeFor(y: number, m: number) {
    const planNow = incomeItems.reduce((sum, i) => sum + toMonthly(i.amount, i.frequency), 0);
    if (planNow <= 0) return effectiveIncome;
    const planThen = incomeItems.reduce((sum, i) => {
      const h = getEffectiveBudgetEntry(budgetHistory, i.id, y, m);
      return sum + (h ? toMonthly(h.amount, h.frequency) : toMonthly(i.amount, i.frequency));
    }, 0);
    return effectiveIncome * (planThen / planNow);
  }
  function incomeFor(y: number, m: number) {
    return computeMonthIncome({ year: y, month: m, today: now, sources: incomeSources, expectedTotal: expectedIncomeFor(y, m), transactions, bonus: bonusPlan });
  }
  function sumIncome(periodFrom: number, periodTo: number) {
    let total = 0, expected = 0, anyRecorded = false;
    for (let p = periodFrom; p <= periodTo; p++) {
      const y = Math.floor(p / 12), m = (p % 12) + 1;
      const r = incomeFor(y, m);
      total += r.total;
      expected += expectedIncomeFor(y, m) + r.bonusExpected;
      if (r.status !== "expected" || r.extraCount > 0) anyRecorded = true;
    }
    return { total, expected, anyRecorded };
  }
  // Year-to-date starts at the first month with anything recorded: months before tracking
  // began would only be the plan standing in for real numbers.
  const firstTrackedPeriod = (() => {
    const periods = [
      ...transactions.filter((t) => t.period_year === selYear).map((t) => t.period_year * 12 + (t.period_month - 1)),
      ...expenseActuals.filter((a) => a.period_year === selYear).map((a) => a.period_year * 12 + (a.period_month - 1)),
    ];
    return periods.length > 0 ? Math.min(...periods) : selYear * 12;
  })();
  const ytdFromMonth = Math.min(selMonth, (firstTrackedPeriod % 12) + 1);
  const selIncome = incomeFor(selYear, selMonth);
  const selIncomeTxns = transactions.filter(t => t.direction === "in" && t.period_year === selYear && t.period_month === selMonth);

  const nowPeriod = now.getFullYear() * 12 + now.getMonth();
  const selPeriod = selYear * 12 + (selMonth - 1);
  // Planned lines with nothing recorded for a month — the ones the page is quietly assuming.
  function unrecordedLinesFor(y: number, m: number): UnrecordedLine[] {
    return expenseItems
      .map(item => ({ item, line: lineFor(item, y, m) }))
      // Periodic bills only show up in the month they're due — the full payment amount.
      .filter(({ item, line }) => line.askForPayment && line.paymentAmount > 0 && actualsIndex.get(`${item.id}|${y}|${m}`) === undefined)
      .map(({ item, line }) => ({ item, line, planned: line.paymentAmount }))
      .sort((a, b) => (a.item.due_day ?? 99) - (b.item.due_day ?? 99) || b.planned - a.planned)
      .map(({ item, line, planned }) => ({
        id: item.id, label: item.label, planned, dueDay: item.due_day,
        // Same amount every month (or a scheduled bill) → one-tap "Paid". Everything else
        // fills in from transactions.
        // Utilities vary, so with a linked bank they fill in by themselves like food or gas.
        fixed: line.periodic || item.due_day != null
          || (FIXED_BILL_CATEGORIES.has(categoryOf(item)) && !(bankLink?.linked && categoryOf(item) === "Utilities")),
      }));
  }
  function savedFor(y: number, m: number) {
    return transactions.filter(t => t.direction === "save" && t.period_year === y && t.period_month === m).reduce((sum, t) => sum + t.amount, 0);
  }
  const selUnrecorded = selPeriod <= nowPeriod ? unrecordedLinesFor(selYear, selMonth) : [];
  const selSaved = savedFor(selYear, selMonth);
  // Accrual for bills that aren't monthly: each month their share (insurance ÷ 6) is set
  // aside, earmarked inside savings — so "saved & invested" is what was moved to savings
  // MINUS that earmark, and a bill later paid out of savings draws on the earmark instead
  // of counting as money taken out of savings.
  const reserveThisMonth = sinkingFunds.reduce((s, f) => s + f.perMonth, 0);
  const spreadLineIds = new Set(sinkingFunds.map((f) => f.id));
  const reserveUsed = transactions
    .filter((t) => t.period_year === selYear && t.period_month === selMonth && (t.external_id ?? "").startsWith("fromsavings:"))
    .reduce((s, t) => {
      const base = transactions.find((b) => b.external_id === t.external_id!.slice("fromsavings:".length));
      return base?.cash_flow_item_id && spreadLineIds.has(base.cash_flow_item_id) ? s + Math.abs(t.amount) : s;
    }, 0);
  const savedRaw = selSaved - reserveThisMonth + reserveUsed;
  // Money moved into investing this month (bank sync). When known, only THAT is taken out
  // of what's available to invest: savings that haven't been invested yet are still
  // available. Without it (no bank link), everything already saved is taken out.
  const investedThisMonth = investedByMonth[`${selYear}-${String(selMonth).padStart(2, "0")}`] ?? null;
  const savedBeyondReserve = Math.max(0, savedRaw);
  // Short of the set-aside: that much of it is still in checking (never more than the set-aside).
  // Beyond that, money actually left savings (rent paid from savings) and shows as negative.
  const reserveNotMoved = Math.min(reserveThisMonth, Math.max(0, -savedRaw));
  const savedForStory = savedRaw < 0 ? savedRaw + reserveNotMoved : savedRaw;
  // The same story for any month (the selected month's numbers above, generalized), so the year
  // so far can be added up month by month.
  function storyFor(y: number, m: number): { income: number; spent: number; pending: number; setAside: number; notMoved: number; saved: number; invested: number | null } {
    const p = y * 12 + (m - 1);
    const periodic = expenseItems.filter((i) => {
      const n = intervalMonths(i.frequency);
      return n && i.bill_mode !== "when_paid" && lineFor(i, y, m).periodic;
    });
    const setAside = periodic.reduce((sum, i) => sum + lineFor(i, y, m).plan, 0);
    const periodicIds = new Set(periodic.map((i) => i.id));
    const used = transactions
      .filter((t) => t.period_year === y && t.period_month === m && (t.external_id ?? "").startsWith("fromsavings:"))
      .reduce((sum, t) => {
        const base = transactions.find((b) => b.external_id === t.external_id!.slice("fromsavings:".length));
        return base?.cash_flow_item_id && periodicIds.has(base.cash_flow_item_id) ? sum + Math.abs(t.amount) : sum;
      }, 0);
    const raw = savedFor(y, m) - setAside + used;
    const notMoved = Math.min(setAside, Math.max(0, -raw));
    const blend = sumBlendedExpenses(p, p);
    return {
      income: incomeFor(y, m).total,
      spent: Math.max(0, blend.recordedTotal + blend.setAsideTotal - setAside),
      pending: blend.assumedTotal,
      setAside,
      notMoved,
      saved: raw < 0 ? raw + notMoved : raw,
      invested: investedByMonth[`${y}-${String(m).padStart(2, "0")}`] ?? null,
    };
  }
  const ytdIncomeMonths = incomeRange === "ytd"
    ? Array.from({ length: selMonth - ytdFromMonth + 1 }, (_, i) => ({ month: ytdFromMonth + i, r: incomeFor(selYear, ytdFromMonth + i) }))
    : [];
  const ytdIncomeTotal = ytdIncomeMonths.reduce((sum, x) => sum + x.r.total, 0);
  const ytdStory = storyRange === "ytd"
    ? Array.from({ length: selMonth - ytdFromMonth + 1 }, (_, i) => storyFor(selYear, ytdFromMonth + i)).reduce((a, b) => ({
        income: a.income + b.income, spent: a.spent + b.spent, pending: a.pending + b.pending, setAside: a.setAside + b.setAside,
        notMoved: a.notMoved + b.notMoved, saved: a.saved + b.saved,
        invested: a.invested === null && b.invested === null ? null : (a.invested ?? 0) + (b.invested ?? 0),
      }))
    : null;
  const selBlend = sumBlendedExpenses(selPeriod, selPeriod);
  const recurringCharges = useMemo(
    () => findRecurringCharges(transactions, now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transactions],
  );

  // ── Needs attention: everything that wants a look, gathered in one place ──
  const [hiddenAlerts, setHiddenAlerts] = useState<string[]>([]);
  // Savings APY vs what the last interest payment actually paid (loaded after the page).
  const [apyChecks, setApyChecks] = useState<ApyCheck[]>([]);
  useEffect(() => {
    let live = true;
    getApyChecks().then((c) => { if (live) setApyChecks(c); }).catch(() => {});
    return () => { live = false; };
  }, []);
  const fmt2 = (n: number) => (isPrivate ? "••••" : `$${n.toFixed(2)}`);
  const goToMonthOut = (y: number, m: number) => {
    setSelYear(y); setSelMonth(m);
    setTimeout(() => document.getElementById("cf-money-out")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };
  const attentionItems: AttentionItem[] = (() => {
    const items: AttentionItem[] = [];
    const thisP = now.getFullYear() * 12 + now.getMonth();
    for (const p of [thisP - 1, thisP]) {
      const y = Math.floor(p / 12), m = (p % 12) + 1, name = MONTH_NAMES[m - 1];
      const rows = transactions.filter((t) => t.period_year === y && t.period_month === m && !isSavingsAdjustment(t));
      const unreviewed = rows.filter((t) => t.source === "plaid" && t.reviewed_at === null).length;
      const unsorted = rows.filter((t) => t.direction === "out" && !t.cash_flow_item_id).length;
      if (unreviewed > 0) items.push({ id: `rev-${p}`, tone: "info", text: `${unreviewed} ${name} transaction${unreviewed === 1 ? "" : "s"} to review`, action: { label: "Review", onClick: () => goToMonthOut(y, m) } });
      if (unsorted > 0) items.push({ id: `sort-${p}`, tone: "warn", text: `${unsorted} ${name} charge${unsorted === 1 ? "" : "s"} with no bucket (not counted yet)`, action: { label: "Sort", onClick: () => goToMonthOut(y, m) } });
    }
    // A bill or subscription that just started charging more (until "Got it").
    for (const c of recurringCharges) {
      const id = priceAlertId(c);
      if (c.stale || c.increase <= 0 || c.previous === null || hiddenAlerts.includes(id) || dismissedAlerts.includes(id)) continue;
      if (Date.now() - Date.parse(`${c.lastDate}T12:00:00`) > 45 * 86_400_000) continue;
      items.push({ id, tone: "warn", text: `${c.merchant} went up from ${fmt2(c.previous)} to ${fmt2(c.latest)} a month (${fmt(c.increase * 12)} more a year)`,
        action: { label: "Got it", onClick: () => { setHiddenAlerts((h) => [...h, id]); void dismissUnusualCharges([id]); } } });
    }
    for (const c of apyChecks) {
      const id = `apy:${c.ref.slice(7, 40)}_${c.paidOn}`;
      if (Math.abs(c.paid - c.saved) < 0.15 || hiddenAlerts.includes(id) || dismissedAlerts.includes(id)) continue;
      const month = new Date(`${c.paidOn}T12:00:00`).toLocaleDateString("en-US", { month: "long" });
      items.push({ id, tone: "info",
        text: `${c.label}'s ${month} interest (${fmt2(c.interest)} on about ${fmt(c.avgBalance)}) works out to ${c.paid.toFixed(2)}% APY; you have ${c.saved}% saved. The rate may have changed.`,
        action: { label: `Use ${c.paid.toFixed(2)}%`, onClick: () => {
          setHiddenAlerts((h) => [...h, id]);
          void setAccountRate(c.ref, c.paid);
        } } });
    }
    for (const bank of bankLink?.needsReconnect ?? []) items.push({ id: `rc-${bank}`, tone: "warn", text: `${bank} stopped syncing: the bank wants you to log in again`, action: { label: "Reconnect", href: "/connections" } });
    if (bankLink?.linked && bankLink.lastSyncedAt && Date.now() - Date.parse(bankLink.lastSyncedAt) > 2 * 86_400_000) {
      items.push({ id: "stale", tone: "warn", text: `Your banks haven't synced since ${new Date(bankLink.lastSyncedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`, action: { label: "Connections", href: "/connections" } });
    }
    for (const g of bankLink?.balanceGaps ?? []) items.push({ id: `gap-${g.account}`, tone: "warn", text: `${g.account}: last month's balance moved ${fmt(Math.abs(g.gap))} ${g.gap > 0 ? "more" : "less"} than its transactions explain (a ${g.gap > 0 ? "deposit" : "charge"} may be missing)` });
    // A paycheck that's later than its schedule (plus a few days of slack) — the feed may have dropped it.
    for (const src of incomeItems) {
      const gapDays = ({ weekly: 7, biweekly: 14, semimonthly: 16, monthly: 31 } as Record<string, number>)[src.frequency];
      if (!gapDays) continue;
      const last = transactions.filter((t) => t.direction === "in" && t.cash_flow_item_id === src.id).map((t) => t.txn_date).sort().at(-1);
      if (!last) continue;
      const late = Math.floor((Date.now() - Date.parse(`${last}T12:00:00`)) / 86_400_000) - gapDays;
      if (late > 4) items.push({ id: `late-${src.id}`, tone: "warn", text: `No ${src.label} paycheck since ${new Date(`${last}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}: one looks about ${late} days late. If it came in, add it in Money in.` });
    }
    return items;
  })();

  const unusualCharges = useMemo(() => {
    const ok = new Set(dismissedAlerts);
    return findUnusualCharges(transactions, now).filter((a) => !ok.has(a.id));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transactions, dismissedAlerts]);

  // Close-out for the month that just ended — shown once someone has recorded anything.
  const prevPeriod = nowPeriod - 1;
  const prevYear = Math.floor(prevPeriod / 12);
  const prevMonth = (prevPeriod % 12) + 1;
  const showCloseOut = transactions.length > 0 || expenseActuals.length > 0;
  const prevClose = monthCloses.find(c => c.period_year === prevYear && c.period_month === prevMonth) ?? null;
  // "Suggest my budget": monthly lines whose plan is far from their typical month (the median
  // of the last four finished months with anything recorded; nothing recorded = $0 spent).
  const budgetSuggestions: BudgetSuggestion[] = (() => {
    const tracked = Array.from(new Set(expenseActuals.map((a) => a.period_year * 12 + (a.period_month - 1))))
      .filter((p) => p < nowPeriod).sort((a, b) => b - a).slice(0, 4).sort((a, b) => a - b);
    if (tracked.length < 3) return [];
    const median = (xs: number[]) => { const v = [...xs].sort((a, b) => a - b); const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
    return expenseItems
      .filter((i) => i.frequency === "monthly")
      .flatMap((i) => {
        const months = tracked.map((p) => ({ label: MONTH_NAMES[p % 12].slice(0, 3), amount: Math.max(0, actualsIndex.get(`${i.id}|${Math.floor(p / 12)}|${(p % 12) + 1}`) ?? 0) }));
        // Lumpy lines (a doctor's visit some months, nothing the rest) would have a $0 middle
        // month; their average is the honest monthly figure.
        const amounts = months.map((m) => m.amount);
        const mid = median(amounts);
        const typical = Math.round((mid === 0 && amounts.some((a) => a > 0) ? amounts.reduce((x, y) => x + y, 0) / amounts.length : mid) / 5) * 5;
        const current = i.amount;
        const off = Math.abs(typical - current);
        if (off < 20 || off < current * 0.15) return [];
        return [{ id: i.id, label: i.label, current, suggested: typical, months }];
      })
      .sort((a, b) => Math.abs(b.suggested - b.current) - Math.abs(a.suggested - a.current));
  })();

  const prevFacts = (() => {
    if (!showCloseOut) return null;
    const inc = incomeFor(prevYear, prevMonth);
    const blend = sumBlendedExpenses(prevPeriod, prevPeriod);
    const monthTxns = transactions.filter(t => t.period_year === prevYear && t.period_month === prevMonth);
    const unsorted = monthTxns.filter(t => t.direction === "out" && !t.cash_flow_item_id);
    return {
      year: prevYear, month: prevMonth,
      income: inc.total, expectedIncome: effectiveIncome,
      paychecksRecorded: inc.recordedCount + inc.extraCount,
      spendingRecorded: blend.recordedTotal, spendingAssumed: blend.assumedTotal, setAside: blend.setAsideTotal,
      unreviewedCount: monthTxns.filter(t => t.source === "plaid" && t.reviewed_at === null && !isSavingsAdjustment(t)).length,
      transactionCount: monthTxns.length,
      unrecordedCount: unrecordedLinesFor(prevYear, prevMonth).length,
      unsortedCount: unsorted.length,
      unsortedTotal: unsorted.reduce((sum, t) => sum + t.amount, 0),
      saved: savedFor(prevYear, prevMonth),
      balanceGaps: bankLink?.balanceGaps ?? [],
    };
  })();

  function shiftMonth(delta: number) {
    const next = selPeriod + delta;
    const minPeriod = (now.getFullYear() - 1) * 12;      // Jan of last year (matches the year picker)
    const maxPeriod = now.getFullYear() * 12 + 11;       // Dec of this year
    if (next < minPeriod || next > maxPeriod) return;
    setSelYear(Math.floor(next / 12));
    setSelMonth((next % 12) + 1);
  }

  // Monthly/YTD/Annual all answer "how did I actually do" for their respective range —
  // Expenses/Savings/Rate blend real logged actuals with budgeted fallback, not pure
  // budget projections. The variance badge compares the blended total against the pure-
  // budget total for the SAME range, gated on anyLogged (nothing shown if nothing's
  // been logged in range at all, rather than a meaningless "on budget").
  const kpiPeriod = viewMode === "monthly" ? { from: selYear * 12 + (selMonth - 1), to: selYear * 12 + (selMonth - 1) }
    : viewMode === "ytd" ? { from: Math.min(firstTrackedPeriod, selYear * 12 + ytdMonths - 1), to: selYear * 12 + ytdMonths - 1 }
    : viewMode === "annual" ? { from: selYear * 12, to: selYear * 12 + 11 }
    : null; // average has its own range logic below (excludes current month, unbounded start)
  const kpiExpenseBlend = kpiPeriod ? sumBlendedExpenses(kpiPeriod.from, kpiPeriod.to) : null;
  const ytdTileSpan = kpiPeriod && kpiPeriod.from < kpiPeriod.to
    ? `${MONTH_NAMES[kpiPeriod.from % 12].slice(0, 3)}–${MONTH_NAMES[kpiPeriod.to % 12].slice(0, 3)}`
    : String(selYear);
  const kpiExpenseVariance = kpiExpenseBlend?.anyLogged ? kpiExpenseBlend.blendedTotal - kpiExpenseBlend.budgetedTotal : null;
  const kpiExpenseBadge = kpiExpenseVariance === null ? null : {
    text: Math.round(kpiExpenseVariance) === 0 ? "on budget" : `${fmt(Math.abs(kpiExpenseVariance))} ${kpiExpenseVariance > 0 ? "over" : "under"}`,
    over: kpiExpenseVariance > 0,
  };
  const kpiIncome = kpiPeriod ? sumIncome(kpiPeriod.from, kpiPeriod.to) : null;
  const kpiIncomeTotal = kpiIncome ? kpiIncome.total : effectiveIncome * mult;
  const kpiIncomeVariance = kpiIncome?.anyRecorded ? kpiIncome.total - kpiIncome.expected : null;
  // Current month with paychecks still due: lead with what has actually arrived.
  const selReceived = selIncome.total - selIncome.upcomingRegular;
  const showReceived = viewMode === "monthly" && selIncome.upcomingRegular > 0;
  const kpiIncomeBadge = showReceived
    ? { text: `+${fmt(selIncome.upcomingRegular)} still due this month`, over: false }
    : kpiIncomeVariance === null ? null : {
    text: Math.round(kpiIncomeVariance) === 0 ? "as expected" : `${fmt(Math.abs(kpiIncomeVariance))} ${kpiIncomeVariance > 0 ? "above" : "below"} expected`,
    over: kpiIncomeVariance < 0, // red when income came in short
  };
  const kpiSavings = kpiExpenseBlend ? kpiIncomeTotal - kpiExpenseBlend.blendedTotal : 0;
  const kpiRate = kpiIncomeTotal > 0 ? (kpiSavings / kpiIncomeTotal) * 100 : 0;

  // "Average" view — income/expenses/savings averaged across every fully-elapsed month
  // (excludes the current, still-in-progress month) from the earliest logged actual
  // through last month. Rate-of-totals (sum everything, then divide) rather than
  // averaging each month's own rate, so one unusually low-income month can't skew the
  // result as much as a normal one.
  //
  // Income uses the current effectiveIncome prop for every month, NOT a per-month
  // getEffectiveBudget reconstruction from incomeItems — effectiveIncome already nets
  // out the 401(k) employee deferral (via profile/retirement settings this component
  // has no access to), and reconstructing gross income per-item per-month would
  // silently disagree with every other income figure on this tab. The tradeoff:
  // a genuine mid-range raise won't be reflected in earlier months' income, matching
  // the same known limitation already accepted above.
  //
  // Known limitation: getEffectiveBudget (used for expenses) seeds every item with a
  // year-2000 sentinel row, so it always resolves for any past month — including ones
  // before an item actually existed. A newly added expense gets backfilled across the
  // whole range. There's no item creation-date to gate on; the coverage sublabel below
  // is the mitigation.
  const avgMonthly = useMemo(() => {
    if (expenseActuals.length === 0) return null; // nothing to anchor a range to
    const current = now.getFullYear() * 12 + now.getMonth();
    const periods = expenseActuals.map(a => a.period_year * 12 + (a.period_month - 1));
    const earliest = Math.min(...periods);
    const lastCompleted = current - 1;
    if (earliest > lastCompleted) return null; // only current-month data exists so far

    const { blendedTotal, monthCount, fullyLoggedMonths } = sumBlendedExpenses(earliest, lastCompleted);
    const totalIncome = sumIncome(earliest, lastCompleted).total;
    const totalSavings = totalIncome - blendedTotal;
    return {
      monthCount, fullyLoggedMonths,
      avgIncome: totalIncome / monthCount,
      avgExpenses: blendedTotal / monthCount,
      avgSavings: totalSavings / monthCount,
      avgRate: totalIncome > 0 ? (totalSavings / totalIncome) * 100 : 0,
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expenseActuals, actualsIndex, effectiveIncome, expenseItems, budgetHistory, transactions, incomeSources]);

  // 50/30/20 buckets — monthly needs vs wants from the categorized budget
  const needsMonthly = catData.filter((c) => bucketForCategory(c.label) === "needs").reduce((s, c) => s + c.budgeted, 0);
  const wantsMonthly = catData.filter((c) => bucketForCategory(c.label) === "wants").reduce((s, c) => s + c.budgeted, 0);

  const donutSegments = useMemo(() => {
    let deg = 0;
    return catData.map(cat => {
      const pct = totalBudgeted > 0 ? cat.budgeted / totalBudgeted : 0;
      const start = deg;
      const end = deg + pct * 360;
      deg = end;
      return { ...cat, startDeg: start, endDeg: end };
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catData, totalBudgeted]);

  // Monthly/YTD/Annual all use kpiRate (actuals-blended for their own range); Average
  // uses avgMonthly's rate-of-totals (0 when there's no completed month yet — the
  // empty state hides the tiles/bar entirely in that case, so this fallback is never
  // actually shown).
  const displaySavingsRate = viewMode === "average" ? (avgMonthly?.avgRate ?? 0) : kpiRate;
  const srColor = displaySavingsRate >= 20 ? "oklch(0.72 0.19 145)"
    : displaySavingsRate >= 10 ? "oklch(0.75 0.18 70)"
    : displaySavingsRate > 0  ? "oklch(0.65 0.18 25)"
    : "var(--text-muted)";
  const srBarPct = Math.min(100, Math.max(0, (displaySavingsRate / 30) * 100));

  // Pace check (current month only): fixed bills judged paid-vs-planned, flexible spending
  // judged against how much of the month has gone — so prepaid rent never reads as "88%
  // of the budget gone on the 13th".
  // Mid-month: where the month is headed, not just where it stands. Income already includes
  // paychecks still due (computeMonthIncome); spending = fixed bills at least as budgeted
  // (the rest still to come) + flexible spending at this month's pace, never below what's
  // already recorded.
  const monthEndOf = (pace: PaceData | null): { left: number; out: number } | null => {
    if (!pace || pace.day >= pace.daysInMonth) return null;
    const projectedOut = Math.max(
      selBlend.blendedTotal,
      Math.max(pace.fixedActual, pace.fixedBudget) + Math.max(pace.flexActual, pace.flexProjected),
    );
    return { out: projectedOut, left: selIncome.total - projectedOut };
  };
  const paceData: PaceData | null = (() => {
    if (!isCurrentMonth) return null;
    const day = now.getDate();
    const dayFrac = Math.max(0.03, day / daysInSelMonth);
    let fixedBudget = 0, fixedActual = 0, flexBudget = 0, flexActual = 0;
    const flex: PaceData["slowDown"] = [];
    for (const cat of catData) {
      const isFixed = cat.items.length > 0 && cat.items.every(i =>
        lineFor(i, selYear, selMonth).periodic || i.due_day != null || FIXED_BILL_CATEGORIES.has(categoryOf(i)));
      if (isFixed) { fixedBudget += cat.budgeted; fixedActual += cat.actual; continue; }
      flexBudget += cat.budgeted;
      flexActual += cat.actual;
      flex.push({ label: cat.label, actual: cat.actual, budget: cat.budgeted, expected: cat.budgeted * dayFrac, projected: cat.actual / dayFrac });
    }
    if (fixedBudget + flexBudget <= 0) return null;
    const daysLeftIncl = daysInSelMonth - day + 1;
    const slowDown = flex
      .filter(c => c.actual - c.expected >= 10 && c.actual > c.expected * 1.15)
      .sort((a, b) => (b.projected - b.budget) - (a.projected - a.budget))
      .slice(0, 3);
    return {
      day, daysInMonth: daysInSelMonth, month: selMonth,
      fixedBudget, fixedActual, flexBudget, flexActual,
      flexProjected: flexActual / dayFrac,
      perDayLeft: (flexBudget - flexActual) / daysLeftIncl,
      daysLeft: daysLeftIncl,
      slowDown,
    };
  })();


  // Deposits arrive AFTER the 401(k) deferral, but income items are stored before it
  // (planning-client subtracts k401EmployeeMonthly from their sum). Add this source's share
  // of the deferral back so the plan doesn't subtract it twice.
  async function handleIncomeExpected(item: CashFlowItem, avgDeposits: number) {
    setSyncingId(item.id);
    const planSum = incomeSources.reduce((sum, src) => sum + src.planMonthly, 0);
    const share = planSum > 0 ? toMonthly(item.amount, item.frequency) / planSum : 1;
    const amount = Math.round((avgDeposits + k401EmployeeMonthly * share) * 100) / 100;
    const fd = new FormData();
    fd.set("id", item.id);
    fd.set("label", item.label);
    fd.set("type", "income");
    fd.set("amount", String(amount));
    fd.set("frequency", "monthly");
    if (item.due_day != null) fd.set("due_day", String(item.due_day));
    const res = await updateCashFlowItem(fd);
    setSyncMsg(m => ({ ...m, [item.id]: res.error ? res.error : `Updated to ${fmt(amount)}/mo${k401EmployeeMonthly > 0 ? " (before 401(k))" : ""}` }));
    setSyncingId(null);
    router.refresh();
  }

  // "Set budget $96" on an unplanned category — turns this month's real spend into the plan.
  function setBudgetFromActual(item: CashFlowItem, amount: number) {
    const fd = new FormData();
    fd.set("id", item.id);
    fd.set("label", item.label);
    fd.set("type", "expense");
    fd.set("amount", String(Math.round(amount)));
    fd.set("frequency", "monthly");
    if (item.due_day != null) fd.set("due_day", String(item.due_day));
    startTransition(async () => { await updateCashFlowItem(fd); router.refresh(); });
  }

  async function handleSync(itemId: string) {
    setSyncingId(itemId);
    const result = await syncForecastToActuals(itemId);
    if (result.error) {
      setSyncMsg(m => ({ ...m, [itemId]: result.error! }));
    } else {
      setSyncMsg(m => ({ ...m, [itemId]: `Updated to ${fmt(result.newAmount ?? 0)}/mo` }));
    }
    setSyncingId(null);
  }

  // Shared by AiImportPanel (statement paste) and ActualsRefreshPanel (logged
  // actuals) — creates rows with no existingId, updates rows that already have
  // one. updateCashFlowItem unconditionally rewrites due_day/due_day_2 from
  // FormData (unlike category/is_variable, which are formData.has()-guarded), so
  // an existing item's due date must be carried through explicitly or it gets
  // silently nulled out on every "refresh."
  async function applyBudgetRows(rows: BudgetGroupRow[]) {
    for (const row of rows) {
      const fd = new FormData();
      fd.set("label", row.label);
      fd.set("amount", String(row.amount));
      fd.set("frequency", "monthly");
      fd.set("type", "expense");
      if (row.category) fd.set("category", row.category);
      if (row.existingId) {
        const existing = expenseItems.find(i => i.id === row.existingId);
        fd.set("id", row.existingId);
        if (existing?.due_day != null) fd.set("due_day", String(existing.due_day));
        if (existing?.due_day_2 != null) fd.set("due_day_2", String(existing.due_day_2));
        await updateCashFlowItem(fd);
      } else {
        await addCashFlowItem(fd);
      }
    }
  }

  // Emergency-fund split — local editable copies of the saved settings so the
  // slider/button-group give live preview feedback before the user hits Save,
  // mirroring plan-401k-section.tsx's pattern for its own %-controls.
  const [efMonthsEdit, setEfMonthsEdit] = useState<number>(emergencyFundMonths);
  const [investPctEdit, setInvestPctEdit] = useState<number>(surplusToInvestPct);
  const [efSaved, setEfSaved] = useState(false);
  const emergencyFundTarget = efMonthsEdit * emergencyFundExpenseBasis;

  function saveEfSettings(nextEfMonths: number, nextInvestPct: number) {
    setEfSaved(false);
    const fd = new FormData();
    fd.set("emergency_fund_months", String(nextEfMonths));
    fd.set("surplus_to_invest_pct", String(nextInvestPct));
    startTransition(async () => {
      await updateSurplusAllocation(fd);
      setEfSaved(true);
      router.refresh();
      setTimeout(() => setEfSaved(false), 2500);
    });
  }

  // "Available to Invest" is driven by how a month actually went, not by a
  // point-in-time balance-sheet snapshot — and it follows the SAME selYear/selMonth
  // period picker as the Budget vs Actual box below, not "today." Users close out a
  // month in arrears (log August's actuals on Sept 1), so pinning to the real
  // calendar month would always show the not-yet-logged current month instead of
  // the month they actually just finished — the opposite of useful. Emergency-fund
  // adequacy, cash on hand, and "still owed" intentionally stay pinned to right now
  // (computeAvailableToInvest's `today` param, unchanged below) — those are present-
  // tense questions regardless of which month's performance you're reviewing, so
  // this card deliberately mixes tenses: performance for the SELECTED month,
  // liquidity/EF for TODAY.
  //
  // Known limitation: effectiveIncome (prop, from planning-client.tsx) isn't
  // budgetHistory-aware — it always reflects today's income setup. If income changed
  // since the selected month (e.g. a raise), that month's figure will be slightly
  // off. Not fixed here to avoid widening this change into effectiveIncome's global
  // computation, which many other parts of the page depend on.
  //
  // Blend actual-if-logged with budgeted-as-fallback, per item — not per catData
  // category, which drops categories with $0 budgeted and would silently lose an
  // ad-hoc unbudgeted expense that only has an actual logged against it. Tracked as
  // two separate portions (not just a combined total) so the UI can be honest about
  // what's real vs. what's an unconfirmed placeholder — collapsing them into one
  // number labeled "spent" reads as a lie for a month nothing's been logged for yet.
  const monthlyPerf = useMemo(() => {
    let actualPortion = 0;
    let budgetedPortion = 0;
    let loggedCount = 0;
    let totalCount = 0;
    for (const item of expenseItems) {
      const actual = expenseActuals.find(a =>
        a.cash_flow_item_id === item.id && a.period_year === selYear && a.period_month === selMonth
      );
      const line = lineFor(item, selYear, selMonth);
      if (actual) {
        actualPortion += line.countActual(actual.actual_amount);
        loggedCount++;
        totalCount++;
      } else if (line.periodic && !line.askForPayment) {
        // Not due this month: its share is set aside — settled, not "still to log".
        actualPortion += line.assumed;
        if (line.assumed > 0) { loggedCount++; totalCount++; }
      } else if (selYear * 12 + (selMonth - 1) >= now.getFullYear() * 12 + now.getMonth()) {
        budgetedPortion += line.assumed;
        // A $0 line with nothing recorded isn't "still to log" — there's nothing expected.
        if (line.assumed > 0) totalCount++;
      } // a finished month: nothing recorded means it didn't happen

    }
    return {
      actualPortion, budgetedPortion, loggedCount, totalCount,
      surplus: selIncome.total - (actualPortion + budgetedPortion),
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expenseItems, expenseActuals, budgetHistory, effectiveIncome, selYear, selMonth, transactions, incomeSources]);

  // liquidAssets/owed bills still drive the emergency-fund-funded gate (a real-dollars-
  // saved question) and the "Still owed" supporting list. See lib/planning/cash-flow-forecast.ts.
  const forecast = useMemo(
    // What's left to put to work = this month's surplus minus what's ALREADY been moved to
    // savings/investments this month (counting it again would offer the same money twice).
    // (the set-aside is already inside the surplus's spending, so only savings beyond it count)
    () => computeAvailableToInvest(cashFlowItems, liquidAssets, monthlyPerf.surplus - (investedThisMonth !== null ? Math.max(0, investedThisMonth) : savedBeyondReserve), new Date(), {
      emergencyFundTarget,
      surplusToInvestPct: investPctEdit,
    }),
    [cashFlowItems, liquidAssets, monthlyPerf.surplus, savedBeyondReserve, investedThisMonth, emergencyFundTarget, investPctEdit]
  );
  const monthEnd = monthEndOf(paceData);
  const owedByItemId = useMemo(
    () => new Map(forecast.owedItems.map(o => [o.item.id, o.dueDate])),
    [forecast.owedItems]
  );
  function paidStatusFor(item: CashFlowItem) {
    const nextDue = nextOccurrenceOnOrAfter(item, new Date());
    if (!nextDue) return null; // out of scope (no due date, or a frequency this feature doesn't track)
    const owed = owedByItemId.has(item.id);
    // Once paid, show the occurrence AFTER the one just satisfied as "next due" —
    // otherwise re-showing the just-paid date reads as if it's still coming up.
    const labelDate = owed ? nextDue : (nextOccurrenceOnOrAfter(item, new Date(nextDue.getTime() + 86400000)) ?? nextDue);
    const dueLabel = labelDate.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    return { owed, dueLabel };
  }
  function handleMarkPaid(itemId: string) {
    startTransition(async () => { await markCashFlowItemPaid(itemId, toDateOnly(new Date())); router.refresh(); });
  }
  function handleClearPaid(itemId: string) {
    startTransition(async () => { await clearCashFlowItemPaid(itemId); router.refresh(); });
  }

  const displayCenter = totalBudgeted >= 1000
    ? `$${(totalBudgeted / 1000).toFixed(1)}k`
    : fmt(totalBudgeted);

  type KpiTile = { label: string; val: string; color: string; badge?: { text: string; over: boolean } | null; sub?: string | null };
  const kpiTiles: KpiTile[] = viewMode === "average"
    ? (avgMonthly ? [
        { label: "Avg Monthly Income", val: ph(fmt(avgMonthly.avgIncome)), color: "oklch(0.72 0.19 145)" },
        { label: "Avg Monthly Expenses", val: ph(fmt(avgMonthly.avgExpenses)), color: "oklch(0.65 0.18 25)" },
        { label: "Avg Monthly Savings", val: ph(fmt(Math.abs(avgMonthly.avgSavings))), color: avgMonthly.avgSavings >= 0 ? "oklch(0.72 0.19 145)" : "oklch(0.65 0.18 25)" },
        { label: "Savings Rate", val: `${avgMonthly.avgRate.toFixed(1)}%`, color: srColor },
      ] : [])
    : (() => {
        // Monthly labels spell out the selected month/year (e.g. "Aug 2026 Income")
        // instead of just "Monthly Income" — the period picker sits right above this
        // strip now, but the label itself is what makes it obvious at a glance which
        // month you're looking at without having to check the picker at all.
        const monthlyLabel = `${MONTH_NAMES[selMonth - 1]} ${selYear}`;
        return [
          { label: viewMode === "annual" ? "Annual Income" : viewMode === "ytd" ? `${ytdTileSpan} Income` : `${monthlyLabel} Income${showReceived ? " so far" : ""}`, val: ph(fmt(showReceived ? selReceived : kpiIncomeTotal)), color: "oklch(0.72 0.19 145)", badge: kpiIncomeBadge,
            sub: viewMode === "monthly" && selIncome.bonusActual > 0 ? `incl. ${ph(fmt(selIncome.bonusActual))} bonus` : null },
          // Expenses/Savings/Rate all blend real logged actuals with budgeted fallback for
          // the selected range (kpiExpenseBlend/kpiSavings/kpiRate, see sumBlendedExpenses
          // above) — Monthly is no longer labeled "Budgeted" since it's not purely budget
          // anymore; the badge carries the vs-budget comparison instead, for every range.
          { label: viewMode === "annual" ? "Annual Expenses" : viewMode === "ytd" ? `${ytdTileSpan} Expenses` : `${monthlyLabel} Expenses`, val: ph(fmt(kpiExpenseBlend?.blendedTotal ?? 0)), color: "oklch(0.65 0.18 25)",
            badge: kpiExpenseBadge,
            // Say out loud how much of this is a guess — unrecorded plan lines count at budget.
            sub: kpiExpenseBlend && (kpiExpenseBlend.assumedTotal > 0.5 || kpiExpenseBlend.setAsideTotal > 0.5)
              ? [
                  `${ph(fmt(kpiExpenseBlend.recordedTotal))} recorded`,
                  kpiExpenseBlend.setAsideTotal > 0.5 ? `${ph(fmt(kpiExpenseBlend.setAsideTotal))} set aside` : null,
                  kpiExpenseBlend.assumedTotal > 0.5 ? `${ph(fmt(kpiExpenseBlend.assumedTotal))} assumed` : null,
                ].filter(Boolean).join(" + ")
              : null },
          { label: viewMode === "annual" ? "Annual Savings" : viewMode === "ytd" ? `${ytdTileSpan} Savings` : `${monthlyLabel} Savings`, val: ph(`${kpiSavings < 0 ? "−" : ""}${fmt(Math.abs(kpiSavings))}`), color: kpiSavings >= 0 ? "oklch(0.72 0.19 145)" : "oklch(0.65 0.18 25)",
            sub: viewMode === "monthly" && selSaved > 0 ? `${ph(fmt(selSaved))} moved to savings` : null },
          { label: "Savings Rate",                                                    val: effectiveIncome > 0 ? `${displaySavingsRate.toFixed(1)}%` : "—",           color: srColor },
        ];
      })();

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0" }}>
      <style>{`
        @keyframes cfo-fadein { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes cfo-bar    { from { transform: scaleX(0); } }
        @keyframes cfo-sr     { from { width: 0; } }
        @keyframes cfo-arc    { from { opacity: 0; } to { opacity: 1; } }
        .cfo-zone  { animation: cfo-fadein 0.4s cubic-bezier(0.16,1,0.3,1) both; }
        .cfo-bar-a { animation: cfo-bar 0.85s cubic-bezier(0.22,1,0.36,1) both; transform-origin: left; }
        .cfo-sr-a  { animation: cfo-sr  1.1s cubic-bezier(0.22,1,0.36,1) both; }
        .cfo-arc-a { animation: cfo-arc 0.5s ease-out both; }
        .cfo-catrow:hover     { background: var(--surface-003) !important; }
        .cfo-catrow.cfo-hl   { background: var(--surface-004) !important; }
        .cfo-actual input:focus { border-color: var(--brand-blue) !important; outline: none; }
        @media (max-width: 640px) {
          /* Stack donut over bars; align-items:stretch so the bars span full
             width (inline alignItems:flex-start otherwise shrinks them). */
          .cfo-z2grid { flex-direction: column !important; align-items: stretch !important; }
          .cfo-donut  { width: 100% !important; display: flex; justify-content: center; }
          .cfo-z2grid > div:last-child { width: 100% !important; }
          .cfo-kpis   { grid-template-columns: repeat(2,1fr) !important; }
        }
      `}</style>

      {/* Month bar — which month you're in and how it's going; follows you while scrolling. */}
      <StickyMonthBar>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", padding: "8px 12px", marginBottom: "10px", background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", boxShadow: "0 4px 14px rgba(0,0,0,0.06)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "2px" }}>
          <button type="button" onClick={() => shiftMonth(-1)} aria-label="Previous month"
            style={{ minWidth: "36px", minHeight: "36px", border: "none", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontSize: "16px", borderRadius: "var(--radius-sm)" }}>‹</button>
          <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: "var(--text-base)", color: "var(--text-primary)", minWidth: "84px", textAlign: "center" }}>
            {MONTH_NAMES[selMonth - 1]} {selYear}
          </span>
          <button type="button" onClick={() => shiftMonth(1)} aria-label="Next month"
            style={{ minWidth: "36px", minHeight: "36px", border: "none", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontSize: "16px", borderRadius: "var(--radius-sm)" }}>›</button>
        </div>
        <div role="group" aria-label="View" style={{ display: "flex", background: "var(--surface-005)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-md)", padding: "2px", gap: "2px" }}>
          {([["monthly", "Month"], ["ytd", "YTD"], ["annual", "Year"], ["average", "Avg"]] as const).map(([m, label]) => (
            <button key={m} type="button" aria-pressed={viewMode === m} onClick={() => setViewMode(m)} style={{
              minHeight: "30px", padding: "0 10px", borderRadius: "var(--radius-sm)", border: "none", cursor: "pointer",
              fontSize: "var(--text-2xs)", fontWeight: 700, fontFamily: "var(--font-body)",
              background: viewMode === m ? "rgba(14,165,160,0.18)" : "transparent",
              color: viewMode === m ? "var(--brand-blue)" : "var(--text-muted)",
              transition: "background 0.15s, color 0.15s",
            }}>{label}</button>
          ))}
        </div>
        <div style={{ display: "flex", gap: "14px", marginLeft: "auto", flexWrap: "wrap", fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
          <span>{showReceived ? "In so far " : "In "}<span style={{ fontFamily: "var(--font-mono)", color: "var(--green)", fontWeight: 600 }}>{ph(fmt(showReceived ? selReceived : selIncome.total))}</span>{showReceived ? <span>{` (+${ph(fmt(selIncome.upcomingRegular))} due)`}</span> : null}</span>
          <span>Out <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-primary)", fontWeight: 600 }}>{ph(fmt(selBlend.blendedTotal))}</span></span>
          {monthEnd ? (
            <span title="Income including paychecks still due, minus spending so far, bills still to come, and flexible spending at this month's pace">
              {"Month-end ≈ "}
              <span style={{ fontFamily: "var(--font-mono)", color: monthEnd.left >= 0 ? "var(--green)" : "var(--red)", fontWeight: 600 }}>{ph(`${monthEnd.left < 0 ? "−" : ""}${fmt(Math.abs(monthEnd.left))}`)}</span>
              {" left"}
            </span>
          ) : (
            <span>Left <span style={{ fontFamily: "var(--font-mono)", color: selIncome.total - selBlend.blendedTotal >= 0 ? "var(--green)" : "var(--red)", fontWeight: 600 }}>{ph(`${selIncome.total - selBlend.blendedTotal < 0 ? "−" : ""}${fmt(Math.abs(selIncome.total - selBlend.blendedTotal))}`)}</span></span>
          )}
        </div>
      </div>
      </StickyMonthBar>

      <NeedsAttention items={attentionItems} />

      {/* Zone 1 — Status Strip */}
      <div className="cfo-zone" style={{
        background: "var(--bg-surface)", border: "1px solid var(--border-subtle)",
        borderRadius: "var(--radius-lg)", padding: "18px 20px 16px", marginBottom: "10px",
        animationDelay: "0ms",
      }}>
        {viewMode === "average" && !avgMonthly ? (
          <p style={{ fontSize: "12px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", margin: 0, textAlign: "center", padding: "8px 0" }}>
            Record transactions for at least one completed month to see an average.
          </p>
        ) : (
          <>
            <div className="cfo-kpis" style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: "16px 20px", marginBottom: viewMode === "average" ? "6px" : "16px" }}>
              {kpiTiles.map(({ label, val, color, badge, sub }) => (
                <div key={label}>
                  <div style={{ fontSize: "10px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginBottom: "5px" }}>{label}</div>
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: "18px", fontWeight: 700, color, lineHeight: 1 }}>{val}</div>
                  {badge && (
                    <span style={{ display: "inline-block", marginTop: "5px", padding: "1px 5px", borderRadius: "3px", fontSize: "10px", fontFamily: "var(--font-mono)", background: badge.over ? "rgba(239,68,68,0.1)" : "rgba(34,197,94,0.1)", color: badge.over ? "oklch(0.65 0.18 25)" : "oklch(0.72 0.19 145)" }}>
                      {badge.text}
                    </span>
                  )}
                  {sub && (
                    <div style={{ marginTop: "5px", fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", lineHeight: 1.4 }}>{sub}</div>
                  )}
                </div>
              ))}
            </div>
            {viewMode === "average" && avgMonthly && (
              <p style={{ fontSize: "11px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", margin: "0 0 16px" }}>
                Based on {avgMonthly.monthCount} completed month{avgMonthly.monthCount !== 1 ? "s" : ""}
                {avgMonthly.fullyLoggedMonths < avgMonthly.monthCount ? ` (${avgMonthly.fullyLoggedMonths} fully logged)` : ""}.
              </p>
            )}
            {effectiveIncome > 0 && (
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "5px" }}>
                  <span style={{ fontSize: "10px", fontWeight: 700, color: "var(--text-tertiary)", fontFamily: "var(--font-body)", textTransform: "uppercase", letterSpacing: "0.07em" }}>Savings Rate Progress</span>
                  <span style={{ fontSize: "10px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>Target: 20%</span>
                </div>
                <div style={{ position: "relative", height: "6px", borderRadius: "3px", background: "var(--surface-008)", overflow: "hidden" }}>
                  <div style={{ position: "absolute", left: `${(10/30)*100}%`, top: 0, bottom: 0, width: "1px", background: "var(--surface-010)" }} />
                  <div style={{ position: "absolute", left: `${(20/30)*100}%`, top: 0, bottom: 0, width: "1px", background: "var(--surface-010)" }} />
                  <div className="cfo-sr-a" style={{
                    height: "100%", borderRadius: "3px",
                    background: `linear-gradient(90deg, oklch(0.55 0.18 195), ${srColor})`,
                    width: `${srBarPct}%`,
                  }} />
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {prevFacts && (
        <MonthCloseCard facts={prevFacts} closed={prevClose} isPrivate={isPrivate}
          expenseItems={expenseItems} incomeItems={incomeItems}
          onGoToMonth={() => { setSelYear(prevYear); setSelMonth(prevMonth); setViewMode("monthly"); }} />
      )}

      <CfSectionTitle step="1" title="Money in" hint={`What actually came in during ${MONTH_NAMES[selMonth - 1]}.`} />
      <div className="cfo-zone" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", padding: "18px 20px", marginBottom: "10px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: "6px", gap: "8px", flexWrap: "wrap" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
              <span style={sectionHeadStyle}>Income <span style={{ fontWeight: 400, textTransform: "none", letterSpacing: 0, fontSize: "10px", color: "var(--text-muted)" }}>(net, after taxes)</span></span>
              <RangeSwitch value={incomeRange} onChange={setIncomeRange} monthLabel={MONTH_NAMES[selMonth - 1].slice(0, 3)} />
            </span>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: "12px", color: "var(--green)", fontWeight: 600 }}>
              {incomeRange === "ytd" ? (
                <>
                  {`${selMonth > ytdFromMonth ? `${MONTH_NAMES[ytdFromMonth - 1].slice(0, 3)}–${MONTH_NAMES[selMonth - 1].slice(0, 3)}` : MONTH_NAMES[selMonth - 1].slice(0, 3)} ${selYear}: ${ph(fmt(ytdIncomeTotal))}`}
                  <span style={{ color: "var(--text-tertiary)", fontWeight: 400 }}>{` · ${ph(fmt(ytdIncomeTotal / Math.max(1, ytdIncomeMonths.length)))}/mo average`}</span>
                </>
              ) : showReceived ? (
                <>
                  {`Received ${ph(fmt(selReceived))}`}
                  <span style={{ color: "var(--text-tertiary)", fontWeight: 400 }}>{` · ${ph(fmt(selIncome.upcomingRegular))} still due · ${ph(fmt(selIncome.total))} for ${MONTH_NAMES[selMonth - 1]}`}</span>
                </>
              ) : (
                <>
                  {MONTH_NAMES[selMonth - 1]}: {ph(fmt(selIncome.total))}
                  <span style={{ color: "var(--text-tertiary)", fontWeight: 400 }}> · expected {ph(fmt(effectiveIncome))}/mo</span>
                </>
              )}
            </span>
          </div>
          {incomeRange === "ytd" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
            {ytdIncomeMonths.map(({ month, r }) => (
              <div key={month} style={{ display: "flex", justifyContent: "space-between", gap: "10px", padding: "6px 0", borderTop: "1px solid var(--border-subtle)", fontSize: "12px", fontFamily: "var(--font-body)" }}>
                <span style={{ color: "var(--text-secondary)" }}>
                  {MONTH_NAMES[month - 1]}
                  <span style={{ color: "var(--text-tertiary)", fontSize: "11px" }}>
                    {r.status === "recorded" ? " · received" : r.status === "in-progress" ? " · so far + still due" : " · expected (nothing recorded)"}
                    {r.bonusReceived ? " · incl. bonus" : r.bonusExpected > 0 ? " · incl. expected bonus" : ""}
                  </span>
                </span>
                <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-primary)", flexShrink: 0 }}>{ph(fmt(r.total))}</span>
              </div>
            ))}
            <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", padding: "8px 0 0", borderTop: "1px solid var(--border-subtle)", fontSize: "12px", fontWeight: 700, fontFamily: "var(--font-body)", color: "var(--text-primary)" }}>
              <span>{ytdFromMonth > 1 ? `Total since ${MONTH_NAMES[ytdFromMonth - 1]} (when tracking began)` : `Total, ${selYear} so far`}</span>
              <span style={{ fontFamily: "var(--font-mono)", color: "var(--green)" }}>{ph(fmt(ytdIncomeTotal))}</span>
            </div>
            {ytdIncomeMonths.some(({ r }) => r.status === "expected") && (
              <p style={{ margin: "6px 0 0", fontSize: "11px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", lineHeight: 1.5 }}>
                Months marked expected have no paychecks recorded, so your planned pay stands in for them.
              </p>
            )}
          </div>
          ) : (<>
          {/* What this month's income figure is made of — the plan, or what was recorded. */}
          <p style={{ fontSize: "11px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", margin: "0 0 10px", lineHeight: 1.5 }}>
            {selIncome.recordedCount === 0
              ? selIncome.extraCount > 0
                ? `Using expected pay for ${MONTH_NAMES[selMonth - 1]} (no paychecks recorded).`
                : `Using expected income for ${MONTH_NAMES[selMonth - 1]}. Record paychecks or extra income below to use real numbers.`
              : selIncome.status === "in-progress" && selIncome.upcomingCount > 0
                ? `${selIncome.recordedCount} paycheck${selIncome.recordedCount !== 1 ? "s" : ""} recorded so far (${ph(fmt(selIncome.recordedRegular))}), plus ${selIncome.upcomingCount} more expected before ${MONTH_NAMES[selMonth - 1]} ends (about ${ph(fmt(selIncome.upcomingRegular))}, ${incomeSources.some((s) => s.recentPerCheck) ? "based on your recent paychecks" : "based on your plan"}).`
                : selIncome.status === "in-progress" && selIncome.regular > selIncome.recordedRegular + 0.5
                  ? `${selIncome.recordedCount} paycheck${selIncome.recordedCount !== 1 ? "s" : ""} recorded (${ph(fmt(selIncome.recordedRegular))}). Expected pay is still used for income lines with nothing recorded yet.`
                  : `${selIncome.recordedCount} paycheck${selIncome.recordedCount !== 1 ? "s" : ""} recorded (${ph(fmt(selIncome.recordedRegular))}). That's this month's income, used in place of expected pay.`}
            {selIncome.extraCount > 0 && ` Plus ${ph(fmt(selIncome.extras))} extra, one-time income.`}
            {selIncome.bonusExpected > 0 && (selIncome.bonusReceived
              ? ` Includes your ${ph(fmt(selIncome.bonusActual))} bonus (after tax), a one-time boost: without it, ${MONTH_NAMES[selMonth - 1]} brought in ${ph(fmt(selIncome.total - selIncome.bonusActual))}.`
              : ` Includes your expected ${ph(fmt(selIncome.bonusExpected))} bonus (after tax), not paid yet.`)}
            {selIncome.status === "recorded" && selIncome.total - effectiveIncome >= 1 &&
              ` That's ${ph(fmt(selIncome.total - effectiveIncome))} more than your plan, a good amount to put toward a goal.`}
          </p>
          <IncomePlanNote incomeItems={incomeItems} transactions={transactions} k401EmployeeMonthly={k401EmployeeMonthly ?? 0} isPrivate={isPrivate} />
          {selIncomeTxns.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: "2px", marginBottom: "10px" }}>
              {(() => {
                // Split direct deposits (one paycheck landing in two accounts a day or two
                // apart) get a one-line "this is one paycheck" header above the deposits.
                const sorted = selIncomeTxns.slice().sort((a, b) => a.txn_date.localeCompare(b.txn_date));
                const splitHeader = new Map<string, { total: number; parts: number[] }>();
                const followers = new Set<string>(); // later deposits of a split paycheck
                let start: CashFlowTransaction | null = null;
                for (let k = 0; k < sorted.length; k++) {
                  const t = sorted[k], prev = sorted[k - 1];
                  const sameCheck = prev && t.cash_flow_item_id && prev.cash_flow_item_id === t.cash_flow_item_id
                    && (Date.parse(t.txn_date) - Date.parse(prev.txn_date)) / 86_400_000 <= 3;
                  if (!sameCheck || !start) { start = t; continue; }
                  const h = splitHeader.get(start.id) ?? { total: start.amount, parts: [start.amount] };
                  h.total += t.amount; h.parts.push(t.amount);
                  splitHeader.set(start.id, h);
                  followers.add(t.id);
                }
                return sorted.map(t => {
                const src = t.cash_flow_item_id ? incomeItems.find(i => i.id === t.cash_flow_item_id) : null;
                const split = splitHeader.get(t.id);
                // A paycheck saved as "extra" is counted ON TOP of expected pay — offer the fix.
                const looksLikePay = !src ? likelyPaycheckSource(t.amount, t.merchant, incomeItems) : null;
                // Compact view: one line per paycheck (split deposits folded in); the
                // dropdowns and Delete live behind "Edit deposits".
                if (!editingIncome && !looksLikePay) {
                  if (followers.has(t.id)) return null;
                  const amount = split ? split.total : t.amount;
                  return (
                    <div key={t.id} style={{ display: "flex", justifyContent: "space-between", gap: "10px", padding: "6px 0", borderTop: "1px solid var(--border-subtle)", fontSize: "12px", fontFamily: "var(--font-body)" }}>
                      <span style={{ color: "var(--text-secondary)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-tertiary)", marginRight: "8px" }}>{MONTH_NAMES[t.period_month - 1].slice(0, 3)} {Number(t.txn_date.slice(8, 10))}</span>
                        {src ? `${src.label} paycheck` : t.merchant}
                        <span style={{ color: "var(--text-tertiary)" }}>
                          {split ? ` · split ${split.parts.map((a) => ph(fmt(a))).join(" + ")}` : src ? "" : " · one-time"}
                        </span>
                      </span>
                      <span style={{ fontFamily: "var(--font-mono)", color: "var(--green)", flexShrink: 0 }}>+{ph(fmt(amount))}</span>
                    </div>
                  );
                }
                return (
                  <div key={t.id} style={{ display: "flex", flexDirection: "column", gap: "4px", padding: "3px 0" }}>
                  {split && src && (
                    <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-primary)", fontFamily: "var(--font-body)", marginTop: "4px" }}>
                      {`One ${src.label} paycheck · ${ph(fmt(split.total))} · split into ${split.parts.length} deposits (${split.parts.map((a) => ph(fmt(a))).join(" + ")})`}
                    </div>
                  )}
                  <div style={{ display: "flex", justifyContent: "space-between", gap: "8px", fontSize: "11px", fontFamily: "var(--font-body)" }}>
                    <span style={{ color: "var(--text-secondary)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-tertiary)" }}>{MONTH_NAMES[t.period_month - 1]} {Number(t.txn_date.slice(8, 10))}</span>
                      {"  "}{t.merchant}
                    </span>
                    <span style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
                      <span style={{ fontFamily: "var(--font-mono)", color: "var(--green)", whiteSpace: "nowrap" }}>+{ph(fmt(t.amount))}</span>
                    </span>
                  </div>
                  {/* Fix how a recorded deposit counts, right where income is shown. */}
                  <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                    <select
                      aria-label={`How ${t.merchant} counts`}
                      value={t.cash_flow_item_id && src ? src.id : ""}
                      onChange={(e) => { void updateTransactionBucket(t.id, e.target.value || null, false); }}
                      style={{ minHeight: "32px", maxWidth: "100%", padding: "0 6px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-subtle)", background: "var(--bg-base)", color: "var(--text-secondary)", fontSize: "11px", fontFamily: "var(--font-body)" }}>
                      <option value="">Extra, one-time (on top of expected)</option>
                      {incomeItems.map((i) => <option key={i.id} value={i.id}>{`Paycheck from ${i.label} (replaces expected)`}</option>)}
                    </select>
                    <button type="button"
                      onClick={async () => { if (!window.confirm(`Delete ${t.merchant} (${fmt(t.amount)})?`)) return; await deleteTransaction(t.id); router.refresh(); }}
                      style={{ minHeight: "32px", padding: "0 8px", background: "none", border: "none", color: "var(--text-tertiary)", fontSize: "11px", fontFamily: "var(--font-body)", cursor: "pointer", textDecoration: "underline", textUnderlineOffset: "2px" }}>
                      Delete
                    </button>
                  </div>
                  {looksLikePay && (
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", fontSize: "11px", fontFamily: "var(--font-body)", color: "var(--amber)" }}>
                      <span>{`Is this your ${looksLikePay.label} paycheck? As "extra" it's counted on top of your expected pay.`}</span>
                      <button type="button"
                        onClick={() => { void updateTransactionBucket(t.id, looksLikePay.id, false); }}
                        style={{ minHeight: "32px", padding: "0 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", background: "var(--bg-elevated)", color: "var(--text-primary)", fontSize: "11px", fontWeight: 600, fontFamily: "var(--font-body)", cursor: "pointer" }}>
                        {`Yes, it's my ${looksLikePay.label} pay`}
                      </button>
                    </div>
                  )}
                  </div>
                );
                });
              })()}
            </div>
          )}
          <div style={{ marginBottom: "12px", display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "flex-start" }}>
            {selIncomeTxns.length > 0 && !addingIncome && (
              <button type="button" onClick={() => setEditingIncome((v) => !v)}
                style={{ background: "none", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-sm)", color: "var(--text-secondary)", fontSize: "11px", fontFamily: "var(--font-body)", padding: "6px 12px", minHeight: "32px", cursor: "pointer" }}>
                {editingIncome ? "Done editing" : "Edit deposits"}
              </button>
            )}
            {addingIncome ? (
              <AddTransactionForm selYear={selYear} selMonth={selMonth} expenseItems={expenseItems} incomeItems={incomeItems}
                initialKind="income" lockKind onDone={() => setAddingIncome(false)} />
            ) : (
              <button type="button" onClick={() => setAddingIncome(true)}
                style={{ background: "none", border: "1px dashed var(--border-subtle)", borderRadius: "var(--radius-sm)", color: "var(--text-secondary)", fontSize: "11px", fontFamily: "var(--font-body)", padding: "6px 12px", minHeight: "32px", cursor: "pointer" }}>
                + Record income for {MONTH_NAMES[selMonth - 1]} (paycheck or one-time)
              </button>
            )}
          </div>
          </>)}
      </div>

      <div id="cf-money-out" style={{ scrollMarginTop: "80px" }} />
      <CfSectionTitle step="2" title="Money out" hint={`What you spent in ${MONTH_NAMES[selMonth - 1]}, and how it compares to your plan.`} />
      <div className="cfo-zone" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", padding: "18px 20px", marginBottom: "10px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "14px" }}>
          <button type="button" onClick={() => { setShowImport(p => !p); setImportSuccess(null); }}
            title="Records what actually happened, transaction by transaction. Doesn't change your plan."
            style={{ display: "flex", alignItems: "center", gap: "6px", padding: "7px 12px", minHeight: "36px", borderRadius: "var(--radius-sm)", border: "1px solid var(--card-border)", background: showImport ? "rgba(14,165,160,0.14)" : "var(--card-bg)", color: showImport ? "var(--brand-blue)" : "var(--text-secondary)", fontFamily: "var(--font-body)", fontSize: "var(--text-xs)", fontWeight: 600, cursor: "pointer", transition: "var(--transition-fast)" }}>
            <svg width="11" height="11" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fillRule="evenodd" d="M3 17a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm3.293-7.707a1 1 0 011.414 0L9 10.586V3a1 1 0 112 0v7.586l1.293-1.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 010-1.414z" clipRule="evenodd" /></svg>
            Import a statement
          </button>
          <span style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
            CSV or copied text. Re-importing is safe: anything already imported gets flagged.
          </span>
        </div>
        {bankLink && <BankSyncNote info={bankLink} />}
        <UnusualChargesCard alerts={unusualCharges} isPrivate={isPrivate} />
        {showImport && (
          <div style={{ marginBottom: "14px" }}>
            <TransactionImportPanel expenseItems={expenseItems} incomeItems={incomeItems} isPrivate={isPrivate}
              onClose={() => setShowImport(false)}
              onSaved={summary => { setShowImport(false); setImportSuccess(summary); router.refresh(); }}
            />
          </div>
        )}
        {importSuccess !== null && !showImport && (
          <div role="status" style={{ marginBottom: "12px", padding: "8px 12px", borderRadius: "var(--radius-md)", background: "var(--card-bg)", border: "1px solid var(--card-border)", display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <span style={{ fontSize: "12px", color: importSuccess.undone ? "var(--text-secondary)" : "var(--green)", fontFamily: "var(--font-body)", flex: 1, minWidth: 0 }}>
              {importSuccess.undone
                ? "Import undone. Those transactions were removed."
                : `Saved ${importSuccess.inserted} transaction${importSuccess.inserted !== 1 ? "s" : ""} to ${importSuccess.months.join(", ")}.${importSuccess.skippedSaves ? ` ${importSuccess.skippedSaves} savings transfer${importSuccess.skippedSaves !== 1 ? "s weren't" : " wasn't"} saved yet: it needs a quick database update (supabase/cash-flow-saved-and-month-close.sql).` : ""}`}
            </span>
            {!importSuccess.undone && (
              <button type="button" disabled={pending}
                onClick={() => startTransition(async () => {
                  await deleteImportBatch(importSuccess.batchId);
                  setImportSuccess({ ...importSuccess, undone: true });
                  router.refresh();
                })}
                style={{ background: "none", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-sm)", color: "var(--text-secondary)", cursor: "pointer", fontSize: "11px", padding: "4px 10px", minHeight: "32px", fontFamily: "var(--font-body)" }}>
                Undo import
              </button>
            )}
            <button type="button" onClick={() => setImportSuccess(null)} style={{ background: "none", border: "none", color: "var(--text-tertiary)", cursor: "pointer", fontSize: "14px", lineHeight: 1, padding: "0 2px", minWidth: "32px", minHeight: "32px" }}><span aria-hidden="true">×</span><span className="bt-sr-only">Dismiss</span></button>
          </div>
        )}

        <UnrecordedBills lines={selUnrecorded} selYear={selYear} selMonth={selMonth} isPrivate={isPrivate} bankLinked={!!bankLink?.linked} transactions={transactions}
          past={selPeriod < nowPeriod} />

        <MonthTransactions transactions={transactions} selYear={selYear} selMonth={selMonth}
          loggedTotals={expenseActuals.filter(a => a.source !== "transactions" && a.period_year === selYear && a.period_month === selMonth)}
          expenseItems={expenseItems} incomeItems={incomeItems} isPrivate={isPrivate} />

      </div>

      {/* Zone 2 — Donut + Category Bars */}
      {catData.length > 0 && (
        <div className="cfo-zone" style={{
          background: "var(--bg-surface)", border: "1px solid var(--border-subtle)",
          borderRadius: "var(--radius-lg)", padding: "20px", marginBottom: "10px",
          animationDelay: "110ms",
        }}>
          <div className="cfo-z2grid" style={{ display: "flex", gap: "24px", alignItems: "flex-start" }}>

            {/* Donut */}
            <div className="cfo-donut" style={{ flexShrink: 0, width: "196px" }}>
              <svg width="196" height="196" viewBox="0 0 196 196">
                <circle cx="98" cy="98" r="74" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="14" />
                {donutSegments.map((seg, si) => {
                  const isHl = highlightedCat === seg.label;
                  const color = CF_CAT_COLORS[seg.label] ?? "oklch(0.55 0.05 258)";
                  const d = cfArcPath(98, 98, 74, seg.startDeg, seg.endDeg);
                  if (!d) return null;
                  return (
                    <path
                      key={seg.label}
                      className="cfo-arc-a"
                      d={d}
                      fill="none"
                      stroke={color}
                      strokeWidth={isHl ? 18 : 13}
                      strokeLinecap="round"
                      style={{
                        animationDelay: `${si * 35}ms`,
                        opacity: highlightedCat && !isHl ? 0.3 : 1,
                        transition: "opacity 0.2s, stroke-width 0.15s",
                        cursor: "pointer",
                        filter: isHl ? `drop-shadow(0 0 7px ${color})` : "none",
                      }}
                      onClick={() => setHighlightedCat(isHl ? null : seg.label)}
                    />
                  );
                })}
                {/* Center label */}
                <text x="98" y="90" textAnchor="middle" dominantBaseline="middle"
                  style={{ fontSize: "10px", fill: "var(--text-tertiary)", fontFamily: "var(--font-body)", textTransform: "uppercase", letterSpacing: "0.07em" }}>
                  {highlightedCat ?? "Budgeted"}
                </text>
                <text x="98" y="111" textAnchor="middle" dominantBaseline="middle"
                  style={{ fontSize: "19px", fontWeight: 700, fill: highlightedCat ? (CF_CAT_COLORS[highlightedCat] ?? "var(--text-primary)") : "var(--text-primary)", fontFamily: "var(--font-mono)" }}>
                  {isPrivate ? "••••" : (highlightedCat
                    ? (catData.find(c => c.label === highlightedCat)?.budgeted ?? 0) >= 1000
                      ? `$${((catData.find(c => c.label === highlightedCat)?.budgeted ?? 0) / 1000).toFixed(1)}k`
                      : fmt(catData.find(c => c.label === highlightedCat)?.budgeted ?? 0)
                    : displayCenter)}
                </text>
              </svg>
            </div>

            {/* Category bars */}
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "3px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginBottom: "3px" }}>
                <div style={{ fontSize: "10px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
                  {bvaLabel} — Budget vs. Actual
                </div>
                <RangeSwitch value={bvaRange} onChange={setBvaRange} monthLabel={MONTH_NAMES[selMonth - 1].slice(0, 3)} />
              </div>
              <div style={{ fontSize: "10.5px", color: "var(--text-muted)", fontFamily: "var(--font-body)", marginBottom: "10px" }}>
                How each category tracked against your plan. To change budget amounts, use Edit my plan at the bottom. Click a slice or category to highlight it.
              </div>

              {/* Headline verdict — the one-glance "how did I do" */}
              {(() => {
                const logged = catData.filter((c) => c.actual > 0);
                if (logged.length === 0) {
                  return (
                    <div style={{ marginBottom: "12px", padding: "11px 13px", borderRadius: "10px", background: "var(--surface-006)", border: "1px solid var(--border-subtle)", fontSize: "12px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", lineHeight: 1.5 }}>
                      Import or add this month&apos;s transactions above and you&apos;ll see how you tracked against your plan here.
                    </div>
                  );
                }
                // Unplanned = spending in a category with a $0 plan. It isn't "over budget" in the
                // failing sense — there was no budget — so it's summarized separately, neutrally.
                const planned = logged.filter((c) => c.budgeted > 0);
                const unplanned = logged.filter((c) => c.budgeted <= 0);
                const unplannedTotal = unplanned.reduce((s, c) => s + c.actual, 0);
                const totBudget = planned.reduce((s, c) => s + c.budgeted, 0);
                const totActual = planned.reduce((s, c) => s + c.actual, 0);
                const v = totActual - totBudget;
                const under = v <= 0;
                const col = under ? "oklch(0.72 0.19 145)" : "oklch(0.65 0.18 25)";
                const utilPct = totBudget > 0 ? Math.round((totActual / totBudget) * 100) : 0;
                return (
                  <div style={{ marginBottom: "14px", padding: "12px 14px", borderRadius: "10px", background: "var(--card-bg)", border: "1px solid var(--card-border)" }}>
                    {planned.length > 0 ? (<>
                      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
                        <span style={{ fontSize: "13px", color: "var(--text-secondary)", fontFamily: "var(--font-body)" }}>
                          Spent <strong style={{ color: "var(--text-primary)", fontFamily: "var(--font-mono)" }}>{ph(fmt(totActual))}</strong> of <span style={{ fontFamily: "var(--font-mono)" }}>{ph(fmt(totBudget))}</span> budgeted
                        </span>
                        <span style={{ fontSize: "14px", fontWeight: 700, color: col, fontFamily: "var(--font-mono)" }}>
                          {Math.round(v) === 0 ? "on budget" : `${ph(fmt(Math.abs(v)))} ${under ? "under" : "over"}`}
                        </span>
                      </div>
                      <div style={{ position: "relative", height: "7px", borderRadius: "3.5px", background: "var(--surface-006)", marginTop: "9px", overflow: "hidden" }}>
                        <div className="cfo-bar-a" style={{ position: "absolute", top: 0, left: 0, height: "100%", width: `${Math.min(utilPct, 100)}%`, borderRadius: "3.5px", background: col }} />
                      </div>
                      <div style={{ fontSize: "10px", color: "var(--text-tertiary)", marginTop: "6px", fontFamily: "var(--font-body)" }}>
                        {`${utilPct}% of budget used · ${planned.length} planned categor${planned.length === 1 ? "y" : "ies"} with spending`}
                      </div>
                    </>) : (
                      <span style={{ fontSize: "13px", color: "var(--text-secondary)", fontFamily: "var(--font-body)" }}>
                        No planned categories have spending yet.
                      </span>
                    )}
                    {unplanned.length > 0 && (
                      <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "8px", fontFamily: "var(--font-body)", lineHeight: 1.5 }}>
                        {`Plus ${ph(fmt(unplannedTotal))} unplanned in ${unplanned.length} categor${unplanned.length === 1 ? "y" : "ies"} with no budget yet. Set one below or in Edit my plan.`}
                      </div>
                    )}
                  </div>
                );
              })()}

              {catData.map((cat, ci) => {
                const isHl = highlightedCat === cat.label;
                const color = CF_CAT_COLORS[cat.label] ?? "oklch(0.55 0.05 258)";
                const hasActual = cat.actual > 0;
                const isUnplanned = hasActual && cat.budgeted <= 0;
                const variance = hasActual && !isUnplanned ? cat.actual - cat.budgeted : null;
                const over = variance !== null && variance > 0;
                // One budget line with spending → offer to set its budget to what was spent.
                const unplannedTarget = isUnplanned ? cat.items.filter((i) => getActual(i.id)) : [];
                // Bar fills to % of THIS category's own budget (utilization), not the global max.
                const util = cat.budgeted > 0 ? cat.actual / cat.budgeted : (hasActual ? 1.2 : 0);
                const fillPct = Math.min(util * 100, 100);
                const barColor = !hasActual ? color + "44" : over ? "oklch(0.65 0.18 25)" : isUnplanned ? color + "99" : color;
                return (
                  <div
                    key={cat.label}
                    className={`cfo-catrow${isHl ? " cfo-hl" : ""}`}
                    style={{
                      padding: "6px 8px", borderRadius: "6px",
                      border: `1px solid ${isHl ? color + "40" : "transparent"}`,
                      cursor: "pointer", transition: "background 0.15s, border-color 0.15s",
                      opacity: highlightedCat && !isHl ? 0.5 : 1,
                    }}
                    role="button" tabIndex={0} aria-expanded={isHl}
                    aria-label={`${cat.label}: ${isHl ? "hide" : "show"} its transactions`}
                    onClick={() => setHighlightedCat(isHl ? null : cat.label)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setHighlightedCat(isHl ? null : cat.label); } }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "7px", marginBottom: "5px" }}>
                      <span style={{ fontSize: "12px", lineHeight: 1, flexShrink: 0 }}>{cat.emoji}</span>
                      <span style={{ fontSize: "11px", color: "var(--text-secondary)", fontFamily: "var(--font-body)", fontWeight: isHl ? 600 : 400, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cat.label}</span>
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
                        {/* actual / budget — actual is the lead number now */}
                        <span style={{ fontFamily: "var(--font-mono)", fontSize: "11px" }}>
                          <span style={{ color: hasActual ? (over ? "oklch(0.65 0.18 25)" : "var(--text-primary)") : "var(--text-tertiary)", fontWeight: hasActual ? 600 : 400 }}>{hasActual ? ph(fmt(cat.actual)) : "—"}</span>
                          <span style={{ color: "var(--text-muted)" }}> / {ph(fmt(cat.budgeted))}</span>
                        </span>
                        {variance !== null && (
                          <span style={{ fontFamily: "var(--font-mono)", fontSize: "10px", color: over ? "oklch(0.65 0.18 25)" : "oklch(0.72 0.19 145)", background: over ? "rgba(239,68,68,0.1)" : "rgba(34,197,94,0.1)", padding: "1px 5px", borderRadius: "3px", whiteSpace: "nowrap" }}>
                            {Math.round(variance) === 0 ? "on budget" : `${ph(fmt(Math.abs(variance)))} ${over ? "over" : "under"}`}
                          </span>
                        )}
                        {isUnplanned && (
                          <span style={{ fontSize: "10px", fontFamily: "var(--font-body)", color: "var(--text-secondary)", background: "var(--surface-006)", border: "1px solid var(--border-subtle)", padding: "1px 6px", borderRadius: "var(--radius-full)", whiteSpace: "nowrap" }}>
                            Unplanned
                          </span>
                        )}
                        {isUnplanned && unplannedTarget.length === 1 && viewMode === "monthly" && (
                          <button type="button" disabled={pending}
                            onClick={(e) => { e.stopPropagation(); setBudgetFromActual(unplannedTarget[0], cat.actual); }}
                            style={{ fontSize: "10px", fontWeight: 600, fontFamily: "var(--font-body)", color: "var(--brand-blue)", background: "transparent", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-sm)", padding: "2px 7px", minHeight: "26px", cursor: "pointer", whiteSpace: "nowrap" }}>
                            {`Set budget ${ph(fmt(cat.actual))}`}
                          </button>
                        )}
                      </div>
                    </div>
                    <div style={{ position: "relative", height: "5px", borderRadius: "2.5px", background: "var(--surface-006)", overflow: "hidden" }}>
                      <div className="cfo-bar-a" style={{ position: "absolute", top: 0, left: 0, height: "100%", width: `${fillPct}%`, borderRadius: "2.5px", background: barColor, animationDelay: `${150 + ci * 45}ms` }} />
                    </div>
                    {isHl && <CategoryTransactions cat={cat} transactions={transactions} expenseActuals={expenseActuals} drillRange={drillRange} isPrivate={isPrivate} />}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Pace check — current month: fixed bills vs flexible spending, with what to slow down */}
      {paceData && <PaceGuide data={paceData} isPrivate={isPrivate} />}

      <CfSectionTitle step="3" title="Left over" hint="Income minus spending, and where it should go." />
      <SinkingFunds funds={sinkingFunds} isPrivate={isPrivate} />
      <div className="cfo-zone" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", padding: "14px 18px", marginBottom: "10px", display: "flex", flexDirection: "column", gap: "14px" }}>
      {ytdStory ? (
        <MoneyStory bare income={ytdStory.income} spent={ytdStory.spent} pendingPlanned={ytdStory.pending}
          setAside={ytdStory.setAside} setAsideNotMoved={ytdStory.notMoved} setAsideLabels={sinkingFunds.map((f) => f.label)}
          saved={ytdStory.saved} invested={ytdStory.invested} year={selYear} month={selMonth} fromMonth={ytdFromMonth} netWorthHistory={netWorthHistory} isPrivate={isPrivate} cashName={bankLink?.hub?.label ?? "checking"}
          rangeSwitch={<RangeSwitch value={storyRange} onChange={setStoryRange} monthLabel={MONTH_NAMES[selMonth - 1].slice(0, 3)} />} />
      ) : (
        <MoneyStory bare income={selIncome.total} spent={Math.max(0, selBlend.recordedTotal + selBlend.setAsideTotal - reserveThisMonth)} pendingPlanned={selBlend.assumedTotal}
          setAside={reserveThisMonth} setAsideNotMoved={reserveNotMoved} setAsideLabels={sinkingFunds.map((f) => f.label)}
          saved={savedForStory} invested={investedByMonth[`${selYear}-${String(selMonth).padStart(2, "0")}`] ?? null} year={selYear} month={selMonth} netWorthHistory={netWorthHistory} isPrivate={isPrivate} cashName={bankLink?.hub?.label ?? "checking"}
          rangeSwitch={<RangeSwitch value={storyRange} onChange={setStoryRange} monthLabel={MONTH_NAMES[selMonth - 1].slice(0, 3)} />} />
      )}
      {/* Available to Invest — merged with what used to be a separate "Surplus this
          month" callout below; both showed the same number under a different name.
          They're not strictly identical (this one subtracts the emergency-fund
          reserve, see reservedForEmergencyFund), but they coincide whenever nothing's
          being reserved, which is most of the time — so one card, not two. Cash on
          hand and unpaid bills stay visible as supporting context (right column +
          guard-rail callout) but no longer cap the headline number — see
          cash-flow-forecast.ts. */}
      {(() => {
        const nothingLogged = monthlyPerf.totalCount > 0 && monthlyPerf.loggedCount === 0;
        const headlineColor = nothingLogged
          ? "var(--text-secondary)"
          : forecast.availableToInvest >= 0 ? "oklch(0.72 0.19 145)" : "oklch(0.65 0.18 25)";
        return (
      <div style={{
        borderTop: "1px solid var(--border-subtle)", paddingTop: "14px",
        opacity: nothingLogged ? 0.85 : 1, transition: "opacity 0.2s",
      }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
          <div>
            <div style={{ fontSize: "10px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginBottom: "5px", display: "flex", alignItems: "center", gap: "7px" }}>
              Available to Invest · {MONTH_NAMES[selMonth - 1]} {selYear}
              {nothingLogged && (
                <span style={{ fontSize: "9px", fontWeight: 700, padding: "1px 7px", borderRadius: "999px", background: "var(--surface-008)", color: "var(--text-tertiary)", letterSpacing: "0.05em" }}>PROJECTED</span>
              )}
              {monthlyPerf.loggedCount > 0 && monthlyPerf.loggedCount < monthlyPerf.totalCount && (
                <span style={{ fontSize: "9px", fontWeight: 700, padding: "1px 7px", borderRadius: "999px", background: "var(--surface-008)", color: "var(--text-tertiary)", letterSpacing: "0.05em" }}>PARTIAL</span>
              )}
            </div>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: "22px", fontWeight: 700, color: headlineColor, lineHeight: 1 }}>
              {ph(fmt(forecast.availableToInvest))}
            </div>
            {showReceived && (
              <div style={{ fontSize: "11px", color: "var(--text-secondary)", fontFamily: "var(--font-body)", marginTop: "4px" }}>
                {`Counts ${fmt(selIncome.upcomingRegular)} of pay that hasn't arrived yet (${selIncome.upcomingCount} paycheck${selIncome.upcomingCount === 1 ? "" : "s"}). Wait for it to land before investing this.`}
              </div>
            )}
            {nothingLogged && (
              <div style={{ fontSize: "11px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginTop: "4px", fontStyle: "italic" }}>
                Nothing&apos;s recorded for {MONTH_NAMES[selMonth - 1]} yet, so this is a projection from your plan, not a real number. Import or add transactions in Money out to confirm it.
              </div>
            )}
            <details style={{ marginTop: "6px" }}>
              <summary style={{ cursor: "pointer", fontSize: "11px", color: "var(--brand-blue)", fontWeight: 600, fontFamily: "var(--font-body)", minHeight: "28px", display: "flex", alignItems: "center" }}>How this is figured</summary>
            <div style={{ fontSize: "11px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginTop: "4px" }}>
              {fmt(selIncome.total)} income{selIncome.extras > 0 ? ` (incl. ${fmt(selIncome.extras)} extra)` : ""} −{" "}
              {monthlyPerf.loggedCount === monthlyPerf.totalCount
                ? `${fmt(monthlyPerf.actualPortion)} spent in ${MONTH_NAMES[selMonth - 1]}`
                : monthlyPerf.loggedCount === 0
                  ? `${fmt(monthlyPerf.budgetedPortion)} budgeted for ${MONTH_NAMES[selMonth - 1]} (nothing logged yet)`
                  : `${fmt(monthlyPerf.actualPortion)} logged − ${fmt(monthlyPerf.budgetedPortion)} still budgeted`}
              {investedThisMonth !== null
                ? investedThisMonth > 0 ? ` − ${fmt(investedThisMonth)} already invested` : ""
                : savedBeyondReserve > 0 ? ` − ${fmt(savedBeyondReserve)} already saved${reserveThisMonth > 0.5 ? " (beyond the bill set-aside)" : ""}` : ""}
              {forecast.reservedForEmergencyFund > 0 ? ` − ${fmt(forecast.reservedForEmergencyFund)} reserved for emergency fund` : ""}
            </div>
            {savedBeyondReserve > 0 && (
              <div style={{ fontSize: "11px", color: "var(--green)", fontFamily: "var(--font-body)", marginTop: "4px" }}>
                {investedThisMonth !== null
                  ? `You've saved ${ph(fmt(savedBeyondReserve))} this month${reserveThisMonth > 0.5 ? ` (plus ${ph(fmt(reserveThisMonth))} set aside for bills)` : ""} and invested ${ph(fmt(Math.max(0, investedThisMonth)))} of it. What's still sitting in savings counts as available to invest.`
                  : `You've already saved ${ph(fmt(savedBeyondReserve))} this month${reserveThisMonth > 0.5 ? `, plus ${ph(fmt(reserveThisMonth))} set aside for bills` : ""}, so that's taken out above.`}
              </div>
            )}
            {monthlyPerf.loggedCount > 0 && monthlyPerf.loggedCount < monthlyPerf.totalCount && (
              <div style={{ fontSize: "11px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginTop: "4px" }}>
                This assumes you&apos;ll spend the rest of your budget. Add this month&apos;s transactions in Money out for a real number.
              </div>
            )}
            {forecast.reservedForEmergencyFund === 0 && !nothingLogged && monthlyPerf.surplus > 0 && (
              <div style={{ fontSize: "11px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginTop: "4px" }}>
                Matches the Savings row in your 50/30/20 balance under Insights.
              </div>
            )}
            </details>
            {monthlyPerf.surplus > 0 && forecast.freeCash < 0 && (
              <div style={{ fontSize: "11px", color: "oklch(0.65 0.18 25)", fontFamily: "var(--font-body)", marginTop: "6px" }}>
                ⚠ Your bills right now exceed your cash on hand — this figure reflects {MONTH_NAMES[selMonth - 1]}&apos;s performance, not your current liquidity.
              </div>
            )}
            {/* "Where should it go" — only once there's at least some real logged data
                behind the number, not a pure budget guess (was a separate callout
                elsewhere on the page; folded in here since it's the same figure). */}
            {!nothingLogged && forecast.availableToInvest > 50 && viewMode === "monthly" && (
              <LeftoverPlan
                amount={forecast.monthlySurplus}
                debts={ratedDebts}
                cardSpendingCounted
                emergencyGap={forecast.emergencyFundFunded ? 0 : Math.max(0, forecast.emergencyFundTarget - Math.max(0, forecast.freeCash))}
                isPrivate={isPrivate}
              />
            )}
          </div>
          <div style={{ minWidth: "200px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", fontSize: "11px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginBottom: "6px" }}>
              <span style={{ fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em" }}>Cash on hand (as of today)</span>
              <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-secondary)" }}>{ph(fmt(liquidAssets))}</span>
            </div>
            {forecast.owedItems.length > 0 && (
              <>
                <div style={{ fontSize: "10px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", marginBottom: "6px" }}>Still owed (as of today)</div>
                <div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                  {forecast.owedItems.map(({ item, dueDate }) => (
                    <div key={item.id} style={{ display: "flex", justifyContent: "space-between", gap: "10px", fontSize: "12px", fontFamily: "var(--font-body)" }}>
                      <span style={{ color: "var(--text-secondary)" }}>{item.label} · {dueDate.toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
                      <span style={{ fontFamily: "var(--font-mono)", color: "oklch(0.65 0.18 25)" }}>{ph(fmt(item.amount))}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Emergency fund — only once there's a real expense number to target
            against (mirrors plan-401k-section.tsx's budgetKnown gate). */}
        {emergencyFundExpenseBasis > 0 && (() => {
          const freeCash = forecast.freeCash;
          const progressPct = emergencyFundTarget > 0 ? Math.min(100, Math.max(0, (freeCash / emergencyFundTarget) * 100)) : 0;
          // ETA at the currently-committed reserve rate — mirrors plan-401k-section.tsx's
          // fundEta pattern. The bar itself only moves once cash is actually saved (a real
          // balance); this answers "does the slider even matter" with a date instead, without
          // conflating money already saved with money the slider commits to save going forward.
          const monthlyRate = forecast.reservedForEmergencyFund;
          const gap = emergencyFundTarget - Math.max(0, freeCash);
          let eta: { months: number; date: string } | null = null;
          if (!forecast.emergencyFundFunded && monthlyRate > 0 && gap > 0) {
            const months = Math.ceil(gap / monthlyRate);
            const d = new Date();
            d.setMonth(d.getMonth() + months);
            eta = { months, date: d.toLocaleDateString("en-US", { month: "short", year: "numeric" }) };
          }
          return (
            <div style={{ marginTop: "16px", paddingTop: "14px", borderTop: "1px solid var(--border-subtle)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: "6px", flexWrap: "wrap", gap: "6px" }}>
                <span style={{ fontSize: "10px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
                  Emergency Fund · {efMonthsEdit}-month target
                </span>
                <span style={{ fontSize: "12px", fontFamily: "var(--font-mono)", color: "var(--text-secondary)" }}>
                  {ph(fmt(Math.max(0, freeCash)))} / {ph(fmt(emergencyFundTarget))}
                </span>
              </div>
              <div style={{ position: "relative", height: "6px", borderRadius: "3px", background: "var(--surface-008)", overflow: "hidden", marginBottom: "10px" }}>
                <div style={{ height: "100%", borderRadius: "3px", width: `${progressPct}%`, background: forecast.emergencyFundFunded ? "oklch(0.72 0.19 145)" : "linear-gradient(90deg, oklch(0.55 0.18 195), oklch(0.75 0.18 70))" }} />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                {forecast.emergencyFundFunded ? (
                  <p style={{ fontSize: "12px", color: "oklch(0.72 0.19 145)", fontFamily: "var(--font-body)", margin: 0 }}>
                    ✓ Emergency fund fully funded — 100% of this month&apos;s surplus is available to invest.
                  </p>
                ) : (
                  <div>
                    <label style={{ fontSize: "12px", color: "var(--text-secondary)", fontFamily: "var(--font-body)", display: "block", marginBottom: "4px" }}>
                      Invest <strong style={{ color: "var(--text-primary)" }}>{investPctEdit}%</strong>{" "}of this month&apos;s surplus while building the fund, save the rest
                    </label>
                    <input
                      type="range" min={0} max={100} step={5} value={investPctEdit}
                      onChange={(e) => setInvestPctEdit(Number(e.target.value))}
                      style={{ width: "100%", accentColor: "oklch(0.6 0.15 195)" }}
                    />
                    <p style={{ fontSize: "11.5px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", margin: "8px 0 0", lineHeight: 1.5 }}>
                      {eta
                        ? <>At {fmt(monthlyRate)}/mo you&apos;d reach your {efMonthsEdit}-month target by <strong style={{ color: "var(--text-primary)" }}>{eta.date}</strong> (~{eta.months} mo).</>
                        : "Nothing is being reserved toward this target right now — raise the slider, or check whether this month ran a surplus."}
                    </p>
                  </div>
                )}
                {/* Target-months + Save stay visible even once funded — otherwise there's no
                    way to move the goalpost (e.g. 6mo -> 12mo) or revisit the split later. */}
                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <span style={{ fontSize: "11px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>Target:</span>
                  {[6, 9, 12].map((m) => (
                    <button key={m} type="button" onClick={() => setEfMonthsEdit(m)}
                      style={{
                        fontSize: "12px", fontWeight: 600, padding: "3px 11px", borderRadius: "8px", cursor: "pointer",
                        border: `1px solid ${efMonthsEdit === m ? "oklch(0.6 0.15 195)" : "var(--border-subtle)"}`,
                        background: efMonthsEdit === m ? "oklch(0.6 0.15 195)" : "transparent",
                        color: efMonthsEdit === m ? "#fff" : "var(--text-secondary)",
                      }}>
                      {m} mo
                    </button>
                  ))}
                  <button type="button" disabled={pending} onClick={() => saveEfSettings(efMonthsEdit, investPctEdit)}
                    style={{
                      marginLeft: "auto", fontSize: "12px", fontWeight: 600, padding: "5px 14px", borderRadius: "8px",
                      border: "none", cursor: pending ? "default" : "pointer", opacity: pending ? 0.6 : 1,
                      background: "var(--brand-gradient)", color: "#fff",
                    }}>
                    {pending ? "Saving…" : "Save"}
                  </button>
                  {efSaved && <span style={{ fontSize: "11px", color: "oklch(0.72 0.19 145)" }}>Saved ✓</span>}
                </div>
              </div>
            </div>
          );
        })()}
      </div>
        );
      })()}
      </div>

      {/* Next 60 days of cash: paychecks and bills on their days, spending at the daily pace */}
      {(() => {
        const accts = bankLink?.cashAccounts ?? [];
        const start = accts.length > 0 ? accts.reduce((sum, a) => sum + a.balance, 0) : liquidAssets;
        if (start <= 0 && incomeItems.length === 0) return null;
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 60);
        const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const inWindow = (d: Date) => d > today && d <= end;
        // payday on a weekend → the Friday before
        const businessDay = (d: Date) => { const w = d.getDay(); return w === 6 ? new Date(d.getTime() - 86_400_000) : w === 0 ? new Date(d.getTime() - 2 * 86_400_000) : d; };
        const events: CashEvent[] = [];
        const months = [0, 1, 2, 3].map((k) => new Date(today.getFullYear(), today.getMonth() + k, 1));
        const planSum = incomeSources.reduce((sum, x) => sum + x.planMonthly, 0);
        for (const src of incomeSources) {
          const perMonth = { weekly: 52 / 12, biweekly: 26 / 12, semimonthly: 2, monthly: 1 }[src.frequency as "weekly"] ?? 1;
          const net = src.recentPerCheck ?? (planSum > 0 ? (src.planMonthly / planSum) * effectiveIncome / perMonth : 0);
          if (net <= 0) continue;
          const last = transactions.filter((t) => t.direction === "in" && t.cash_flow_item_id === src.id).map((t) => t.txn_date).sort().at(-1);
          const dates: Date[] = [];
          if (src.frequency === "semimonthly") {
            for (const m of months) { dates.push(businessDay(new Date(m.getFullYear(), m.getMonth(), 15)), businessDay(new Date(m.getFullYear(), m.getMonth() + 1, 0))); }
          } else if ((src.frequency === "biweekly" || src.frequency === "weekly") && last) {
            const step = src.frequency === "weekly" ? 7 : 14;
            for (let d = new Date(`${last}T12:00:00`); d <= end; d = new Date(d.getTime() + step * 86_400_000)) dates.push(new Date(d.getFullYear(), d.getMonth(), d.getDate()));
          } else {
            const dom = last ? Number(last.slice(8, 10)) : 1;
            for (const m of months) dates.push(businessDay(new Date(m.getFullYear(), m.getMonth(), Math.min(dom, new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate()))));
          }
          for (const d of dates) if (inWindow(d)) events.push({ date: iso(d), amount: net, label: src.label });
        }
        if (bonusPlan) {
          for (const m of months) {
            const p = m.getFullYear() * 12 + m.getMonth();
            const received = m.getFullYear() === now.getFullYear() && m.getMonth() === now.getMonth() && selIncome.bonusReceived;
            const d = new Date(m.getFullYear(), m.getMonth(), 20);
            if (m.getMonth() + 1 === bonusPlan.month && p >= bonusPlan.startPeriod && !received && inWindow(d)) events.push({ date: iso(d), amount: bonusPlan.net, label: "Bonus" });
          }
        }
        let dailySpend = 0;
        for (const item of expenseItems) {
          const n = intervalMonths(item.frequency);
          if (n && n > 1) {
            const next = nextDueMonth(item, today.getFullYear(), today.getMonth() + 1);
            if (next) {
              const d = new Date(next.year, next.month - 1, Math.min(item.due_day ?? 1, 28));
              if (inWindow(d)) events.push({ date: iso(d), amount: -item.amount, label: item.label });
            }
            continue;
          }
          const monthly = toMonthly(item.amount, item.frequency);
          const lastPaid = transactions.filter((t) => t.direction === "out" && t.cash_flow_item_id === item.id).map((t) => t.txn_date).sort().at(-1);
          const fixed = item.due_day != null || FIXED_BILL_CATEGORIES.has(categoryOf(item));
          if (!fixed || item.frequency !== "monthly") { dailySpend += monthly / 30.4; continue; }
          const dom = item.due_day ?? (lastPaid ? Number(lastPaid.slice(8, 10)) : 1);
          for (const m of months) {
            const d = new Date(m.getFullYear(), m.getMonth(), Math.min(dom, new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate()));
            // this month's bill already paid → only later months
            const paidThisMonth = m.getFullYear() === now.getFullYear() && m.getMonth() === now.getMonth() && actualsIndex.get(`${item.id}|${m.getFullYear()}|${m.getMonth() + 1}`) !== undefined;
            if (inWindow(d) && !paidThisMonth) events.push({ date: iso(d), amount: -(item.amount), label: item.label });
          }
        }
        const label = accts.length > 0 ? `${accts.map((a) => a.label).join(" + ")}, today ${ph(fmt(start))}` : `Cash on hand today ${ph(fmt(start))}`;
        return <CashForecast60 start={start} events={events} dailySpend={dailySpend} cushion={emergencyFundTarget} accountLabel={label} isPrivate={isPrivate} />;
      })()}

      <CfSectionTitle title="Insights" hint="Patterns across your plan and recent months." />
      {/* Atlas Insight Strip */}
      {(effectiveIncome > 0 || monthlyExpenses > 0) && (
        <div className="cfo-zone" style={{
          background: "var(--card-bg)", border: "1px solid var(--card-border)",
          borderRadius: "var(--radius-lg)", padding: "11px 15px", marginBottom: "10px",
          animationDelay: "60ms", display: "flex", gap: "11px", alignItems: "flex-start",
        }}>
          <div style={{ flexShrink: 0, width: "24px", height: "24px", borderRadius: "50%", background: "rgba(63,174,74,0.12)", border: "1px solid rgba(63,174,74,0.25)", display: "flex", alignItems: "center", justifyContent: "center", marginTop: "1px" }}>
            <svg width="10" height="10" viewBox="0 0 20 20" fill="none">
              <path d="M10 2a7 7 0 014.83 12.01L14 17H6l-.83-2.99A7 7 0 0110 2z" fill="rgba(14,165,160,0.2)" stroke="oklch(0.65 0.18 195)" strokeWidth="1.5"/>
              <path d="M8 17h4" stroke="oklch(0.65 0.18 195)" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
          </div>
          <div>
            <div style={{ fontFamily: "var(--font-display)", fontSize: "10px", fontWeight: 700, color: "oklch(0.65 0.18 195)", letterSpacing: "0.09em", textTransform: "uppercase", marginBottom: "3px" }}>Atlas</div>
            <p style={{ fontSize: "12px", color: "var(--text-secondary)", fontFamily: "var(--font-body)", lineHeight: 1.6, margin: 0 }}>{cashFlowFinnInsight}</p>
          </div>
        </div>
      )}

      {/* One card, four views: trend, recurring bills, the plan, and the calendar. */}
      <div role="tablist" aria-label="Insights" style={{ display: "flex", gap: "2px", padding: "2px", marginBottom: "8px", width: "fit-content", maxWidth: "100%", overflowX: "auto", background: "var(--surface-005)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-md)" }}>
        {([["trend", "Spending trend"], ["recurring", "Bills & subscriptions"], ["plan", "Plan at a glance"], ["calendar", "Bill calendar"]] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={insightTab === id} onClick={() => setInsightTab(id)}
            style={{ minHeight: "34px", padding: "0 12px", borderRadius: "var(--radius-sm)", border: "none", cursor: "pointer", flexShrink: 0, whiteSpace: "nowrap",
              fontSize: "var(--text-xs)", fontWeight: 600, fontFamily: "var(--font-body)", transition: "background 0.15s, color 0.15s",
              background: insightTab === id ? "rgba(14,165,160,0.18)" : "transparent", color: insightTab === id ? "var(--brand-blue)" : "var(--text-muted)" }}>
            {label}
          </button>
        ))}
      </div>
      {insightTab === "trend" && (
        <MonthlySpendChart
          expenseActuals={expenseActuals}
          cashFlowItems={cashFlowItems}
          budgetHistory={budgetHistory}
          isPrivate={isPrivate}
        />
      )}
      {insightTab === "recurring" && (
        <RecurringChargesCard charges={recurringCharges} isPrivate={isPrivate}
          bucketLabel={(id) => (id ? expenseItems.find(i => i.id === id)?.label ?? null : null)} />
      )}
      {insightTab === "plan" && (
        <div className="cfo-zone" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", padding: "16px 18px", marginBottom: "10px" }}>
          <p style={{ margin: "0 0 10px", fontSize: "var(--text-xs)", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>Your monthly plan (not this month&apos;s actuals): where income is set to go, and the 50/30/20 balance.</p>
      {/* Sankey — where the money flows (income → categories + savings) */}
      {effectiveIncome > 0 && catData.length > 0 && (
        <CashFlowSankey
          income={effectiveIncome}
          leaves={[
            ...catData.filter((c) => c.budgeted > 0).map((c) => ({ label: c.label, amount: c.budgeted, bucket: bucketForCategory(c.label), color: CF_CAT_COLORS[c.label] ?? "oklch(0.55 0.05 258)" })),
            ...(monthlySavings > 0 ? [{ label: "Savings", amount: monthlySavings, bucket: "savings" as const, color: "oklch(0.72 0.18 150)" }] : []),
          ]}
          isPrivate={isPrivate}
          highlightedCat={highlightedCat}
          onToggleCat={(label) => setHighlightedCat((cur) => (cur === label ? null : label))}
        />
      )}

      {/* 50/30/20 balance */}
      <FiftyThirtyTwenty
        needsMonthly={needsMonthly}
        wantsMonthly={wantsMonthly}
        incomeMonthly={effectiveIncome}
        isPrivate={isPrivate}
      />
        </div>
      )}
      {insightTab === "calendar" && (
        <div className="cfo-zone" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", padding: "16px 20px", marginBottom: "10px" }}>
            <BillCalendar cashFlowItems={cashFlowItems} year={selYear} month={selMonth} />
        </div>
      )}

      <CfSectionTitle title="Edit my plan" hint="Your expected income and budget. These repeat every month. Changing them never changes what you actually earned or spent." />
      <BudgetSuggestions suggestions={budgetSuggestions} isPrivate={isPrivate} />
      <MerchantRulesCard buckets={cashFlowItems.map((i) => ({ id: i.id, label: i.label, type: i.type }))} />
      <div className="cfo-zone" style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", padding: "18px 20px", marginBottom: "10px" }}>
          <div style={{ fontSize: "10px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", margin: "4px 0 6px" }}>
            Income sources
          </div>
          {incomeItems.map(item => {
            // Recorded pay per completed month — the basis for a fair plan when pay varies
            // (shifts, overtime). The lowest recent month is the safe plan: budgeting on the
            // floor means a slow month never breaks the budget, and anything above is extra.
            const history = recordedIncomeByMonth(transactions, item.id, now);
            const avg3 = history.length >= 3 ? history.slice(0, 3).reduce((a, b) => a + b, 0) / 3 : null;
            const floor = history.length >= 3 ? Math.min(...history.slice(0, 6)) : null;
            const planNow = toMonthly(item.amount, item.frequency);
            const btn: React.CSSProperties = { padding: "3px 8px", borderRadius: "var(--radius-sm)", fontSize: "10px", fontWeight: 600, background: "var(--green-bg)", color: "var(--green)", border: "1px solid var(--green-border)", cursor: "pointer", minHeight: "28px" };
            return (
              <div key={item.id} style={{ marginBottom: "4px" }}>
                <LineItemRow item={item} type="cashflow" onDelete={deleteCashFlowItem} isPrivate={isPrivate} />
                {/* Only when pay actually varies or the plan is off: a steady salary that
                    matches the plan doesn't need "plan on lowest". */}
                {avg3 !== null && floor !== null && planNow > 0 && !planChangedRecently(item.id) &&
                  ((avg3 - floor) / avg3 > 0.08 || Math.abs(avg3 - planNow) / planNow > 0.08) && (
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", fontSize: "10.5px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", padding: "2px 0 4px" }}>
                    <span>
                      {"Last 3 months averaged "}
                      <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-secondary)" }}>{ph(fmt(avg3))}</span>
                      {` · lowest of last ${Math.min(6, history.length)}: `}
                      <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-secondary)" }}>{ph(fmt(floor))}</span>
                    </span>
                    <button type="button" onClick={() => handleIncomeExpected(item, floor)} disabled={syncingId === item.id} style={btn}
                      title="Plan on your lowest recent month. Anything above it shows up as extra.">
                      {syncingId === item.id ? "Updating…" : "Plan on lowest (safer)"}
                    </button>
                    <button type="button" onClick={() => handleIncomeExpected(item, avg3)} disabled={syncingId === item.id}
                      style={{ ...btn, background: "transparent", color: "var(--text-secondary)", border: "1px solid var(--border-subtle)" }}>
                      Use average
                    </button>
                    {syncMsg[item.id] && <span style={{ color: syncMsg[item.id].startsWith("Updated") ? "var(--green)" : "var(--red)" }}>{syncMsg[item.id]}</span>}
                  </div>
                )}
              </div>
            );
          })}
          <div style={{ marginTop: "8px" }}>
            <AddItemRow type="cashflow" placeholder="e.g. Salary" onAdd={fd => { fd.set("type", "income"); return addCashFlowItem(fd); }} />
          </div>
        <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "18px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
            <span style={sectionHeadStyle}>Spending budget</span>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: "12px", color: "oklch(0.65 0.18 25)", fontWeight: 600 }}>{ph(fmt(monthlyExpenses))}/mo</span>
          </div>

          {expenseItems.length === 0 ? (
            <p style={{ fontSize: "12px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)", margin: "0 0 10px" }}>
              No expenses yet. Add one below — Atlas auto-groups by category.
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "4px", marginBottom: "10px" }}>
              {EXPENSE_CATEGORIES.map(cat => {
                const items = expenseItems.filter(i => categoryOf(i) === cat.label);
                if (items.length === 0) return null;
                const catTotal = items.reduce((s, i) => s + toMonthly(i.amount, i.frequency), 0);
                const isExpanded = expandedCats.has(cat.label);
                const catColor = CF_CAT_COLORS[cat.label] ?? "oklch(0.55 0.05 258)";
                const isHl = highlightedCat === cat.label;

                return (
                  <div key={cat.label} style={{
                    border: `1px solid ${isHl ? catColor + "44" : "var(--border-subtle)"}`,
                    borderRadius: "var(--radius-md)", overflow: "hidden", transition: "border-color 0.15s",
                  }}>
                    <button type="button"
                      onClick={() => setExpandedCats(prev => {
                        const next = new Set(prev);
                        next.has(cat.label) ? next.delete(cat.label) : next.add(cat.label);
                        return next;
                      })}
                      style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 13px", background: isHl ? "rgba(255,255,255,0.022)" : "var(--bg-surface)", border: "none", cursor: "pointer", textAlign: "left", gap: "8px" }}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0, flex: 1 }}>
                        <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: catColor, flexShrink: 0, boxShadow: isHl ? `0 0 6px ${catColor}` : "none", transition: "box-shadow 0.2s" }} />
                        <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", fontFamily: "var(--font-body)" }}>{cat.label}</span>
                        <span style={{ fontSize: "10px", color: "var(--text-tertiary)" }}>({items.length})</span>
                      </span>
                      <span style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
                        <span style={{ fontFamily: "var(--font-mono)", fontSize: "11px", color: "oklch(0.65 0.18 25)" }}>{ph(fmt(catTotal))}/mo</span>
                        <svg width="9" height="9" viewBox="0 0 10 10" fill="none" style={{ transform: isExpanded ? "rotate(180deg)" : "none", transition: "transform 0.2s", color: "var(--text-tertiary)", flexShrink: 0 }}>
                          <path d="M2 3.5l3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </span>
                    </button>

                    {isExpanded && (
                      <div style={{ background: "var(--card-bg)", padding: "0 13px 12px" }}>
                        {items.map(item => {
                          const actual = getActual(item.id);
                          const fcast = forecastedMonthly(item);
                          const variance = actual ? actual.actual_amount - fcast : null;
                          const history = getHistory(item.id);

                          const rowLabel: React.CSSProperties = {
                            fontSize: "10px", fontWeight: 700, textTransform: "uppercase",
                            letterSpacing: "0.09em", width: "44px", flexShrink: 0,
                            fontFamily: "var(--font-body)", paddingTop: "11px",
                          };

                          return (
                            <div key={item.id} style={{ borderBottom: "1px solid var(--border-subtle)", paddingBottom: "10px", marginBottom: "10px" }}>
                              {/* Budget row */}
                              <div style={{ display: "flex", alignItems: "flex-start", gap: "4px" }}>
                                <span style={{ ...rowLabel, color: "oklch(0.5 0.16 195)" }}>Budget</span>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <LineItemRow item={item} type="cashflow" onDelete={deleteCashFlowItem} isPrivate={isPrivate} editTitle="Edit budget amount"
                                    paidStatus={paidStatusFor(item)} onMarkPaid={handleMarkPaid} onClearPaid={handleClearPaid} />
                                  {/* Category override — corrects the auto-classification */}
                                  <div style={{ display: "flex", alignItems: "center", gap: "5px", marginTop: "4px" }}>
                                    <select
                                      value={item.category ?? "__auto__"}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        startTransition(async () => { await setCashFlowItemCategory(item.id, v); router.refresh(); });
                                      }}
                                      title={item.category ? "Category set manually" : `Auto-detected: ${categoryOf(item)}`}
                                      style={{
                                        fontSize: "10px", padding: "2px 6px", borderRadius: "5px",
                                        background: "var(--bg-elevated)", border: "1px solid var(--border-subtle)",
                                        color: "var(--text-tertiary)", fontFamily: "var(--font-body)", cursor: "pointer", maxWidth: "160px",
                                      }}
                                    >
                                      <option value="__auto__">Auto: {getCategoryForExpense(item.label)}</option>
                                      {EXPENSE_CATEGORIES.map((c) => (
                                        <option key={c.label} value={c.label}>{c.emoji} {c.label}</option>
                                      ))}
                                    </select>
                                    {item.category && (
                                      <span style={{ fontSize: "10px", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>manual</span>
                                    )}
                                  </div>
                                  <BillScheduleEditor item={item} isPrivate={isPrivate} />
                                </div>
                              </div>
                              {/* This month, for context only. Actual spending is recorded in Money out
                                  (transactions), never typed into the plan. */}
                              {(() => {
                                const avg3 = history.length >= 3 ? history.slice(0, 3).reduce((sum, h) => sum + h.actual_amount, 0) / 3 : null;
                                return (
                                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginTop: "4px", paddingLeft: "48px", fontSize: "10.5px", color: "var(--text-tertiary)", fontFamily: "var(--font-body)" }}>
                                    <span>
                                      {MONTH_NAMES[selMonth - 1]}:{" "}
                                      {actual
                                        ? <span style={{ fontFamily: "var(--font-mono)", color: variance !== null && variance > 0 ? "var(--red)" : "var(--text-secondary)" }}>{ph(fmt(actual.actual_amount))} spent</span>
                                        : "nothing recorded yet"}
                                    </span>
                                    {avg3 !== null && Math.abs(avg3 - fcast) >= 1 && (<>
                                      <span>· last 3 months averaged <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-secondary)" }}>{ph(fmt(avg3))}</span></span>
                                      <button type="button" onClick={() => handleSync(item.id)} disabled={syncingId === item.id}
                                        style={{ padding: "3px 8px", borderRadius: "var(--radius-sm)", fontSize: "10px", fontWeight: 600, background: "var(--green-bg)", color: "var(--green)", border: "1px solid var(--green-border)", cursor: "pointer", minHeight: "28px" }}>
                                        {syncingId === item.id ? "Updating…" : "Use as budget"}
                                      </button>
                                    </>)}
                                    {syncMsg[item.id] && <span style={{ color: syncMsg[item.id].startsWith("Updated") ? "var(--green)" : "var(--red)" }}>{syncMsg[item.id]}</span>}
                                  </div>
                                );
                              })()}
                            </div>
                          );
                        })}
                        <div style={{ marginTop: "6px" }}>
                          <AddItemRow type="cashflow" placeholder={`Add ${cat.label.toLowerCase()} expense`} onAdd={fd => { fd.set("type", "expense"); fd.set("category", cat.label); return addCashFlowItem(fd); }} />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <AddItemRow type="cashflow" placeholder="Add expense (auto-categorized by label)" onAdd={fd => { fd.set("type", "expense"); return addCashFlowItem(fd); }} />
        </div>
      </div>

      {/* Build/Refresh Budget — between Zone 2 and Zone 3 */}
      <div className="cfo-zone" style={{ animationDelay: "155ms", display: "flex", flexDirection: "column", gap: "8px" }}>
        <AiImportPanel existingItems={expenseItems} onAdd={applyBudgetRows} />
      </div>

    </div>
  );
}

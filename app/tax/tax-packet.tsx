"use client";

import { useEffect, useState } from "react";
import type { RealizedLot, RefundSetup, RetirementContribution, TaxProfile, WashSaleWarning } from "./page";
import { forecastRefund } from "@/lib/tax/refund-forecast";
import { Button } from "@/app/components/ui-primitives";
import type { FilingStatus } from "@/lib/tax/estimator";

// The year on one printable page, for doing taxes or handing to a preparer: pay and
// withholding, the refund estimate, interest, dividends, every sale with its term, wash
// sales, retirement contributions, and which forms to wait for. "Save as PDF" is the
// browser's print dialog, so nothing leaves the device.

const usd = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const FILING: Record<string, string> = { single: "Single", married_filing_jointly: "Married filing jointly", married_filing_separately: "Married filing separately", head_of_household: "Head of household" };

const th: React.CSSProperties = { textAlign: "left", padding: "5px 6px", borderBottom: "1px solid var(--border)", fontSize: "var(--text-2xs)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-tertiary)" };
const td: React.CSSProperties = { padding: "5px 6px", borderBottom: "1px solid var(--border-subtle)", fontSize: "var(--text-xs)", color: "var(--text-primary)" };
const num: React.CSSProperties = { ...td, fontFamily: "var(--font-mono)", textAlign: "right", whiteSpace: "nowrap" };
const h2: React.CSSProperties = { fontFamily: "var(--font-display)", fontSize: "var(--text-base)", fontWeight: 700, color: "var(--text-primary)", margin: "22px 0 8px", breakAfter: "avoid" };

const sumOf = (xs: RealizedLot[], k: "proceeds" | "costBasis" | "gainLoss") => xs.reduce((s, l) => s + l[k], 0);

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
  <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", padding: "5px 0", borderBottom: "1px solid var(--border-subtle)", fontSize: "var(--text-sm)" }}>
    <span style={{ color: "var(--text-secondary)" }}>{k}</span>
    <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-primary)", fontWeight: strong ? 700 : 500 }}>{v}</span>
  </div>
);
}

function LotTable({ title, rows }: { title: string; rows: RealizedLot[] }) {
  if (rows.length === 0) return null;
  return (
  <div style={{ marginTop: "10px", overflowX: "auto" }}>
    <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--text-secondary)", marginBottom: "4px" }}>{title}</div>
    <table style={{ width: "100%", borderCollapse: "collapse", minWidth: "520px" }}>
      <thead><tr><th style={th}>Security</th><th style={th}>Account</th><th style={th}>Acquired</th><th style={th}>Sold</th><th style={{ ...th, textAlign: "right" }}>Proceeds</th><th style={{ ...th, textAlign: "right" }}>Cost basis</th><th style={{ ...th, textAlign: "right" }}>Gain / loss</th></tr></thead>
      <tbody>
        {rows.map((l) => (
          <tr key={l.id} style={{ breakInside: "avoid" }}>
            <td style={td}>{`${l.quantity.toLocaleString("en-US", { maximumFractionDigits: 4 })} ${l.ticker}`}</td>
            <td style={td}>{l.portfolioName}</td>
            <td style={td}>{l.acquiredAt ? day(l.acquiredAt) : "Various"}</td>
            <td style={td}>{day(l.soldAt)}</td>
            <td style={num}>{usd(l.proceeds)}</td>
            <td style={num}>{usd(l.costBasis)}</td>
            <td style={{ ...num, color: l.gainLoss < 0 ? "var(--red)" : "var(--green)" }}>{usd(l.gainLoss)}</td>
          </tr>
        ))}
        <tr><td style={{ ...td, fontWeight: 700 }} colSpan={4}>Total</td><td style={num}>{usd(sumOf(rows, "proceeds"))}</td><td style={num}>{usd(sumOf(rows, "costBasis"))}</td><td style={{ ...num, fontWeight: 700 }}>{usd(sumOf(rows, "gainLoss"))}</td></tr>
      </tbody>
    </table>
  </div>
);
}

export default function TaxPacket({ year, profile, refund, lots, dividends, washSales, contributions, onClose }: {
  year: number;
  profile: TaxProfile | null;
  refund: RefundSetup | null;
  lots: RealizedLot[];          // with the user's basis/term fixes applied
  dividends: number;
  washSales: WashSaleWarning[];
  contributions: RetirementContribution[];
  onClose: () => void;
}) {
  const [printedOn] = useState(() => new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [onClose]);

  const filing = (profile?.filingStatus as FilingStatus) ?? "single";
  const short = lots.filter((l) => l.termType === "short");
  const long = lots.filter((l) => l.termType === "long");
  const unknown = lots.filter((l) => l.termType === "unknown");
  const sum = (xs: RealizedLot[], k: "proceeds" | "costBasis" | "gainLoss") => xs.reduce((s, l) => s + l[k], 0);
  const stNet = sum(short, "gainLoss") + sum(unknown, "gainLoss");
  const ltNet = sum(long, "gainLoss");

  const stub = refund?.saved && Number(refund.saved.payDate.slice(0, 4)) === year ? refund.saved : null;
  const interest = stub?.interest ?? refund?.interestEstimate ?? null;
  const forecast = stub && refund
    ? forecastRefund({ filing, stub, salaryAnnual: refund.salaryAnnual, k401Pct: refund.k401Pct, bonus: refund.bonus, investments: { shortTerm: stNet, longTerm: ltNet, dividends } })
    : null;

  const brokers = Array.from(new Set(lots.map((l) => l.portfolioName)));
  const iras = contributions.filter((c) => c.contributed > 0 && /ira/i.test(c.accountType));
  const forms: { form: string; from: string; when: string }[] = [];
  if ((profile?.incomeType ?? "w2") !== "self_employed") forms.push({ form: "W-2", from: "Your employer", when: "by Jan 31" });
  if ((interest ?? 0) >= 10) forms.push({ form: "1099-INT", from: "Each bank that paid you $10+ in interest", when: "by Jan 31" });
  if (lots.length > 0 || dividends > 0) forms.push({ form: "1099-B / 1099-DIV (composite)", from: brokers.length > 0 ? brokers.join(", ") : "Your brokerage", when: "mid-Feb" });
  if (profile?.isHomeowner && (profile.ownerMortgageBalance ?? 0) > 0) forms.push({ form: "1098", from: "Your mortgage lender (interest paid)", when: "by Jan 31" });
  if (iras.length > 0) forms.push({ form: "5498", from: iras.map((c) => c.portfolioName).join(", "), when: "by May 31 (not needed to file)" });
  if ((profile?.incomeType ?? "w2") !== "w2") forms.push({ form: "1099-NEC / 1099-K", from: "Clients or payment apps", when: "by Jan 31" });


  return (
    <div role="dialog" aria-modal="true" aria-label={`${year} tax packet`} className="bt-tax-packet-overlay"
      style={{ position: "fixed", inset: 0, zIndex: 200, background: "var(--bg-base)", overflowY: "auto" }}>
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          .bt-tax-packet, .bt-tax-packet * { visibility: visible !important; }
          .bt-tax-packet-overlay { position: absolute !important; inset: auto !important; left: 0; top: 0; overflow: visible !important; background: none !important; }
          .bt-tax-packet { box-shadow: none !important; border: none !important; margin: 0 !important; max-width: none !important; padding: 0 !important; }
          .bt-tax-packet-bar { display: none !important; }
          @page { margin: 14mm; }
        }
      `}</style>
      <div className="bt-tax-packet-bar" style={{ position: "sticky", top: 0, zIndex: 1, display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", padding: "10px 16px", background: "var(--bg-surface)", borderBottom: "1px solid var(--border-subtle)" }}>
        <Button onClick={onClose}>Close</Button>
        <Button variant="primary" onClick={() => window.print()}>Save as PDF / Print</Button>
      </div>

      <div className="bt-tax-packet" style={{ maxWidth: "820px", margin: "16px auto 60px", padding: "28px 28px 36px", background: "var(--bg-surface)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", fontFamily: "var(--font-body)", color: "var(--text-primary)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "12px", flexWrap: "wrap", borderBottom: "2px solid var(--text-primary)", paddingBottom: "10px" }}>
          <div>
            <div style={{ fontFamily: "var(--font-display)", fontSize: "var(--text-lg)", fontWeight: 800 }}>{`${year} Tax Packet`}</div>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)" }}>
              {`${FILING[filing] ?? filing}${profile?.stateCode ? ` · ${profile.stateCode}` : ""} · prepared ${printedOn}`}
            </div>
          </div>
          <div style={{ fontSize: "var(--text-2xs)", color: "var(--text-tertiary)", maxWidth: "300px", textAlign: "right" }}>
            Estimates from BuyTune. Use your official forms when you file.
          </div>
        </div>

        <h2 style={h2}>Forms to collect</h2>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={th}>Form</th><th style={th}>From</th><th style={th}>Arrives</th><th style={{ ...th, width: "40px" }}>Got it</th></tr></thead>
          <tbody>
            {forms.map((f) => (
              <tr key={f.form}><td style={{ ...td, fontWeight: 700 }}>{f.form}</td><td style={td}>{f.from}</td><td style={td}>{f.when}</td><td style={td}><span style={{ display: "inline-block", width: "14px", height: "14px", border: "1.5px solid var(--text-tertiary)", borderRadius: "3px" }} /></td></tr>
            ))}
          </tbody>
        </table>

        <h2 style={h2}>Pay and withholding</h2>
        {stub ? (
          <>
            <Row k={`Gross pay (stub dated ${day(stub.payDate)})`} v={usd(stub.ytdGross)} />
            <Row k="Pre-tax deductions (401(k), health, HSA)" v={usd(stub.ytdPreTax)} />
            <Row k="Federal income tax withheld" v={usd(stub.ytdFedWithheld)} />
            {forecast && (
              <>
                <Row k="Expected W-2 box 1 wages (full year)" v={usd(forecast.wages)} />
                <Row k="Expected federal withholding (full year)" v={usd(forecast.withheldSoFar + forecast.withheldAhead)} />
                <Row k="Estimated federal tax" v={usd(forecast.liability)} />
                <Row k={forecast.refund >= 0 ? "Estimated refund" : "Estimated amount owed"} v={usd(Math.abs(forecast.refund))} strong />
              </>
            )}
          </>
        ) : (
          <p style={{ fontSize: "var(--text-sm)", color: "var(--text-tertiary)", margin: 0 }}>Add your latest paystub in the Refund forecast to fill this in.</p>
        )}

        <h2 style={h2}>Investment income</h2>
        <Row k="Bank interest (1099-INT)" v={interest != null ? usd(interest) : "not entered"} />
        <Row k="Dividends (1099-DIV)" v={usd(dividends)} />
        <Row k="Short-term gains / losses" v={usd(stNet)} />
        <Row k="Long-term gains / losses" v={usd(ltNet)} />
        <Row k="Net capital gain / loss" v={usd(stNet + ltNet)} strong />
        {stNet + ltNet < -3000 && (
          <p style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", margin: "6px 0 0" }}>{`Only $3,000 of the loss counts this year; ${usd(Math.abs(stNet + ltNet) - 3000)} carries over to next year.`}</p>
        )}

        {lots.length > 0 && (
          <>
            <h2 style={h2}>Sales (Form 8949 detail)</h2>
            <LotTable title="Short-term (held one year or less)" rows={short} />
            <LotTable title="Long-term (held more than one year)" rows={long} />
            <LotTable title="Holding period unknown (counted as short-term above)" rows={unknown} />
          </>
        )}

        {washSales.length > 0 && (
          <>
            <h2 style={h2}>Possible wash sales</h2>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={th}>Security</th><th style={th}>Sold</th><th style={th}>Bought again</th><th style={{ ...th, textAlign: "right" }}>Loss affected</th></tr></thead>
              <tbody>
                {washSales.map((w, i) => (
                  <tr key={i}><td style={td}>{`${w.ticker} (${w.portfolioName})`}</td><td style={td}>{day(w.sellDate)}</td><td style={td}>{`${day(w.rebuyDate)} · ${w.daysBetween} days`}</td><td style={num}>{w.disallowedLoss != null ? usd(w.disallowedLoss) : "none"}</td></tr>
                ))}
              </tbody>
            </table>
            <p style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", margin: "6px 0 0" }}>Your broker&apos;s 1099-B marks the ones it treats as wash sales; use its numbers.</p>
          </>
        )}

        {contributions.length > 0 && (
          <>
            <h2 style={h2}>Retirement contributions</h2>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={th}>Account</th><th style={th}>Type</th><th style={{ ...th, textAlign: "right" }}>Contributed</th><th style={{ ...th, textAlign: "right" }}>Limit</th></tr></thead>
              <tbody>
                {contributions.map((c) => (
                  <tr key={c.portfolioId}><td style={td}>{c.portfolioName}</td><td style={td}>{`${c.accountLabel}${c.deductible ? " (pre-tax)" : ""}`}</td><td style={num}>{usd(c.contributed)}</td><td style={num}>{c.annualLimit != null ? usd(c.annualLimit) : ""}</td></tr>
                ))}
              </tbody>
            </table>
            {refund && refund.k401Pct > 0 && (
              <p style={{ fontSize: "var(--text-xs)", color: "var(--text-tertiary)", margin: "6px 0 0" }}>{`Workplace 401(k) deferrals (${refund.k401Pct}% of pay) are already taken out of W-2 wages, so they aren't entered again.`}</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

import { NextRequest, NextResponse } from "next/server";
import { getCompanyFundamentals } from "@/lib/fundamentals/sec";
import { computeMetrics } from "@/lib/fundamentals/metrics";

// Compact fundamentals for the holdings panel (portfolios/[id]/fundamentals-panel.tsx), built on
// the shared SEC normalizer (lib/fundamentals) so TTM sums real quarters, not a mix of
// 3-month and year-to-date 10-Q figures.

type FundamentalsResponse = {
  ticker: string;
  companyName: string | null;
  ttmRevenue: number | null;
  ttmNetIncome: number | null;
  ttmEpsDiluted: number | null;
  totalAssets: number | null;
  stockholdersEquity: number | null;
  revenueGrowthYoy: number | null;   // percent
  error?: string;
};

export async function GET(_req: NextRequest, { params }: { params: Promise<{ ticker: string }> }) {
  const { ticker } = await params;
  const sym = ticker.toUpperCase().replace(/[^A-Z0-9.\-]/g, "").slice(0, 12);
  const empty: FundamentalsResponse = {
    ticker: sym, companyName: null, ttmRevenue: null, ttmNetIncome: null, ttmEpsDiluted: null,
    totalAssets: null, stockholdersEquity: null, revenueGrowthYoy: null,
  };
  if (!sym) return NextResponse.json({ ...empty, error: "Invalid ticker" }, { status: 400 });
  try {
    const f = await getCompanyFundamentals(sym);
    if (!f) return NextResponse.json({ ...empty, error: "Ticker not found in SEC EDGAR" }, { status: 404 });
    const m = computeMetrics(f, null);
    const bs = [...f.quarterly, ...f.annual].filter((p) => p.totalAssets != null).sort((a, b) => a.end.localeCompare(b.end)).at(-1);
    const result: FundamentalsResponse = {
      ticker: sym,
      companyName: f.name,
      ttmRevenue: m.ttm.revenue,
      ttmNetIncome: m.ttm.netIncome,
      ttmEpsDiluted: m.ttm.eps,
      totalAssets: bs?.totalAssets ?? null,
      stockholdersEquity: bs?.equity ?? null,
      revenueGrowthYoy: m.revenueGrowthYoy != null ? m.revenueGrowthYoy * 100 : null,
    };
    return NextResponse.json(result, { headers: { "Cache-Control": "public, max-age=21600, stale-while-revalidate=3600" } });
  } catch (err) {
    console.error("[fundamentals] error:", err);
    return NextResponse.json({ ...empty, error: "Failed to fetch fundamentals" }, { status: 500 });
  }
}

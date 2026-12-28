import { NextRequest, NextResponse } from "next/server";
import { getCompanyFundamentals } from "@/lib/fundamentals/sec";

// Normalized annual + quarterly financial statements for one US-listed company, from its SEC
// filings (cached a day). Ratios are computed client-side with the live price
// (lib/fundamentals/metrics.ts).
export async function GET(_req: NextRequest, { params }: { params: Promise<{ ticker: string }> }) {
  const { ticker } = await params;
  const sym = ticker.toUpperCase().replace(/[^A-Z0-9.\-]/g, "").slice(0, 12);
  if (!sym) return NextResponse.json({ error: "Invalid ticker" }, { status: 400 });
  try {
    const data = await getCompanyFundamentals(sym);
    if (!data || (data.annual.length === 0 && data.quarterly.length === 0)) {
      return NextResponse.json({ error: "No SEC financial statements for this ticker. ETFs, funds and many non-US companies don't file them." }, { status: 404 });
    }
    return NextResponse.json(data, { headers: { "Cache-Control": "private, max-age=3600" } });
  } catch (e) {
    console.error("[fundamentals]", sym, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Couldn't load the filings right now." }, { status: 502 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getCompanyFundamentals } from "@/lib/fundamentals/sec";
import { computeMetrics } from "@/lib/fundamentals/metrics";
import { evaluateRules, parseRuleSet, type RuleEvaluation } from "@/lib/fundamentals/rules";

// Check a list of stocks against a strategy's fundamental rules. Body:
// { rules: FundamentalRuleSet, stocks: [{ ticker, price }] }. Filings are cached per company
// (lib/fundamentals/sec.ts), and fetched a few at a time to stay well inside SEC's rate limit.

export const maxDuration = 60;

export type StockCheck = { ticker: string; name: string | null; evaluation: RuleEvaluation | null; error?: string };

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  let body: { rules?: unknown; stocks?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Bad request." }, { status: 400 }); }
  const rules = parseRuleSet(body.rules);
  if (!rules) return NextResponse.json({ error: "No rules to check." }, { status: 400 });
  const stocks = (Array.isArray(body.stocks) ? body.stocks : [])
    .map((s) => s as { ticker?: unknown; price?: unknown })
    .filter((s) => typeof s.ticker === "string" && /^[A-Za-z0-9.\-]{1,12}$/.test(s.ticker))
    .slice(0, 40)
    .map((s) => ({ ticker: String(s.ticker).toUpperCase(), price: typeof s.price === "number" && s.price > 0 ? s.price : null }));

  const out: StockCheck[] = [];
  for (let i = 0; i < stocks.length; i += 3) {
    const batch = await Promise.all(stocks.slice(i, i + 3).map(async (s): Promise<StockCheck> => {
      try {
        const f = await getCompanyFundamentals(s.ticker);
        if (!f || (f.annual.length === 0 && f.quarterly.length === 0)) return { ticker: s.ticker, name: null, evaluation: null, error: "No SEC filings (ETF, fund or non-US company)" };
        return { ticker: s.ticker, name: f.name, evaluation: evaluateRules(computeMetrics(f, s.price), rules) };
      } catch {
        return { ticker: s.ticker, name: null, evaluation: null, error: "Couldn't read the filings" };
      }
    }));
    out.push(...batch);
  }
  return NextResponse.json({ results: out });
}

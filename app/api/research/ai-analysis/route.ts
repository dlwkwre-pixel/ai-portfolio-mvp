import { NextRequest, NextResponse } from "next/server";
import { getCompanyFundamentals } from "@/lib/fundamentals/sec";
import { computeMetrics } from "@/lib/fundamentals/metrics";
import { fundamentalsBrief } from "@/lib/fundamentals/prompt-brief";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit, getIp } from "@/lib/rate-limit";
import { getFinnhubInsiderTransactions } from "@/lib/market-data/finnhub";
import { callGemini, extractJsonObject } from "@/lib/ai/gemini";
import { gatherNewsResearch, type ResearchSource } from "@/lib/research/news-research";
import type { KronosForecastPoint } from "@/lib/market-data/kronos";

export const maxDuration = 60;

const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const KRONOS_MAX_AGE_MS = 36 * 60 * 60 * 1000; // a forecast older than ~1.5 days is stale

// Kronos's short-term price-path forecast, summarized for the prompt. Only the shared cache
// is read (filled when someone opens a ticker's forecast card): calling the model here would
// add its Render cold start to every analysis.
type ModelForecast = { days: number; endClose: number; pct: number; low: number | null; high: number | null; generatedAt: string };

function summarizeKronos(points: KronosForecastPoint[], price: number, generatedAt: string): ModelForecast | null {
  const last = points[points.length - 1];
  if (!last || !(price > 0) || !(last.close > 0)) return null;
  return {
    days: points.length,
    endClose: last.close,
    pct: ((last.close - price) / price) * 100,
    low: typeof last.close_low === "number" ? last.close_low : null,
    high: typeof last.close_high === "number" ? last.close_high : null,
    generatedAt,
  };
}

const SYSTEM_PROMPT = `You are a concise institutional equity analyst with deep fundamental and technical expertise. Respond ONLY with valid JSON — no markdown, no code fences, no explanation outside the JSON.`;

function buildPrompt(
  ticker: string,
  company: string,
  price: number,
  changePct: number,
  insiderSummary?: string,
  newsContext?: string,
  forecast?: ModelForecast | null,
  financials?: string,
): string {
  const insiderLine = insiderSummary
    ? `\nInsider activity (last 90 days, open-market only): ${insiderSummary}`
    : "";
  const newsBlock = newsContext
    ? `\n\n${newsContext}\n\nGround your analysis in the recent news above: cite specific facts from it (numbers, guidance, deals, dates) in the bull/bear cases, catalysts and risks. Where the news is silent, fall back on what you know about the company and say less rather than guess.`
    : `\n\nNo recent news was available. Use what you know about this company's fundamentals, competitive position and macro context, and keep claims general rather than inventing recent events.`;
  const forecastBlock = forecast
    ? `\n\nShort-term model forecast (Kronos, a time-series model trained only on price/volume patterns, so it knows nothing about fundamentals or news): over the next ${forecast.days} trading days its typical path ends near $${forecast.endClose.toFixed(2)} (${forecast.pct >= 0 ? "+" : ""}${forecast.pct.toFixed(1)}% from now)${forecast.low !== null && forecast.high !== null ? `, with separate runs ending between $${forecast.low.toFixed(2)} and $${forecast.high.toFixed(2)}` : ""}. Treat this as a weak technical input. Mention it in key_catalysts or key_risks only if it clearly agrees or conflicts with the news and fundamentals, and never let it drive the 12-month verdict or price target.`
    : "";
  return `Analyze ${ticker} (${company}).
Current price: $${price.toFixed(2)} (${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}% today)${insiderLine}${financials ? `\n\n${financials}` : ""}${newsBlock}${forecastBlock}

Return this exact JSON shape:
{
  "verdict": "<BUY or HOLD or SELL>",
  "conviction": "<Low or Medium or High>",
  "price_target": "<your 12-month price target as a number, e.g. 215.00, or null if uncertain>",
  "timeframe": "12 months",
  "bull_case": "<2-3 key bullish arguments, 1-2 sentences, cite specific fundamentals or catalysts>",
  "bear_case": "<2-3 key bearish arguments, 1-2 sentences, cite specific risks or headwinds>",
  "key_catalysts": "<near-term events or trends that could move the stock, 1-2 sentences>",
  "key_risks": "<main downside risks, 1-2 sentences, be specific>",
  "takeaway": "<one sentence summary — state your directional view clearly>"
}`;
}

export async function POST(req: NextRequest) {
  const { limited, retryAfter } = checkRateLimit(`ai-analysis:${getIp(req)}`, 5, 5 * 60_000);
  if (limited) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(retryAfter) } }
    );
  }

  try {
    const { ticker, company_name, price, change_pct } = await req.json() as {
      ticker?: string;
      company_name?: string;
      price?: number;
      change_pct?: number;
    };

    if (!ticker) {
      return NextResponse.json({ error: "Ticker required." }, { status: 400 });
    }

    const t = String(ticker).trim().toUpperCase();
    const supabase = await createClient();

    // Check Supabase cache
    const { data: cached } = await supabase
      .from("stock_ai_analyses")
      .select("analysis_text, created_at")
      .eq("ticker", t)
      .gte("created_at", new Date(Date.now() - CACHE_TTL_MS).toISOString())
      .maybeSingle();

    if (cached?.analysis_text) {
      try {
        const parsed = JSON.parse(cached.analysis_text) as Record<string, unknown>;
        return NextResponse.json({ ...parsed, cached_at: cached.created_at });
      } catch {
        // Corrupted cache — fall through to regenerate
      }
    }

    // Insider activity, recent news and any cached Kronos forecast are independent — fetch
    // them together.
    const [insider, news, kronosRow, secFacts] = await Promise.all([
      getFinnhubInsiderTransactions(t).catch(() => null),
      // Recent headlines + full text of a few articles and the latest press release, so the
      // free model works from this week's facts instead of training data alone.
      gatherNewsResearch(t).catch(() => null),
      supabase.from("kronos_forecasts").select("forecast, generated_at").eq("ticker", t).maybeSingle()
        .then((r) => r.data as { forecast: KronosForecastPoint[]; generated_at: string } | null, () => null),
      // the company's real numbers from its SEC filings (cached), so valuation and growth
      // claims rest on facts, plus how it does on the Lynch growth rules
      getCompanyFundamentals(t).catch(() => null),
    ]);
    const financials = secFacts && (secFacts.annual.length > 0 || secFacts.quarterly.length > 0)
      ? (() => { const m = computeMetrics(secFacts, price ?? null); return fundamentalsBrief(m, m.ttm.asOf); })()
      : undefined;

    let insiderSummary: string | undefined;
    try {
      if (insider && insider.transactions.length > 0) {
        const buys = insider.transactions.filter((tx) => tx.transactionCode === "P");
        const sells = insider.transactions.filter((tx) => tx.transactionCode === "S");
        const parts: string[] = [];
        if (buys.length > 0) parts.push(`${buys.length} open-market purchase${buys.length > 1 ? "s" : ""}`);
        if (sells.length > 0) parts.push(`${sells.length} open-market sale${sells.length > 1 ? "s" : ""}`);
        insiderSummary = parts.join(", ") + ` (signal: ${insider.signal})`;
      }
    } catch {
      // Non-fatal
    }

    const newsContext = news?.context ?? "";
    const sources: ResearchSource[] = news?.sources ?? [];

    const modelForecast = kronosRow && Array.isArray(kronosRow.forecast) && Date.now() - Date.parse(kronosRow.generated_at) < KRONOS_MAX_AGE_MS
      ? summarizeKronos(kronosRow.forecast, price ?? 0, kronosRow.generated_at)
      : null;

    // Research uses Groq only (Gemini free keys are maxed). No Grok tokens.
    const prompt = `${SYSTEM_PROMPT}\n\n${buildPrompt(t, company_name ?? t, price ?? 0, change_pct ?? 0, insiderSummary, newsContext, modelForecast, financials)}`;
    const raw = await callGemini(prompt, { temperature: 0.2, maxOutputTokens: 1100, groqOnly: true });
    if (!raw) {
      return NextResponse.json({ error: "AI not configured." }, { status: 503 });
    }

    const parsedAnalysis = extractJsonObject<Record<string, unknown>>(raw);
    const analysis = parsedAnalysis ? { ...parsedAnalysis, sources, model_forecast: modelForecast } : null;
    if (!analysis) {
      console.error("[ai-analysis] unparseable AI response:", raw.slice(0, 200));
      return NextResponse.json({ error: "AI returned an unexpected response. Please try again." }, { status: 502 });
    }

    const now = new Date().toISOString();

    void supabase.from("stock_ai_analyses").upsert(
      { ticker: t, analysis_text: JSON.stringify(analysis), created_at: now },
      { onConflict: "ticker" }
    );

    return NextResponse.json({ ...analysis, cached_at: now });
  } catch (err) {
    console.error("[ai-analysis] error:", err);
    const msg = err instanceof Error ? err.message : "Analysis failed.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

import { redirect } from "next/navigation";
import { Suspense } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getPortfolioValuation } from "@/lib/portfolio/valuation";
import Sidebar from "@/app/components/sidebar";
import MobileNav from "@/app/components/mobile-nav";
import DashboardClient from "./dashboard-client";
import DcaCard from "./dca-card";
import MarketRegimePanel from "@/app/components/market-city/market-city-card";
import RegimeShiftAlert from "@/app/components/regime-shift-alert";
import StreakBadge from "./streak-badge";
import XpLevelChip from "@/app/components/xp-level-chip";
import ChallengesWidget from "./challenges-widget";
import CombinedChart from "./combined-chart";
import DashboardHeaderClient from "./dashboard-header-client";
import MacroStrip from "./macro-strip";
import NotificationCenter from "@/app/components/notification-center";
import PricingSurveyCard from "@/app/components/pricing-survey-card";
import AiOutcomeCard from "./ai-outcome-card";

function formatMoney(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  return `$${Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatAccountType(value: string | null) {
  const map: Record<string, string> = {
    taxable: "Brokerage", brokerage: "Brokerage", retirement: "Retirement",
    speculative: "Margin", margin: "Margin", paper_trade: "Paper Trade",
    roth_ira: "Roth IRA", traditional_ira: "Traditional IRA",
  };
  return map[value ?? ""] ?? (value?.replaceAll("_", " ") ?? "—");
}

function accountDotColor(value: string | null) {
  const t = (value || "").toLowerCase();
  if (["brokerage", "taxable"].includes(t)) return "#0ea5a0";
  if (["roth_ira", "traditional_ira", "retirement"].includes(t)) return "#00d395";
  if (["margin", "speculative"].includes(t)) return "#f59e0b";
  if (["paper_trade", "paper trade"].includes(t)) return "#6fd08a";
  return "#64748b";
}

function truncateText(value: string | null | undefined, max = 120) {
  if (!value) return "";
  return value.length <= max ? value : value.slice(0, max - 3) + "...";
}

function actionBadgeClass(action: string | null) {
  const a = (action || "").toLowerCase();
  if (a === "buy" || a === "add") return "bt-badge bt-badge-buy";
  if (a === "sell") return "bt-badge bt-badge-sell";
  if (a === "trim") return "bt-badge bt-badge-trim";
  return "bt-badge bt-badge-hold";
}

// UTC calendar days for the streak check (kept out of render so it stays pure).
function todayAndYesterdayUtc(): { today: string; yesterday: string } {
  const now = Date.now();
  return {
    today: new Date(now).toISOString().slice(0, 10),
    yesterday: new Date(now - 86_400_000).toISOString().slice(0, 10),
  };
}

type RecentRun = { id: string; portfolio_id: string; status: string | null; summary: string | null; created_at: string };
type RecentTransaction = { id: string; portfolio_id: string; transaction_type: string | null; ticker: string | null; net_cash_impact: number | null; traded_at: string };
type ProposedRec = { id: string; portfolio_id: string; action_type: string | null; ticker: string | null; thesis: string | null; recommendation_status: string | null };

export default async function DashboardPage({
  searchParams,
}: {
  searchParams?: Promise<{ onboarding?: string }>;
}) {
  const params = searchParams ? await searchParams : {};
  const forceOnboarding = params?.onboarding === "1";
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/");

  // Independent reads go out together — awaited one by one they cost a database round trip
  // each before anything could render.
  const [
    // select("*") so that unrun migrations (missing columns) never crash the query.
    // PostgREST errors on unknown column names; selecting all avoids that entirely.
    { data: rawProfile },
    surveyResult,
    { data: portfolios },
    { count: strategiesCount },
    { data: userStrategies },
  ] = await Promise.all([
    supabase.from("user_profiles").select("*").eq("id", user.id).maybeSingle(),
    supabase.from("pricing_survey_responses").select("user_id").eq("user_id", user.id).maybeSingle()
      .then((r) => r, () => null),
    supabase
      .from("portfolios")
      .select("id, name, is_active, cash_balance, benchmark_symbol, created_at, status, account_type, display_order")
      .eq("user_id", user.id)
      .order("display_order", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: false }),
    supabase.from("strategies").select("*", { count: "exact", head: true })
      .eq("user_id", user.id).eq("is_active", true),
    supabase.from("strategies")
      .select("id, name, description, style, risk_level")
      .eq("user_id", user.id).eq("is_active", true)
      .order("created_at", { ascending: false }),
  ]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const profileData = rawProfile as Record<string, any> | null;

  // Willingness-to-pay pulse: show until answered. Graceful if the table isn't
  // migrated yet (query error → treat as answered so the card stays hidden).
  const surveyResponded = !surveyResult || !!surveyResult.data || !!surveyResult.error;

  const onboardingStatus = (profileData?.onboarding_status ?? "not_started") as string;
  const onboardingStep = Number(profileData?.onboarding_step ?? 1);
  const termsAccepted = !!(profileData?.terms_accepted_at);
  const streakData = profileData;

  // Streak: read stored value; client component will update it async
  const pd = streakData as { login_streak?: number | null; last_active_date?: string | null } | null;
  const { today, yesterday } = todayAndYesterdayUtc();
  const lastActive = pd?.last_active_date ?? null;
  // If last active was neither today nor yesterday, the streak is broken — show 0 until client updates
  const streakStale = lastActive !== today && lastActive !== yesterday;
  const initialStreak = streakStale ? 0 : (pd?.login_streak ?? 0);

  const activePortfolios = (portfolios ?? []).filter((p) => p.is_active);
  const archivedPortfolios = (portfolios ?? []).filter((p) => !p.is_active);
  const portfolioIds = activePortfolios.map((p) => p.id);

  let totalValue = 0;
  let totalDayChange = 0;
  let totalCash = 0;
  const portfolioValues: Record<string, number> = {};
  const portfolioCash: Record<string, number> = {};
  // Combined holdings across all active portfolios — powers the account-wide stress test.
  const combinedHoldings = new Map<string, { ticker: string; company_name: string | null; market_value: number }>();

  // Recent activity only needs the portfolio ids, so it loads while portfolios are valued.
  const recentActivity = portfolioIds.length > 0
    ? Promise.all([
        supabase.from("recommendation_runs").select("id, portfolio_id, status, summary, created_at")
          .in("portfolio_id", portfolioIds).order("created_at", { ascending: false }).limit(5),
        supabase.from("portfolio_transactions").select("id, portfolio_id, transaction_type, ticker, net_cash_impact, traded_at")
          .in("portfolio_id", portfolioIds).order("traded_at", { ascending: false }).limit(8),
        supabase.from("recommendation_items").select("id, portfolio_id, action_type, ticker, thesis, recommendation_status")
          .in("portfolio_id", portfolioIds).eq("recommendation_status", "proposed")
          .order("created_at", { ascending: false }).limit(15),
      ])
    : null;

  // One holdings query for all portfolios (was N separate round-trips), grouped in memory.
  // .in() with an empty array returns [] cleanly when the user has no active portfolios.
  const { data: allHoldingsRows } = await supabase
    .from("holdings").select("id, portfolio_id, ticker, company_name, asset_type, shares, average_cost_basis, manual_price, manual_price_updated_at")
    .in("portfolio_id", portfolioIds);
  type HoldingRow = NonNullable<typeof allHoldingsRows>[number];
  const holdingsByPortfolio = new Map<string, HoldingRow[]>();
  for (const h of allHoldingsRows ?? []) {
    const arr = holdingsByPortfolio.get(h.portfolio_id) ?? [];
    arr.push(h);
    holdingsByPortfolio.set(h.portfolio_id, arr);
  }

  // Value every active portfolio in parallel — the market-data valuation used to run serially
  // per portfolio, so the dashboard waited on the sum of all latencies. Promise.all bounds it
  // to the slowest single portfolio.
  const perPortfolio = await Promise.all(activePortfolios.map(async (p) => {
    const pCash = Number(p.cash_balance ?? 0);
    const holdings = holdingsByPortfolio.get(p.id) ?? [];
    try {
      const val = await getPortfolioValuation({
        holdings: holdings.map((h) => ({
          id: h.id, ticker: h.ticker, company_name: h.company_name,
          asset_type: h.asset_type, shares: h.shares, average_cost_basis: h.average_cost_basis,
          manual_price: h.manual_price, manual_price_updated_at: h.manual_price_updated_at,
        })),
        cashBalance: pCash,
      });
      return { id: p.id, cash: pCash, value: val.total_portfolio_value, valued: val.valued_holdings };
    } catch {
      // Finnhub unavailable — show cash-only value rather than crashing
      return { id: p.id, cash: pCash, value: pCash, valued: null };
    }
  }));

  for (const r of perPortfolio) {
    portfolioCash[r.id] = r.cash;
    totalCash += r.cash;
    portfolioValues[r.id] = r.value;
    totalValue += r.value;
    for (const h of r.valued ?? []) {
      if (h.day_change !== null) {
        totalDayChange += h.day_change * h.shares_number;
      }
      if ((h.shares_number ?? 0) > 0 && (h.market_value ?? 0) > 0) {
        const prev = combinedHoldings.get(h.ticker);
        combinedHoldings.set(h.ticker, {
          ticker: h.ticker,
          company_name: h.company_name ?? prev?.company_name ?? null,
          market_value: (prev?.market_value ?? 0) + (h.market_value ?? 0),
        });
      }
    }
  }

  const stressHoldings = [...combinedHoldings.values()]
    .map((h) => ({ ...h, weight_pct: totalValue > 0 ? (h.market_value / totalValue) * 100 : 0 }))
    .sort((a, b) => b.market_value - a.market_value);

  let recentRuns: RecentRun[] = [];
  let recentTransactions: RecentTransaction[] = [];
  let latestRecommendations: ProposedRec[] = [];

  if (recentActivity) {
    const [{ data: runs }, { data: transactions }, { data: recs }] = await recentActivity;
    recentRuns = (runs ?? []) as RecentRun[];
    recentTransactions = (transactions ?? []) as RecentTransaction[];
    latestRecommendations = (recs ?? []) as ProposedRec[];
  }

  const portfolioNameById = new Map(activePortfolios.map((p) => [p.id, p.name]));

  const recsByPortfolio = new Map<string, ProposedRec[]>();
  for (const rec of latestRecommendations) {
    const existing = recsByPortfolio.get(rec.portfolio_id) ?? [];
    if (existing.length < 3) existing.push(rec);
    recsByPortfolio.set(rec.portfolio_id, existing);
  }

  const portfolioRows = activePortfolios.map((p) => ({
    id: p.id,
    name: p.name,
    account_type: p.account_type,
    accountTypeLabel: formatAccountType(p.account_type),
    dotColor: accountDotColor(p.account_type),
    totalValue: portfolioValues[p.id] ?? 0,
    totalValueLabel: formatMoney(portfolioValues[p.id] ?? 0),
    cashBalance: portfolioCash[p.id] ?? 0,
    cashLabel: formatMoney(portfolioCash[p.id] ?? 0),
    benchmarkSymbol: p.benchmark_symbol || "SPY",
    status: p.status,
    createdAt: p.created_at,
    aiRecs: (recsByPortfolio.get(p.id) ?? []).map((r) => ({
      id: r.id,
      action_type: r.action_type,
      ticker: r.ticker,
      thesis: truncateText(r.thesis, 70),
      badgeClass: actionBadgeClass(r.action_type),
    })),
  }));

  const feedItems = [
    ...recentTransactions.map((t) => ({
      id: `tx-${t.id}`,
      kind: "transaction" as const,
      portfolioName: portfolioNameById.get(t.portfolio_id) ?? "Unknown",
      portfolioId: t.portfolio_id,
      title: `${(t.transaction_type || "").replace("_", " ")} · ${t.ticker || ""}`.trim(),
      occurredAt: t.traded_at,
      amount: Number(t.net_cash_impact ?? 0),
      href: `/portfolios/${t.portfolio_id}?tab=transactions`,
      status: null,
    })),
    ...recentRuns.map((r) => ({
      id: `run-${r.id}`,
      kind: "ai" as const,
      portfolioName: portfolioNameById.get(r.portfolio_id) ?? "Unknown",
      portfolioId: r.portfolio_id,
      title: truncateText(r.summary, 80) || "AI Analysis",
      occurredAt: r.created_at,
      amount: null,
      href: `/portfolios/${r.portfolio_id}?tab=ai`,
      status: r.status,
    })),
  ].sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()).slice(0, 10);

  return (
    <main style={{
      minHeight: "100vh",
      background: "var(--bg-base)",
      color: "var(--text-primary)",
      fontFamily: "var(--font-body)",
    }}>
      <div className="bt-glow" style={{ position: "fixed", inset: 0, zIndex: 0, pointerEvents: "none" }} />

      <div style={{ position: "relative", zIndex: 1, display: "flex", minHeight: "100vh" }}>
        <div className="hidden lg:flex">
          <Sidebar
            userEmail={user.email}
            totalValue={totalValue}
            portfolios={activePortfolios.map((p) => ({
              id: p.id, name: p.name,
              cash_balance: Number(p.cash_balance ?? 0),
              account_type: p.account_type,
            }))}
          />
        </div>

        <div className="bt-main-col" style={{ flex: 1, overflow: "hidden", display: "flex", flexDirection: "column" }}>
          <MobileNav />

          {/* ── Mobile header (two rows: title+bell, then value/change+streak) ── */}
          <div className="flex sm:hidden" style={{
            padding: "12px 16px",
            borderBottom: "1px solid var(--border-subtle)",
            background: "var(--bg-base)",
            position: "sticky",
            top: 0,
            zIndex: 10,
            flexDirection: "column",
            gap: "12px",
          }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
              <div style={{ minWidth: 0 }}>
                <h1 style={{ fontFamily: "var(--font-display)", fontSize: "17px", fontWeight: 600, color: "var(--text-primary)", letterSpacing: "-0.2px" }}>
                  Dashboard
                </h1>
                <p style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "1px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  Welcome back, {user.email?.split("@")[0]}
                </p>
              </div>
              <div style={{ flexShrink: 0 }}>
                <NotificationCenter />
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", flexWrap: "wrap" }}>
              <DashboardHeaderClient totalValue={totalValue} totalDayChange={totalDayChange} />
              <XpLevelChip userId={user.id} />
              <StreakBadge initialStreak={initialStreak} />
            </div>
          </div>

          {/* ── Desktop header (single row) ── */}
          <div className="hidden sm:flex" style={{
            padding: "12px 24px",
            borderBottom: "1px solid var(--border-subtle)",
            alignItems: "center",
            justifyContent: "space-between",
            background: "var(--bg-base)",
            position: "sticky",
            top: 0,
            zIndex: 10,
          }}>
            <div>
              <h1 style={{
                fontFamily: "var(--font-display)",
                fontSize: "16px",
                fontWeight: 600,
                color: "var(--text-primary)",
                letterSpacing: "-0.2px",
              }}>
                Dashboard
              </h1>
              <p style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "1px" }}>
                Welcome back, {user.email?.split("@")[0]}
              </p>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <DashboardHeaderClient totalValue={totalValue} totalDayChange={totalDayChange} />
              <XpLevelChip userId={user.id} />
              {/* Streak also lives in the sidebar (≥lg); hide here at lg to avoid showing it twice. */}
              <span className="lg:hidden"><StreakBadge initialStreak={initialStreak} /></span>
              <div className="hidden sm:flex" style={{ gap: "8px", alignItems: "center" }}>
                <Link href="/portfolios" className="bt-btn bt-btn-ghost bt-btn-sm">
                  Manage Portfolios
                </Link>
                <Link href="/strategies" className="bt-btn bt-btn-ghost bt-btn-sm">
                  Strategies
                </Link>
              </div>
            </div>
          </div>

          <div className="bt-page-content" style={{ flex: 1, overflowY: "auto", padding: "20px 24px" }}>
            <PricingSurveyCard hasResponded={surveyResponded} />
            {portfolioIds.length > 0 && (
              <div style={{ marginBottom: "16px", padding: "16px 20px", background: "var(--bg-card)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)" }}>
                <Suspense fallback={
                  <div style={{ height: "190px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <div style={{ width: "8px", height: "8px", borderRadius: "50%", background: "var(--brand-blue)", opacity: 0.7, animation: "bt-pulse 1.4s ease-in-out infinite" }} />
                  </div>
                }>
                  <CombinedChart portfolioIds={portfolioIds} portfolioValues={portfolioValues} />
                </Suspense>
              </div>
            )}
            <Suspense fallback={null}>
              <AiOutcomeCard portfolios={activePortfolios.map((p) => ({ id: p.id, name: p.name }))} />
            </Suspense>
            <Suspense fallback={null}>
              <MacroStrip />
            </Suspense>
            <div style={{ marginBottom: "16px" }}>
              <ChallengesWidget />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginBottom: "16px" }}>
              <RegimeShiftAlert />
              <MarketRegimePanel />
            </div>
            <DashboardClient
              portfolioRows={portfolioRows}
              archivedRows={archivedPortfolios.map((p) => ({ id: p.id, name: p.name }))}
              feedItems={feedItems}
              totalValue={totalValue}
              totalValueLabel={formatMoney(totalValue)}
              strategiesCount={strategiesCount ?? 0}
              lastRunAt={recentRuns[0]?.created_at ?? null}
              totalDayChange={totalDayChange}
              totalCash={totalCash}
              stressHoldings={stressHoldings}
              latestAiSummary={recentRuns[0]?.summary ?? null}
              latestAiRunPortfolioId={recentRuns[0]?.portfolio_id ?? null}
              termsAccepted={termsAccepted}
              showOnboarding={termsAccepted && (forceOnboarding || onboardingStatus === "not_started" || onboardingStatus === "in_progress")}
              forceOnboarding={forceOnboarding}
              onboardingStatus={onboardingStatus}
              initialOnboardingStep={onboardingStep}
              existingPortfolios={activePortfolios.map((p) => ({ id: p.id, name: p.name, account_type: p.account_type, cash_balance: Number(p.cash_balance ?? 0) }))}
              existingStrategies={(userStrategies ?? []).map((s) => ({ id: s.id, name: s.name, description: s.description ?? null, risk_level: s.risk_level ?? null }))}
              accountCreatedAt={user.created_at ?? null}
            />
            <DcaCard />
            {portfolioIds.length > 0 && (
              <Link href="/wrapped" style={{
                display: "flex", alignItems: "center", gap: "12px", marginTop: "16px",
                padding: "12px 16px", borderRadius: "var(--radius-lg)", textDecoration: "none",
                background: "linear-gradient(135deg, rgba(14,165,160,0.1), rgba(63,174,74,0.1))",
                border: "1px solid rgba(63,174,74,0.25)",
              }}>
                <span style={{ fontSize: "20px" }}>🎁</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-primary)" }}>Your {new Date().getFullYear()} in Review</div>
                  <div style={{ fontSize: "11px", color: "var(--text-tertiary)" }}>See your year on BuyTune — and share it</div>
                </div>
                <span style={{ fontSize: "13px", color: "var(--accent, #5fbf9a)", fontWeight: 600, flexShrink: 0 }}>→</span>
              </Link>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}

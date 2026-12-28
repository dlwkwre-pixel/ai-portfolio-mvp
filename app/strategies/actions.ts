"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { validateLength } from "@/lib/validation";
import type { StrategyRow, StrategyVersion, ScannerBounds } from "./types";
import { parseRuleSet, type FundamentalRuleSet } from "@/lib/fundamentals/rules";

function parseScannerBounds(raw: string): ScannerBounds | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ScannerBounds>;
    const rules = parseRuleSet(parsed.fundamental_rules);
    const hasAnyValue =
      parsed.min_avg_dollar_volume != null ||
      parsed.max_daily_move_pct != null ||
      parsed.market_cap_floor != null ||
      (parsed.notes && parsed.notes.trim()) ||
      rules != null;
    if (!hasAnyValue) return null;
    return {
      min_avg_dollar_volume: parsed.min_avg_dollar_volume ?? null,
      max_daily_move_pct: parsed.max_daily_move_pct ?? null,
      market_cap_floor: parsed.market_cap_floor ?? null,
      notes: parsed.notes ?? null,
      fundamental_rules: rules,
    };
  } catch {
    return null;
  }
}

export async function createStrategy(formData: FormData) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("You must be signed in to create a strategy.");
  }

  const name = String(formData.get("name") || "").trim();
  const description = String(formData.get("description") || "").trim();
  const style = String(formData.get("style") || "").trim();
  const riskLevel = String(formData.get("risk_level") || "").trim();
  const promptText = String(formData.get("prompt_text") || "").trim();
  const maxPositionPctRaw = String(formData.get("max_position_pct") || "").trim();
  const minPositionPctRaw = String(formData.get("min_position_pct") || "").trim();
  const turnoverPreference = String(
    formData.get("turnover_preference") || ""
  ).trim();
  const holdingPeriodBias = String(
    formData.get("holding_period_bias") || ""
  ).trim();
  const cashMinPctRaw = String(formData.get("cash_min_pct") || "").trim();
  const cashMaxPctRaw = String(formData.get("cash_max_pct") || "").trim();

  if (!name) throw new Error("Strategy name is required.");
  validateLength(name, 100, "Strategy name");
  validateLength(description, 2000, "Description");
  validateLength(promptText, 5000, "AI prompt");

  const maxPositionPct = maxPositionPctRaw ? Number(maxPositionPctRaw) : null;
  const minPositionPct = minPositionPctRaw ? Number(minPositionPctRaw) : null;
  const cashMinPct = cashMinPctRaw ? Number(cashMinPctRaw) : null;
  const cashMaxPct = cashMaxPctRaw ? Number(cashMaxPctRaw) : null;

  const { data: strategy, error: strategyError } = await supabase
    .from("strategies")
    .insert({
      user_id: user.id,
      name,
      description: description || null,
      style: style || null,
      risk_level: riskLevel || null,
      is_active: true,
    })
    .select()
    .single();

  if (strategyError || !strategy) {
    throw new Error(strategyError?.message || "Failed to create strategy.");
  }

  const { error: versionError } = await supabase.from("strategy_versions").insert({
    strategy_id: strategy.id,
    version_number: 1,
    prompt_text: promptText || null,
    max_position_pct: maxPositionPct,
    min_position_pct: minPositionPct,
    turnover_preference: turnoverPreference || null,
    holding_period_bias: holdingPeriodBias || null,
    cash_min_pct: cashMinPct,
    cash_max_pct: cashMaxPct,
    sector_constraints: null,
    diversification_rules: null,
    allow_fractional_shares: false,
    buy_rules_json: null,
    sell_rules_json: null,
    risk_rules_json: null,
    exit_rules_json: null,
    scanner_bounds_json: null,
  });

  if (versionError) {
    throw new Error(versionError.message);
  }

  revalidatePath("/strategies");
  revalidatePath("/portfolios");

  // Returned so callers (e.g. the hub's assign-on-create flow) can immediately
  // link the new strategy to a portfolio without a round trip.
  return { id: strategy.id as string };
}

export async function updateStrategy(formData: FormData) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("You must be signed in to update a strategy.");
  }

  const strategyId = String(formData.get("strategy_id") || "").trim();
  const name = String(formData.get("name") || "").trim();
  const description = String(formData.get("description") || "").trim();
  const style = String(formData.get("style") || "").trim();
  const riskLevel = String(formData.get("risk_level") || "").trim();
  const promptText = String(formData.get("prompt_text") || "").trim();
  const maxPositionPctRaw = String(formData.get("max_position_pct") || "").trim();
  const minPositionPctRaw = String(formData.get("min_position_pct") || "").trim();
  const turnoverPreference = String(
    formData.get("turnover_preference") || ""
  ).trim();
  const holdingPeriodBias = String(
    formData.get("holding_period_bias") || ""
  ).trim();
  const cashMinPctRaw = String(formData.get("cash_min_pct") || "").trim();
  const cashMaxPctRaw = String(formData.get("cash_max_pct") || "").trim();

  if (!strategyId) throw new Error("Strategy ID is required.");
  if (!name) throw new Error("Strategy name is required.");
  validateLength(name, 100, "Strategy name");
  validateLength(description, 2000, "Description");
  validateLength(promptText, 5000, "AI prompt");

  const { data: strategy, error: strategyError } = await supabase
    .from("strategies")
    .select("id")
    .eq("id", strategyId)
    .eq("user_id", user.id)
    .single();

  if (strategyError || !strategy) {
    throw new Error("Strategy not found.");
  }

  const { data: latestVersion, error: latestVersionError } = await supabase
    .from("strategy_versions")
    .select("version_number, scanner_bounds_json")
    .eq("strategy_id", strategyId)
    .order("version_number", { ascending: false })
    .limit(1)
    .single();

  if (latestVersionError || !latestVersion) {
    throw new Error("Could not find latest strategy version.");
  }

  const nextVersionNumber = Number(latestVersion.version_number) + 1;

  // Only touched when the caller explicitly includes the field (the Numeric
  // Screening Bounds panel); ordinary edits and Improve Strategy applies omit
  // it entirely, so the existing bounds carry forward unchanged.
  const scannerBounds = formData.has("scanner_bounds_json")
    ? parseScannerBounds(String(formData.get("scanner_bounds_json") || "").trim())
    : (latestVersion.scanner_bounds_json ?? null);

  const maxPositionPct = maxPositionPctRaw ? Number(maxPositionPctRaw) : null;
  const minPositionPct = minPositionPctRaw ? Number(minPositionPctRaw) : null;
  const cashMinPct = cashMinPctRaw ? Number(cashMinPctRaw) : null;
  const cashMaxPct = cashMaxPctRaw ? Number(cashMaxPctRaw) : null;

  const { error: strategyUpdateError } = await supabase
    .from("strategies")
    .update({
      name,
      description: description || null,
      style: style || null,
      risk_level: riskLevel || null,
    })
    .eq("id", strategyId)
    .eq("user_id", user.id);

  if (strategyUpdateError) {
    throw new Error(strategyUpdateError.message);
  }

  const { error: versionInsertError } = await supabase
    .from("strategy_versions")
    .insert({
      strategy_id: strategyId,
      version_number: nextVersionNumber,
      prompt_text: promptText || null,
      max_position_pct: maxPositionPct,
      min_position_pct: minPositionPct,
      turnover_preference: turnoverPreference || null,
      holding_period_bias: holdingPeriodBias || null,
      cash_min_pct: cashMinPct,
      cash_max_pct: cashMaxPct,
      sector_constraints: null,
      diversification_rules: null,
      allow_fractional_shares: false,
      buy_rules_json: null,
      sell_rules_json: null,
      risk_rules_json: null,
      exit_rules_json: null,
      scanner_bounds_json: scannerBounds,
    });

  if (versionInsertError) {
    throw new Error(versionInsertError.message);
  }

  revalidatePath("/strategies");
  revalidatePath("/portfolios");
}

export async function duplicateStrategy(strategyId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not signed in.");

  const { data: sourceData, error: sourceErr } = await supabase
    .from("strategies").select("*").eq("id", strategyId).eq("user_id", user.id).single();
  if (sourceErr || !sourceData) throw new Error("Strategy not found.");
  const source = sourceData as StrategyRow;

  const { data: versionData } = await supabase
    .from("strategy_versions").select("*")
    .eq("strategy_id", strategyId).order("version_number", { ascending: false }).limit(1).single();
  const version = versionData as StrategyVersion | null;

  const { data: newStrategyData, error: newErr } = await supabase
    .from("strategies")
    .insert({ user_id: user.id, name: `${source.name} (copy)`, description: source.description, style: source.style, risk_level: source.risk_level, is_active: true })
    .select().single();
  if (newErr || !newStrategyData) throw new Error("Failed to duplicate strategy.");
  const newStrategy = newStrategyData as { id: string };

  await supabase.from("strategy_versions").insert({
    strategy_id: newStrategy.id,
    version_number: 1,
    prompt_text: version?.prompt_text ?? null,
    max_position_pct: version?.max_position_pct ?? null,
    min_position_pct: version?.min_position_pct ?? null,
    turnover_preference: version?.turnover_preference ?? null,
    holding_period_bias: version?.holding_period_bias ?? null,
    cash_min_pct: version?.cash_min_pct ?? null,
    cash_max_pct: version?.cash_max_pct ?? null,
    sector_constraints: null, diversification_rules: null, allow_fractional_shares: false,
    buy_rules_json: null, sell_rules_json: null, risk_rules_json: null, exit_rules_json: null,
    scanner_bounds_json: version?.scanner_bounds_json ?? null,
  });

  revalidatePath("/strategies");
}

export async function deleteStrategy(strategyId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not signed in.");

  await supabase.from("strategies")
    .update({ is_active: false })
    .eq("id", strategyId)
    .eq("user_id", user.id);

  revalidatePath("/strategies");
}

export async function archiveStrategy(strategyId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not signed in.");

  await supabase.from("strategies")
    .update({ is_archived: true })
    .eq("id", strategyId)
    .eq("user_id", user.id);

  revalidatePath("/strategies");
}

export async function unarchiveStrategy(strategyId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not signed in.");

  await supabase.from("strategies")
    .update({ is_archived: false })
    .eq("id", strategyId)
    .eq("user_id", user.id);

  revalidatePath("/strategies");
}
// Save (or clear) a strategy's fundamental rules as a new version, everything else carried over.
export async function saveStrategyRules(strategyId: string, ruleSet: FundamentalRuleSet | null): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const { data: strategy } = await supabase.from("strategies").select("id").eq("id", strategyId).eq("user_id", user.id).maybeSingle();
  if (!strategy) return { error: "Strategy not found." };
  const { data: latest } = await supabase.from("strategy_versions").select("*")
    .eq("strategy_id", strategyId).order("version_number", { ascending: false }).limit(1).maybeSingle();
  if (!latest) return { error: "Could not find the strategy's latest version." };
  const clean = ruleSet ? parseRuleSet(ruleSet) : null;
  if (ruleSet && !clean) return { error: "Those rules couldn't be read." };
  const prevBounds = (latest.scanner_bounds_json as ScannerBounds | null) ?? null;
  const bounds: ScannerBounds = {
    min_avg_dollar_volume: prevBounds?.min_avg_dollar_volume ?? null,
    max_daily_move_pct: prevBounds?.max_daily_move_pct ?? null,
    market_cap_floor: prevBounds?.market_cap_floor ?? null,
    notes: prevBounds?.notes ?? null,
    fundamental_rules: clean,
  };
  const empty = bounds.min_avg_dollar_volume == null && bounds.max_daily_move_pct == null && bounds.market_cap_floor == null && !bounds.notes && !clean;
  const { id: _id, created_at: _created, version_number, ...rest } = latest as Record<string, unknown> & { id: string; created_at: string; version_number: number };
  void _id; void _created;
  const { error } = await supabase.from("strategy_versions").insert({
    ...rest, strategy_id: strategyId, version_number: Number(version_number) + 1, scanner_bounds_json: empty ? null : bounds,
  });
  if (error) return { error: error.message };
  revalidatePath("/strategies");
  revalidatePath("/research");
  return {};
}

// The user's strategies that carry fundamental rules (for the Research rule check).
export async function listStrategyRuleSets(): Promise<{ id: string; name: string; rules: FundamentalRuleSet }[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data: strategies } = await supabase.from("strategies").select("id, name").eq("user_id", user.id).eq("is_active", true);
  if (!strategies || strategies.length === 0) return [];
  const { data: versions } = await supabase.from("strategy_versions").select("strategy_id, version_number, scanner_bounds_json")
    .in("strategy_id", strategies.map((s) => s.id)).order("version_number", { ascending: false });
  const latest = new Map<string, unknown>();
  for (const v of versions ?? []) if (!latest.has(v.strategy_id)) latest.set(v.strategy_id, v.scanner_bounds_json);
  const out: { id: string; name: string; rules: FundamentalRuleSet }[] = [];
  for (const st of strategies) {
    const rules = parseRuleSet((latest.get(st.id) as ScannerBounds | null)?.fundamental_rules);
    if (rules) out.push({ id: st.id, name: st.name, rules });
  }
  return out;
}

import type { SupabaseClient } from "@supabase/supabase-js";
import { parseRuleSet, presetRuleSet, PRESETS, type FundamentalRuleSet, type PresetId } from "./rules";

// "p:<preset>" or "s:<strategy id>" → the rule set, checking the strategy belongs to the user.
export async function resolveRuleSet(supabase: SupabaseClient, userId: string, setId: string): Promise<FundamentalRuleSet | null> {
  if (setId.startsWith("p:")) {
    const id = setId.slice(2);
    return id in PRESETS ? presetRuleSet(id as PresetId) : null;
  }
  if (!setId.startsWith("s:")) return null;
  const sid = setId.slice(2);
  const { data: owned } = await supabase.from("strategies").select("id").eq("id", sid).eq("user_id", userId).maybeSingle();
  if (!owned) return null;
  const { data: v } = await supabase.from("strategy_versions").select("scanner_bounds_json").eq("strategy_id", sid)
    .order("version_number", { ascending: false }).limit(1).maybeSingle();
  return parseRuleSet((v?.scanner_bounds_json as { fundamental_rules?: unknown } | null)?.fundamental_rules);
}

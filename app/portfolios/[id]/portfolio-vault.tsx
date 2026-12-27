"use client";

import VaultCard from "@/app/planning/vault-card";
import type { VaultPile } from "@/app/planning/vault-scene";
import { usePortfolioPrivacy } from "./portfolio-privacy-context";

// This portfolio as a 3D warehouse: each position is a stack of cash sized to what it's worth,
// labeled with its gain or loss, plus a pile for uninvested cash.

export default function PortfolioVault({ portfolioId, positions, cash, total }: {
  portfolioId: string;
  positions: { ticker: string; value: number; plPct: number | null; dayChange: number | null }[];
  cash: number;
  total: number;
}) {
  const { isPrivate } = usePortfolioPrivacy();
  const piles: VaultPile[] = [
    ...positions.filter((p) => p.value > 0).map((p) => ({ id: p.ticker, label: p.ticker, value: p.value, change: p.plPct, dayChange: p.dayChange })),
    ...(cash >= 1 ? [{ id: "cash", label: "Cash", value: cash }] : []),
  ];
  if (piles.length === 0) return null;
  const biggest = [...piles].sort((a, b) => b.value - a.value)[0];
  return (
    <VaultCard
      layoutKey={`portfolio:${portfolioId}`}
      title="Position vault"
      piles={piles}
      netWorth={total}
      isPrivate={isPrivate}
      tintByChange
      summary={`${positions.length} position${positions.length === 1 ? "" : "s"}; biggest is ${biggest.label} at ${total > 0 ? Math.round((biggest.value / total) * 100) : 0}%`}
      hint="Drag to turn all the way around, pinch or scroll to zoom, tap a stack to center on it. Stacks are sized to each position and tinted by gain (greener) or loss (redder) since you bought it; ones that moved today glow."
    />
  );
}

// Where each pile sits in a vault: a grid of spots on the rug, filled in the user's saved
// order (or biggest first). Shared by the card (arranging) and the 3D scene (placing),
// and kept free of three.js so the card stays light.

export function vaultGrid(n: number): { cols: number; rows: number; slots: number } {
  const cols = Math.max(2, Math.ceil(Math.sqrt(n)));
  const rows = Math.max(1, Math.ceil(n / cols));
  return { cols, rows, slots: cols * rows };
}

// The spot closest to the middle of the grid.
export function centerSlot(n: number): number {
  const { cols, rows, slots } = vaultGrid(n);
  const cx = (cols - 1) / 2, cz = (rows - 1) / 2;
  let best = 0, bestD = Infinity;
  for (let i = 0; i < slots; i++) {
    const d = Math.hypot((i % cols) - cx, Math.floor(i / cols) - cz);
    if (d < bestD - 1e-9) { best = i; bestD = d; }
  }
  return best;
}

// Spot index → pile id (or null for an empty spot). Saved spots win; anything new or
// unplaced fills the first empty spots, biggest first.
export function assignSlots(idsBiggestFirst: string[], saved: (string | null)[] | null): (string | null)[] {
  const { slots } = vaultGrid(idsBiggestFirst.length);
  const out: (string | null)[] = Array(slots).fill(null);
  const known = new Set(idsBiggestFirst);
  (saved ?? []).forEach((id, i) => { if (i < slots && id && known.has(id) && !out.includes(id)) out[i] = id; });
  for (const id of idsBiggestFirst) if (!out.includes(id)) out[out.indexOf(null)] = id;
  return out;
}

// Move a pile to a spot, swapping with whatever was there.
export function moveTo(layout: (string | null)[], id: string, slot: number): (string | null)[] {
  const next = [...layout];
  const from = next.indexOf(id);
  if (from < 0 || slot < 0 || slot >= next.length) return next;
  [next[from], next[slot]] = [next[slot], next[from]];
  return next;
}

// Market City v2 layout: where things stand. Pure data (no 3D), so it's testable and the scene
// stays declarative. World units: 1 ≈ one storey-ish; y is up; the default camera looks from +z.
//
// A river downtown: the Regime Tower in a central plaza, the six dimension landmarks around it in a
// U that opens toward the camera (nothing stands in front of anything in the default view), the
// river on the right through the Liquidity district, and a street grid with raised blocks.

import type { DimensionKey } from "./city-mapping";

export type Rect = { x0: number; x1: number; z0: number; z1: number };
export type Lot = { key: DimensionKey | "tower"; x: number; z: number; w: number; d: number };

export const STREET_HALF = 0.8;        // half a road's width
export const SIDEWALK = 0.45;          // block edge to the first building

// Street centerlines. Streets along z sit at these x; streets along x sit at these z.
export const X_STREETS = [-36, -28, -20, -12.4, -4.6, 4.6, 16.6, 24, 32];
export const Z_STREETS = [12.5, 5.2, -4.6, -13.2, -21, -29, -37];
export const CITY_EXTENT = 44;         // blocks fill [-44, 44]² (fog hides the rest)

// The river runs along z on the right, crossing the front avenue under a bridge.
export const RIVER = { x0: 10.2, x1: 13.8, promenade: 0.9 };

export const PLAZA = { x: 0, z: 0.4, r: 3.2 };

export type CityLayout = { lots: Record<DimensionKey | "tower", Lot>; compact: boolean };

// Wide screens: the U. Phones (portrait): a deeper, narrower U so the city fills a tall frame.
const WIDE: Record<DimensionKey | "tower", Omit<Lot, "key">> = {
  tower:        { x: 0,    z: 0.4,  w: 1.9, d: 1.9 },
  macro:        { x: -8.5, z: 0.6,  w: 2.8, d: 2.2 },
  growth:       { x: -7.4, z: -8.6, w: 2.0, d: 2.0 },
  volatility:   { x: -2.65, z: -8.8, w: 2.2, d: 2.0 },  // kept clear of the tower's silhouette
  inflation:    { x: 2.95, z: -8.8, w: 1.4, d: 1.4 },
  liquidity:    { x: 7.6,  z: -8.4, w: 2.2, d: 2.2 },
  geopolitical: { x: 7.4,  z: 0.6,  w: 1.9, d: 1.9 },
};
const COMPACT: Record<DimensionKey | "tower", Omit<Lot, "key">> = {
  tower:        { x: 0,    z: 0.4,  w: 1.9, d: 1.9 },
  macro:        { x: -2.8, z: 8.6,  w: 2.4, d: 1.9 },   // closer to the camera, low in frame
  geopolitical: { x: 2.8,  z: 8.6,  w: 1.8, d: 1.8 },
  growth:       { x: -2.85, z: -7.0, w: 1.8, d: 1.8 },
  liquidity:    { x: 2.85,  z: -7.0, w: 1.9, d: 1.9 },
  // back row: staggered inward of the middle row and further back, clear of the tower
  volatility:   { x: -1.95, z: -17.4, w: 1.5, d: 2.2 },
  inflation:    { x: 2.0,  z: -17.4, w: 1.3, d: 1.3 },
};

export function cityLayout(compact: boolean): CityLayout {
  const src = compact ? COMPACT : WIDE;
  const lots = Object.fromEntries(Object.entries(src).map(([k, v]) => [k, { key: k, ...v }])) as Record<DimensionKey | "tower", Lot>;
  return { lots, compact };
}

// The raised city blocks between streets (sidewalk edge included), minus the river.
export function cityBlocks(): Rect[] {
  const xs = [-CITY_EXTENT, ...X_STREETS, CITY_EXTENT];
  const zs = [-CITY_EXTENT, ...Z_STREETS.slice().reverse(), CITY_EXTENT].sort((a, b) => a - b);
  const out: Rect[] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < zs.length - 1; j++) {
      const r: Rect = { x0: xs[i] + STREET_HALF, x1: xs[i + 1] - STREET_HALF, z0: zs[j] + STREET_HALF, z1: zs[j + 1] - STREET_HALF };
      if (i === 0) r.x0 = xs[0];
      if (i === xs.length - 2) r.x1 = xs[xs.length - 1];
      if (j === 0) r.z0 = zs[0];
      if (j === zs.length - 2) r.z1 = zs[zs.length - 1];
      // split around the river (it crosses the block between x 4.6 and 16.6)
      if (r.x0 < RIVER.x1 && r.x1 > RIVER.x0) {
        const left = { ...r, x1: RIVER.x0 - RIVER.promenade }, right = { ...r, x0: RIVER.x1 + RIVER.promenade };
        if (left.x1 - left.x0 > 1) out.push(left);
        if (right.x1 - right.x0 > 1) out.push(right);
      } else out.push(r);
    }
  }
  return out;
}

export function inRect(x: number, z: number, r: Rect, pad = 0): boolean {
  return x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;
}

// Deterministic PRNG (mulberry32) so the city looks the same on every load.
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Filler = { x: number; z: number; w: number; d: number; h: number; tone: number };

// The background city: small lots packed into each block. Inside the main district they stay low
// (and lower still in front of a landmark) so they add depth without hiding data; outside it the
// skyline climbs with distance.
export function fillerBuildings(layout: CityLayout, density = 1): Filler[] {
  const r = rng(layout.compact ? 77 : 41);
  const lots = Object.values(layout.lots);
  const out: Filler[] = [];
  const district: Rect = layout.compact ? { x0: -7, x1: 7, z0: -22, z1: 11 } : { x0: -13, x1: 10, z0: -14, z1: 7 };
  for (const b of cityBlocks()) {
    const inner = { x0: b.x0 + SIDEWALK, x1: b.x1 - SIDEWALK, z0: b.z0 + SIDEWALK, z1: b.z1 - SIDEWALK };
    let x = inner.x0;
    while (x < inner.x1 - 0.6) {
      const w = Math.min(inner.x1 - x, 1.1 + r() * 1.6);
      let z = inner.z0;
      while (z < inner.z1 - 0.6) {
        const d = Math.min(inner.z1 - z, 1.1 + r() * 1.6);
        const cx = x + w / 2, cz = z + d / 2;
        const keep = r() <= density;
        const nearLot = lots.some((l) => Math.abs(cx - l.x) < l.w / 2 + w / 2 + 0.5 && Math.abs(cz - l.z) < l.d / 2 + d / 2 + 0.5);
        const nearPlaza = Math.hypot(cx - PLAZA.x, cz - PLAZA.z) < PLAZA.r + 2.2;
        if (keep && !nearLot && !nearPlaza) {
          const dist = Math.hypot(cx, cz);
          let h: number;
          if (inRect(cx, cz, district)) {
            // anything between the camera and a landmark stays low
            const inFront = lots.some((l) => cz > l.z + 1 && Math.abs(cx - l.x) < l.w + 1.6);
            const behind = lots.some((l) => cz < l.z - 1.5);
            h = inFront ? 0.35 + r() * 0.5 : behind ? 0.8 + r() * 1.4 : 0.6 + r() * 0.9;
          } else if (cz > (layout.compact ? 11 : 7)) {
            h = 0.5 + r() * 1.1;                       // foreground: low rooftops
          } else {
            // a varied skyline that climbs away from the district: mid-rise near it, the odd tall
            // tower only well outside, so nothing crowds the landmarks
            const gap = Math.max(district.x0 - cx, cx - district.x1, district.z0 - cz, 0);
            const tall = gap > 8 && r() < 0.14;
            h = (tall ? 5 + r() * 6 : 1.0 + r() * 1.6) + gap * (0.06 + r() * 0.08) + Math.max(0, dist - 30) * 0.05;
          }
          out.push({ x: cx, z: cz, w: w - 0.25, d: d - 0.25, h: Math.min(h, 13), tone: r() });
        }
        z += d;
      }
      x += w;
    }
  }
  return out;
}

// Trees along the front avenue, the plaza and the riverfront; streetlights along every street
// near the district. Decorative only.
export function streetFurniture(layout: CityLayout): { trees: [number, number][]; lamps: [number, number][] } {
  const r = rng(9);
  const trees: [number, number][] = [];
  const lamps: [number, number][] = [];
  const lots = Object.values(layout.lots);
  const clear = (x: number, z: number) => !lots.some((l) => Math.abs(x - l.x) < l.w / 2 + 0.6 && Math.abs(z - l.z) < l.d / 2 + 0.6);
  // plaza ring
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    trees.push([PLAZA.x + Math.cos(a) * (PLAZA.r - 0.4), PLAZA.z + Math.sin(a) * (PLAZA.r - 0.4)]);
  }
  // avenues (both sidewalks), riverfront
  for (const z of Z_STREETS) {
    for (let x = -30; x <= 30; x += 2.2) {
      if (x > RIVER.x0 - 0.6 && x < RIVER.x1 + 0.6) continue;
      for (const side of [-1, 1]) {
        const tz = z + side * (STREET_HALF + 0.28);
        if (Math.abs(z - 5.2) < 0.1 || r() < 0.35) { if (clear(x, tz)) trees.push([x + (r() - 0.5) * 0.3, tz]); }
        if (Math.abs(x % 4.4) < 1.2 && Math.abs(z) < 22) lamps.push([x, z - side * (STREET_HALF + 0.18)]);
      }
    }
  }
  for (const x of X_STREETS) {
    for (let z = -30; z <= 14; z += 4.4) {
      if (Math.abs(x) < 24) { lamps.push([x + STREET_HALF + 0.18, z]); lamps.push([x - STREET_HALF - 0.18, z + 2.2]); }
    }
  }
  for (let z = -40; z <= 20; z += 1.8) { trees.push([RIVER.x0 - 0.45, z]); trees.push([RIVER.x1 + 0.45, z + 0.9]); }
  return { trees, lamps };
}

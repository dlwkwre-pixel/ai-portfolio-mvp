"use client";

import { useMemo } from "react";
import * as THREE from "three";
import { CITY_COLORS, EdgeLights, GroundGlow, Halos, LANDMARK_SKIN, Ledge, MergedBoxes, Podium, RoofKit, Shaft, Uplight, landmarkGlass, type BoxSpec } from "./city-kit";
import {
  DIMENSION_ORDER, bandColor, beaconColor, buildingHeight, towerHeight,
  type DimensionKey, type RegimeLevel,
} from "@/lib/regime/city-mapping";

// The landmarks. Each has a base (stone podium, lit storefronts), a middle (facade with inset
// windows and floor lines, glass tinted by its score color, score-colored edge lights) and a
// crown. Height is the score; color is the score band. Every number is also shown in HTML.

// Composite weights from lib/market-data/regime.ts computeCompositeScore — fixed, so each
// band of the Regime Tower is exactly its dimension's share of the overall score.
export const REGIME_WEIGHTS: Record<DimensionKey, number> = {
  macro: 0.28, growth: 0.22, volatility: 0.18, liquidity: 0.14, inflation: 0.08, geopolitical: 0.10,
};

const PODIUM_H = 0.6;
// score color softened toward warm white, so lit rooms glow in the band's color without going garish
function roomGlow(c: string): string { return "#" + new THREE.Color(c).lerp(new THREE.Color("#fff1dc"), 0.38).getHexString(); }
// The city's vertical scale: score heights (city-mapping) stretched so towers read as towers.
export const TOWER_SCALE = 1.3;
export const BUILDING_SCALE = 1.45;

// ── the Regime Tower ──────────────────────────────────────────────────────────
// Six stacked bands, bottom to top in the score's own order (macro … geopolitical). Band height =
// the dimension's weight; band glass + edge light = that dimension's score color. The crown
// beacon is the overall level color.
export function RegimeTower({ score, level, dims }: { score: number; level: RegimeLevel; dims: Record<DimensionKey, number> }) {
  const shaft = towerHeight(score) * TOWER_SCALE;
  const beacon = beaconColor(level);
  const bands = useMemo(() => DIMENSION_ORDER.map((k, i) => {
    const below = DIMENSION_ORDER.slice(0, i).reduce((s, j) => s + REGIME_WEIGHTS[j], 0);
    return { key: k, y0: PODIUM_H + shaft * below, h: shaft * REGIME_WEIGHTS[k], w: 1.8 - i * 0.09, color: bandColor(dims[k] ?? 50) };
  }), [shaft, dims]);
  const top = PODIUM_H + shaft;
  const crownW = bands[bands.length - 1].w - 0.2;
  return (
    <group>
      <Podium w={2.6} d={2.6} h={PODIUM_H} />
      <GroundGlow r={2.6} color={beacon} opacity={0.55} />
      {bands.map((b, i) => (
        <group key={b.key}>
          {/* rooms lit in the band's score color: the band reads as colored light, not tinted mud */}
          {/* each band: sleek glass, rooms lit in the band's score color */}
          <Shaft y={b.y0} w={b.w} d={b.w} h={b.h - 0.06} glass={landmarkGlass(b.color)} wall={LANDMARK_SKIN.wall} lit={0.55} litColor={roomGlow(b.color)} seed={70 + i} bay={0.4} floor={0.32} frame={[0.03, 0.2]} />
          <Uplight w={b.w} d={b.w} y0={b.y0} h={b.h - 0.06} color={b.color} opacity={0.2} />
          <EdgeLights w={b.w} d={b.w} y0={b.y0} y1={b.y0 + b.h - 0.06} color={b.color} intensity={2.6} />
          <Ledge w={b.w} d={b.w} y={b.y0 + b.h - 0.08} color={CITY_COLORS.concrete} />
          {/* a glowing belt in the band's score color: the stripe you read the tower by */}
          <mesh position={[0, b.y0 + b.h - 0.14, 0]}>
            <boxGeometry args={[b.w + 0.05, 0.09, b.w + 0.05]} />
            <meshStandardMaterial color={b.color} emissive={b.color} emissiveIntensity={2.2} toneMapped={false} />
          </mesh>
        </group>
      ))}
      {/* crown: a lantern, a slim spire and the level beacon */}
      <group position={[0, top, 0]}>
        <mesh position={[0, 0.28, 0]} castShadow>
          <boxGeometry args={[crownW, 0.5, crownW]} />
          <meshStandardMaterial color={CITY_COLORS.steelLight} roughness={0.35} metalness={0.6} />
        </mesh>
        {[[0, crownW / 2 + 0.004, 0], [0, -crownW / 2 - 0.004, Math.PI], [crownW / 2 + 0.004, 0, Math.PI / 2], [-crownW / 2 - 0.004, 0, -Math.PI / 2]].map(([x, z, ry], i) => (
          <mesh key={i} position={[x, 0.3, z]} rotation={[0, ry, 0]}>
            <planeGeometry args={[crownW * 0.8, 0.3]} />
            <meshStandardMaterial color={beacon} emissive={beacon} emissiveIntensity={1.8} toneMapped={false} />
          </mesh>
        ))}
        <mesh position={[0, 0.62, 0]} castShadow>
          <cylinderGeometry args={[crownW * 0.32, crownW * 0.45, 0.24, 8]} />
          <meshStandardMaterial color={CITY_COLORS.steel} roughness={0.4} metalness={0.6} />
        </mesh>
        <mesh position={[0, 1.25, 0]}>
          <cylinderGeometry args={[0.025, 0.05, 1.1, 6]} />
          <meshStandardMaterial color={CITY_COLORS.steelLight} metalness={0.7} roughness={0.3} />
        </mesh>
        <mesh position={[0, 1.84, 0]}>
          <sphereGeometry args={[0.09, 16, 12]} />
          <meshBasicMaterial color={beacon} toneMapped={false} />
        </mesh>
        <Halos points={[[0, 1.84, 0]]} color={beacon} size={1.4} />
      </group>
    </group>
  );
}
export function regimeTowerTop(score: number): number { return PODIUM_H + towerHeight(score) * TOWER_SCALE + 1.95; }

// ── Stability ────────────────────────────────────────────────────────────────
// A broad tower wearing a steel exoskeleton that sits flush on its faces: columns at every bay
// line, belts at every mega-floor, and chevron diagonals that run exactly corner to corner of
// each cell (computed from the cell, so they never overshoot the walls).
function Exoskeleton({ w, d, y0, h, color, edge }: { w: number; d: number; y0: number; h: number; color: string; edge: string }) {
  const parts = useMemo(() => {
    const t = 0.06, off = t / 2 + 0.004;
    const levels = Math.max(2, Math.round(h / 1.0));
    const segH = h / levels;
    type Beam = { p: [number, number, number]; r: [number, number, number]; s: [number, number, number] };
    const out: Beam[] = [];
    const face = (len: number, bays: number, place: (u: number, y: number) => [number, number, number], ry: number) => {
      const bw = len / bays;
      for (let b = 0; b <= bays; b++) out.push({ p: place(-len / 2 + b * bw, y0 + h / 2), r: [0, ry, 0], s: [t, h, t] });   // columns
      for (let l = 0; l <= levels; l++) out.push({ p: place(0, y0 + l * segH), r: [0, ry, 0], s: [len + t, t * 0.8, t] }); // belts
      for (let b = 0; b < bays; b++) for (let l = 0; l < levels; l++) {
        const cx = -len / 2 + (b + 0.5) * bw, cy = y0 + (l + 0.5) * segH;
        const diag = Math.hypot(bw, segH) - t * 0.6, ang = Math.atan2(segH, bw) * ((b + l) % 2 ? 1 : -1);
        out.push({ p: place(cx, cy), r: [0, ry, ang], s: [diag, t * 0.75, t * 0.75] });
      }
    };
    face(w, 3, (u, y) => [u, y, d / 2 + off], 0);
    face(w, 3, (u, y) => [-u, y, -d / 2 - off], Math.PI);
    face(d, 2, (u, y) => [w / 2 + off, y, -u], Math.PI / 2);
    face(d, 2, (u, y) => [-w / 2 - off, y, u], -Math.PI / 2);
    return out;
  }, [w, d, y0, h]);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.65 }), [color]);
  const boxes = useMemo<BoxSpec[]>(() => parts.map((b) => ({ p: b.p, s: b.s, r: b.r, order: "YXZ" })), [parts]);
  return (
    <group>
      <MergedBoxes boxes={boxes} material={mat} />
      <EdgeLights w={w + 0.14} d={d + 0.14} y0={y0} y1={y0 + h} color={edge} intensity={2.4} />
    </group>
  );
}

export function StabilityTower({ score, w, d }: { score: number; w: number; d: number }) {
  const total = buildingHeight(score) * BUILDING_SCALE;
  const tint = bandColor(score);
  const podium = 0.5, crown = 0.42;
  const shaftH = Math.max(0.8, total - podium - crown);
  return (
    <group>
      <Podium w={w + 0.3} d={d + 0.3} h={podium} />
      <GroundGlow r={Math.max(w, d) * 1.15} color={tint} />
      <Shaft y={podium} w={w} d={d} h={shaftH} glass={landmarkGlass(tint)} wall={LANDMARK_SKIN.wall} lit={LANDMARK_SKIN.lit} seed={31} bay={LANDMARK_SKIN.bay} floor={LANDMARK_SKIN.floor} frame={LANDMARK_SKIN.frame} />
      <Uplight w={w + 0.14} d={d + 0.14} y0={podium} h={shaftH * 0.75} color={tint} />
      <Exoskeleton w={w} d={d} y0={podium} h={shaftH} color={CITY_COLORS.steelLight} edge={tint} />
      {/* crown: a set-back mechanical floor with louvres, then roof equipment */}
      <group position={[0, podium + shaftH, 0]}>
        <Ledge w={w + 0.14} d={d + 0.14} y={0} />
        <mesh position={[0, 0.08 + crown / 2, 0]} castShadow>
          <boxGeometry args={[w * 0.72, crown, d * 0.72]} />
          <meshStandardMaterial color={CITY_COLORS.concreteDark} roughness={0.7} />
        </mesh>
        {Array.from({ length: 6 }, (_, i) => (
          <mesh key={i} position={[0, 0.14 + i * (crown / 6), d * 0.36 + 0.005]}>
            <boxGeometry args={[w * 0.66, 0.02, 0.02]} />
            <meshStandardMaterial color={CITY_COLORS.steel} metalness={0.5} roughness={0.5} />
          </mesh>
        ))}
        <RoofKit w={w * 0.72} d={d * 0.72} y={0.08 + crown} seed={31} />
      </group>
    </group>
  );
}
export function stabilityTop(score: number): number { return buildingHeight(score) * BUILDING_SCALE + 0.5; }

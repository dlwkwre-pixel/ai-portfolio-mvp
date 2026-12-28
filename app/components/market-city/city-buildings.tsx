"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CITY_COLORS, EdgeLights, GroundGlow, Halos, LANDMARK_SKIN, Ledge, LightFins, MergedBoxes, Podium, RadialShaft, RoofKit, Shaft, Uplight, landmarkGlass, tintGlass, type BoxSpec } from "./city-kit";

const SKIN = { wall: LANDMARK_SKIN.wall, lit: LANDMARK_SKIN.lit, bay: LANDMARK_SKIN.bay, floor: LANDMARK_SKIN.floor, frame: LANDMARK_SKIN.frame };
import { BUILDING_SCALE } from "./city-landmarks";
import { RIVER, SIDEWALK, STREET_HALF, X_STREETS } from "@/lib/regime/city-layout";
import { bandColor, buildingHeight } from "@/lib/regime/city-mapping";

// The other five dimension landmarks. Same rules as the Regime Tower and Stability: base, middle,
// crown; total height = the score (buildingHeight × BUILDING_SCALE); glass tint + edge lights =
// the score band color. Each has a silhouette you can tell apart at a glance.

type Props = { score: number; w: number; d: number };
export const landmarkHeight = (score: number) => buildingHeight(score) * BUILDING_SCALE;

function steel(light = false) {
  return <meshStandardMaterial color={light ? CITY_COLORS.steelLight : CITY_COLORS.steel} roughness={0.45} metalness={0.6} />;
}

// ── Macro: a columned civic hall with its tower rising behind ─────────────────
export function MacroHall({ score, w, d }: Props) {
  const total = landmarkHeight(score);
  const tint = bandColor(score);
  const hallH = Math.min(1.5, total * 0.4), hallD = d * 0.55;
  const towerW = w * 0.56, towerD = d * 0.5, towerZ = -d / 2 + towerD / 2;
  const crown = 0.5, towerH = Math.max(1, total - crown);
  const cols = 6;
  const pediment = useMemo(() => {
    const s = new THREE.Shape([new THREE.Vector2(-w * 0.43, 0), new THREE.Vector2(w * 0.43, 0), new THREE.Vector2(0, 0.34)]);
    return new THREE.ExtrudeGeometry(s, { depth: 0.3, bevelEnabled: false });
  }, [w]);
  useLayoutEffect(() => () => pediment.dispose(), [pediment]);
  return (
    <group>
      <GroundGlow r={Math.max(w, d) * 1.1} color={tint} />
      {/* the hall, across the front */}
      <group position={[0, 0, d / 2 - hallD / 2]}>
        {/* steps */}
        {[0, 1, 2].map((i) => (
          <mesh key={i} position={[0, 0.04 + i * 0.07, hallD / 2 + 0.3 - i * 0.09]} receiveShadow castShadow>
            <boxGeometry args={[w * 0.78 - i * 0.08, 0.08, 0.22]} />
            <meshStandardMaterial color={CITY_COLORS.stone} roughness={0.85} />
          </mesh>
        ))}
        <mesh position={[0, 0.2 + (hallH - 0.2) / 2, -0.1]} castShadow receiveShadow>
          <boxGeometry args={[w, hallH - 0.2, hallD - 0.2]} />
          <meshStandardMaterial color={CITY_COLORS.stone} roughness={0.8} />
        </mesh>
        {/* lit tall windows behind the colonnade */}
        {Array.from({ length: cols - 1 }, (_, i) => (
          <mesh key={i} position={[(-w * 0.36) + (i + 0.5) * (w * 0.72 / (cols - 1)), 0.2 + hallH * 0.42, hallD / 2 - 0.199]}>
            <planeGeometry args={[0.18, hallH * 0.5]} />
            <meshStandardMaterial color={CITY_COLORS.lit} emissive={CITY_COLORS.lit} emissiveIntensity={0.85} />
          </mesh>
        ))}
        {/* colonnade */}
        {Array.from({ length: cols }, (_, i) => {
          const x = -w * 0.36 + i * (w * 0.72 / (cols - 1));
          return (
            <group key={i} position={[x, 0.2, hallD / 2 + 0.05]}>
              <mesh position={[0, (hallH - 0.35) / 2 + 0.04, 0]} castShadow><cylinderGeometry args={[0.065, 0.075, hallH - 0.35, 10]} /><meshStandardMaterial color="#d8d2c4" roughness={0.6} /></mesh>
              <mesh position={[0, 0.03, 0]}><boxGeometry args={[0.18, 0.06, 0.18]} /><meshStandardMaterial color="#cfc8b8" /></mesh>
              <mesh position={[0, hallH - 0.3, 0]}><boxGeometry args={[0.18, 0.06, 0.18]} /><meshStandardMaterial color="#cfc8b8" /></mesh>
            </group>
          );
        })}
        {/* entablature + pediment */}
        <mesh position={[0, 0.2 + hallH - 0.22, hallD / 2 - 0.02]} castShadow>
          <boxGeometry args={[w * 0.84, 0.14, 0.34]} />
          <meshStandardMaterial color="#d2cbbb" roughness={0.7} />
        </mesh>
        <mesh geometry={pediment} position={[0, 0.2 + hallH - 0.15, hallD / 2 - 0.17]} castShadow>
          <meshStandardMaterial color="#d8d2c4" roughness={0.7} />
        </mesh>
        {/* score-colored light along the cornice */}
        <mesh position={[0, 0.2 + hallH - 0.3, hallD / 2 + 0.14]}>
          <boxGeometry args={[w * 0.84, 0.035, 0.03]} />
          <meshStandardMaterial color={tint} emissive={tint} emissiveIntensity={2.2} toneMapped={false} />
        </mesh>
      </group>
      {/* the tower behind */}
      <group position={[0, 0, towerZ]}>
        <Shaft w={towerW} d={towerD} h={towerH} glass={landmarkGlass(tint)} seed={11} {...SKIN} />
        <Uplight w={towerW} d={towerD} y0={hallH} h={(towerH - hallH) * 0.8} color={tint} />
        <LightFins w={towerW} d={towerD} y0={hallH} h={towerH - hallH} color={tint} perFace={1} />
        <EdgeLights w={towerW} d={towerD} y0={hallH} y1={towerH} color={tint} />
        <group position={[0, towerH, 0]}>
          <Ledge w={towerW} d={towerD} y={0} />
          {/* stepped stone crown with a lit lantern */}
          <mesh position={[0, 0.08 + 0.15, 0]} castShadow><boxGeometry args={[towerW * 0.78, 0.3, towerD * 0.78]} /><meshStandardMaterial color={CITY_COLORS.stone} roughness={0.8} /></mesh>
          <mesh position={[0, 0.38 + 0.1, 0]}><boxGeometry args={[towerW * 0.46, 0.2, towerD * 0.46]} /><meshStandardMaterial color={CITY_COLORS.lit} emissive={CITY_COLORS.lit} emissiveIntensity={1.2} /></mesh>
          <mesh position={[0, 0.58 + 0.05, 0]} castShadow><boxGeometry args={[towerW * 0.52, 0.06, towerD * 0.52]} /><meshStandardMaterial color={CITY_COLORS.stone} /></mesh>
          <mesh position={[0, 0.75, 0]}><coneGeometry args={[towerW * 0.2, 0.3, 4]} /><meshStandardMaterial color={CITY_COLORS.concreteDark} /></mesh>
        </group>
      </group>
    </group>
  );
}

// ── Growth: a stepped tower whose top floors are still being built, with a tower crane ──
function Crane({ height, jib }: { height: number; jib: number }) {
  const seg = 0.34, n = Math.max(3, Math.round(height / seg)), s = 0.16;
  const yellow = "#f2b530";
  const latticeMat = useMemo(() => new THREE.MeshStandardMaterial({ color: yellow, roughness: 0.5 }), []);
  useLayoutEffect(() => () => latticeMat.dispose(), [latticeMat]);
  // lattice mast: 4 chords + zig-zag lacing on each face, merged into one mesh
  const lattice = useMemo<BoxSpec[]>(() => {
    const out: BoxSpec[] = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => ({ p: [a * s / 2, height / 2, b * s / 2], s: [0.03, height, 0.03] }));
    const sh = height / n;
    for (let i = 0; i < n; i++) for (const ry of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      out.push({ p: [Math.sin(ry) * s / 2, (i + 0.5) * sh, Math.cos(ry) * s / 2], s: [Math.hypot(s, sh), 0.012, 0.012], r: [0, ry, (i % 2 ? 1 : -1) * Math.atan2(sh, s)], order: "YXZ" });
    }
    return out;
  }, [height, n]);
  return (
    <group>
      <MergedBoxes boxes={lattice} material={latticeMat} />
      {/* slewing unit, cab, jib, counter-jib, counterweights, A-frame, hook */}
      <group position={[0, height, 0]}>
        <mesh position={[0, 0.05, 0]}><boxGeometry args={[0.24, 0.1, 0.24]} /><meshStandardMaterial color={yellow} /></mesh>
        <mesh position={[0.17, 0.02, 0.1]}><boxGeometry args={[0.14, 0.14, 0.12]} /><meshStandardMaterial color="#d9d4c7" /></mesh>
        <mesh position={[0.2, 0.03, 0.163]}><planeGeometry args={[0.1, 0.08]} /><meshStandardMaterial color={CITY_COLORS.lit} emissive={CITY_COLORS.lit} emissiveIntensity={1} /></mesh>
        <mesh position={[jib / 2, 0.14, 0]}><boxGeometry args={[jib, 0.09, 0.09]} /><meshStandardMaterial color={yellow} emissive={yellow} emissiveIntensity={0.25} /></mesh>
        <mesh position={[-0.55, 0.14, 0]}><boxGeometry args={[1.1, 0.07, 0.1]} /><meshStandardMaterial color={yellow} /></mesh>
        <mesh position={[-0.95, 0.05, 0]} castShadow><boxGeometry args={[0.26, 0.16, 0.16]} /><meshStandardMaterial color={CITY_COLORS.concreteDark} /></mesh>
        <mesh position={[0, 0.42, 0]}><coneGeometry args={[0.08, 0.5, 4]} /><meshStandardMaterial color={yellow} /></mesh>
        {/* pendant lines from the A-frame to the jib tip and counter-jib */}
        {[[jib * 0.8, 0.14], [-1.0, 0.14]].map(([x, y], i) => {
          const dx = x, dy = y - 0.62, len = Math.hypot(dx, dy);
          return <mesh key={i} position={[x / 2, (0.62 + y) / 2, 0]} rotation={[0, 0, Math.atan2(dy, dx)]}><boxGeometry args={[len, 0.008, 0.008]} /><meshStandardMaterial color="#555" /></mesh>;
        })}
        <mesh position={[jib * 0.62, -0.5, 0]}><boxGeometry args={[0.006, 1.2, 0.006]} /><meshStandardMaterial color="#444" /></mesh>
        <mesh position={[jib * 0.62, -1.12, 0]}><boxGeometry args={[0.07, 0.06, 0.05]} /><meshStandardMaterial color={yellow} /></mesh>
        {/* aviation light */}
        <mesh position={[jib, 0.2, 0]}><sphereGeometry args={[0.03, 8, 6]} /><meshBasicMaterial color="#ff4a3d" toneMapped={false} /></mesh>
      </group>
    </group>
  );
}

export function GrowthTower({ score, w, d }: Props) {
  const total = landmarkHeight(score);
  const tint = bandColor(score);
  const podium = 0.5;
  const body = Math.max(1.2, total - podium);
  const tiers = [{ f: 0.46, s: 1 }, { f: 0.3, s: 0.8 }];
  const built = tiers.reduce((a, t) => a + t.f, 0);
  const frameH = body * (1 - built);           // the top tier: under construction
  const tierParts = tiers.map((t, i) => ({
    h: body * t.f, tw: w * t.s, td: d * t.s, i,
    y0: podium + body * tiers.slice(0, i).reduce((a, x) => a + x.f, 0),
  }));
  const topW = w * 0.62, topD = d * 0.62, topY = podium + body * built;
  const floors = Math.max(2, Math.round(frameH / 0.3));
  return (
    <group>
      <Podium w={w + 0.3} d={d + 0.3} h={podium} />
      <GroundGlow r={Math.max(w, d) * 1.15} color={tint} />
      {tierParts.map((t) => (
        <group key={t.i}>
          <Shaft y={t.y0} w={t.tw} d={t.td} h={t.h - 0.04} glass={landmarkGlass(tint)} seed={20 + t.i} {...SKIN} />
          <Uplight w={t.tw} d={t.td} y0={t.y0} h={(t.h - 0.04) * 0.8} color={tint} opacity={t.i ? 0.26 : 0.34} />
          <LightFins w={t.tw} d={t.td} y0={t.y0} h={t.h - 0.04} color={tint} perFace={t.i ? 1 : 2} />
          <EdgeLights w={t.tw} d={t.td} y0={t.y0} y1={t.y0 + t.h - 0.04} color={tint} />
          <Ledge w={t.tw} d={t.td} y={t.y0 + t.h - 0.05} />
        </group>
      ))}
      {/* top tier: bare frame — columns, floor slabs, a part-clad lower half, work lights */}
      <group position={[0, topY, 0]}>
        {[[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1]].map(([a, b], i) => (
          <mesh key={i} position={[a * (topW / 2 - 0.03), frameH / 2, b * (topD / 2 - 0.03)]} castShadow><boxGeometry args={[0.06, frameH, 0.06]} /><meshStandardMaterial color={CITY_COLORS.concrete} roughness={0.8} /></mesh>
        ))}
        {Array.from({ length: floors + 1 }, (_, i) => (
          <mesh key={i} position={[0, (i / floors) * frameH, 0]} castShadow receiveShadow><boxGeometry args={[topW, 0.05, topD]} /><meshStandardMaterial color={CITY_COLORS.concreteDark} roughness={0.85} /></mesh>
        ))}
        <Shaft y={0} w={topW - 0.04} d={topD - 0.04} h={frameH * 0.4} glass={landmarkGlass(tint)} seed={29} {...SKIN} lit={0.2} />
        {/* safety netting on one side, work lights inside */}
        <mesh position={[topW / 2 + 0.005, frameH * 0.7, 0]} rotation={[0, Math.PI / 2, 0]}>
          <planeGeometry args={[topD, frameH * 0.55]} />
          <meshStandardMaterial color="#4f6a5a" transparent opacity={0.55} side={THREE.DoubleSide} />
        </mesh>
        <Halos points={[[0, frameH * 0.62, 0], [-topW * 0.2, frameH * 0.85, topD * 0.1]]} color="#fff3d6" size={0.5} />
      </group>
      <group position={[topW * 0.28, topY, -topD * 0.12]} scale={1.35}>
        <Crane height={(frameH + 1.25) / 1.35} jib={1.9} />
      </group>
    </group>
  );
}

// ── Liquidity: a curved glass tower on the river, with a canal flowing past its door ──
function useFlowTexture(len: number) {
  const tex = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 64; c.height = 256;
    const g = c.getContext("2d")!;
    g.fillStyle = "#1f4d5a"; g.fillRect(0, 0, 64, 256);
    for (let i = 0; i < 40; i++) {
      g.strokeStyle = `rgba(190,225,235,${0.08 + (i % 5) * 0.03})`;
      g.lineWidth = 1 + (i % 3);
      const x = (i * 37) % 64, y = (i * 61) % 256;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + 6, y + 18); g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.repeat.set(1, len / 1.2);
    return t;
  }, [len]);
  useLayoutEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

// Decorative: the water drifts slowly (paused with reduced motion; not data).
function FlowingWater({ len, width, still }: { len: number; width: number; still: boolean }) {
  const tex = useFlowTexture(len);
  const mat = useRef<THREE.MeshStandardMaterial>(null);
  useFrame((_, dt) => {
    if (still || !mat.current?.map) return;
    mat.current.map.offset.y -= dt * 0.08;
  });
  return (
    <mesh rotation={[-Math.PI / 2, 0, Math.PI / 2]} raycast={() => {}}>
      <planeGeometry args={[width, len]} />
      <meshStandardMaterial ref={mat} map={tex} roughness={0.08} metalness={0.6} envMapIntensity={1.3} />
    </mesh>
  );
}

export function LiquidityTower({ score, w, d, lotX, still = false }: Props & { lotX: number; still?: boolean }) {
  // the canal reaches the river unless a street is in the way (phone layout): then it ends in a basin
  const streetAhead = X_STREETS.find((x) => x > lotX + w / 2 && x < RIVER.x0);
  const total = landmarkHeight(score);
  const tint = bandColor(score);
  const r = Math.min(w, d) / 2 - 0.08, podium = 0.4, crown = 0.5;
  const shaftH = Math.max(1, total - podium - crown);
  // the canal runs from the building's front-right corner to the river (never through the tower)
  const canalZ = d / 2 + 0.42, canalX0 = -w / 2, canalX1 = (streetAhead != null ? streetAhead - STREET_HALF - SIDEWALK : RIVER.x0) - lotX;
  const edgeMat = useMemo(() => new THREE.MeshStandardMaterial({ color: tint, emissive: tint, emissiveIntensity: 2.4, toneMapped: false }), [tint]);
  useLayoutEffect(() => () => edgeMat.dispose(), [edgeMat]);
  return (
    <group>
      <GroundGlow r={Math.max(w, d) * 1.15} color={tint} />
      {/* round stone base */}
      <mesh position={[0, podium / 2, 0]} castShadow receiveShadow><cylinderGeometry args={[r + 0.18, r + 0.22, podium, 32]} /><meshStandardMaterial color={CITY_COLORS.stone} roughness={0.8} /></mesh>
      <mesh position={[0, podium * 0.45, 0]}><cylinderGeometry args={[r + 0.225, r + 0.225, podium * 0.4, 32, 1, true]} /><meshStandardMaterial color={CITY_COLORS.lit} emissive={CITY_COLORS.lit} emissiveIntensity={0.7} transparent opacity={0.9} /></mesh>
      {/* the curved glass tower, slightly tapered */}
      <RadialShaft y={podium} r={r} topR={r * 0.86} h={shaftH} glass={landmarkGlass(tint)} wall={LANDMARK_SKIN.wall} lit={LANDMARK_SKIN.lit} seed={41} segments={36} bay={0.42} floor={LANDMARK_SKIN.floor} frame={[0.03, 0.22]} />
      <Uplight w={r * 2} d={r * 2} y0={podium} h={shaftH * 0.75} color={tint} round />
      {/* vertical light fins (score color) */}
      {[0, 1, 2, 3, 4, 5].map((i) => {
        const a = (i / 6) * Math.PI * 2 + 0.3, rr = r * 0.93 + 0.03;
        return <mesh key={i} position={[Math.cos(a) * rr, podium + shaftH / 2, Math.sin(a) * rr]} rotation={[0, -a, 0]} material={edgeMat}><boxGeometry args={[0.04, shaftH, 0.04]} /></mesh>;
      })}
      <mesh position={[0, podium + shaftH, 0]} rotation={[Math.PI / 2, 0, 0]} material={edgeMat}><torusGeometry args={[r * 0.86 + 0.02, 0.03, 8, 40]} /></mesh>
      {/* crown: a sloped glass cap */}
      <mesh position={[0, podium + shaftH + crown / 2, 0]} castShadow>
        <cylinderGeometry args={[r * 0.3, r * 0.86, crown, 32]} />
        <meshStandardMaterial color={tintGlass(tint, 0.3)} roughness={0.1} metalness={0.7} />
      </mesh>
      {/* canal to the river */}
      <group position={[(canalX0 + canalX1) / 2, 0.03, canalZ]}>
        <FlowingWater len={canalX1 - canalX0} width={0.5} still={still} />
        {[-1, 1].map((s) => (
          <mesh key={s} position={[0, 0.03, s * 0.28]}><boxGeometry args={[canalX1 - canalX0, 0.08, 0.06]} /><meshStandardMaterial color={CITY_COLORS.concreteDark} /></mesh>
        ))}
        {/* footbridge to the door */}
        <mesh position={[canalX0 + (canalX1 - canalX0) * 0.25 - (canalX0 + canalX1) / 2, 0.07, 0]} castShadow><boxGeometry args={[0.3, 0.05, 0.64]} /><meshStandardMaterial color={CITY_COLORS.steelLight} metalness={0.4} /></mesh>
      </group>
    </group>
  );
}

// ── Inflation: a slim tower with a gauge built into its face ─────────────────
// The needle points at the score (left = unfavorable … right = favorable), on a dial painted
// with the same red / amber / green bands.
function Gauge({ score, radius }: { score: number; radius: number }) {
  const a0 = Math.PI * 1.1, a1 = -Math.PI * 0.1;   // sweep from lower-left over the top to lower-right
  const at = (s: number) => a0 + (a1 - a0) * (Math.max(0, Math.min(100, s)) / 100);
  const arcs: { from: number; to: number; color: string }[] = [
    { from: 0, to: 45, color: bandColor(10) }, { from: 45, to: 65, color: bandColor(55) }, { from: 65, to: 100, color: bandColor(90) },
  ];
  const needle = at(score);
  return (
    <group>
      <mesh position={[0, 0, -0.01]}><circleGeometry args={[radius * 1.12, 40]} /><meshStandardMaterial color="#1d2a30" roughness={0.4} metalness={0.3} /></mesh>
      {arcs.map((a) => {
        const s = at(a.to), e = at(a.from);
        return (
          <mesh key={a.from} position={[0, 0, 0.002]}>
            <ringGeometry args={[radius * 0.82, radius, 32, 1, s, e - s]} />
            <meshStandardMaterial color={a.color} emissive={a.color} emissiveIntensity={1.6} toneMapped={false} side={THREE.DoubleSide} />
          </mesh>
        );
      })}
      {Array.from({ length: 11 }, (_, i) => {
        const a = at(i * 10);
        return <mesh key={i} position={[Math.cos(a) * radius * 0.72, Math.sin(a) * radius * 0.72, 0.003]} rotation={[0, 0, a]}><planeGeometry args={[radius * 0.12, 0.012]} /><meshBasicMaterial color="#e8eef0" toneMapped={false} /></mesh>;
      })}
      <mesh position={[Math.cos(needle) * radius * 0.36, Math.sin(needle) * radius * 0.36, 0.006]} rotation={[0, 0, needle]}>
        <planeGeometry args={[radius * 0.78, 0.035]} />
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </mesh>
      <mesh position={[0, 0, 0.008]}><circleGeometry args={[0.05, 16]} /><meshBasicMaterial color="#ffffff" toneMapped={false} /></mesh>
    </group>
  );
}

export function InflationTower({ score, w, d }: Props) {
  const total = landmarkHeight(score);
  const tint = bandColor(score);
  const podium = 0.45, crown = 0.7;
  const shaftH = Math.max(1.2, total - podium - crown);
  const gaugeR = Math.min(w * 0.38, 0.55);
  const gaugeY = podium + shaftH * 0.72;
  return (
    <group>
      <Podium w={w + 0.26} d={d + 0.26} h={podium} />
      <GroundGlow r={Math.max(w, d) * 1.2} color={tint} />
      <Shaft y={podium} w={w} d={d} h={shaftH} glass={landmarkGlass(tint)} seed={51} {...SKIN} bay={0.4} />
      <Uplight w={w} d={d} y0={podium} h={shaftH * 0.7} color={tint} />
      <LightFins w={w} d={d} y0={podium} h={shaftH * 0.55} color={tint} perFace={1} crown={false} />
      <EdgeLights w={w} d={d} y0={podium} y1={podium + shaftH} color={tint} />
      {/* the gauge housing: a frame set into the front face */}
      <mesh position={[0, gaugeY, d / 2 + 0.02]} castShadow><boxGeometry args={[gaugeR * 2.5, gaugeR * 2.5, 0.06]} /><meshStandardMaterial color={CITY_COLORS.steel} metalness={0.5} roughness={0.4} /></mesh>
      <group position={[0, gaugeY, d / 2 + 0.056]}><Gauge score={score} radius={gaugeR} /></group>
      {/* crown: a slim set-back top with a spire */}
      <group position={[0, podium + shaftH, 0]}>
        <Ledge w={w} d={d} y={0} />
        <mesh position={[0, 0.08 + 0.22, 0]} castShadow><boxGeometry args={[w * 0.7, 0.44, d * 0.7]} /><meshStandardMaterial color={CITY_COLORS.concreteDark} roughness={0.6} /></mesh>
        <mesh position={[0, 0.08 + 0.32, d * 0.35 + 0.004]}><planeGeometry args={[w * 0.6, 0.06]} /><meshStandardMaterial color={tint} emissive={tint} emissiveIntensity={2} toneMapped={false} /></mesh>
        <mesh position={[0, 0.52 + 0.3, 0]}><cylinderGeometry args={[0.015, 0.04, 0.6, 6]} />{steel(true)}</mesh>
      </group>
    </group>
  );
}

// ── Geopolitical: a communications tower — a building, a lattice mast, a globe and dishes ──
function Dish({ size, rotY, tilt }: { size: number; rotY: number; tilt: number }) {
  return (
    <group rotation={[0, rotY, 0]}>
      <group position={[0, 0, size * 0.55]} rotation={[Math.PI / 2 - tilt, 0, 0]}>
        <mesh castShadow><sphereGeometry args={[size, 18, 8, 0, Math.PI * 2, 0, Math.PI * 0.32]} /><meshStandardMaterial color="#dfe4e6" roughness={0.5} side={THREE.DoubleSide} /></mesh>
        <mesh position={[0, size * 0.55, 0]}><cylinderGeometry args={[0.008, 0.008, size * 0.9, 4]} />{steel()}</mesh>
      </group>
    </group>
  );
}

export function GeoTower({ score, w, d, still = false }: Props & { still?: boolean }) {
  const total = landmarkHeight(score);
  const tint = bandColor(score);
  const podium = 0.45;
  const shaftH = Math.max(1, total - podium);
  const mastH = 1.35, mastW = 0.3;
  const globe = useRef<THREE.Group>(null);
  // decorative slow turn (not data); off with reduced motion
  useFrame((_, dt) => { if (!still && globe.current) globe.current.rotation.y += dt * 0.15; });
  const top = podium + shaftH;
  return (
    <group>
      <Podium w={w + 0.26} d={d + 0.26} h={podium} />
      <GroundGlow r={Math.max(w, d) * 1.2} color={tint} />
      <Shaft y={podium} w={w} d={d} h={shaftH} glass={landmarkGlass(tint)} seed={61} {...SKIN} />
      <Uplight w={w} d={d} y0={podium} h={shaftH * 0.8} color={tint} />
      <LightFins w={w} d={d} y0={podium} h={shaftH} color={tint} perFace={2} />
      <EdgeLights w={w} d={d} y0={podium} y1={top} color={tint} />
      <Ledge w={w} d={d} y={top} />
      <RoofKit w={w} d={d} y={top + 0.08} seed={61} tank={false} />
      {/* lattice mast */}
      <group position={[0, top + 0.08, 0]}>
        {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => (
          <mesh key={`${a}${b}`} position={[a * mastW / 2 * 0.6, mastH / 2, b * mastW / 2 * 0.6]} rotation={[b * 0.05, 0, -a * 0.05]}><boxGeometry args={[0.025, mastH, 0.025]} />{steel(true)}</mesh>
        ))}
        {Array.from({ length: 5 }, (_, i) => (
          <mesh key={i} position={[0, (i + 0.5) * (mastH / 5), 0]}><boxGeometry args={[mastW * (0.62 - i * 0.05), 0.02, mastW * (0.62 - i * 0.05)]} />{steel()}</mesh>
        ))}
        {/* dishes on two platforms */}
        <group position={[0, mastH * 0.35, 0]}>
          <Dish size={0.2} rotY={0.4} tilt={0.25} />
          <Dish size={0.16} rotY={2.6} tilt={0.15} />
        </group>
        <group position={[0, mastH * 0.62, 0]}>
          <Dish size={0.14} rotY={-1.2} tilt={0.3} />
        </group>
        {/* the globe: a lit core inside a turning wire sphere */}
        <group position={[0, mastH + 0.32, 0]}>
          <mesh><sphereGeometry args={[0.22, 20, 14]} /><meshStandardMaterial color={tintGlass(tint, 0.55)} emissive={tint} emissiveIntensity={0.6} roughness={0.3} /></mesh>
          <group ref={globe}>
            <mesh><sphereGeometry args={[0.3, 16, 10]} /><meshBasicMaterial color={tint} wireframe toneMapped={false} transparent opacity={0.85} /></mesh>
            <mesh rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.36, 0.012, 6, 40]} /><meshBasicMaterial color="#e8eef0" toneMapped={false} /></mesh>
          </group>
          <mesh position={[0, 0.5, 0]}><cylinderGeometry args={[0.008, 0.012, 0.4, 4]} />{steel(true)}</mesh>
          <mesh position={[0, 0.72, 0]}><sphereGeometry args={[0.03, 8, 6]} /><meshBasicMaterial color="#ff4a3d" toneMapped={false} /></mesh>
          <Halos points={[[0, 0.72, 0]]} color="#ff6a5a" size={0.45} />
        </group>
      </group>
    </group>
  );
}
export const GEO_EXTRA = 1.35 + 0.08 + 0.32 + 0.75;
export const GROWTH_EXTRA = 1.25 + 0.3;

"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import CityWeather from "./city-weather";
import {
  DIMENSION_LABELS, DIMENSION_ORDER, bandColor, beaconColor, buildingHeight, dimensionMeaning, litWindows, towerHeight, weatherFor,
  type DimensionKey, type RegimeLevel,
} from "@/lib/regime/city-mapping";

export type CitySelection = DimensionKey | "tower";

// The Market City: a low-poly city at night. The Regime Tower in the middle is the overall
// score; around it, one building per regime dimension, each with its own silhouette. Height and
// the share of lit windows are the score; the facade tint is the score band; the beacon is the
// overall level. Static for now (rendered on demand), interaction comes in the next step.

// 3D scene materials (constants, not UI colors)
const C = {
  ground: "#101b16", road: "#1a2a22", roadLine: "#2b3d33", body: "#1c2a24", bodyDark: "#141f1a",
  windowLit: "#ffd27a", windowDark: "#22302a", glass: "#5fb3a6", water: "#2f8f88", steel: "#4a5a54",
  bg: "#0a120e", fog: "#0a120e", sky: "#101c17", skyline: "#16231d",
};

export type CityDimension = { key: DimensionKey; score: number; limited: boolean };

const RADIUS = 6.2;
// offset so, from the default camera, no building sits straight behind the Regime Tower
const ANGLE0 = -Math.PI / 2 - Math.PI / 12;

function spot(i: number): [number, number] {
  const a = ANGLE0 + (i / DIMENSION_ORDER.length) * Math.PI * 2;
  return [Math.cos(a) * RADIUS, Math.sin(a) * RADIUS];
}

// ── windows: one instanced mesh per building, lit share = score ───────────────
function Windows({ w, d, h, score, seed, inset = 0.01 }: { w: number; d: number; h: number; score: number; seed: number; inset?: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const layout = useMemo(() => {
    const cols = Math.max(2, Math.round(w / 0.38)), colsD = Math.max(2, Math.round(d / 0.38));
    const rows = Math.max(2, Math.floor((h - 0.35) / 0.42));
    const items: { p: [number, number, number]; r: number }[] = [];
    for (let r = 0; r < rows; r++) {
      const y = 0.35 + r * 0.42 + 0.15;
      for (let c = 0; c < cols; c++) {
        const x = -w / 2 + (c + 0.5) * (w / cols);
        items.push({ p: [x, y, d / 2 + inset], r: 0 }, { p: [x, y, -d / 2 - inset], r: Math.PI });
      }
      for (let c = 0; c < colsD; c++) {
        const z = -d / 2 + (c + 0.5) * (d / colsD);
        items.push({ p: [w / 2 + inset, y, z], r: Math.PI / 2 }, { p: [-w / 2 - inset, y, z], r: -Math.PI / 2 });
      }
    }
    return { items, lit: litWindows(items.length, score, seed) };
  }, [w, d, h, score, seed, inset]);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    const lit = new THREE.Color(C.windowLit), dark = new THREE.Color(C.windowDark);
    layout.items.forEach((it, i) => {
      q.setFromAxisAngle(up, it.r);
      m.compose(new THREE.Vector3(...it.p), q, one);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, layout.lit[i] ? lit : dark);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [layout]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, layout.items.length]} raycast={() => {}}>
      <planeGeometry args={[0.16, 0.2]} />
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}

// Facade: a dark body with a thin tinted band at the roofline in the score's color.
function Body({ w, d, h, tint }: { w: number; d: number; h: number; tint: string }) {
  return (
    <group>
      <mesh position={[0, h / 2, 0]}>
        <boxGeometry args={[w, h, d]} />
        <meshStandardMaterial color={C.body} roughness={0.85} />
      </mesh>
      <mesh position={[0, h + 0.04, 0]}>
        <boxGeometry args={[w + 0.06, 0.08, d + 0.06]} />
        <meshStandardMaterial color={tint} emissive={tint} emissiveIntensity={0.9} toneMapped={false} />
      </mesh>
    </group>
  );
}

// ── the six silhouettes ───────────────────────────────────────────────────────
function MacroHall({ h, tint, score }: { h: number; tint: string; score: number }) {
  const w = 2.2, d = 1.5;
  return (
    <group>
      <Body w={w} d={d} h={h} tint={tint} />
      <Windows w={w} d={d} h={h} score={score} seed={11} />
      {/* columned portico + pediment */}
      {[-0.8, -0.4, 0, 0.4, 0.8].map((x) => (
        <mesh key={x} position={[x, Math.min(h, 1.4) / 2, d / 2 + 0.22]}>
          <cylinderGeometry args={[0.07, 0.07, Math.min(h, 1.4), 8]} />
          <meshStandardMaterial color={C.steel} roughness={0.6} />
        </mesh>
      ))}
      <mesh position={[0, Math.min(h, 1.4) + 0.12, d / 2 + 0.22]} rotation={[0, 0, Math.PI / 4]}>
        <boxGeometry args={[0.5, 0.5, 0.36]} />
        <meshStandardMaterial color={C.steel} roughness={0.6} />
      </mesh>
    </group>
  );
}

function GrowthTower({ h, tint, score }: { h: number; tint: string; score: number }) {
  const tiers = [{ w: 1.6, f: 0.5 }, { w: 1.25, f: 0.3 }, { w: 0.9, f: 0.2 }];
  let y = 0;
  return (
    <group>
      {tiers.map((t, i) => {
        const th = h * t.f, y0 = y;
        y += th;
        return (
          <group key={i} position={[0, y0, 0]}>
            <mesh position={[0, th / 2, 0]}><boxGeometry args={[t.w, th, t.w]} /><meshStandardMaterial color={C.body} roughness={0.85} /></mesh>
            <Windows w={t.w} d={t.w} h={th} score={score} seed={20 + i} />
          </group>
        );
      })}
      <mesh position={[0, h + 0.04, 0]}><boxGeometry args={[0.96, 0.08, 0.96]} /><meshStandardMaterial color={tint} emissive={tint} emissiveIntensity={0.9} toneMapped={false} /></mesh>
      {/* construction crane on the roof */}
      <group position={[0.25, h, 0.2]}>
        <mesh position={[0, 0.9, 0]}><boxGeometry args={[0.07, 1.8, 0.07]} /><meshStandardMaterial color={C.windowLit} roughness={0.5} /></mesh>
        <mesh position={[0.45, 1.78, 0]}><boxGeometry args={[1.5, 0.06, 0.06]} /><meshStandardMaterial color={C.windowLit} roughness={0.5} /></mesh>
        <mesh position={[-0.25, 1.7, 0]}><boxGeometry args={[0.2, 0.16, 0.12]} /><meshStandardMaterial color={C.steel} /></mesh>
      </group>
    </group>
  );
}

function StabilityBlock({ h, tint, score }: { h: number; tint: string; score: number }) {
  const w = 2.3, d = 1.8;
  const braces = Math.max(1, Math.floor(h / 1.4));
  return (
    <group>
      <Body w={w} d={d} h={h} tint={tint} />
      <Windows w={w} d={d} h={h} score={score} seed={31} />
      {/* X-bracing on the front and back faces */}
      {Array.from({ length: braces }, (_, i) => {
        const seg = h / braces, yc = seg * (i + 0.5), len = Math.hypot(w, seg), ang = Math.atan2(seg, w);
        return [d / 2 + 0.05, -d / 2 - 0.05].map((z) => (
          <group key={`${i}-${z}`} position={[0, yc, z]}>
            <mesh rotation={[0, 0, ang]}><boxGeometry args={[len, 0.06, 0.04]} /><meshStandardMaterial color={C.steel} /></mesh>
            <mesh rotation={[0, 0, -ang]}><boxGeometry args={[len, 0.06, 0.04]} /><meshStandardMaterial color={C.steel} /></mesh>
          </group>
        ));
      })}
    </group>
  );
}

function LiquidityGlass({ h, tint, score }: { h: number; tint: string; score: number }) {
  const w = 1.4, d = 1.4;
  return (
    <group>
      <mesh position={[0, h / 2, 0]}>
        <boxGeometry args={[w, h, d]} />
        <meshStandardMaterial color={C.glass} transparent opacity={0.55} roughness={0.15} metalness={0.4} />
      </mesh>
      <Windows w={w} d={d} h={h} score={score} seed={41} inset={0.012} />
      <mesh position={[0, h + 0.04, 0]}><boxGeometry args={[w + 0.06, 0.08, d + 0.06]} /><meshStandardMaterial color={tint} emissive={tint} emissiveIntensity={0.9} toneMapped={false} /></mesh>
      {/* water channel wrapping the base */}
      <mesh position={[0, 0.03, d / 2 + 0.45]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[w + 1.2, 0.36]} />
        <meshStandardMaterial color={C.water} emissive={C.water} emissiveIntensity={0.35} roughness={0.1} metalness={0.3} />
      </mesh>
    </group>
  );
}

function InflationTower({ h, tint, score }: { h: number; tint: string; score: number }) {
  const w = 1.1, d = 1.1;
  const fill = Math.max(0.05, Math.min(1, score / 100));
  return (
    <group>
      <Body w={w} d={d} h={h} tint={tint} />
      <Windows w={w} d={d} h={h} score={score} seed={51} />
      {/* thermometer strip: the lit part is the score (higher = more favorable conditions) */}
      <mesh position={[0, h / 2, d / 2 + 0.05]}>
        <boxGeometry args={[0.16, h * 0.92, 0.04]} />
        <meshStandardMaterial color={C.bodyDark} />
      </mesh>
      <mesh position={[0, (h * 0.92 * fill) / 2 + h * 0.04, d / 2 + 0.075]}>
        <boxGeometry args={[0.1, h * 0.92 * fill, 0.03]} />
        <meshStandardMaterial color={tint} emissive={tint} emissiveIntensity={1.2} toneMapped={false} />
      </mesh>
    </group>
  );
}

function GeoTower({ h, tint, score }: { h: number; tint: string; score: number }) {
  return (
    <group>
      <mesh position={[0, h / 2, 0]}>
        <cylinderGeometry args={[0.62, 0.72, h, 10]} />
        <meshStandardMaterial color={C.body} roughness={0.85} />
      </mesh>
      <Windows w={1.0} d={1.0} h={h} score={score} seed={61} inset={0.2} />
      <mesh position={[0, h + 0.04, 0]}><cylinderGeometry args={[0.66, 0.66, 0.08, 10]} /><meshStandardMaterial color={tint} emissive={tint} emissiveIntensity={0.9} toneMapped={false} /></mesh>
      {/* globe + antenna */}
      <mesh position={[0, h + 0.45, 0]}><sphereGeometry args={[0.32, 14, 10]} /><meshStandardMaterial color={C.glass} wireframe /></mesh>
      <mesh position={[0, h + 1.05, 0]}><cylinderGeometry args={[0.02, 0.02, 0.9, 6]} /><meshStandardMaterial color={C.steel} /></mesh>
      <mesh position={[0, h + 1.52, 0]}><sphereGeometry args={[0.05, 8, 6]} /><meshBasicMaterial color="#ff4d4d" toneMapped={false} /></mesh>
    </group>
  );
}

const SILHOUETTE: Record<DimensionKey, (p: { h: number; tint: string; score: number }) => React.ReactElement> = {
  macro: MacroHall, growth: GrowthTower, volatility: StabilityBlock, liquidity: LiquidityGlass, inflation: InflationTower, geopolitical: GeoTower,
};

function Label({ title, value, sub, color, strong, active, detail, onClick, onHover }: {
  title: string; value: string; sub?: string; color: string; strong?: boolean;
  active?: boolean; detail?: string; onClick?: () => void; onHover?: (on: boolean) => void;
}) {
  return (
    <button type="button" tabIndex={-1} aria-hidden onClick={onClick} onPointerEnter={() => onHover?.(true)} onPointerLeave={() => onHover?.(false)}
      style={{ cursor: onClick ? "pointer" : "default", whiteSpace: "nowrap", textAlign: "center", padding: strong ? "5px 10px" : "3px 8px", borderRadius: "8px", background: active ? "rgba(8,14,11,0.95)" : "rgba(8,14,11,0.82)", border: `${active ? 2 : 1}px solid ${color}`, color: "#eef6f1", fontFamily: "var(--font-body)", fontSize: strong ? "12px" : "11px", lineHeight: 1.25, transform: "translateY(-50%)", boxShadow: active ? "0 4px 18px rgba(0,0,0,0.45)" : "none" }}>
      <span style={{ fontWeight: 700 }}>{title}</span>
      <span style={{ fontFamily: "var(--font-mono)", marginLeft: "6px", color }}>{value}</span>
      {sub && <div style={{ fontSize: "10px", color: "#a8b8af" }}>{sub}</div>}
      {active && detail && <div style={{ fontSize: "10px", color: "#cfe0d6", marginTop: "2px", maxWidth: "220px", whiteSpace: "normal" }}>{detail}</div>}
    </button>
  );
}

// A soft glow on the ground under the hovered / selected building.
function HoverRing({ radius, color }: { radius: number; color: string }) {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} raycast={() => {}}>
      <ringGeometry args={[radius, radius + 0.28, 40]} />
      <meshBasicMaterial color={color} transparent opacity={0.85} toneMapped={false} />
    </mesh>
  );
}

// Glides the camera to the selected building (or back to the overview); lets go as soon as
// the person drags, and never chases forever.
// `azimuth`: where around the city to look from (radians, like Math.atan2(x, z)); null keeps the
// current angle. Chosen so nothing stands between the camera and what was picked.
function CameraRig({ target, distance, reduced, azimuth }: { target: [number, number, number]; distance: number; reduced: boolean; azimuth: number | null }) {
  const { camera, controls, invalidate } = useThree() as unknown as {
    camera: THREE.PerspectiveCamera; invalidate: () => void;
    controls: { target: THREE.Vector3; update: () => void; addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void } | null;
  };
  const moving = useRef(true);
  const started = useRef<number | null>(null);
  const [goal] = useState(() => new THREE.Vector3());
  const [dir] = useState(() => new THREE.Vector3());
  useEffect(() => { moving.current = true; started.current = null; invalidate(); }, [target[0], target[1], target[2], distance, azimuth, invalidate]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!controls?.addEventListener) return;
    const stop = () => { moving.current = false; };
    controls.addEventListener("start", stop);
    return () => controls.removeEventListener?.("start", stop);
  }, [controls]);
  useFrame((state) => {
    if (!controls || !moving.current) return;
    if (started.current === null) started.current = state.clock.elapsedTime;
    goal.set(...target);
    const k = reduced ? 1 : 0.09;
    controls.target.lerp(goal, k);
    dir.copy(camera.position).sub(controls.target);
    const d = dir.length();
    if (azimuth != null) {
      // swing around the shortest way toward the clear viewing angle, keeping the height angle
      const flat = Math.hypot(dir.x, dir.z), cur = Math.atan2(dir.x, dir.z);
      let delta = azimuth - cur;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const next = cur + delta * k;
      dir.set(Math.sin(next) * flat, dir.y, Math.cos(next) * flat);
    }
    dir.setLength(d + (distance - d) * k);
    camera.position.copy(controls.target).add(dir);
    controls.update();
    const angleOk = azimuth == null || Math.abs(Math.atan2(Math.sin(azimuth - Math.atan2(dir.x, dir.z)), Math.cos(azimuth - Math.atan2(dir.x, dir.z)))) < 0.01;
    const done = controls.target.distanceTo(goal) < 0.02 && Math.abs(d - distance) < 0.05 && angleOk;
    if (done || state.clock.elapsedTime - started.current > 2.5) moving.current = false;
    else invalidate();
  });
  return null;
}

// ── the Regime Tower ──────────────────────────────────────────────────────────
function RegimeTower({ score, level }: { score: number; level: RegimeLevel }) {
  const h = towerHeight(score);
  const beacon = beaconColor(level);
  return (
    <group>
      <mesh position={[0, h / 2, 0]}><boxGeometry args={[1.3, h, 1.3]} /><meshStandardMaterial color={C.body} roughness={0.7} metalness={0.2} /></mesh>
      <Windows w={1.3} d={1.3} h={h} score={score} seed={7} />
      <mesh position={[0, h + 0.35, 0]}><cylinderGeometry args={[0.35, 0.55, 0.7, 8]} /><meshStandardMaterial color={C.steel} /></mesh>
      <mesh position={[0, h + 0.95, 0]}><sphereGeometry args={[0.32, 16, 12]} /><meshBasicMaterial color={beacon} toneMapped={false} /></mesh>
      <pointLight position={[0, h + 1, 0]} color={beacon} intensity={18} distance={14} decay={1.6} />
    </group>
  );
}

// Background blocks: instanced, dim, a few lit windows suggested by emissive tint.
function Skyline() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const blocks = useMemo(() => {
    const out: { x: number; z: number; w: number; h: number; d: number }[] = [];
    let s = 3;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < 70; i++) {
      const a = rnd() * Math.PI * 2, r = 11 + rnd() * 9;
      out.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, w: 0.8 + rnd() * 1.4, h: 0.8 + rnd() * 4.5, d: 0.8 + rnd() * 1.4 });
    }
    return out;
  }, []);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    blocks.forEach((b, i) => {
      m.compose(new THREE.Vector3(b.x, b.h / 2, b.z), new THREE.Quaternion(), new THREE.Vector3(b.w, b.h, b.d));
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }, [blocks]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, blocks.length]} raycast={() => {}}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color={C.skyline} roughness={0.95} />
    </instancedMesh>
  );
}

function Ground() {
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]}>
        <circleGeometry args={[26, 48]} />
        <meshStandardMaterial color={C.ground} roughness={1} />
      </mesh>
      {/* ring road + spokes to each building */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]}>
        <ringGeometry args={[RADIUS - 2.35, RADIUS - 1.85, 64]} />
        <meshStandardMaterial color={C.road} roughness={1} />
      </mesh>
      {DIMENSION_ORDER.map((_, i) => {
        const [x, z] = spot(i);
        const a = Math.atan2(z, x);
        return (
          <mesh key={i} rotation={[-Math.PI / 2, 0, -a]} position={[x * 0.42, 0.006, z * 0.42]}>
            <planeGeometry args={[RADIUS * 0.75, 0.32]} />
            <meshStandardMaterial color={C.road} roughness={1} />
          </mesh>
        );
      })}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, 0]}>
        <ringGeometry args={[1.25, 1.33, 48]} />
        <meshBasicMaterial color={C.roadLine} />
      </mesh>
    </group>
  );
}

// With the detail panel open on a wide screen, shift the picture left so the selected building
// sits in the visible part instead of behind the panel.
function ViewOffset({ panelOpen }: { panelOpen: boolean }) {
  const { camera, size, invalidate } = useThree() as unknown as { camera: THREE.PerspectiveCamera; size: { width: number; height: number }; invalidate: () => void };
  useEffect(() => {
    const wide = size.width > 640;
    if (panelOpen && wide) {
      const shift = Math.min(380, size.width * 0.4) / 2;
      camera.setViewOffset(size.width, size.height, shift, 0, size.width, size.height);
    } else {
      camera.clearViewOffset();
    }
    invalidate();
  }, [panelOpen, size.width, size.height, camera, invalidate]);
  return null;
}

const OVERVIEW_TARGET: [number, number, number] = [0, 2.6, 0];
const OVERVIEW_DISTANCE = Math.hypot(15, 12.5 - 2.6, 17);

export default function MarketCityScene({ score, level, label, dimensions, selected, hovered, onSelect, onHover, active, drift, onInteract, reduced }: {
  score: number;
  level: RegimeLevel;
  label: string;
  dimensions: CityDimension[];
  selected: CitySelection | null;
  hovered: CitySelection | null;
  onSelect: (s: CitySelection) => void;
  onHover: (s: CitySelection | null) => void;
  active: boolean;        // on screen and the tab is visible: render; otherwise pause
  drift: boolean;         // slow idle turn (off once the person interacts, or with reduced motion)
  onInteract: () => void;
  reduced: boolean;       // prefers-reduced-motion: no drift, no camera flights
}) {
  const [lowPower] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(max-width: 768px), (pointer: coarse)").matches);
  const weather = weatherFor(level);
  const weatherMoves = !reduced && weather !== "clear";
  // heavier weather, dimmer city
  const ambient = { clear: 0.55, "light-cloud": 0.5, overcast: 0.4, rain: 0.34, storm: 0.28 }[weather];
  const pick = (s: CitySelection) => (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onSelect(s); };
  const over = (s: CitySelection) => (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); onHover(s); document.body.style.cursor = "pointer"; };
  const out = () => { onHover(null); document.body.style.cursor = ""; };
  // where the camera looks: the selected building's middle, or the whole city
  const focus = ((): { target: [number, number, number]; distance: number; azimuth: number | null } => {
    if (selected === "tower") {
      // through the gap between two buildings (halfway between neighbours on the ring)
      const [x0, z0] = spot(0), [x1, z1] = spot(1);
      return { target: [0, towerHeight(score) * 0.72, 0], distance: 17, azimuth: Math.atan2((x0 + x1) / 2, (z0 + z1) / 2) };
    }
    if (selected) {
      const i = DIMENSION_ORDER.indexOf(selected);
      const [x, z] = spot(i);
      const d = dimensions.find((x) => x.key === selected);
      // from outside the ring, looking in: nothing between the camera and the building
      return { target: [x, buildingHeight(d?.score ?? 50) * 0.55, z], distance: 10.5, azimuth: Math.atan2(x, z) };
    }
    return { target: OVERVIEW_TARGET, distance: OVERVIEW_DISTANCE, azimuth: null };
  })();
  return (
    <Canvas frameloop={active ? ((drift && !selected) || weatherMoves ? "always" : "demand") : "never"} dpr={lowPower ? [1, 1.5] : [1, 2]} camera={{ position: [15, 12.5, 17], fov: lowPower ? 50 : 40 }}
      gl={{ antialias: !lowPower, powerPreference: lowPower ? "low-power" : "high-performance" }}>
      <color attach="background" args={[C.bg]} />
      <fog attach="fog" args={[C.fog, 22, 46]} />
      <ambientLight intensity={ambient} color="#9fc2b4" />
      <CityWeather weather={weather} still={reduced} lowPower={lowPower} />
      <hemisphereLight args={["#2b4a3f", "#050a08", 0.5]} />
      <directionalLight position={[-8, 12, 6]} intensity={0.45} color="#cfe3da" />
      {/* React's dev double-mount drops the FIRST drei <Html> root created in a canvas (it's
          unmounted mid-render and never comes back). This invisible one takes that hit so every
          real label survives; harmless in production. */}
      <Html position={[0, -50, 0]} style={{ display: "none" }}><span /></Html>
      <Ground />
      <Skyline />
      <group onClick={pick("tower")} onPointerOver={over("tower")} onPointerOut={out}>
        <RegimeTower score={score} level={level} />
      </group>
      {(hovered === "tower" || selected === "tower") && <HoverRing radius={1.0} color={beaconColor(level)} />}
      {dimensions.map((d) => {
        const i = DIMENSION_ORDER.indexOf(d.key);
        const [x, z] = spot(i);
        const h = buildingHeight(d.score);
        const tint = bandColor(d.score);
        const Shape = SILHOUETTE[d.key];
        // face the center
        const rotY = Math.atan2(-x, -z);
        const lit = hovered === d.key || selected === d.key;
        return (
          <group key={d.key} position={[x, 0, z]}>
            <group rotation={[0, rotY, 0]} onClick={pick(d.key)} onPointerOver={over(d.key)} onPointerOut={out}>
              <Shape h={h} tint={tint} score={d.score} />
            </group>
            {lit && <HoverRing radius={1.45} color={tint} />}
            <Html position={[0, h + (d.key === "growth" ? 2.3 : d.key === "geopolitical" ? 1.9 : 0.7), 0]} center zIndexRange={lit ? [35, 25] : [20, 0]}>
              <Label title={DIMENSION_LABELS[d.key]} value={String(d.score)} sub={d.limited ? "limited data" : undefined} color={tint}
                active={lit} detail={dimensionMeaning(d.key, d.score)} onClick={() => onSelect(d.key)} onHover={(on) => onHover(on ? d.key : null)} />
            </Html>
          </group>
        );
      })}
      <Html position={[0, towerHeight(score) + 2.1, 0]} center zIndexRange={[40, 30]}>
        <Label title={label} value={`${score}/100`} color={beaconColor(level)} strong active={hovered === "tower" || selected === "tower"}
          detail="The overall score. Tap for how it's built." onClick={() => onSelect("tower")} onHover={(on) => onHover(on ? "tower" : null)} />
      </Html>
      <OrbitControls makeDefault target={OVERVIEW_TARGET} enablePan={false} enableZoom={false} minPolarAngle={0.55} maxPolarAngle={1.25} rotateSpeed={0.6}
        autoRotate={drift && !selected && !reduced} autoRotateSpeed={0.35} onStart={onInteract} />
      <CameraRig target={focus.target} distance={focus.distance} reduced={reduced} azimuth={focus.azimuth} />
      <ViewOffset panelOpen={!!selected} />
    </Canvas>
  );
}

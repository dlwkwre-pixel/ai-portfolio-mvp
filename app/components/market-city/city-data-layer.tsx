"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { Html } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { CITY_COLORS, MergedBoxes, glowTexture, type BoxSpec } from "./city-kit";
import type { Lot } from "@/lib/regime/city-layout";
import { SCENE_COLORS } from "@/lib/regime/city-mapping";

// The data drawn in the city (everything else is decoration, and the legend says which is which):
//   labels  — name + score, and the most useful raw reading (HTML, collision-free, leader lines)
//   beams   — only for parts that moved since the previous saved day: green up / red down,
//             arrow = direction, height = size of the move. No history → no beam.
//   trains  — each part's line into the Regime Tower: it feeds the overall score. Train color =
//             that part's current score color. They run toward the tower and back to the start;
//             they never connect one part to another.

// ── beams ─────────────────────────────────────────────────────────────────────
export function beamHeight(delta: number): number { return 0.9 + Math.min(Math.abs(delta), 30) * 0.2; }

export function Beam({ x, z, base, delta }: { x: number; z: number; base: number; delta: number }) {
  const up = delta > 0;
  const color = up ? SCENE_COLORS.favorable : SCENE_COLORS.unfavorable;
  const h = beamHeight(delta);
  return (
    <group position={[x, base, z]} raycast={() => {}}>
      <mesh position={[0, h / 2, 0]} raycast={() => {}}>
        <cylinderGeometry args={[0.1, 0.22, h, 16, 1, true]} />
        <meshBasicMaterial color={color} transparent opacity={0.32} depthWrite={false} blending={THREE.AdditiveBlending} side={THREE.DoubleSide} toneMapped={false} />
      </mesh>
      <mesh position={[0, h / 2, 0]} raycast={() => {}}>
        <cylinderGeometry args={[0.035, 0.035, h, 8]} />
        <meshBasicMaterial color={color} transparent opacity={0.9} toneMapped={false} />
      </mesh>
      {/* arrow head: on top pointing up, or on top pointing down */}
      <mesh position={[0, h + 0.18, 0]} rotation={[up ? 0 : Math.PI, 0, 0]} raycast={() => {}}>
        <coneGeometry args={[0.2, 0.36, 4]} />
        <meshBasicMaterial color={color} toneMapped={false} />
      </mesh>
      <sprite position={[0, h + 0.18, 0]} scale={[1.2, 1.2, 1]} raycast={() => {}}>
        <spriteMaterial map={glowTexture()} color={color} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </sprite>
    </group>
  );
}

// ── rail lines into the tower, and their trains ──────────────────────────────
const RAIL_Y = 1.25;

function railCurve(from: Lot, tower: Lot): THREE.CatmullRomCurve3 {
  const dir = new THREE.Vector3(tower.x - from.x, 0, tower.z - from.z);
  const len = dir.length();
  dir.normalize();
  const startOff = Math.max(from.w, from.d) / 2 + 0.25, endOff = 1.45;
  const a = new THREE.Vector3(from.x, RAIL_Y, from.z).addScaledVector(dir, startOff);
  const b = new THREE.Vector3(tower.x, RAIL_Y, tower.z).addScaledVector(dir, -endOff);
  const side = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(Math.min(1.2, len * 0.06));
  const m = a.clone().lerp(b, 0.5).add(side).setY(RAIL_Y + 0.35);
  return new THREE.CatmullRomCurve3([a, m, b]);
}

function Rail({ curve }: { curve: THREE.CatmullRomCurve3 }) {
  const deck = useMemo(() => new THREE.TubeGeometry(curve, 40, 0.05, 6, false), [curve]);
  useLayoutEffect(() => () => deck.dispose(), [deck]);
  const pylons = useMemo<BoxSpec[]>(() => {
    const n = Math.max(2, Math.round(curve.getLength() / 1.6));
    return Array.from({ length: n }, (_, i) => {
      const p = curve.getPointAt((i + 0.5) / n);
      return { p: [p.x, p.y / 2, p.z] as [number, number, number], s: [0.06, p.y, 0.06] as [number, number, number] };
    });
  }, [curve]);
  const pylonMat = useMemo(() => new THREE.MeshStandardMaterial({ color: CITY_COLORS.steel, roughness: 0.5, metalness: 0.5 }), []);
  useLayoutEffect(() => () => pylonMat.dispose(), [pylonMat]);
  return (
    <group raycast={() => {}}>
      <mesh geometry={deck} castShadow raycast={() => {}}>
        <meshStandardMaterial color={CITY_COLORS.steelLight} roughness={0.4} metalness={0.6} />
      </mesh>
      <MergedBoxes boxes={pylons} material={pylonMat} />
    </group>
  );
}

function Train({ curve, color, phase, still }: { curve: THREE.CatmullRomCurve3; color: string; phase: number; still: boolean }) {
  const cars = useRef<(THREE.Group | null)[]>([]);
  const t = useRef(phase);
  const tmp = useMemo(() => ({ p: new THREE.Vector3(), q: new THREE.Vector3() }), []);
  const place = () => {
    const len = curve.getLength(), gap = 0.36 / len;
    cars.current.forEach((g, i) => {
      if (!g) return;
      const u = THREE.MathUtils.clamp(t.current - i * gap, 0, 1);
      curve.getPointAt(u, tmp.p);
      curve.getPointAt(Math.min(1, u + 0.01), tmp.q);
      g.position.set(tmp.p.x, tmp.p.y + 0.09, tmp.p.z);
      g.lookAt(tmp.q.x, tmp.q.y + 0.09, tmp.q.z);
    });
  };
  useLayoutEffect(place);
  useFrame((_, dt) => {
    if (still) return;
    // toward the tower, a short pause at the station, then the next train starts over
    t.current += dt * (0.9 / curve.getLength());
    if (t.current > 1.25) t.current = 0;
    place();
  });
  return (
    <group raycast={() => {}}>
      {[0, 1, 2].map((i) => (
        <group key={i} ref={(g) => { cars.current[i] = g; }}>
          <mesh raycast={() => {}}>
            <boxGeometry args={[0.15, 0.13, 0.32]} />
            <meshStandardMaterial color={color} roughness={0.35} metalness={0.3} />
          </mesh>
          <mesh position={[0, 0.02, 0]} raycast={() => {}}>
            <boxGeometry args={[0.155, 0.04, 0.26]} />
            <meshStandardMaterial color="#fff2d6" emissive="#fff2d6" emissiveIntensity={1.4} toneMapped={false} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export function RailNetwork({ lots, tower, colors, still }: { lots: Lot[]; tower: Lot; colors: Record<string, string>; still: boolean }) {
  const curves = useMemo(() => lots.map((l) => ({ key: l.key, curve: railCurve(l, tower) })), [lots, tower]);
  return (
    <group>
      {curves.map(({ key, curve }, i) => (
        <group key={key}>
          <Rail curve={curve} />
          <Train curve={curve} color={colors[key] ?? CITY_COLORS.steelLight} phase={(i * 0.17) % 1} still={still} />
        </group>
      ))}
      {/* the tower's station: a ring platform at rail height */}
      <mesh position={[tower.x, RAIL_Y - 0.02, tower.z]} rotation={[-Math.PI / 2, 0, 0]} castShadow receiveShadow raycast={() => {}}>
        <ringGeometry args={[1.25, 1.55, 40]} />
        <meshStandardMaterial color={CITY_COLORS.concrete} side={THREE.DoubleSide} roughness={0.6} />
      </mesh>
    </group>
  );
}

// ── labels ────────────────────────────────────────────────────────────────────
export type CityLabel = {
  id: string;
  anchor: [number, number, number];
  title: string;
  score: string;
  color: string;          // score color (also shown as text, never color alone)
  line2?: string | null;  // raw reading
  detail?: string | null; // shown when expanded (hover / focus / tap / selected)
  change?: string | null; // "▲ 3 since Dec 27"
  priority: number;       // higher wins the clear spot
  strong?: boolean;
};

const HUD = { bg: "rgba(9,20,26,0.86)", bgActive: "rgba(9,20,26,0.96)", text: "#eef5f3", sub: "#a9bec0" };

// Screen-space collision: every frame the camera moved, project each label's anchor, then place
// labels in priority order, lifting a label (with a leader line down to its building) until it
// clears the ones already placed. On small screens, low-priority labels shrink to one line.
export function Labels({ labels, active, compact, onSelect, onHover }: {
  labels: CityLabel[]; active: string | null; compact: boolean;
  onSelect: (id: string) => void; onHover: (id: string | null) => void;
}) {
  const { camera, size } = useThree();
  const boxes = useRef(new Map<string, { wrap: HTMLDivElement | null; line: HTMLDivElement | null; chip: HTMLDivElement | null }>());
  const last = useRef("");
  const lastCam = useRef("");
  const sizes = useRef(new Map<string, { w: number; h: number; sig: string }>());
  const written = useRef(new Map<string, string>());
  const v = useMemo(() => new THREE.Vector3(), []);
  // a cheap fingerprint of everything placement depends on; skip the frame when nothing moved
  const labelSig = labels.map((l) => `${l.id}|${l.anchor.join(",")}|${l.score}|${l.line2 ?? ""}|${l.change ?? ""}|${l.priority}`).join(";") + `|${active}|${compact}`;
  useFrame(() => {
    const e = camera.matrixWorld.elements, pm = camera.projectionMatrix.elements;
    const camSig = `${e[0].toFixed(4)},${e[2].toFixed(4)},${e[5].toFixed(4)},${e[12].toFixed(3)},${e[13].toFixed(3)},${e[14].toFixed(3)},${pm[0].toFixed(4)},${pm[8].toFixed(4)}|${size.width}x${size.height}|${labelSig}`;
    if (camSig === lastCam.current) return;
    lastCam.current = camSig;
    const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const order = [...labels].sort((a, b) => (b.id === active ? 1e6 : b.priority) - (a.id === active ? 1e6 : a.priority));
    const out: string[] = [];
    for (const l of order) {
      const el = boxes.current.get(l.id);
      if (!el?.chip || !el.wrap || !el.line) continue;
      v.set(...l.anchor).project(camera);
      const sx = (v.x * 0.5 + 0.5) * size.width, sy = (-v.y * 0.5 + 0.5) * size.height;
      // chip size: measured once per content change (reading layout every frame is what's slow)
      const sig = `${l.score}|${l.line2 ?? ""}|${l.change ?? ""}|${l.id === active}|${compact}`;
      let sz = sizes.current.get(l.id);
      if (!sz || sz.sig !== sig || !sz.w) { sz = { w: el.chip.offsetWidth || 90, h: el.chip.offsetHeight || 32, sig }; sizes.current.set(l.id, sz); }
      const w = sz.w, h = sz.h;
      // keep the chip inside the canvas horizontally
      const clampDx = (dx: number) => Math.min(Math.max(dx, w / 2 + 4 - sx), size.width - 4 - w / 2 - sx);
      const hits = (dx: number, lf: number) => placed.some((p) => !(sx + dx + w / 2 + 4 < p.x0 || sx + dx - w / 2 - 4 > p.x1 || sy - lf + 3 < p.y0 || sy - lf - h - 3 > p.y1));
      const fits = (dx: number, lf: number) => !hits(dx, lf) && sy - lf - h > 2 && sy - lf < size.height - 4;
      // try straight up first, then slid left / right, lifting a step at a time
      let best: { dx: number; lift: number } | null = null;
      // above first; if there's no room up there, below the building's top
      const lifts = [...Array.from({ length: 25 }, (_, i) => 6 + i * 6), ...Array.from({ length: 8 }, (_, i) => -(h + 8 + i * 8))];
      for (const lift of lifts) {
        if (best) break;
        for (const slide of [0, -0.6, 0.6, -1.1, 1.1]) {
          const dx = clampDx(slide * w);
          if (fits(dx, lift)) { best = { dx, lift }; break; }
        }
      }
      const visible = v.z < 1 && !!best;
      const { dx, lift } = best ?? { dx: clampDx(0), lift: 6 };
      if (visible) placed.push({ x0: sx + dx - w / 2, x1: sx + dx + w / 2, y0: sy - lift - h, y1: sy - lift });
      out.push(`${l.id}:${lift}:${dx}:${visible ? 1 : 0}`);
      const state = `${Math.round(dx)}|${lift}|${visible}`;
      if (written.current.get(l.id) !== state) {
        written.current.set(l.id, state);
        el.wrap.style.transform = `translate(calc(-50% + ${Math.round(dx)}px), calc(-100% - ${lift}px))`;
        // leader line from the building to the chip's bottom edge
        el.line.style.height = `${Math.hypot(dx, lift)}px`;
        el.line.style.transform = `translateX(-0.5px) rotate(${Math.atan2(dx, lift)}rad)`;
        el.wrap.style.visibility = visible ? "visible" : "hidden";
        el.line.style.visibility = visible ? "visible" : "hidden";
      }
    }
    last.current = out.join("|");
  });
  return (
    <>
      {labels.map((l) => {
        const on = active === l.id;
        const showLine2 = !!l.line2 && (!compact || l.strong || on || l.priority >= 50);
        return (
          <Html key={l.id} position={l.anchor} zIndexRange={on ? [45, 40] : l.strong ? [35, 30] : [25, 10]} style={{ pointerEvents: "none" }}>
            <div ref={(line) => { const e = boxes.current.get(l.id) ?? { wrap: null, line: null, chip: null }; e.line = line; boxes.current.set(l.id, e); }}
              aria-hidden style={{ position: "absolute", left: 0, bottom: 0, width: "1px", height: "6px", background: `linear-gradient(${l.color}, rgba(255,255,255,0.25))`, transform: "translateX(-0.5px)", transformOrigin: "50% 100%" }} />
            <div ref={(wrap) => { const e = boxes.current.get(l.id) ?? { wrap: null, line: null, chip: null }; e.wrap = wrap; boxes.current.set(l.id, e); }}
              style={{ position: "absolute", left: 0, top: 0, transform: "translate(-50%, calc(-100% - 6px))", pointerEvents: "auto" }}>
              <button type="button" tabIndex={-1} aria-hidden onClick={() => onSelect(l.id)} onPointerEnter={() => onHover(l.id)} onPointerLeave={() => onHover(null)}
                style={{ all: "unset", cursor: "pointer", display: "block" }}>
                <div ref={(chip) => { const e = boxes.current.get(l.id) ?? { wrap: null, line: null, chip: null }; e.chip = chip; boxes.current.set(l.id, e); }}
                  style={{ whiteSpace: "nowrap", padding: l.strong ? "5px 10px" : "4px 9px", borderRadius: "10px", background: on ? HUD.bgActive : HUD.bg, border: `${on ? 2 : 1}px solid ${l.color}`, boxShadow: on ? "0 6px 20px rgba(0,0,0,0.45)" : "0 2px 8px rgba(0,0,0,0.25)", color: HUD.text, fontFamily: "var(--font-body)", lineHeight: 1.25, backdropFilter: "blur(4px)" }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: "6px", fontSize: l.strong ? "12px" : "11px" }}>
                    <span style={{ fontWeight: 700, textTransform: l.strong ? "none" : "uppercase", letterSpacing: l.strong ? 0 : "0.04em" }}>{l.title}</span>
                    <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, color: l.color }}>{l.score}</span>
                    {l.change && <span style={{ fontFamily: "var(--font-mono)", fontSize: "10px", color: HUD.sub }}>{l.change}</span>}
                  </div>
                  {showLine2 && <div style={{ fontSize: "10px", color: HUD.sub, fontFamily: "var(--font-mono)" }}>{l.line2}</div>}
                  {on && l.detail && <div style={{ fontSize: "10px", color: "#d4e3df", marginTop: "3px", maxWidth: "220px", whiteSpace: "normal" }}>{l.detail}</div>}
                </div>
              </button>
            </div>
          </Html>
        );
      })}
    </>
  );
}

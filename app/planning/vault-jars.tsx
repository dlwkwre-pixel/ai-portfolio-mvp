"use client";

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { useRegisterLabel } from "./vault-scene";

// Goal jars: one glass jar per savings goal on a bench by the back wall, filled with gold to
// how far along the goal is. A full jar glows. Tapping its label opens the goal's numbers.

export type VaultGoal = { id: string; name: string; target: number; current: number; year: number | null };

// 3D scene materials (constants, like the rest of the office)
const WOOD = "#5a3620";
const WOOD_DARK = "#3b2214";
const GLASS = "#cfe6e2";
const GOLD = "#d4a93c";
const BRASS = "#b08d48";

const JAR_R = 0.26, JAR_H = 0.72, GAP = 0.82;

function Jar({ goal, x, delay, onSelect, anchor }: {
  goal: VaultGoal; x: number; delay: number;
  onSelect: (g: VaultGoal) => void;
  anchor: [number, number, number];   // world position of the label, for the overlap resolver
}) {
  // lowest priority: money labels win a crowded spot
  const labelRef = useRegisterLabel(`goal:${goal.id}`, anchor, () => -1);
  const pct = goal.target > 0 ? Math.max(0, Math.min(1, goal.current / goal.target)) : 0;
  const fill = useRef<THREE.Mesh>(null);
  const t = useRef(0);
  const done = pct >= 1;
  useFrame((_, dt) => {
    t.current += dt;
    const k = Math.min(1, Math.max(0, (t.current - delay) / 1.2));
    const eased = 1 - Math.pow(1 - k, 3);
    if (fill.current) {
      const h = Math.max(0.001, pct * (JAR_H - 0.08) * eased);
      fill.current.scale.y = h;
      fill.current.position.y = 0.04 + h / 2;
      const m = fill.current.material as THREE.MeshStandardMaterial;
      if (done) m.emissiveIntensity = 0.25 + Math.sin(t.current * 2.2) * 0.12;
    }
  });
  return (
    <group position={[x, 0, 0]}>
      {/* gold inside (unit-height cylinder scaled to the fill) */}
      <mesh ref={fill} position={[0, 0.04, 0]}>
        <cylinderGeometry args={[JAR_R - 0.03, JAR_R - 0.03, 1, 20]} />
        <meshStandardMaterial color={GOLD} metalness={0.75} roughness={0.32} emissive={GOLD} emissiveIntensity={done ? 0.25 : 0} />
      </mesh>
      {/* glass */}
      <mesh position={[0, JAR_H / 2, 0]}>
        <cylinderGeometry args={[JAR_R, JAR_R, JAR_H, 24, 1, true]} />
        <meshStandardMaterial color={GLASS} transparent opacity={0.22} roughness={0.05} metalness={0.1} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <mesh position={[0, 0.01, 0]}>
        <cylinderGeometry args={[JAR_R, JAR_R, 0.02, 24]} />
        <meshStandardMaterial color={GLASS} transparent opacity={0.35} />
      </mesh>
      {/* brass lid */}
      <mesh position={[0, JAR_H + 0.03, 0]}>
        <cylinderGeometry args={[JAR_R + 0.02, JAR_R + 0.02, 0.07, 24]} />
        <meshStandardMaterial color={BRASS} metalness={0.8} roughness={0.35} />
      </mesh>
      <Html position={[0, JAR_H + 0.32, 0]} center zIndexRange={[15, 0]}>
        <button ref={labelRef} type="button" onClick={() => onSelect(goal)}
          style={{ whiteSpace: "nowrap", padding: "3px 8px", borderRadius: "8px", border: "1px solid rgba(201,162,74,0.5)", background: "rgba(18,11,7,0.82)", color: "#f4ead8", fontFamily: "var(--font-body)", fontSize: "10px", cursor: "pointer", transition: "opacity 160ms" }}>
          <span style={{ fontWeight: 700 }}>{goal.name.length > 16 ? `${goal.name.slice(0, 15)}…` : goal.name}</span>
          <span style={{ fontFamily: "var(--font-mono)", color: done ? "#9be7a8" : "#e8cf8e", marginLeft: "5px" }}>{`${Math.round(pct * 100)}%`}</span>
        </button>
      </Html>
    </group>
  );
}

export default function GoalJars({ goals, center, maxWidth, onSelect }: {
  goals: VaultGoal[];
  center: [number, number, number];   // middle of the bench, on the floor
  maxWidth: number;
  onSelect: (g: VaultGoal) => void;
}) {
  const fit = Math.max(1, Math.floor((maxWidth - 0.4) / GAP));
  const list = goals.slice(0, Math.min(8, fit));
  if (list.length === 0) return null;
  const width = list.length * GAP + 0.3;
  const benchH = 0.46;
  return (
    <group position={center}>
      {/* the bench */}
      <mesh position={[0, benchH - 0.04, 0]} castShadow receiveShadow>
        <boxGeometry args={[width, 0.08, 0.6]} />
        <meshStandardMaterial color={WOOD} roughness={0.6} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (width / 2 - 0.08), (benchH - 0.08) / 2, 0]} castShadow>
          <boxGeometry args={[0.1, benchH - 0.08, 0.52]} />
          <meshStandardMaterial color={WOOD_DARK} roughness={0.7} />
        </mesh>
      ))}
      <group position={[0, benchH, 0]}>
        {list.map((g, i) => {
          const x = i * GAP - ((list.length - 1) * GAP) / 2;
          return (
            <Jar key={g.id} goal={g} x={x} delay={0.4 + i * 0.12} onSelect={onSelect}
              anchor={[center[0] + x, center[1] + benchH + JAR_H + 0.32, center[2]]} />
          );
        })}
      </group>
    </group>
  );
}

"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";

// A 3D warehouse where each pile is something you own (cash bundles on pallets, scaled to
// its value) or owe (red crates in a hazard zone). Generic: the net worth vault passes
// balance sheet items; a portfolio vault can pass positions. Loaded on demand (three.js is
// heavy), see vault-card.tsx.
//
// Colors here are scene materials (lit by the 3D lights), not UI chrome, so they're
// constants rather than CSS tokens: WebGL materials can't read CSS variables.

export type VaultPile = {
  id: string;
  label: string;
  value: number;
  owed?: boolean;
  change?: number | null; // % change over the last month, for the label
};

const BUNDLE = { w: 0.34, h: 0.12, d: 0.17 };
const PER_ROW = 3, PER_LAYER = 9, LAYERS = 4, PER_PALLET = PER_LAYER * LAYERS;
const PALLET_SIZE = 1.15;
const COLORS = {
  floor: "#1f2523", wall: "#2b3230", pallet: "#8a6a43", cash: "#cfe3c4", band: "#5e8f4e",
  crate: "#a8443c", hazardYellow: "#e0b62c", hazardDark: "#1d1d1d", lamp: "#fff3d6",
};

// Piles rise out of the floor one after another, and lift a little under the pointer.
// Off for people who've asked their device for less motion.
const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
function useRiseAndHover(delay: number) {
  const group = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState(false);
  const [still] = useState(prefersReducedMotion);
  const start = useRef<number | null>(null);
  useFrame((state) => {
    const g = group.current;
    if (!g) return;
    if (start.current === null) start.current = state.clock.elapsedTime;
    const t = still ? 1 : Math.min(1, Math.max(0, (state.clock.elapsedTime - start.current - delay) / 0.7));
    g.scale.y = Math.max(0.001, 1 - Math.pow(1 - t, 3));
    const lift = hovered && !still ? 0.12 : 0;
    g.position.y += (lift - g.position.y) * 0.18;
  });
  const hoverProps = {
    onPointerOver: () => { setHovered(true); document.body.style.cursor = "pointer"; },
    onPointerOut: () => { setHovered(false); document.body.style.cursor = ""; },
  };
  return { group, hoverProps };
}

const compact = (n: number) => n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(2)}M` : n >= 1000 ? `$${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : `$${Math.round(n)}`;

// Bundles for one pile: up to 36 per pallet, pallets laid side by side in a 2-wide cluster.
function bundlePositions(count: number): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < count; i++) {
    const pallet = Math.floor(i / PER_PALLET);
    const inPallet = i % PER_PALLET;
    const layer = Math.floor(inPallet / PER_LAYER);
    const slot = inPallet % PER_LAYER;
    const px = (pallet % 2) * (PALLET_SIZE + 0.15);
    const pz = Math.floor(pallet / 2) * (PALLET_SIZE + 0.15);
    out.push(new THREE.Vector3(
      px + (slot % PER_ROW) * (BUNDLE.w + 0.02) - (BUNDLE.w + 0.02),
      0.16 + layer * (BUNDLE.h + 0.01) + BUNDLE.h / 2,
      pz + Math.floor(slot / PER_ROW) * (BUNDLE.d + 0.12) - (BUNDLE.d + 0.12),
    ));
  }
  return out;
}

function CashPile({ pile, count, position, onSelect, isPrivate, delay = 0 }: {
  pile: VaultPile; count: number; position: [number, number, number]; onSelect: (p: VaultPile) => void; isPrivate: boolean; delay?: number;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const { group, hoverProps } = useRiseAndHover(delay);
  const spots = useMemo(() => bundlePositions(count), [count]);
  const pallets = Math.max(1, Math.ceil(count / PER_PALLET));
  useLayoutEffect(() => {
    const m = new THREE.Matrix4();
    spots.forEach((p, i) => { m.makeTranslation(p.x, p.y, p.z); ref.current?.setMatrixAt(i, m); });
    if (ref.current) ref.current.instanceMatrix.needsUpdate = true;
  }, [spots]);
  const top = 0.16 + Math.min(LAYERS, Math.ceil(Math.min(count, PER_PALLET) / PER_LAYER)) * (BUNDLE.h + 0.01);
  const spanX = (Math.min(pallets, 2) - 1) * (PALLET_SIZE + 0.15);
  return (
    <group position={position}>
    <group ref={group} onClick={(e) => { e.stopPropagation(); onSelect(pile); }} {...hoverProps}>
      {Array.from({ length: pallets }, (_, k) => (
        <mesh key={k} position={[(k % 2) * (PALLET_SIZE + 0.15), 0.07, Math.floor(k / 2) * (PALLET_SIZE + 0.15)]} castShadow receiveShadow>
          <boxGeometry args={count < PER_ROW ? [0.55, 0.14, 0.45] : [PALLET_SIZE, 0.14, PALLET_SIZE]} />
          <meshStandardMaterial color={COLORS.pallet} roughness={0.9} />
        </mesh>
      ))}
      <instancedMesh ref={ref} args={[undefined, undefined, Math.max(1, count)]} castShadow>
        <boxGeometry args={[BUNDLE.w, BUNDLE.h, BUNDLE.d]} />
        <meshStandardMaterial color={COLORS.cash} roughness={0.7} />
      </instancedMesh>
    </group>
      <Html position={[spanX / 2, top + 0.45, 0]} center zIndexRange={[20, 0]}>
        <button type="button" onClick={() => onSelect(pile)}
          style={{ whiteSpace: "nowrap", padding: "4px 8px", borderRadius: "6px", border: "1px solid rgba(255,255,255,0.18)", background: "rgba(12,18,16,0.82)", color: "#fff", fontFamily: "var(--font-mono)", fontSize: "11px", cursor: "pointer" }}>
          <span style={{ color: "var(--green)", marginRight: "5px" }}>●</span>
          {pile.label} {isPrivate ? "••••" : compact(pile.value)}
          {pile.change != null && !isPrivate && (
            <span style={{ marginLeft: "5px", color: pile.change >= 0 ? "var(--green)" : "var(--red)" }}>{`${pile.change >= 0 ? "+" : ""}${pile.change.toFixed(1)}%`}</span>
          )}
        </button>
      </Html>
    </group>
  );
}

function DebtCrates({ pile, count, position, onSelect, isPrivate, delay = 0 }: {
  pile: VaultPile; count: number; position: [number, number, number]; onSelect: (p: VaultPile) => void; isPrivate: boolean; delay?: number;
}) {
  const { group, hoverProps } = useRiseAndHover(delay);
  const crates = Array.from({ length: count }, (_, i) => [(i % 2) * 0.62, 0.29 + Math.floor(i / 4) * 0.58, Math.floor((i % 4) / 2) * 0.62] as [number, number, number]);
  const top = 0.29 + Math.floor((count - 1) / 4) * 0.58 + 0.3;
  return (
    <group position={position}>
      <group ref={group} onClick={(e) => { e.stopPropagation(); onSelect(pile); }} {...hoverProps}>
        {crates.map((p, i) => (
          <mesh key={i} position={p} castShadow>
            <boxGeometry args={[0.56, 0.56, 0.56]} />
            <meshStandardMaterial color={COLORS.crate} roughness={0.85} />
          </mesh>
        ))}
      </group>
      <Html position={[0.3, top + 0.45, 0.3]} center zIndexRange={[20, 0]}>
        <button type="button" onClick={() => onSelect(pile)}
          style={{ whiteSpace: "nowrap", padding: "4px 8px", borderRadius: "6px", border: "1px solid rgba(255,255,255,0.18)", background: "rgba(12,18,16,0.82)", color: "#fff", fontFamily: "var(--font-mono)", fontSize: "11px", cursor: "pointer" }}>
          <span style={{ color: "var(--red)", marginRight: "5px" }}>●</span>
          {pile.label} {isPrivate ? "••••" : `−${compact(pile.value)}`}
        </button>
      </Html>
    </group>
  );
}

function HazardZone({ width, depth, position }: { width: number; depth: number; position: [number, number, number] }) {
  const stripes = Math.max(4, Math.round(width / 0.5));
  return (
    <group position={position}>
      {Array.from({ length: stripes }, (_, i) => (
        <mesh key={i} position={[-width / 2 + (i + 0.5) * (width / stripes), 0.012, -depth / 2 - 0.15]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[width / stripes, 0.3]} />
          <meshStandardMaterial color={i % 2 ? COLORS.hazardDark : COLORS.hazardYellow} />
        </mesh>
      ))}
    </group>
  );
}

export default function VaultScene({ piles, onSelect, isPrivate }: { piles: VaultPile[]; onSelect: (p: VaultPile) => void; isPrivate: boolean }) {
  const assets = piles.filter((p) => !p.owed && p.value > 0).sort((a, b) => b.value - a.value);
  const debts = piles.filter((p) => p.owed && p.value > 0).sort((a, b) => b.value - a.value);
  // One bundle stands for this many dollars: the biggest pile gets ~4 pallets at most.
  const biggest = Math.max(1, ...assets.map((a) => a.value), ...debts.map((d) => d.value));
  const unit = Math.max(50, biggest / (PER_PALLET * 4));
  const cols = Math.max(2, Math.ceil(Math.sqrt(assets.length)));
  const cell = PALLET_SIZE * 2 + 1.4;
  const assetSpots = assets.map((_, i) => [(i % cols) * cell - ((cols - 1) * cell) / 2, 0, Math.floor(i / cols) * cell] as [number, number, number]);
  const rows = Math.max(1, Math.ceil(assets.length / cols));
  const debtZ = -2.6;
  const floor = Math.max(cols * cell + 4, 12);

  return (
    <Canvas shadows camera={{ position: [7, 8, 11], fov: 42 }} dpr={[1, 1.75]} onPointerMissed={() => { document.body.style.cursor = ""; }}>
      <color attach="background" args={["#141917"]} />
      <fog attach="fog" args={["#141917", 18, 38]} />
      <ambientLight intensity={0.55} />
      <directionalLight position={[6, 12, 8]} intensity={1.1} castShadow shadow-mapSize={[1024, 1024]} />
      {[-4, 0, 4].map((x) => (
        <group key={x}>
          <pointLight position={[x, 5.5, 2]} intensity={14} distance={12} color={COLORS.lamp} />
          <mesh position={[x, 5.6, 2]}><coneGeometry args={[0.45, 0.35, 16, 1, true]} /><meshStandardMaterial color="#3a3f3d" side={THREE.DoubleSide} /></mesh>
        </group>
      ))}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, rows * cell / 2 - 1]} receiveShadow>
        <planeGeometry args={[floor, floor]} />
        <meshStandardMaterial color={COLORS.floor} roughness={0.95} />
      </mesh>
      <mesh position={[0, 3, debtZ - 2.4]}>
        <boxGeometry args={[floor, 6, 0.2]} />
        <meshStandardMaterial color={COLORS.wall} roughness={0.9} />
      </mesh>
      {debts.length > 0 && <HazardZone width={Math.max(3, debts.length * 1.8)} depth={1.6} position={[0, 0, debtZ + 1.1]} />}
      {debts.map((d, i) => (
        <DebtCrates key={d.id} pile={d} count={Math.min(12, Math.max(1, Math.round(d.value / unit / 6)))}
          position={[i * 1.8 - ((debts.length - 1) * 1.8) / 2 - 0.3, 0, debtZ]} onSelect={onSelect} isPrivate={isPrivate} delay={0.25 + (assets.length + i) * 0.09} />
      ))}
      {assets.map((a, i) => (
        <CashPile key={a.id} pile={a} count={Math.min(PER_PALLET * 4, Math.max(1, Math.round(a.value / unit)))}
          position={assetSpots[i]} onSelect={onSelect} isPrivate={isPrivate} delay={0.15 + i * 0.09} />
      ))}
      <OrbitControls enablePan={false} minDistance={6} maxDistance={26} maxPolarAngle={Math.PI / 2.15} autoRotate autoRotateSpeed={0.35} target={[0, 0.5, rows * cell / 2 - 1.5]} />
    </Canvas>
  );
}

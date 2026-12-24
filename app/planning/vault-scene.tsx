"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { ContactShadows, Html, OrbitControls } from "@react-three/drei";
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
  change?: number | null;   // % change (month for accounts, since bought for positions), for the label
  dayChange?: number | null; // $ change today: piles that moved pulse and say so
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
function useRiseAndHover(delay: number, pulse: THREE.Color | null) {
  const group = useRef<THREE.Group>(null);
  const glow = useRef<THREE.MeshStandardMaterial>(null);
  const [hovered, setHovered] = useState(false);
  const [still] = useState(prefersReducedMotion);
  const start = useRef<number | null>(null);
  useFrame((state) => {
    const g = group.current;
    if (!g) return;
    if (start.current === null) start.current = state.clock.elapsedTime;
    const since = state.clock.elapsedTime - start.current;
    const t = still ? 1 : Math.min(1, Math.max(0, (since - delay) / 0.7));
    g.scale.y = Math.max(0.001, 1 - Math.pow(1 - t, 3));
    const lift = hovered && !still ? 0.12 : 0;
    g.position.y += (lift - g.position.y) * 0.18;
    // Moved today: a soft glow that breathes three times once the pile is up, then settles.
    if (glow.current && pulse) {
      const p = since - delay - 0.7;
      const breath = still || p < 0 ? 0.12 : p < 3.6 ? 0.12 + 0.38 * Math.max(0, Math.sin((p / 1.2) * Math.PI)) : 0.12;
      glow.current.emissive.copy(pulse);
      glow.current.emissiveIntensity = hovered ? 0.5 : breath;
    }
  });
  const hoverProps = {
    onPointerOver: () => { setHovered(true); document.body.style.cursor = "pointer"; },
    onPointerOut: () => { setHovered(false); document.body.style.cursor = ""; },
  };
  return { group, glow, hovered, hoverProps };
}

const compact = (n: number) => n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(2)}M` : n >= 1000 ? `$${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : `$${Math.round(n)}`;
const GAIN = new THREE.Color("#8fdca6"), LOSS = new THREE.Color("#e8a294"), BASE_CASH = new THREE.Color(COLORS.cash);
const UP = new THREE.Color("#4fd07f"), DOWN = new THREE.Color("#e0574c");

// Cash tinted by gain (greener) or loss (redder); a 30% move is the full tint.
function cashColor(change: number | null | undefined, tint: boolean): THREE.Color {
  if (!tint || change == null || change === 0) return BASE_CASH;
  return BASE_CASH.clone().lerp(change > 0 ? GAIN : LOSS, Math.min(1, Math.abs(change) / 30));
}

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

const labelStyle = (active: boolean): React.CSSProperties => ({
  whiteSpace: "nowrap", padding: "4px 8px", borderRadius: "6px", cursor: "pointer",
  border: `1px solid ${active ? "rgba(255,255,255,0.45)" : "rgba(255,255,255,0.18)"}`,
  background: active ? "rgba(12,18,16,0.95)" : "rgba(12,18,16,0.82)", color: "#fff",
  fontFamily: "var(--font-mono)", fontSize: "11px", transition: "border-color 0.15s, background 0.15s",
});

function PileLabel({ pile, owed, full, active, isPrivate, onSelect }: {
  pile: VaultPile; owed: boolean; full: boolean; active: boolean; isPrivate: boolean; onSelect: (p: VaultPile) => void;
}) {
  const showAll = full || active;
  const day = pile.dayChange ?? 0;
  return (
    <button type="button" onClick={() => onSelect(pile)} style={labelStyle(active)}>
      <span style={{ color: owed ? "var(--red)" : "var(--green)", marginRight: "5px" }}>●</span>
      {pile.label}
      {showAll && <> {isPrivate ? "••••" : owed ? `−${compact(pile.value)}` : compact(pile.value)}</>}
      {showAll && pile.change != null && !isPrivate && (
        <span style={{ marginLeft: "5px", color: pile.change >= 0 ? "var(--green)" : "var(--red)" }}>{`${pile.change >= 0 ? "+" : ""}${pile.change.toFixed(1)}%`}</span>
      )}
      {showAll && Math.abs(day) >= 1 && !isPrivate && (
        <span style={{ marginLeft: "6px", padding: "0 5px", borderRadius: "4px", background: day >= 0 ? "rgba(79,208,127,0.18)" : "rgba(224,87,76,0.2)", color: day >= 0 ? "var(--green)" : "var(--red)" }}>
          {`${day >= 0 ? "+" : "−"}${compact(Math.abs(day))} today`}
        </span>
      )}
    </button>
  );
}

function CashPile({ pile, count, position, onSelect, isPrivate, delay = 0, labelLift = 0, fullLabel = true, tint = false }: {
  pile: VaultPile; count: number; position: [number, number, number]; onSelect: (p: VaultPile) => void; isPrivate: boolean;
  delay?: number; labelLift?: number; fullLabel?: boolean; tint?: boolean;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const day = pile.dayChange ?? 0;
  const pulse = Math.abs(day) >= 1 ? (day > 0 ? UP : DOWN) : null;
  const { group, glow, hovered, hoverProps } = useRiseAndHover(delay, pulse);
  const spots = useMemo(() => bundlePositions(count), [count]);
  const color = useMemo(() => cashColor(pile.change, tint), [pile.change, tint]);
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
          <meshStandardMaterial ref={glow} color={color} roughness={0.65} emissive={color} emissiveIntensity={0.12} />
        </instancedMesh>
      </group>
      <Html position={[spanX / 2, top + 0.45 + labelLift, 0]} center zIndexRange={hovered ? [40, 30] : [20, 0]}>
        <PileLabel pile={pile} owed={false} full={fullLabel} active={hovered} isPrivate={isPrivate} onSelect={onSelect} />
      </Html>
    </group>
  );
}

function DebtCrates({ pile, count, position, onSelect, isPrivate, delay = 0, labelLift = 0 }: {
  pile: VaultPile; count: number; position: [number, number, number]; onSelect: (p: VaultPile) => void; isPrivate: boolean; delay?: number; labelLift?: number;
}) {
  const { group, hovered, hoverProps } = useRiseAndHover(delay, null);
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
      <Html position={[0.3, top + 0.45 + labelLift, 0.3]} center zIndexRange={hovered ? [40, 30] : [20, 0]}>
        <PileLabel pile={pile} owed full active={hovered} isPrivate={isPrivate} onSelect={onSelect} />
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

export default function VaultScene({ piles, onSelect, isPrivate, tintByChange = false }: { piles: VaultPile[]; onSelect: (p: VaultPile) => void; isPrivate: boolean; tintByChange?: boolean }) {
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
      <ambientLight intensity={0.35} />
      <hemisphereLight args={["#e8f2ea", "#20261f", 0.55]} />
      <directionalLight position={[6, 12, 8]} intensity={1.1} castShadow shadow-mapSize={[1024, 1024]} />
      {[-4, 0, 4].map((x) => (
        <group key={x}>
          <pointLight position={[x, 5.5, 2]} intensity={14} distance={12} color={COLORS.lamp} />
          <mesh position={[x, 5.6, 2]}><coneGeometry args={[0.45, 0.35, 16, 1, true]} /><meshStandardMaterial color="#3a3f3d" side={THREE.DoubleSide} /></mesh>
          <mesh position={[x, 5.43, 2]} rotation={[-Math.PI / 2, 0, 0]}><circleGeometry args={[0.36, 24]} /><meshBasicMaterial color={COLORS.lamp} /></mesh>
        </group>
      ))}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, rows * cell / 2 - 1]} receiveShadow>
        <planeGeometry args={[floor, floor]} />
        <meshStandardMaterial color={COLORS.floor} roughness={0.95} />
      </mesh>
      <ContactShadows position={[0, 0.011, rows * cell / 2 - 1]} scale={floor} far={3} blur={2.4} opacity={0.55} resolution={512} color="#000000" />
      <mesh position={[0, 3, debtZ - 2.4]}>
        <boxGeometry args={[floor, 6, 0.2]} />
        <meshStandardMaterial color={COLORS.wall} roughness={0.9} />
      </mesh>
      {debts.length > 0 && <HazardZone width={Math.max(3, debts.length * 1.8)} depth={1.6} position={[0, 0, debtZ + 1.1]} />}
      {debts.map((d, i) => (
        <DebtCrates key={d.id} pile={d} count={Math.min(12, Math.max(1, Math.round(d.value / unit / 6)))}
          position={[i * 1.8 - ((debts.length - 1) * 1.8) / 2 - 0.3, 0, debtZ]} onSelect={onSelect} isPrivate={isPrivate} delay={0.25 + (assets.length + i) * 0.09}
          labelLift={(i % 2) * 0.5} />
      ))}
      {assets.map((a, i) => (
        <CashPile key={a.id} pile={a} count={Math.min(PER_PALLET * 4, Math.max(1, Math.round(a.value / unit)))}
          position={assetSpots[i]} onSelect={onSelect} isPrivate={isPrivate} delay={0.15 + i * 0.09}
          // Neighbors' labels sit at alternating heights; in a crowded vault only the six
          // biggest show full labels (the rest show their name, and everything on hover).
          labelLift={((i % cols) + Math.floor(i / cols)) % 2 * 0.55} fullLabel={assets.length <= 8 || i < 6} tint={tintByChange} />
      ))}
      <OrbitControls enablePan={false} minDistance={6} maxDistance={26} maxPolarAngle={Math.PI / 2.15} autoRotate autoRotateSpeed={0.35} target={[0, 0.5, rows * cell / 2 - 1.5]} />
    </Canvas>
  );
}

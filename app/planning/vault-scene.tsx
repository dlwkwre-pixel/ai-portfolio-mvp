"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { ContactShadows, Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import OfficeRoom, { type WindowWeather } from "./vault-office";
import { assignSlots, vaultGrid } from "./vault-layout";
import { BillShower, Butler, FlutterBill, OfficeDog } from "./vault-life";
import GoalJars, { type VaultGoal } from "./vault-jars";

// A gentleman's office where each pile is something you own (cash bundles on walnut trays,
// scaled to its value) or owe (oxblood leather ledger boxes by the back wall). Generic: the net worth vault passes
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
  kind?: "card" | "debt";    // owed: a credit card stands as a giant card; other debts go in the ledger
  rate?: number | null;      // APR/APY %, printed on the card
};

const BUNDLE = { w: 0.34, h: 0.12, d: 0.17 };
const PER_ROW = 3, PER_LAYER = 9, LAYERS = 4, PER_PALLET = PER_LAYER * LAYERS;
const PALLET_SIZE = 1.15;
const COLORS = { pallet: "#4a2a16", cash: "#cfe3c4", crate: "#5e1c16" };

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
    const since = state.clock.elapsedTime - start.current;
    const t = still ? 1 : Math.min(1, Math.max(0, (since - delay) / 0.7));
    g.scale.y = Math.max(0.001, 1 - Math.pow(1 - t, 3));
    const lift = hovered && !still ? 0.12 : 0;
    g.position.y += (lift - g.position.y) * 0.18;
  });
  const hoverProps = {
    onPointerOver: () => { setHovered(true); document.body.style.cursor = "pointer"; },
    onPointerOut: () => { setHovered(false); document.body.style.cursor = ""; },
  };
  return { group, hovered, still, hoverProps };
}

// Banknote bundle textures, painted once and shared by every pile.
let billMaterials: THREE.MeshStandardMaterial[] | null = null;
function paint(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  draw(canvas.getContext("2d")!);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const BAND = "#c9a24a";
function getBillMaterials(): THREE.MeshStandardMaterial[] {
  if (billMaterials) return billMaterials;
  // The bill's face, seen from above: border, engraved lines, portrait oval, corner numerals,
  // and the bank band across the middle.
  const face = paint(512, 256, (c) => {
    c.fillStyle = "#d9e2cc"; c.fillRect(0, 0, 512, 256);
    c.strokeStyle = "#3f6b45"; c.lineWidth = 10; c.strokeRect(10, 10, 492, 236);
    c.lineWidth = 2; c.strokeRect(24, 24, 464, 208);
    c.strokeStyle = "rgba(63,107,69,0.25)"; c.lineWidth = 1;
    for (let i = 0; i < 40; i++) { c.beginPath(); c.ellipse(256, 128, 60 + i * 6, 30 + i * 3, 0, 0, Math.PI * 2); c.stroke(); }
    c.fillStyle = "#c3d1b2"; c.beginPath(); c.ellipse(150, 128, 52, 70, 0, 0, Math.PI * 2); c.fill();
    c.strokeStyle = "#3f6b45"; c.lineWidth = 3; c.stroke();
    c.fillStyle = "#6f8f6a"; c.beginPath(); c.arc(150, 112, 22, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.ellipse(150, 168, 34, 22, 0, Math.PI, 0); c.fill();
    c.fillStyle = "#3f6b45"; c.font = "bold 34px Georgia, serif";
    c.fillText("100", 40, 64); c.fillText("100", 410, 220);
    c.font = "bold 22px Georgia, serif"; c.fillText("FEDERAL RESERVE NOTE", 268, 70);
    // bank band
    c.fillStyle = BAND; c.fillRect(300, 0, 64, 256);
    c.fillStyle = "rgba(0,0,0,0.18)"; c.fillRect(300, 0, 3, 256); c.fillRect(361, 0, 3, 256);
    c.fillStyle = "#7a5a20"; c.font = "bold 16px Arial, sans-serif";
    c.save(); c.translate(338, 128); c.rotate(-Math.PI / 2); c.textAlign = "center"; c.fillText("$10,000", 0, 6); c.restore();
  });
  // Long side: a stack of paper edges, with the band wrapping over it.
  const longSide = paint(512, 64, (c) => {
    c.fillStyle = "#e4ead8"; c.fillRect(0, 0, 512, 64);
    for (let y = 0; y < 64; y += 3) { c.fillStyle = y % 6 === 0 ? "rgba(70,95,70,0.35)" : "rgba(70,95,70,0.15)"; c.fillRect(0, y, 512, 1); }
    c.fillStyle = BAND; c.fillRect(300, 0, 64, 64);
  });
  // Short end: just paper edges (the band runs the other way).
  const end = paint(256, 64, (c) => {
    c.fillStyle = "#e4ead8"; c.fillRect(0, 0, 256, 64);
    for (let y = 0; y < 64; y += 3) { c.fillStyle = y % 6 === 0 ? "rgba(70,95,70,0.35)" : "rgba(70,95,70,0.15)"; c.fillRect(0, y, 256, 1); }
  });
  const mat = (map: THREE.Texture) => new THREE.MeshStandardMaterial({ map, roughness: 0.75, emissive: new THREE.Color("#000000") });
  // box faces: +x, -x, +y, -y, +z, -z
  billMaterials = [mat(end), mat(end), mat(face), mat(face), mat(longSide), mat(longSide)];
  return billMaterials;
}

// A shipping pallet's look in walnut: top slats over three runners.
function Pallet({ position, size }: { position: [number, number, number]; size: [number, number] }) {
  const [w, d] = size;
  const slats = Math.max(2, Math.round(w / 0.2));
  const slatW = (w - (slats - 1) * 0.03) / slats;
  return (
    <group position={position}>
      {[-d / 2 + 0.06, 0, d / 2 - 0.06].map((z) => (
        <mesh key={z} position={[0, 0.045, z]} castShadow receiveShadow>
          <boxGeometry args={[w, 0.09, 0.1]} /><meshStandardMaterial color="#2c180c" roughness={0.9} />
        </mesh>
      ))}
      {Array.from({ length: slats }, (_, i) => (
        <mesh key={i} position={[-w / 2 + slatW / 2 + i * (slatW + 0.03), 0.12, 0]} castShadow receiveShadow>
          <boxGeometry args={[slatW, 0.04, d]} /><meshStandardMaterial color={i % 2 ? COLORS.pallet : "#553220"} roughness={0.8} />
        </mesh>
      ))}
    </group>
  );
}

const billFace = (): THREE.Texture | null => getBillMaterials()[2]?.map ?? null;

const compact = (n: number) => n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(2)}M` : n >= 1000 ? `$${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : `$${Math.round(n)}`;
const GAIN = new THREE.Color("#a8f0bb"), LOSS = new THREE.Color("#ffb0a2"), BASE_CASH = new THREE.Color("#ffffff");

// Cash tinted by gain (greener) or loss (redder); a 30% move is the full tint.
function cashColor(change: number | null | undefined, tint: boolean): THREE.Color {
  if (!tint || change == null || change === 0) return BASE_CASH;
  return BASE_CASH.clone().lerp(change > 0 ? GAIN : LOSS, Math.min(1, Math.abs(change) / 30));
}

// Bundles for one pile: up to 36 per pallet, pallets laid side by side in a 2-wide cluster.
// The messy vault: no pallets. A pile's bundles land in a few heaps around its spot, some
// tumble loose across the floor, and single bills lie scattered among them. Seeded by the
// pile's id, so the mess is the same mess every visit.
type Placed = { p: THREE.Vector3; q: THREE.Quaternion };
const noRaycast = () => {};
function seeded(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
}
function messyLayout(count: number, seed: string): { bundles: Placed[]; bills: Placed[]; top: number } {
  const rnd = seeded(seed);
  const e = new THREE.Euler();
  const quat = (x: number, y: number, z: number) => new THREE.Quaternion().setFromEuler(e.set(x, y, z));
  const tiltQ = new THREE.Quaternion(), axis = new THREE.Vector3();
  const CX = 0.6, CZ = 0.4;            // middle of the pile's spot
  const LAYER = BUNDLE.h * 0.85;       // bundles settle into each other a little
  const PER_M2 = 9;                    // loosely packed bundles per square meter of mound
  const SLOPE = 0.5;                   // height ÷ radius: a low mound, the way loose money slumps

  // Mounds, not towers: a cone holding n bundles has radius ∝ n^(1/3), so ten times the money
  // is a mound about twice as wide and tall. More money also means more mounds.
  const looseN = count <= 3 ? 0 : Math.round(count * 0.15);
  const heapTotal = count - looseN;
  const heaps = Math.max(1, Math.min(4, Math.round(heapTotal / 28) + 1));
  const weights = Array.from({ length: heaps }, () => 0.6 + rnd() * 0.8);
  const wSum = weights.reduce((x, y) => x + y, 0);
  const sizes = weights.map((w) => Math.round((w / wSum) * heapTotal));
  sizes[0] += heapTotal - sizes.reduce((x, y) => x + y, 0);
  const volumePerR3 = (PER_M2 * Math.PI * SLOPE) / (3 * LAYER);  // bundles in a cone of radius 1
  const radii = sizes.map((n) => Math.max(0.22, Math.cbrt(Math.max(1, n) / volumePerR3)));

  // Biggest mound in the middle; the others nestle around its edge without merging.
  const order = radii.map((_, i) => i).sort((x, y) => radii[y] - radii[x]);
  const centers: [number, number][] = new Array(heaps);
  let reach = 0;
  order.forEach((h, k) => {
    if (k === 0) { centers[h] = [CX, CZ]; reach = radii[h]; return; }
    const ang = (k / Math.max(1, heaps - 1)) * Math.PI * 2 + rnd() * 0.8;
    const d = radii[order[0]] + radii[h] * 0.85;
    centers[h] = [CX + Math.cos(ang) * d, CZ + Math.sin(ang) * d];
    reach = Math.max(reach, d + radii[h]);
  });

  const bundles: Placed[] = [];
  let top = BUNDLE.h;
  sizes.forEach((n, h) => {
    const r = radii[h], height = r * SLOPE;
    let placed = 0;
    for (let layer = 0; placed < n; layer++) {
      const rl = Math.max(0.14, r * (1 - (layer * LAYER) / Math.max(LAYER, height)));
      const fit = Math.max(1, Math.round(PER_M2 * Math.PI * rl * rl));
      for (let k = 0; k < fit && placed < n; k++, placed++) {
        const ang = rnd() * Math.PI * 2, d = rl * Math.sqrt(rnd());
        const y = BUNDLE.h / 2 + layer * LAYER + rnd() * 0.02;
        top = Math.max(top, y + BUNDLE.h / 2);
        // lie along the slope: tip outward, more so near the edge
        const q = quat(0, rnd() * Math.PI * 2, 0);
        axis.set(Math.sin(ang), 0, -Math.cos(ang));
        tiltQ.setFromAxisAngle(axis, (d / Math.max(0.01, rl)) * Math.atan(SLOPE) * (0.6 + rnd() * 0.6));
        q.premultiply(tiltQ);
        bundles.push({ p: new THREE.Vector3(centers[h][0] + Math.cos(ang) * d, y, centers[h][1] + Math.sin(ang) * d), q });
      }
    }
  });
  // A few bundles that slid off, lying flat just past the mounds.
  for (let i = 0; i < looseN; i++) {
    const ang = rnd() * Math.PI * 2, d = reach + 0.15 + rnd() * (0.5 + reach * 0.4);
    bundles.push({ p: new THREE.Vector3(CX + Math.cos(ang) * d, BUNDLE.h / 2, CZ + Math.sin(ang) * d), q: quat(0, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.05) });
  }
  // Single bills: more for more money, but a small pile isn't buried in confetti.
  const billN = Math.min(60, 4 + Math.round(Math.sqrt(count) * 4));
  const bills: Placed[] = Array.from({ length: billN }, () => {
    const ang = rnd() * Math.PI * 2, d = reach * 0.7 + rnd() * (0.6 + reach * 0.6);
    return { p: new THREE.Vector3(CX + Math.cos(ang) * d, 0.006 + rnd() * 0.01, CZ + Math.sin(ang) * d), q: quat((rnd() - 0.5) * 0.05, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.05) };
  });
  return { bundles, bills, top };
}

function bundlePositions(count: number): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < count; i++) {
    const pallet = Math.floor(i / PER_PALLET);
    const inPallet = i % PER_PALLET;
    const layer = Math.floor(inPallet / PER_LAYER);
    const slot = inPallet % PER_LAYER;
    // One or two bundles sit centered on their small pallet (not in a full pallet's corner).
    if (count < PER_ROW) {
      out.push(new THREE.Vector3((i - (count - 1) / 2) * (BUNDLE.w + 0.02), 0.16 + BUNDLE.h / 2, 0));
      continue;
    }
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

// Bank names arrive in caps and some names run long; keep labels short so they overlap less.
function shortLabel(label: string): string {
  const cased = label === label.toUpperCase() && /[A-Z]{4,}/.test(label)
    ? label.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
    : label;
  return cased.length > 22 ? `${cased.slice(0, 20).trimEnd()}…` : cased;
}

const labelStyle = (active: boolean): React.CSSProperties => ({
  whiteSpace: "nowrap", padding: "4px 8px", borderRadius: "6px", cursor: "pointer",
  border: `1px solid ${active ? "rgba(255,255,255,0.45)" : "rgba(255,255,255,0.18)"}`,
  background: active ? "rgba(12,18,16,0.95)" : "rgba(12,18,16,0.82)", color: "#fff",
  fontFamily: "var(--font-mono)", fontSize: "11px", transition: "border-color 0.15s, background 0.15s",
});

// Labels never overlap: every label registers where it hangs in 3D, and a resolver projects
// them to the screen a few times a second and nudges each one up until it's clear of the
// ones already placed (bigger piles, the hovered one and the focused one go first). A label
// with no clear spot fades out until its pile is hovered.
type LabelEntry = { el: HTMLElement; anchor: THREE.Vector3; priority: () => number };
const LabelRegistry = createContext<Map<string, LabelEntry> | null>(null);

export function useRegisterLabel(id: string, anchor: [number, number, number], priority: () => number) {
  const registry = useContext(LabelRegistry);
  const el = useRef<HTMLButtonElement>(null);
  const prio = useRef(priority);
  useEffect(() => { prio.current = priority; });
  useEffect(() => {
    if (!registry || !el.current) return;
    registry.set(id, { el: el.current, anchor: new THREE.Vector3(...anchor), priority: () => prio.current() });
    return () => { registry.delete(id); };
  }, [registry, id, anchor[0], anchor[1], anchor[2]]); // eslint-disable-line react-hooks/exhaustive-deps
  return el;
}

function LabelResolver() {
  const registry = useContext(LabelRegistry);
  const { camera, size } = useThree();
  const frame = useRef(0);
  const [v] = useState(() => new THREE.Vector3());
  useFrame(() => {
    if (!registry || frame.current++ % 4 !== 0) return;
    const items = [...registry.values()].map((e) => {
      v.copy(e.anchor).project(camera);
      return { e, x: (v.x + 1) / 2 * size.width, y: (1 - v.y) / 2 * size.height, behind: v.z > 1, w: e.el.offsetWidth, h: e.el.offsetHeight, p: e.priority() };
    }).sort((a, b) => b.p - a.p);
    const placed: { l: number; r: number; t: number; b: number }[] = [];
    for (const it of items) {
      if (it.behind || it.p === -Infinity) { it.e.el.style.opacity = "0"; it.e.el.style.pointerEvents = "none"; continue; }
      let shift: number | null = null;
      for (let k = 0; k < 5; k++) {
        const dy = -k * (it.h + 4);
        const rect = { l: it.x - it.w / 2 - 3, r: it.x + it.w / 2 + 3, t: it.y + dy - it.h / 2 - 2, b: it.y + dy + it.h / 2 + 2 };
        if (!placed.some((q) => rect.l < q.r && rect.r > q.l && rect.t < q.b && rect.b > q.t)) { shift = dy; placed.push(rect); break; }
      }
      it.e.el.style.transform = `translateY(${shift ?? 0}px)`;
      it.e.el.style.opacity = shift === null ? "0" : "1";
      it.e.el.style.pointerEvents = shift === null ? "none" : "auto";
    }
  });
  return null;
}

function PileLabel({ pile, owed, full, active, isPrivate, onSelect, labelRef }: {
  pile: VaultPile; owed: boolean; full: boolean; active: boolean; isPrivate: boolean; onSelect: (p: VaultPile) => void;
  labelRef?: React.Ref<HTMLButtonElement>;
}) {
  const showAll = full || active;
  const day = pile.dayChange ?? 0;
  return (
    <button ref={labelRef} type="button" onClick={() => onSelect(pile)} style={{ ...labelStyle(active), opacity: 0, transition: "transform 0.25s ease, opacity 0.25s ease, border-color 0.15s, background 0.15s" }}>
      <span style={{ color: owed ? "var(--red)" : "var(--green)", marginRight: "5px" }}>●</span>
      {shortLabel(pile.label)}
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

function CashPile({ pile, count, position, onSelect, isPrivate, delay = 0, fullLabel = true, tint = false, focused = false, messy = false, labelsAlways = false }: {
  pile: VaultPile; count: number; position: [number, number, number]; onSelect: (p: VaultPile) => void; isPrivate: boolean;
  delay?: number; fullLabel?: boolean; tint?: boolean; focused?: boolean;
  messy?: boolean;        // scattered on the floor instead of stacked on pallets
  labelsAlways?: boolean; // otherwise the tag shows only on hover / when focused
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const billsRef = useRef<THREE.InstancedMesh>(null);
  // Bundles added since the last size (a month of the replay) fade in from clear to full
  // color in their own mesh, then join the pile.
  const freshRef = useRef<THREE.InstancedMesh>(null);
  const prevCount = useRef<number | null>(null);
  const fade = useRef<{ to: number; t0: number | null } | null>(null);
  const day = pile.dayChange ?? 0;
  const { group, hovered, hoverProps } = useRiseAndHover(delay);
  useFrame((state) => {
    const f = fade.current, main = ref.current, fresh = freshRef.current;
    if (!f || !main || !fresh) return;
    if (f.t0 === null) f.t0 = state.clock.elapsedTime;
    const k = Math.min(1, (state.clock.elapsedTime - f.t0) / 0.55);
    const mats = fresh.material;
    if (Array.isArray(mats)) for (const m of mats) m.opacity = k * k * (3 - 2 * k);
    if (k >= 1) { main.count = f.to; fresh.count = 0; fade.current = null; }
  });
  const spots = useMemo(() => bundlePositions(count), [count]);
  const mess = useMemo(() => (messy ? messyLayout(count, pile.id) : null), [messy, count, pile.id]);
  const color = useMemo(() => cashColor(pile.change, tint), [pile.change, tint]);
  const pallets = Math.max(1, Math.ceil(count / PER_PALLET));
  useLayoutEffect(() => {
    const main = ref.current, fresh = freshRef.current;
    if (!main) return;
    const q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
    const mats: THREE.Matrix4[] = mess
      ? mess.bundles.map((b) => new THREE.Matrix4().compose(b.p, b.q, one))
      // Hand-stacked, not machine-perfect: each bundle a few degrees and millimeters off.
      : spots.map((p, i) => {
        const j = Math.sin(i * 12.9898) * 43758.5453; const r = j - Math.floor(j);
        q.setFromAxisAngle(up, (r - 0.5) * 0.09);
        return new THREE.Matrix4().compose(new THREE.Vector3(p.x + (r - 0.5) * 0.02, p.y, p.z + (0.5 - r) * 0.015), q, one);
      });
    mats.forEach((m, i) => main.setMatrixAt(i, m));
    main.instanceMatrix.needsUpdate = true;
    if (mess && billsRef.current) {
      const m = new THREE.Matrix4();
      mess.bills.forEach((b, i) => { m.compose(b.p, b.q, one); billsRef.current?.setMatrixAt(i, m); });
      billsRef.current.instanceMatrix.needsUpdate = true;
    }
    const n = mats.length, prev = prevCount.current;
    prevCount.current = n;
    if (prev !== null && n > prev && fresh) {
      // the new ones: drawn faded in their own mesh until the fade finishes
      for (let i = prev; i < n; i++) fresh.setMatrixAt(i - prev, mats[i]);
      fresh.instanceMatrix.needsUpdate = true;
      fresh.count = n - prev;
      main.count = prev;
      // (the fade's first frame sets their opacity to 0)
      fade.current = { to: n, t0: null };
    } else {
      main.count = Math.max(1, n);
      if (fresh) fresh.count = 0;
      fade.current = null;
    }
    main.computeBoundingSphere(); main.computeBoundingBox();
  }, [spots, mess]);
  // Each pile gets its own copy of the bill materials (so tint and glow stay per pile).
  useLayoutEffect(() => {
    if (!ref.current) return;
    const mats = getBillMaterials().map((m) => { const c = m.clone(); c.color.copy(color); return c; });
    ref.current.material = mats;
    if (billsRef.current) billsRef.current.material = mats;
    const faded = mats.map((m) => { const c = m.clone(); c.transparent = true; c.opacity = 0; return c; });
    if (freshRef.current) freshRef.current.material = faded;
    return () => { mats.forEach((m) => m.dispose()); faded.forEach((m) => m.dispose()); };
  }, [color, messy]);
  const top = mess ? mess.top : 0.16 + Math.min(LAYERS, Math.ceil(Math.min(count, PER_PALLET) / PER_LAYER)) * (BUNDLE.h + 0.01);
  const spanX = mess ? 1.2 : (Math.min(pallets, 2) - 1) * (PALLET_SIZE + 0.15);
  const labelX = mess ? 0.6 : spanX / 2, labelZ = mess ? 0.4 : 0;
  // -Infinity: hidden until pointed at (the resolver skips it)
  const labelRef = useRegisterLabel(pile.id, [position[0] + labelX, top + 0.45, position[2] + labelZ],
    () => (focused ? 3e12 : hovered ? 2e12 : labelsAlways ? pile.value : -Infinity));
  return (
    <group position={position}>
      <group ref={group} onClick={(e) => { e.stopPropagation(); onSelect(pile); }} {...hoverProps}>
        {!messy && Array.from({ length: pallets }, (_, k) => (
          <Pallet key={k} position={[(k % 2) * (PALLET_SIZE + 0.15), 0, Math.floor(k / 2) * (PALLET_SIZE + 0.15)]}
            size={count < PER_ROW ? [count * (BUNDLE.w + 0.02) + 0.16, 0.4] : [PALLET_SIZE, PALLET_SIZE]} />
        ))}
        {/* sized for the biggest pile once; how many are drawn is set in the layout effect */}
        <instancedMesh ref={ref} args={[undefined, undefined, PER_PALLET * 4]} castShadow
          // down today: the stack sags a little
          scale={[1, day <= -1 ? 0.95 : 1, 1]} rotation={[0, 0, day <= -1 ? 0.02 : 0]}>
          <boxGeometry args={[BUNDLE.w, BUNDLE.h, BUNDLE.d]} />
        </instancedMesh>
        <instancedMesh ref={freshRef} args={[undefined, undefined, PER_PALLET * 4]} raycast={noRaycast}
          scale={[1, day <= -1 ? 0.95 : 1, 1]} rotation={[0, 0, day <= -1 ? 0.02 : 0]}>
          <boxGeometry args={[BUNDLE.w, BUNDLE.h, BUNDLE.d]} />
        </instancedMesh>
        {mess && (
          // single bills strewn on the floor
          <instancedMesh key={`bills-${mess.bills.length}`} ref={billsRef} args={[undefined, undefined, mess.bills.length]} receiveShadow raycast={noRaycast}>
            <boxGeometry args={[BUNDLE.w, 0.004, BUNDLE.d]} />
          </instancedMesh>
        )}
      </group>
      {/* up today: now and then a bill flutters off the top */}
      {day >= 1 && <FlutterBill top={[labelX, top + 0.05, labelZ]} billTexture={billFace()} />}
      <Html position={[labelX, top + 0.45, labelZ]} center zIndexRange={hovered || focused ? [40, 30] : [20, 0]}>
        <PileLabel pile={pile} owed={false} full={fullLabel || focused} active={hovered || focused} isPrivate={isPrivate} onSelect={onSelect} labelRef={labelRef} />
      </Html>
    </group>
  );
}

// A credit card balance as a giant card on an easel: balance and APR printed on it, and the
// card itself shrinks as the balance comes down.
function GiantCard({ pile, position, size, onSelect, isPrivate, delay = 0, focused = false }: {
  pile: VaultPile; position: [number, number, number]; size: number; onSelect: (p: VaultPile) => void; isPrivate: boolean; delay?: number; focused?: boolean;
}) {
  const { group, hovered, hoverProps } = useRiseAndHover(delay);
  const w = 1.7 * size, h = 1.07 * size;
  const labelRef = useRegisterLabel(pile.id, [position[0], 0.5 + h + 0.35, position[2]], () => (focused ? 3e12 : hovered ? 2e12 : pile.value));
  const face = useMemo(() => paint(512, 322, (c) => {
    const g = c.createLinearGradient(0, 0, 512, 322);
    g.addColorStop(0, "#1b1b1f"); g.addColorStop(0.55, "#34343a"); g.addColorStop(1, "#16161a");
    c.fillStyle = g; c.beginPath(); c.roundRect(0, 0, 512, 322, 28); c.fill();
    c.strokeStyle = "#c9a24a"; c.lineWidth = 4; c.beginPath(); c.roundRect(8, 8, 496, 306, 22); c.stroke();
    // chip
    const chip = c.createLinearGradient(48, 110, 118, 160); chip.addColorStop(0, "#e8cf8e"); chip.addColorStop(1, "#a8823a");
    c.fillStyle = chip; c.beginPath(); c.roundRect(48, 108, 70, 54, 8); c.fill();
    c.strokeStyle = "rgba(0,0,0,0.3)"; c.lineWidth = 2; c.beginPath(); c.moveTo(48, 135); c.lineTo(118, 135); c.moveTo(83, 108); c.lineTo(83, 162); c.stroke();
    c.fillStyle = "#e9e4d8"; c.font = "bold 24px Arial, sans-serif";
    const name = pile.label.replace(/\s*\*+\d+.*$/, "").replace(/\s*··\d+$/, "");
    c.fillText(name.length > 26 ? `${name.slice(0, 25)}…` : name, 48, 64);
    c.fillStyle = "#b9b3a6"; c.font = "18px Arial, sans-serif"; c.fillText("BALANCE OWED", 48, 214);
    c.fillStyle = "#ffffff"; c.font = "bold 52px 'Courier New', monospace";
    c.fillText(isPrivate ? "••••••" : `$${pile.value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 48, 268);
    if (pile.rate != null && !isPrivate) { c.fillStyle = "#e8cf8e"; c.font = "bold 22px Arial, sans-serif"; c.fillText(`${pile.rate.toFixed(2)}% APR`, 48, 300); }
    c.fillStyle = "#c0392b"; c.beginPath(); c.roundRect(370, 40, 104, 40, 8); c.fill();
    c.fillStyle = "#fff"; c.font = "bold 22px Arial, sans-serif"; c.fillText("OWED", 389, 68);
  }), [pile, isPrivate]);
  return (
    <group position={position}>
      <group ref={group} onClick={(e) => { e.stopPropagation(); onSelect(pile); }} {...hoverProps}>
        {/* easel */}
        {[-0.45, 0.45].map((x) => (
          <mesh key={x} position={[x * size, 0.75 * size, -0.12]} rotation={[0.18, 0, x > 0 ? -0.08 : 0.08]} castShadow>
            <boxGeometry args={[0.06, 1.6 * size, 0.06]} /><meshStandardMaterial color="#3d2414" />
          </mesh>
        ))}
        <mesh position={[0, 0.85 * size, -0.42]} rotation={[-0.35, 0, 0]}><boxGeometry args={[0.05, 1.6 * size, 0.05]} /><meshStandardMaterial color="#3d2414" /></mesh>
        <mesh position={[0, 0.42, 0.02]}><boxGeometry args={[1.0 * size, 0.05, 0.16]} /><meshStandardMaterial color="#3d2414" /></mesh>
        {/* the card, leaning back on the easel */}
        <group position={[0, 0.45 + h / 2, 0]} rotation={[-0.18, 0, 0]}>
          <mesh castShadow>
            <boxGeometry args={[w, h, 0.03]} />
            <meshStandardMaterial color="#1b1b1f" metalness={0.6} roughness={0.35} />
          </mesh>
          <mesh position={[0, 0, 0.016]}>
            <planeGeometry args={[w, h]} />
            <meshStandardMaterial map={face} metalness={0.3} roughness={0.4} transparent />
          </mesh>
        </group>
      </group>
      <Html position={[0, 0.5 + h + 0.35, 0]} center zIndexRange={hovered || focused ? [40, 30] : [20, 0]}>
        <PileLabel pile={pile} owed full active={hovered || focused} isPrivate={isPrivate} onSelect={onSelect} labelRef={labelRef} />
      </Html>
    </group>
  );
}

// A spot on the rug a pile can be moved to (shown while arranging).
function SlotMarker({ position, empty, onTap }: { position: [number, number, number]; empty: boolean; onTap: () => void }) {
  const size = PALLET_SIZE + 0.5;
  const c: [number, number, number] = [position[0] + (PALLET_SIZE + 0.15) / 2, 0.02, position[2] + 0.2];
  return (
    <group position={c}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} onClick={(e) => { e.stopPropagation(); onTap(); }}
        onPointerOver={() => { document.body.style.cursor = "pointer"; }} onPointerOut={() => { document.body.style.cursor = ""; }}>
        <planeGeometry args={[size * 1.6, size * 1.4]} />
        <meshBasicMaterial color="#c9a24a" transparent opacity={empty ? 0.18 : 0.06} depthWrite={false} />
      </mesh>
      {[[0, size * 0.7, size * 1.6, 0.04], [0, -size * 0.7, size * 1.6, 0.04], [size * 0.8, 0, 0.04, size * 1.4], [-size * 0.8, 0, 0.04, size * 1.4]].map(([x, z, w, d], k) => (
        <mesh key={k} position={[x, 0.003, z]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[w, d]} /><meshBasicMaterial color="#c9a24a" transparent opacity={0.7} /></mesh>
      ))}
    </group>
  );
}

// Glides the camera to center on the focused pile (or back to the whole room), then lets go
// so dragging stays free.
function CameraRig({ target, distance }: { target: [number, number, number]; distance: number }) {
  const { camera, controls, size } = useThree() as unknown as {
    camera: THREE.PerspectiveCamera; size: { width: number; height: number };
    controls: { target: THREE.Vector3; update: () => void; maxDistance?: number; addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void } | null;
  };
  // A tall, narrow (portrait phone) view sees less of the room sideways: back the camera off.
  const aspect = size.width / Math.max(1, size.height);
  const fit = aspect < 1.2 ? Math.min(2.1, 1.25 / aspect) : 1;
  const moving = useRef(true);
  const startedAt = useRef<number | null>(null);
  const [goal] = useState(() => new THREE.Vector3());
  const [dir] = useState(() => new THREE.Vector3());
  useEffect(() => { moving.current = true; startedAt.current = null; }, [target[0], target[1], target[2], distance, fit]); // eslint-disable-line react-hooks/exhaustive-deps
  // The moment the person drags or zooms, the glide lets go: their camera, not ours.
  useEffect(() => {
    if (!controls?.addEventListener) return;
    const stop = () => { moving.current = false; };
    controls.addEventListener("start", stop);
    return () => controls.removeEventListener?.("start", stop);
  }, [controls]);
  useFrame((state) => {
    if (!controls || !moving.current) return;
    if (startedAt.current === null) startedAt.current = state.clock.elapsedTime;
    // never chase forever (a distance past the zoom limit can't be reached)
    if (state.clock.elapsedTime - startedAt.current > 2.5) { moving.current = false; return; }
    goal.set(...target);
    controls.target.lerp(goal, 0.08);
    dir.copy(camera.position).sub(controls.target);
    const d = dir.length();
    const want = Math.min(distance * fit, (controls.maxDistance ?? Infinity) - 0.1);
    dir.setLength(d + (want - d) * 0.08);
    camera.position.copy(controls.target).add(dir);
    controls.update();
    if (controls.target.distanceTo(goal) < 0.02 && Math.abs(d - want) < 0.05) moving.current = false;
  });
  return null;
}

export default function VaultScene({ piles, onSelect, isPrivate, tintByChange = false, focusId = null, layout = null, arranging = false, onSlotTap, newHigh = false, milestone = false, weather = null, goals = [], onGoalSelect, messy = false, scaleMax = null, showLabels = false }: {
  piles: VaultPile[];
  onSelect: (p: VaultPile) => void;   // a pile (or its label) was tapped
  isPrivate: boolean;
  tintByChange?: boolean;
  focusId?: string | null;            // center the camera on this pile
  layout?: (string | null)[] | null;  // the user's arrangement: spot index → pile id
  arranging?: boolean;                // show the spots, so piles can be moved
  onSlotTap?: (slot: number) => void;
  newHigh?: boolean;                  // net worth at an all-time high: the butler brings a bourbon
  milestone?: boolean;                // crossed a round number since last visit: bills rain down
  weather?: WindowWeather | null;     // live weather outside the windows
  goals?: VaultGoal[];                // savings goals, as jars on the back bench
  messy?: boolean;                    // cash strewn across the floor instead of on pallets
  scaleMax?: number | null;           // hold the money scale (time-lapse): one bundle = same $ every frame
  showLabels?: boolean;               // every pile's tag up (time-lapse), not just on hover
  onGoalSelect?: (g: VaultGoal) => void;
}) {
  const [registry] = useState(() => new Map<string, LabelEntry>());
  // Phones and tablets: a lighter vault (lower resolution, no shadows, fewer particles).
  const [lowPower] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(max-width: 768px), (pointer: coarse)").matches);
  // Day or night outside, from the viewer's clock (windows, and how bright the room is).
  const [hour] = useState(() => new Date().getHours() + new Date().getMinutes() / 60);
  const daylight = hour >= 7 && hour < 17.5 ? 1 : hour >= 17.5 && hour < 19.5 ? 0.5 : 0;
  const assets = piles.filter((p) => !p.owed && p.value > 0).sort((a, b) => b.value - a.value);
  const debts = piles.filter((p) => p.owed && p.value > 0).sort((a, b) => b.value - a.value);
  // One bundle stands for this many dollars: the biggest pile gets ~4 pallets at most.
  const biggest = scaleMax ?? Math.max(1, ...assets.map((a) => a.value), ...debts.map((d) => d.value));
  const unit = Math.max(50, biggest / (PER_PALLET * 4));
  const { cols, rows, slots } = vaultGrid(assets.length);
  const cell = PALLET_SIZE * 2 + 1.4;
  const slotPos = (i: number): [number, number, number] => [(i % cols) * cell - ((cols - 1) * cell) / 2, 0, Math.floor(i / cols) * cell];
  // Each pile goes to its spot in the user's arrangement (biggest first by default).
  const slotIds = assignSlots(assets.map((a) => a.id), layout);
  const assetSpots = assets.map((a) => slotPos(slotIds.indexOf(a.id)));
  const debtZ = -2.6;
  const counts = assets.map((a) => Math.min(PER_PALLET * 4, Math.max(1, Math.round(a.value / unit))));
  const cards = debts.filter((d) => d.kind === "card");
  const debtSpots = debts.map((d) => {
    const i = cards.indexOf(d);
    return [i * 2.4 - ((cards.length - 1) * 2.4) / 2, 0, debtZ] as [number, number, number];
  });
  const biggestCard = Math.max(1, ...cards.map((c) => c.value));
  const cardSize = (v: number) => 0.55 + 0.6 * Math.sqrt(v / biggestCard) * Math.min(1, biggestCard / 2500 + 0.4);
  const roomW = Math.max(cols * cell + 8, 16);
  const zBack = debtZ - 2.2;
  const zFront = Math.max(rows * cell + 4, 8);
  // Where the camera looks: the whole money area, or the middle of the focused pile.
  const roomCenter: [number, number, number] = [0, 0.6, rows * cell / 2 - 1.5];
  const focusTarget = ((): [number, number, number] => {
    const ai = assets.findIndex((a) => a.id === focusId);
    if (ai >= 0) {
      const pallets = Math.max(1, Math.ceil(counts[ai] / PER_PALLET));
      const sx = (Math.min(pallets, 2) - 1) * (PALLET_SIZE + 0.15), sz = (Math.ceil(pallets / 2) - 1) * (PALLET_SIZE + 0.15);
      return [assetSpots[ai][0] + sx / 2, 0.45, assetSpots[ai][2] + sz / 2];
    }
    const di = debts.findIndex((d) => d.id === focusId);
    if (di >= 0) {
      // a card on its easel, or the ledger on the desk for any other debt
      return debts[di].kind === "card" ? [debtSpots[di][0], 1.0, debtSpots[di][2]] : [roomW / 2 - 1.9, 0.9, (zBack + zFront) / 2 + 0.5];
    }
    return roomCenter;
  })();
  // The office around the money: cards by the back wall, plenty of floor on every side.

  return (
    <Canvas shadows={!lowPower} camera={{ position: [7, 7, 11], fov: lowPower ? 48 : 42 }} dpr={lowPower ? [1, 1.25] : [1, 1.75]}
      gl={{ powerPreference: lowPower ? "low-power" : "high-performance", antialias: !lowPower }} onPointerMissed={() => { document.body.style.cursor = ""; }}>
      <color attach="background" args={["#120b07"]} />
      <fog attach="fog" args={["#120b07", 20, 40]} />
      <ambientLight intensity={0.22 + daylight * 0.18} color="#ffd9b0" />
      <hemisphereLight args={["#ffe2bd", "#1a0e07", 0.35 + daylight * 0.3]} />
      <directionalLight position={[6, 10, 8]} intensity={0.55} color="#ffd7a8" castShadow shadow-mapSize={[1024, 1024]} />
      <OfficeRoom width={roomW} zBack={zBack} zFront={zFront} hour={hour} weather={weather} isPrivate={isPrivate} lowPower={lowPower}
        ledger={debts.map((d) => ({ label: d.label, value: d.value }))}
        rugCenter={[0, rows * cell / 2 - cell / 2]} rugSize={[Math.max(6, cols * cell + 1), Math.max(5, rows * cell + 1)]} />
      {!lowPower && <ContactShadows key={`${messy ? "m" : "t"}-${assets.map((a) => Math.round(a.value / unit)).join(".")}`} frames={150} position={[0, 0.012, (zBack + zFront) / 2]} scale={Math.max(roomW, zFront - zBack)} far={3} blur={2.4} opacity={0.6} resolution={512} color="#000000" />}
      <LabelRegistry.Provider value={registry}>
        {debts.map((d, i) => d.kind === "card" ? (
          <GiantCard key={d.id} pile={d} position={debtSpots[i]} size={cardSize(d.value)} onSelect={onSelect} isPrivate={isPrivate}
            delay={0.25 + (assets.length + i) * 0.09} focused={focusId === d.id} />
        ) : null)}
        {assets.map((a, i) => (
          <CashPile key={a.id} pile={a} count={counts[i]}
            position={assetSpots[i]} onSelect={onSelect} isPrivate={isPrivate} delay={0.15 + i * 0.09}
            // in a crowded vault only the eight biggest show full labels (the rest their name)
            fullLabel={lowPower ? assets.length <= 4 || i < 4 : assets.length <= 10 || i < 8} tint={tintByChange} focused={focusId === a.id}
            messy={messy} labelsAlways={arranging || showLabels} />
        ))}
        {goals.length > 0 && (
          // back wall, between the grandfather clock and the bourbon shelf
          <GoalJars goals={goals} onSelect={(g) => onGoalSelect?.(g)}
            center={[((-roomW / 2 + 4.0) + (roomW / 2 - 3.6)) / 2, 0, zBack + 0.5]} maxWidth={roomW - 7.6} />
        )}
        <LabelResolver />
        {arranging && Array.from({ length: slots }, (_, i) => (
          <SlotMarker key={i} position={slotPos(i)} empty={slotIds[i] === null} onTap={() => onSlotTap?.(i)} />
        ))}
      </LabelRegistry.Provider>
      <CameraRig target={focusTarget} distance={focusId ? 6.5 : 15} />
      <OfficeDog rest={[-roomW / 2 + 2.6, zFront - 2.7]} goTo={focusId && !arranging ? [focusTarget[0], focusTarget[2]] : null} />
      <Butler active={newHigh} from={[-roomW / 2 + 1.2, zFront - 0.8]} to={[roomCenter[0] + 1.6, roomCenter[2] + 2.4]} />
      <BillShower active={milestone} center={roomCenter} billTexture={billFace()} />
      {/* Turn all the way around: whichever wall is between the camera and the money steps
          aside. The camera never dips under the floor. */}
      <OrbitControls makeDefault enablePan={false} minDistance={3.5} maxDistance={Math.min(24, roomW + 4)} minPolarAngle={0.3} maxPolarAngle={Math.PI / 2.25} />
    </Canvas>
  );
}

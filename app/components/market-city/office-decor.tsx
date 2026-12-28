"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { Globe } from "@/app/planning/vault-office";
import { DIMENSION_ORDER, bandColor } from "@/lib/regime/city-mapping";
import type { OfficeData } from "./office-data";

// Each office reflects what it measures. A signature piece per part shows a REAL reading (the
// office hint says which), and the room's mood follows the score band: favorable = bright and
// tidy, unfavorable = dim, cooler, a red desk beacon, cold coffee piling up. Office-local
// coordinates (1 unit = 1 m): window wall at z = −2.5, left wall x = −3, desk centered at z −1.05.
// Scene materials: colors here are constants.

export type Mood = "favorable" | "mixed" | "unfavorable";
export function moodFor(d: OfficeData): Mood {
  if (d.key === "tower") return d.toneVar.includes("red") ? "unfavorable" : d.toneVar.includes("amber") ? "mixed" : "favorable";
  return d.score >= 65 ? "favorable" : d.score >= 45 ? "mixed" : "unfavorable";
}

// wall + wainscot per office
export const OFFICE_FINISH: Record<OfficeData["key"], { wall: string; wainscot: string; trim: string }> = {
  tower: { wall: "#cfc5b4", wainscot: "#3a2416", trim: "#24160d" },
  macro: { wall: "#e6dfcf", wainscot: "#b9b2a4", trim: "#8f877a" },          // stone, civic
  growth: { wall: "#e2dccf", wainscot: "#6b5a44", trim: "#4a3d2e" },
  volatility: { wall: "#dfe1da", wainscot: "#5b6662", trim: "#3d4744" },      // calm grey-green
  liquidity: { wall: "#d9e3e4", wainscot: "#3f5a63", trim: "#2c414a" },       // water blues
  inflation: { wall: "#e8dccb", wainscot: "#7a4a2a", trim: "#56331c" },       // warm, heat
  geopolitical: { wall: "#dcd9d0", wainscot: "#2f3d48", trim: "#1f2a33" },    // map room navy
};

function canvasTex(w: number, h: number, paint: (c: CanvasRenderingContext2D) => void) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  paint(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
// painted once per mount; OfficeDecor remounts a piece (key) when its reading changes
function useTex(w: number, h: number, paint: (c: CanvasRenderingContext2D) => void) {
  const [tex] = useState(() => canvasTex(w, h, paint));
  useLayoutEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

// A framed board on the left wall, facing into the room.
function WallBoard({ tex, w = 1.5, h = 1.0, z = -1.0, y = 1.75, frame = "#3d2a1c" }: { tex: THREE.Texture; w?: number; h?: number; z?: number; y?: number; frame?: string }) {
  return (
    <group position={[-2.97, y, z]} rotation={[0, Math.PI / 2, 0]}>
      <mesh castShadow><boxGeometry args={[w + 0.08, h + 0.08, 0.04]} /><meshStandardMaterial color={frame} roughness={0.6} /></mesh>
      <mesh position={[0, 0, 0.021]}><planeGeometry args={[w, h]} /><meshStandardMaterial map={tex} roughness={0.85} /></mesh>
    </group>
  );
}

// ── Macro: chalkboard yield curve ─────────────────────────────────────────────
function MacroPiece({ d }: { d: OfficeData }) {
  const curve = d.decor.curve;
  const tex = useTex(768, 512, (c) => {
    c.fillStyle = "#24332b"; c.fillRect(0, 0, 768, 512);
    c.strokeStyle = "rgba(255,255,255,0.15)"; c.lineWidth = 2;
    c.beginPath(); c.moveTo(80, 60); c.lineTo(80, 430); c.lineTo(720, 430); c.stroke();
    c.fillStyle = "rgba(240,240,230,0.85)"; c.font = "600 34px 'Comic Sans MS', 'Segoe Print', cursive";
    c.fillText("Yield curve", 100, 60);
    c.font = "500 24px 'Segoe Print', cursive";
    const mats = ["3m", "2y", "5y", "10y", "30y"];
    mats.forEach((m, i) => c.fillText(m, 100 + i * 150, 470));
    if (curve != null) {
      // a schematic curve whose 2y→10y slope is the real spread (inverted when negative)
      const base = 300, slope = Math.max(-1.5, Math.min(2, curve)) * 90;
      const ys = [base + slope * 0.3, base, base - slope * 0.55, base - slope, base - slope * 1.1];
      c.strokeStyle = curve < 0 ? "#ffb3a8" : "#f5f1d6"; c.lineWidth = 6; c.lineCap = "round";
      c.beginPath(); ys.forEach((y, i) => (i ? c.lineTo(110 + i * 150, y) : c.moveTo(110, y))); c.stroke();
      c.fillStyle = "rgba(240,240,230,0.9)"; c.font = "600 30px 'Segoe Print', cursive";
      c.fillText(`10y − 2y = ${curve >= 0 ? "+" : ""}${curve.toFixed(2)}`, 360, 130);
      c.font = "500 24px 'Segoe Print', cursive";
      c.fillText(curve < 0 ? "inverted!" : curve < 0.25 ? "nearly flat" : "normal slope", 420, 168);
    }
  });
  return (
    <group>
      <WallBoard tex={tex} w={1.6} h={1.05} frame="#6b5a44" />
      {/* a pair of short columns either side of the board: the civic hall, indoors */}
      {[-0.05, -1.95].map((z) => (
        <group key={z} position={[-2.86, 0, z]}>
          <mesh position={[0, 1.2, 0]} castShadow><cylinderGeometry args={[0.07, 0.08, 2.4, 14]} /><meshStandardMaterial color="#d8d2c4" roughness={0.6} /></mesh>
          <mesh position={[0, 2.43, 0]}><boxGeometry args={[0.22, 0.06, 0.22]} /><meshStandardMaterial color="#cfc8b8" /></mesh>
        </group>
      ))}
    </group>
  );
}

// ── Growth: construction office + breadth board ──────────────────────────────
function GrowthPiece({ d }: { d: OfficeData }) {
  const b = d.decor.breadth;
  const tex = useTex(768, 512, (c) => {
    c.fillStyle = "#f3efe4"; c.fillRect(0, 0, 768, 512);
    c.fillStyle = "#1f2a30"; c.font = "700 40px DM Sans, system-ui, sans-serif"; c.fillText("Breadth today", 40, 70);
    if (b != null) {
      const up = Math.round(b / 5), dn = 20 - up;
      for (let i = 0; i < 20; i++) {
        c.fillStyle = i < up ? "#22a35a" : "#d64545";
        c.fillRect(40 + i * 34, 140, 26, 230);
      }
      c.fillStyle = "#1f2a30"; c.font = "600 32px DM Mono, monospace";
      c.fillText(`${b}% up · ${100 - b}% down`, 40, 440);
      void dn;
    } else { c.fillStyle = "#777"; c.font = "500 28px DM Sans, sans-serif"; c.fillText("No breadth data yet", 40, 260); }
  });
  const blueprint = useTex(256, 128, (c) => {
    c.fillStyle = "#1d4f8a"; c.fillRect(0, 0, 256, 128);
    c.strokeStyle = "rgba(255,255,255,0.6)"; c.lineWidth = 2;
    for (let i = 0; i < 8; i++) { c.beginPath(); c.moveTo(i * 32, 0); c.lineTo(i * 32, 128); c.stroke(); }
    c.strokeRect(40, 30, 80, 70); c.strokeRect(140, 50, 60, 50);
  });
  const yellow = "#f2b530";
  return (
    <group>
      <WallBoard tex={tex} w={1.5} h={1.0} frame="#4a3d2e" />
      {/* desk model crane at the desk's left end */}
      <group position={[-1.18, 0.765, -1.3]} scale={0.55}>
        <mesh position={[0, 0.02, 0]}><boxGeometry args={[0.3, 0.04, 0.3]} /><meshStandardMaterial color="#555" /></mesh>
        <mesh position={[0, 0.45, 0]}><boxGeometry args={[0.04, 0.86, 0.04]} /><meshStandardMaterial color={yellow} /></mesh>
        <mesh position={[0.18, 0.86, 0]}><boxGeometry args={[0.6, 0.035, 0.035]} /><meshStandardMaterial color={yellow} /></mesh>
        <mesh position={[-0.12, 0.84, 0]}><boxGeometry args={[0.1, 0.07, 0.07]} /><meshStandardMaterial color="#666" /></mesh>
        <mesh position={[0.36, 0.6, 0]}><boxGeometry args={[0.004, 0.5, 0.004]} /><meshStandardMaterial color="#333" /></mesh>
      </group>
      {/* blueprint rolls on the floor, a hard hat on the shelf */}
      {[0, 1, 2].map((i) => (
        <mesh key={i} position={[-2.6 + i * 0.12, 0.05 + (i === 2 ? 0.09 : 0), 0.9 + (i % 2) * 0.05]} rotation={[0, 0.3, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.05, 0.05, 0.7, 12]} /><meshStandardMaterial map={blueprint} roughness={0.8} />
        </mesh>
      ))}
      <group position={[2.78, 1.89, 0.35]}>
        <mesh castShadow><sphereGeometry args={[0.12, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2]} /><meshStandardMaterial color={yellow} roughness={0.4} /></mesh>
        <mesh position={[0, 0.005, 0]}><cylinderGeometry args={[0.16, 0.16, 0.01, 18]} /><meshStandardMaterial color={yellow} roughness={0.4} /></mesh>
      </group>
    </group>
  );
}

// ── Stability: seismograph + bonsai on calm days ──────────────────────────────
function StabilityPiece({ d, still }: { d: OfficeData; still: boolean }) {
  const move = d.decor.move;
  const drum = useRef<THREE.Mesh>(null);
  const tex = useTex(1024, 128, (c) => {
    c.fillStyle = "#f7f4ea"; c.fillRect(0, 0, 1024, 128);
    c.strokeStyle = "rgba(0,0,0,0.08)"; for (let x = 0; x < 1024; x += 32) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, 128); c.stroke(); }
    // amplitude from the real daily move: 0.25% ≈ gentle, 2% ≈ violent
    const amp = move == null ? 2 : Math.min(56, 6 + move * 26);
    c.strokeStyle = "#1f2a30"; c.lineWidth = 2; c.beginPath();
    for (let x = 0; x < 1024; x++) {
      const y = 64 + Math.sin(x * 0.21) * amp * 0.55 * Math.sin(x * 0.013) + Math.sin(x * 0.77) * amp * 0.25;
      if (x) c.lineTo(x, y); else c.moveTo(x, y);
    }
    c.stroke();
  });
  useFrame((_, dt) => { if (!still && drum.current) drum.current.rotation.x += dt * 0.25; });
  const calm = d.score >= 65;
  return (
    <group>
      {/* the seismograph on a side table by the left wall */}
      <group position={[-2.5, 0, -1.1]} scale={1.35}>
        <mesh position={[0, 0.36, 0]} castShadow><boxGeometry args={[0.6, 0.72, 0.45]} /><meshStandardMaterial color="#4a3a2c" roughness={0.6} /></mesh>
        <mesh position={[0, 0.76, 0]}><boxGeometry args={[0.56, 0.08, 0.36]} /><meshStandardMaterial color="#2b3236" metalness={0.5} roughness={0.4} /></mesh>
        <mesh ref={drum} position={[0, 0.88, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.09, 0.09, 0.46, 24, 1, true]} />
          <meshStandardMaterial map={tex} roughness={0.8} side={THREE.DoubleSide} />
        </mesh>
        <mesh position={[0, 0.98, 0.1]} rotation={[0.6, 0, 0]}><boxGeometry args={[0.01, 0.16, 0.01]} /><meshStandardMaterial color="#b02a2a" /></mesh>
      </group>
      {calm && (
        <group position={[1.2, 0.765, -1.32]} scale={0.5}>
          <mesh position={[0, 0.06, 0]}><boxGeometry args={[0.4, 0.12, 0.25]} /><meshStandardMaterial color="#3d4a52" /></mesh>
          <mesh position={[0.02, 0.28, 0]} rotation={[0, 0, 0.3]}><cylinderGeometry args={[0.025, 0.04, 0.38, 6]} /><meshStandardMaterial color="#5a4030" /></mesh>
          {[[-0.12, 0.48], [0.12, 0.52], [0.02, 0.62]].map(([x, y], i) => (
            <mesh key={i} position={[x, y, 0]}><sphereGeometry args={[0.13, 10, 8]} /><meshStandardMaterial color="#3e6b3a" roughness={0.8} /></mesh>
          ))}
        </group>
      )}
    </group>
  );
}

// ── Liquidity: aquarium, water level = score ─────────────────────────────────
function LiquidityPiece({ d, still }: { d: OfficeData; still: boolean }) {
  const level = Math.max(0.05, Math.min(1, d.score / 100));
  const fish = useRef<THREE.Group>(null);
  useFrame((s) => {
    if (still || !fish.current) return;
    fish.current.children.forEach((f, i) => {
      const t = s.clock.elapsedTime * (0.35 + i * 0.12) + i * 2;
      f.position.set(Math.sin(t) * 0.42, 0.12 + (i * 0.11) % (0.5 * level) , Math.cos(t * 1.3) * 0.08);
      f.rotation.y = Math.cos(t) > 0 ? 0 : Math.PI;
    });
  });
  const tankH = 0.8, tankW = 1.5, tankD = 0.5, waterH = tankH * level;
  return (
    <group position={[-2.68, 0, -0.75]} rotation={[0, Math.PI / 2, 0]}>
      <mesh position={[0, 0.4, 0]} castShadow><boxGeometry args={[1.7, 0.8, 0.6]} /><meshStandardMaterial color="#2c414a" roughness={0.6} /></mesh>
      <group position={[0, 0.8, 0]}>
        <mesh position={[0, tankH / 2, 0]}><boxGeometry args={[tankW, tankH, tankD]} /><meshPhysicalMaterial color="#cfe9ee" transparent opacity={0.18} roughness={0.05} depthWrite={false} /></mesh>
        <mesh position={[0, waterH / 2, 0]}><boxGeometry args={[tankW - 0.02, waterH, tankD - 0.02]} /><meshStandardMaterial color="#3aa6b8" transparent opacity={0.78} emissive="#2a8fa3" emissiveIntensity={0.9} depthWrite={false} /></mesh>
        <mesh position={[0, waterH, 0]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[tankW - 0.02, tankD - 0.02]} /><meshBasicMaterial color="#bdeff7" transparent opacity={0.5} toneMapped={false} /></mesh>
        {/* level marks at 45 and 65 (the band cutoffs) */}
        {[0.45, 0.65].map((m) => <mesh key={m} position={[tankW / 2 + 0.003, tankH * m, tankD / 2 - 0.04]} rotation={[0, Math.PI / 2, 0]}><planeGeometry args={[0.05, 0.008]} /><meshBasicMaterial color="#ffffff" toneMapped={false} /></mesh>)}
        <mesh position={[0, 0.02, 0]}><boxGeometry args={[tankW - 0.04, 0.04, tankD - 0.04]} /><meshStandardMaterial color="#c9b88a" /></mesh>
        <group ref={fish}>
          {["#ff9a3c", "#ffd23c", "#5ac8ff"].map((c, i) => (
            <mesh key={c} position={[0, 0.1 + i * 0.08, 0]} scale={[1.6, 1, 0.7]}><sphereGeometry args={[0.05, 12, 10]} /><meshStandardMaterial color={c} emissive={c} emissiveIntensity={0.3} /></mesh>
          ))}
        </group>
        <pointLight position={[0, tankH, 0.3]} color="#7fd6ff" intensity={1.4} distance={2.2} />
      </group>
    </group>
  );
}

// ── Inflation: wall thermometer (= score) + CPI price board ──────────────────
function InflationPiece({ d }: { d: OfficeData }) {
  const cpi = d.decor.cpi;
  const fill = Math.max(0.05, Math.min(1, d.score / 100));
  const board = useTex(512, 256, (c) => {
    c.fillStyle = "#111"; c.fillRect(0, 0, 512, 256);
    c.fillStyle = "#ffb347"; c.font = "700 44px DM Mono, monospace"; c.fillText("CPI", 30, 70);
    c.font = "700 100px DM Mono, monospace";
    c.fillText(cpi != null ? `${cpi.toFixed(1)}%` : "—", 30, 190);
    c.fillStyle = "#c98a3a"; c.font = "500 26px DM Sans, sans-serif"; c.fillText("a year · target 2%", 30, 236);
  });
  const tone = bandColor(d.score);
  return (
    <group>
      <group position={[-2.95, 1.55, -0.6]} rotation={[0, Math.PI / 2, 0]}>
        <mesh><boxGeometry args={[0.24, 1.5, 0.05]} /><meshStandardMaterial color="#e9e4da" roughness={0.5} /></mesh>
        <mesh position={[0, 0, 0.03]}><boxGeometry args={[0.06, 1.3, 0.02]} /><meshStandardMaterial color="#ddd" /></mesh>
        <mesh position={[0, -0.65 + 1.3 * fill / 2, 0.042]}><boxGeometry args={[0.045, 1.3 * fill, 0.01]} /><meshStandardMaterial color={tone} emissive={tone} emissiveIntensity={0.9} toneMapped={false} /></mesh>
        <mesh position={[0, -0.72, 0.04]}><sphereGeometry args={[0.07, 16, 12]} /><meshStandardMaterial color={tone} emissive={tone} emissiveIntensity={0.9} toneMapped={false} /></mesh>
        {[0, 45, 65, 100].map((s) => <mesh key={s} position={[0.06, -0.65 + 1.3 * s / 100, 0.04]}><planeGeometry args={[0.05, 0.01]} /><meshBasicMaterial color="#333" /></mesh>)}
      </group>
      <group position={[-2.96, 1.75, -1.55]} rotation={[0, Math.PI / 2, 0]}>
        <mesh><boxGeometry args={[0.86, 0.46, 0.05]} /><meshStandardMaterial color="#222" /></mesh>
        <mesh position={[0, 0, 0.026]}><planeGeometry args={[0.8, 0.4]} /><meshBasicMaterial map={board} toneMapped={false} /></mesh>
      </group>
      {/* a jar of coins on the desk */}
      <group position={[-1.18, 0.765, -1.3]}>
        <mesh position={[0, 0.08, 0]}><cylinderGeometry args={[0.06, 0.06, 0.16, 16]} /><meshPhysicalMaterial color="#e8f4f2" transparent opacity={0.3} roughness={0.05} /></mesh>
        <mesh position={[0, 0.05, 0]}><cylinderGeometry args={[0.055, 0.055, 0.09, 16]} /><meshStandardMaterial color="#c9a24a" metalness={0.8} roughness={0.3} /></mesh>
      </group>
    </group>
  );
}

// ── Geopolitical: map room ───────────────────────────────────────────────────
function GeoPiece({ d, still }: { d: OfficeData; still: boolean }) {
  const pct = d.decor.geoPct;
  const lit = pct == null ? 0 : Math.max(1, Math.round(pct / 10));
  const map = useTex(1024, 512, (c) => {
    c.fillStyle = "#1c2b36"; c.fillRect(0, 0, 1024, 512);
    c.strokeStyle = "rgba(255,255,255,0.06)"; for (let x = 0; x < 1024; x += 64) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, 512); c.stroke(); } for (let y = 0; y < 512; y += 64) { c.beginPath(); c.moveTo(0, y); c.lineTo(1024, y); c.stroke(); }
    c.fillStyle = "#3d5566";
    // stylized continents (original shapes)
    const blobs: [number, number, number, number, number][] = [[200, 160, 120, 80, 0.3], [250, 330, 60, 110, 0.2], [520, 150, 90, 60, 0], [540, 300, 70, 110, 0.1], [720, 170, 170, 90, 0.1], [820, 360, 70, 40, 0.3]];
    for (const [x, y, rx, ry, r] of blobs) { c.beginPath(); c.ellipse(x, y, rx, ry, r, 0, Math.PI * 2); c.fill(); }
    c.fillStyle = "rgba(255,255,255,0.75)"; c.font = "600 28px DM Sans, sans-serif"; c.fillText("Conflict activity", 30, 480);
  });
  const spots = useMemo(() => [[200, 150], [560, 140], [700, 180], [760, 150], [540, 290], [250, 320], [830, 360], [480, 170], [640, 220], [300, 190]].map(([x, y]) => [((x / 1024) - 0.5) * 1.9, (0.5 - y / 512) * 0.95] as [number, number]), []);
  const pulse = useRef<THREE.Group>(null);
  useFrame((s) => {
    if (still || !pulse.current) return;
    pulse.current.children.forEach((m, i) => { const k = 1 + 0.25 * Math.sin(s.clock.elapsedTime * 2.2 + i); m.scale.set(k, k, 1); });
  });
  const [now] = useState(() => Date.now());
  const clocks: [string, string][] = [["New York", "America/New_York"], ["London", "Europe/London"], ["Tokyo", "Asia/Tokyo"]];
  return (
    <group>
      <group position={[-2.96, 1.75, -1.0]} rotation={[0, Math.PI / 2, 0]}>
        <mesh><boxGeometry args={[2.0, 1.05, 0.04]} /><meshStandardMaterial color="#1f2a33" /></mesh>
        <mesh position={[0, 0, 0.021]}><planeGeometry args={[1.94, 0.99]} /><meshStandardMaterial map={map} roughness={0.8} /></mesh>
        <group ref={pulse} position={[0, 0, 0.026]}>
          {spots.slice(0, lit).map(([x, y], i) => (
            <mesh key={i} position={[x, y, 0]}><circleGeometry args={[0.028, 16]} /><meshBasicMaterial color="#ff5a4a" toneMapped={false} /></mesh>
          ))}
        </group>
      </group>
      {/* world clocks above the window frame's left side */}
      {clocks.map(([city, tz], i) => {
        const t = new Date(now).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: false }).split(":").map(Number);
        const h = ((t[0] % 12) + t[1] / 60) / 12 * Math.PI * 2, m = t[1] / 60 * Math.PI * 2;
        return (
          <group key={city} position={[-2.96, 2.62, -1.6 + i * 0.4]} rotation={[0, Math.PI / 2, 0]}>
            <mesh><circleGeometry args={[0.13, 24]} /><meshStandardMaterial color="#f3efe4" /></mesh>
            <mesh position={[0, 0, -0.01]}><circleGeometry args={[0.145, 24]} /><meshStandardMaterial color="#222" /></mesh>
            <mesh position={[Math.sin(h) * 0.035, Math.cos(h) * 0.035, 0.005]} rotation={[0, 0, -h]}><planeGeometry args={[0.012, 0.07]} /><meshBasicMaterial color="#111" /></mesh>
            <mesh position={[Math.sin(m) * 0.05, Math.cos(m) * 0.05, 0.006]} rotation={[0, 0, -m]}><planeGeometry args={[0.008, 0.1]} /><meshBasicMaterial color="#111" /></mesh>
          </group>
        );
      })}
      <group scale={0.85}><Globe position={[-2.3 / 0.85, 0, 0.4 / 0.85]} /></group>
    </group>
  );
}

// ── Regime Tower top floor: a model of the tower, bands in live colors ───────
function TowerPiece({ d }: { d: OfficeData }) {
  const weights = { macro: 0.28, growth: 0.22, volatility: 0.18, liquidity: 0.14, inflation: 0.08, geopolitical: 0.10 } as const;
  const H = 0.7;
  return (
    <group position={[-2.55, 0, -0.9]}>
      <mesh position={[0, 0.5, 0]} castShadow><cylinderGeometry args={[0.26, 0.3, 1.0, 24]} /><meshStandardMaterial color="#2a1a10" roughness={0.5} /></mesh>
      <group position={[0, 1.0, 0]}>
        {DIMENSION_ORDER.map((k, i) => {
          const below = DIMENSION_ORDER.slice(0, i).reduce((s, j) => s + weights[j], 0);
          const c = bandColor(d.decor.dims[k] ?? 50), w = 0.16 - i * 0.01;
          return (
            <mesh key={k} position={[0, H * (below + weights[k] / 2), 0]}>
              <boxGeometry args={[w, H * weights[k] - 0.006, w]} />
              <meshStandardMaterial color={c} emissive={c} emissiveIntensity={0.8} toneMapped={false} />
            </mesh>
          );
        })}
        <mesh position={[0, H + 0.08, 0]}><coneGeometry args={[0.02, 0.16, 6]} /><meshStandardMaterial color="#cfd6d9" metalness={0.7} /></mesh>
        <mesh position={[0, -0.005, 0]}><cylinderGeometry args={[0.22, 0.22, 0.02, 24]} /><meshPhysicalMaterial color="#dfeff2" transparent opacity={0.25} /></mesh>
      </group>
    </group>
  );
}

// ── mood: clutter and a beacon when things are unfavorable ───────────────────
function Clutter({ mood, still }: { mood: Mood; still: boolean }) {
  const beacon = useRef<THREE.PointLight>(null);
  useFrame((s) => { if (beacon.current) beacon.current.intensity = still ? 0.6 : 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(s.clock.elapsedTime * 3)); });
  if (mood !== "unfavorable") return null;
  return (
    <group position={[0, 0, -1.05]}>
      {/* cold coffee piling up, papers everywhere */}
      {[[-0.75, 0.05], [0.75, 0.22], [1.0, -0.05]].map(([x, z], i) => (
        <mesh key={i} position={[x, 0.81, z]} castShadow><cylinderGeometry args={[0.045, 0.038, 0.09, 14]} /><meshStandardMaterial color={i % 2 ? "#d9d4c6" : "#7a4a2a"} roughness={0.4} /></mesh>
      ))}
      {[[-0.3, 0.25, 0.5], [0.15, 0.3, -0.4], [0.55, 0.12, 1.2], [-1.05, -0.1, 0.2]].map(([x, z, r], i) => (
        <mesh key={i} position={[x, 0.768 + i * 0.001, z]} rotation={[-Math.PI / 2, 0, r]}><planeGeometry args={[0.21, 0.29]} /><meshStandardMaterial color="#f1ead8" roughness={0.9} /></mesh>
      ))}
      {/* the red desk beacon */}
      <group position={[1.25, 0.77, 0.25]}>
        <mesh position={[0, 0.02, 0]}><cylinderGeometry args={[0.05, 0.06, 0.04, 14]} /><meshStandardMaterial color="#222" /></mesh>
        <mesh position={[0, 0.08, 0]}><sphereGeometry args={[0.045, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2]} /><meshStandardMaterial color="#ff3b30" emissive="#ff3b30" emissiveIntensity={1.4} toneMapped={false} /></mesh>
        <pointLight ref={beacon} position={[0, 0.15, 0]} color="#ff3b30" distance={2.2} intensity={0.6} />
      </group>
    </group>
  );
}

export default function OfficeDecor({ data, still }: { data: OfficeData; still: boolean }) {
  const mood = moodFor(data);
  const k = `${data.key}:${data.score}:${JSON.stringify(data.decor)}`;
  return (
    <group>
      {data.key === "macro" && <MacroPiece key={k} d={data} />}
      {data.key === "growth" && <GrowthPiece key={k} d={data} />}
      {data.key === "volatility" && <StabilityPiece key={k} d={data} still={still} />}
      {data.key === "liquidity" && <LiquidityPiece key={k} d={data} still={still} />}
      {data.key === "inflation" && <InflationPiece key={k} d={data} />}
      {data.key === "geopolitical" && <GeoPiece key={k} d={data} still={still} />}
      {data.key === "tower" && <TowerPiece key={k} d={data} />}
      <Clutter mood={mood} still={still} />
    </group>
  );
}

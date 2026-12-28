"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import * as THREE from "three";
import { BankersLamp, CoffeeCup, Plant, useFloorTexture } from "@/app/planning/vault-office";
import type { MonitorId, OfficeData } from "./office-data";
import { OFFICE_ORIGIN } from "./office-constants";
import OfficeDecor, { OFFICE_FINISH, moodFor, type Mood } from "./office-decor";

// An office inside a landmark: a warm room at human scale (1 unit = 1 m) with the real city
// outside the window (a capture of the city from that building, looking at the Regime Tower), a
// desk with four monitors showing this part's data, and an analyst at work. Reuses the vault's
// lamp, cup, plant, globe and floor. Placed far from the city (OFFICE_ORIGIN) and lit on its own.
// Scene materials, not UI: colors here are constants.

const W = 6, D = 5, H = 3;
const MON_W = 0.58, MON_H = 0.35;

const INK = { bg: "#0d1a20", panel: "#13252d", text: "#e9f2ef", sub: "#9fb6b8", grid: "rgba(255,255,255,0.08)", green: "#22c55e", amber: "#f59e0b", red: "#ef4444" };

// ── monitor screens (2D canvas, crisp at 1024×618) ───────────────────────────
function wrap(c: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number, maxLines = 4): number {
  const words = text.split(" ");
  let line = "", n = 0;
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (c.measureText(t).width > maxW && line) {
      c.fillText(line, x, y + n * lh); n++; line = w;
      if (n >= maxLines - 1) { line = words.slice(words.indexOf(w)).join(" "); break; }
    } else line = t;
  }
  if (line) {
    let l = line;
    while (c.measureText(l).width > maxW && l.length > 3) l = l.slice(0, -2);
    c.fillText(l === line ? l : `${l.slice(0, -1)}…`, x, y + n * lh); n++;
  }
  return y + n * lh;
}

function header(c: CanvasRenderingContext2D, title: string, sub: string) {
  c.fillStyle = INK.bg; c.fillRect(0, 0, 1024, 618);
  c.fillStyle = INK.panel; c.fillRect(0, 0, 1024, 74);
  c.fillStyle = INK.text; c.font = "700 34px DM Sans, system-ui, sans-serif"; c.textBaseline = "middle";
  c.fillText(title, 36, 38);
  c.fillStyle = INK.sub; c.font = "500 24px DM Sans, system-ui, sans-serif"; c.textAlign = "right";
  c.fillText(sub, 988, 38); c.textAlign = "left"; c.textBaseline = "alphabetic";
}

function drawScore(c: CanvasRenderingContext2D, d: OfficeData) {
  header(c, d.title.toUpperCase(), d.updated);
  c.fillStyle = d.color; c.font = "700 190px DM Mono, ui-monospace, monospace";
  c.fillText(String(d.score), 36, 290);
  const sw = c.measureText(String(d.score)).width;
  c.fillStyle = INK.sub; c.font = "500 34px DM Mono, ui-monospace, monospace";
  c.fillText("/100", 36 + sw + 10, 290);
  c.fillStyle = d.color; c.font = "700 40px DM Sans, system-ui, sans-serif";
  c.fillText(d.band, 520, 170);
  c.fillStyle = INK.text; c.font = "500 30px DM Sans, system-ui, sans-serif";
  wrap(c, d.meaning, 520, 222, 470, 40, 3);
  c.fillStyle = INK.sub; c.font = "500 30px DM Mono, ui-monospace, monospace";
  wrap(c, d.change ?? "No earlier saved day to compare", 36, 420, 950, 42, 2);
  // band scale
  const y = 520, x0 = 36, x1 = 988, at = (s: number) => x0 + (x1 - x0) * s / 100;
  c.fillStyle = INK.red; c.fillRect(at(0), y, at(45) - at(0), 14);
  c.fillStyle = INK.amber; c.fillRect(at(45), y, at(65) - at(45), 14);
  c.fillStyle = INK.green; c.fillRect(at(65), y, at(100) - at(65), 14);
  c.fillStyle = "#fff"; c.beginPath(); c.moveTo(at(d.score), y - 4); c.lineTo(at(d.score) - 12, y - 24); c.lineTo(at(d.score) + 12, y - 24); c.fill();
  c.fillStyle = INK.sub; c.font = "500 22px DM Mono, ui-monospace, monospace";
  for (const s of [0, 45, 65, 100]) c.fillText(String(s), at(s) - (s === 100 ? 40 : 0), y + 44);
}

function drawHistory(c: CanvasRenderingContext2D, d: OfficeData) {
  header(c, "LAST 30 SAVED DAYS", d.title);
  const pts = d.history.slice(-30);
  if (pts.length < 2) {
    c.fillStyle = INK.sub; c.font = "500 30px DM Sans, system-ui, sans-serif";
    c.fillText("History builds as days are saved.", 36, 320);
    return;
  }
  const x0 = 80, x1 = 990, y0 = 110, y1 = 540;
  const X = (i: number) => x0 + (x1 - x0) * i / (pts.length - 1), Y = (s: number) => y1 - (y1 - y0) * s / 100;
  c.fillStyle = "rgba(34,197,94,0.07)"; c.fillRect(x0, Y(100), x1 - x0, Y(65) - Y(100));
  c.fillStyle = "rgba(245,158,11,0.07)"; c.fillRect(x0, Y(65), x1 - x0, Y(45) - Y(65));
  c.fillStyle = "rgba(239,68,68,0.07)"; c.fillRect(x0, Y(45), x1 - x0, Y(0) - Y(45));
  c.strokeStyle = INK.grid; c.lineWidth = 2;
  c.fillStyle = INK.sub; c.font = "500 22px DM Mono, ui-monospace, monospace";
  for (const s of [0, 45, 65, 100]) { c.beginPath(); c.moveTo(x0, Y(s)); c.lineTo(x1, Y(s)); c.stroke(); c.fillText(String(s), 24, Y(s) + 8); }
  c.strokeStyle = d.color; c.lineWidth = 6; c.lineJoin = "round"; c.beginPath();
  pts.forEach((p, i) => (i ? c.lineTo(X(i), Y(p.score)) : c.moveTo(X(i), Y(p.score))));
  c.stroke();
  const last = pts[pts.length - 1];
  c.fillStyle = d.color; c.beginPath(); c.arc(X(pts.length - 1), Y(last.score), 11, 0, Math.PI * 2); c.fill();
  const fmt = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  c.fillStyle = INK.sub; c.font = "500 22px DM Sans, system-ui, sans-serif";
  c.fillText(fmt(pts[0].date), x0, 586); c.textAlign = "right"; c.fillText(fmt(last.date), x1, 586); c.textAlign = "left";
}

function drawSignals(c: CanvasRenderingContext2D, d: OfficeData) {
  header(c, d.key === "tower" ? "ALL SIGNALS" : "WHAT GOES INTO IT", d.title);
  const rows = d.signals.slice(0, d.key === "tower" ? 8 : 6);
  const lh = d.key === "tower" ? 62 : 82;
  rows.forEach((r, i) => {
    const y = 130 + i * lh;
    c.fillStyle = INK.sub; c.font = "600 26px DM Sans, system-ui, sans-serif";
    wrap(c, r.label, 36, y, 330, 30, 1);
    c.fillStyle = /unavailable/i.test(r.value) ? INK.sub : INK.text; c.font = "500 26px DM Mono, ui-monospace, monospace";
    wrap(c, r.value, 380, y, 610, 30, d.key === "tower" ? 1 : 2);
    c.fillStyle = INK.grid; c.fillRect(36, y + lh - 40, 952, 2);
  });
}

function drawFeeds(c: CanvasRenderingContext2D, d: OfficeData) {
  header(c, d.key === "tower" ? "THE SIX INPUTS" : "HOW THIS FEEDS THE REGIME SCORE", d.key === "tower" ? `= ${d.score}/100` : d.title);
  if (d.key === "tower") {
    d.inputs.forEach((inp, i) => {
      const y = 116 + i * 78;
      c.fillStyle = INK.text; c.font = "600 28px DM Sans, system-ui, sans-serif"; c.fillText(inp.label, 36, y + 30);
      c.fillStyle = INK.sub; c.font = "500 24px DM Mono, ui-monospace, monospace"; c.fillText(`${inp.weightPct}%`, 260, y + 30);
      c.fillStyle = "rgba(255,255,255,0.08)"; c.fillRect(350, y + 8, 520, 30);
      c.fillStyle = inp.color; c.fillRect(350, y + 8, 520 * inp.score / 100, 30);
      c.fillStyle = inp.color; c.font = "700 30px DM Mono, ui-monospace, monospace"; c.fillText(String(inp.score), 896, y + 33);
    });
    return;
  }
  const f = d.feeds!;
  c.fillStyle = INK.text; c.font = "500 44px DM Mono, ui-monospace, monospace";
  c.fillText(`${d.score} × ${f.weightPct}% = ${f.points.toFixed(1)}`, 36, 190);
  c.fillStyle = INK.sub; c.font = "500 30px DM Sans, system-ui, sans-serif";
  c.fillText(`of the ${f.total} points in the overall score`, 36, 246);
  // the overall score as a bar, this part's slice highlighted
  const x0 = 36, x1 = 988, y = 320, full = x1 - x0;
  c.fillStyle = "rgba(255,255,255,0.08)"; c.fillRect(x0, y, full, 46);
  c.fillStyle = d.color; c.fillRect(x0, y, full * f.points / 100, 46);
  c.fillStyle = "rgba(255,255,255,0.22)"; c.fillRect(x0 + full * f.points / 100, y, full * Math.max(0, f.total - f.points) / 100, 46);
  c.fillStyle = INK.sub; c.font = "500 24px DM Sans, system-ui, sans-serif";
  wrap(c, `Its band in the Regime Tower is ${f.weightPct}% of the tower's height and glows in this part's color. Higher is better for every part, so a high score here pushes the overall regime toward risk-on.`, 36, 430, 952, 34, 4);
}

const DRAW: Record<MonitorId, (c: CanvasRenderingContext2D, d: OfficeData) => void> = { score: drawScore, history: drawHistory, signals: drawSignals, feeds: drawFeeds };

function useScreen(id: MonitorId, data: OfficeData) {
  const tex = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1024; canvas.height = 618;
    DRAW[id](canvas.getContext("2d")!, data);
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }, [id, data]);
  useLayoutEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

function Monitor({ id, data, position, rotY, onMonitor }: { id: MonitorId; data: OfficeData; position: [number, number, number]; rotY: number; onMonitor: (id: MonitorId) => void }) {
  const tex = useScreen(id, data);
  const [hover, setHover] = useState(false);
  return (
    <group position={position} rotation={[0, rotY, 0]}>
      {/* stand */}
      <mesh position={[0, -MON_H / 2 - 0.08, -0.03]} castShadow><boxGeometry args={[0.04, 0.16, 0.03]} /><meshStandardMaterial color="#2b3236" metalness={0.6} roughness={0.35} /></mesh>
      <mesh position={[0, -MON_H / 2 - 0.16, -0.02]}><boxGeometry args={[0.2, 0.012, 0.14]} /><meshStandardMaterial color="#2b3236" metalness={0.6} roughness={0.35} /></mesh>
      {/* bezel + screen */}
      <mesh castShadow><boxGeometry args={[MON_W + 0.03, MON_H + 0.03, 0.025]} /><meshStandardMaterial color="#14191c" roughness={0.4} metalness={0.3} /></mesh>
      <mesh position={[0, 0, 0.0135]}
        onClick={(e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onMonitor(id); }}
        onPointerOver={(e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); setHover(true); document.body.style.cursor = "pointer"; }}
        onPointerOut={() => { setHover(false); document.body.style.cursor = ""; }}>
        <planeGeometry args={[MON_W, MON_H]} />
        <meshBasicMaterial map={tex} toneMapped={false} />
      </mesh>
      {hover && (
        <mesh position={[0, 0, 0.014]}>
          <planeGeometry args={[MON_W + 0.02, MON_H + 0.02]} />
          <meshBasicMaterial color="#9fe7d0" transparent opacity={0.12} toneMapped={false} />
        </mesh>
      )}
      {/* screen glow on the desk */}
      <pointLight position={[0, 0, 0.25]} color="#a9d6ff" intensity={0.25} distance={1.2} />
    </group>
  );
}

// ── the analyst: an original stylized figure, seated, with a subtle idle loop ─
function Analyst({ still, shirt, mood }: { still: boolean; shirt: string; mood: Mood }) {
  const torso = useRef<THREE.Group>(null);
  const head = useRef<THREE.Group>(null);
  const handL = useRef<THREE.Group>(null);
  const handR = useRef<THREE.Group>(null);
  const looks = useMemo(() => [-0.38, -0.12, 0.12, 0.38], []);
  useFrame((state) => {
    if (still) return;
    const t = state.clock.elapsedTime;
    if (torso.current) torso.current.scale.set(1, 1 + Math.sin(t * (mood === "unfavorable" ? 2.4 : 1.6)) * 0.012, 1);
    // glance from monitor to monitor every few seconds
    const goal = looks[Math.floor(t / 3.2) % looks.length];
    if (head.current) {
      head.current.rotation.y += (goal * -1 - head.current.rotation.y) * 0.04;
      head.current.rotation.x = -0.12 + Math.sin(t * 0.7) * 0.02;
    }
    // typing
    // typing: brisk when things are bad, unhurried when they're good
    const sp = mood === "unfavorable" ? 14 : mood === "favorable" ? 5 : 9;
    if (handL.current) handL.current.position.y = Math.max(0, Math.sin(t * sp)) * 0.012;
    if (handR.current) handR.current.position.y = Math.max(0, Math.sin(t * sp + 1.7)) * 0.012;
  });
  const skin = "#c99a78", hair = "#2b2018", trousers = "#2c3338";
  return (
    <group>
      {/* legs: thighs forward, shins down */}
      {[-0.1, 0.1].map((x) => (
        <group key={x}>
          <mesh position={[x, 0.53, -0.18]} rotation={[Math.PI / 2, 0, 0]} castShadow><capsuleGeometry args={[0.065, 0.3, 4, 10]} /><meshStandardMaterial color={trousers} roughness={0.8} /></mesh>
          <mesh position={[x, 0.28, -0.38]} castShadow><capsuleGeometry args={[0.055, 0.36, 4, 10]} /><meshStandardMaterial color={trousers} roughness={0.8} /></mesh>
          <mesh position={[x, 0.05, -0.44]} castShadow><boxGeometry args={[0.09, 0.06, 0.2]} /><meshStandardMaterial color="#1d1f21" roughness={0.6} /></mesh>
        </group>
      ))}
      {/* posture: leaning back when favorable, hunched toward the screens when not */}
      <group ref={torso} position={[0, 0.58, 0]} rotation={[mood === "favorable" ? 0.1 : mood === "unfavorable" ? -0.14 : 0, 0, 0]}>
        <mesh position={[0, 0.27, -0.02]} rotation={[-0.12, 0, 0]} castShadow><capsuleGeometry args={[0.16, 0.3, 6, 14]} /><meshStandardMaterial color={shirt} roughness={0.75} /></mesh>
        {/* collar */}
        <mesh position={[0, 0.5, -0.04]}><torusGeometry args={[0.07, 0.022, 6, 16]} /><meshStandardMaterial color="#e9e4da" /></mesh>
        {/* arms: upper arm down-forward, forearm to the keyboard */}
        {([[-1, handL], [1, handR]] as const).map(([s, ref]) => (
          <group key={s}>
            <mesh position={[s * 0.2, 0.33, -0.1]} rotation={[0.6, 0, s * 0.12]} castShadow><capsuleGeometry args={[0.05, 0.22, 4, 10]} /><meshStandardMaterial color={shirt} roughness={0.75} /></mesh>
            <group ref={ref}>
              <mesh position={[s * 0.17, 0.2, -0.3]} rotation={[Math.PI / 2 - 0.15, 0, -s * 0.25]} castShadow><capsuleGeometry args={[0.042, 0.24, 4, 10]} /><meshStandardMaterial color={shirt} roughness={0.75} /></mesh>
              <mesh position={[s * 0.12, 0.18, -0.46]} castShadow><sphereGeometry args={[0.042, 12, 10]} /><meshStandardMaterial color={skin} roughness={0.6} /></mesh>
            </group>
          </group>
        ))}
        <group ref={head} position={[0, 0.66, -0.04]}>
          <mesh castShadow><sphereGeometry args={[0.105, 20, 16]} /><meshStandardMaterial color={skin} roughness={0.6} /></mesh>
          <mesh position={[0, 0.03, 0.015]} scale={[1.04, 0.9, 1.06]}><sphereGeometry args={[0.105, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.55]} /><meshStandardMaterial color={hair} roughness={0.9} /></mesh>
          {/* headphones: the one accessory */}
          <mesh position={[0, 0.02, 0]} rotation={[0, 0, 0]}><torusGeometry args={[0.115, 0.012, 6, 20, Math.PI]} /><meshStandardMaterial color="#1f2427" /></mesh>
          {[-1, 1].map((s) => <mesh key={s} position={[s * 0.11, -0.01, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.035, 0.035, 0.03, 14]} /><meshStandardMaterial color="#1f2427" /></mesh>)}
        </group>
      </group>
    </group>
  );
}

function OfficeChair() {
  return (
    <group>
      <mesh position={[0, 0.46, 0]} castShadow><boxGeometry args={[0.5, 0.08, 0.48]} /><meshStandardMaterial color="#262b2f" roughness={0.6} /></mesh>
      <mesh position={[0, 0.84, 0.24]} rotation={[0.08, 0, 0]} castShadow><boxGeometry args={[0.46, 0.66, 0.07]} /><meshStandardMaterial color="#262b2f" roughness={0.6} /></mesh>
      <mesh position={[0, 0.25, 0]}><cylinderGeometry args={[0.03, 0.03, 0.4, 8]} /><meshStandardMaterial color="#666" metalness={0.8} roughness={0.3} /></mesh>
      {Array.from({ length: 5 }, (_, i) => {
        const a = (i / 5) * Math.PI * 2;
        return (
          <group key={i} rotation={[0, a, 0]}>
            <mesh position={[0.16, 0.05, 0]}><boxGeometry args={[0.32, 0.03, 0.04]} /><meshStandardMaterial color="#333" metalness={0.6} /></mesh>
            <mesh position={[0.31, 0.025, 0]}><sphereGeometry args={[0.025, 8, 6]} /><meshStandardMaterial color="#111" /></mesh>
          </group>
        );
      })}
    </group>
  );
}

function Shelf({ position, accent }: { position: [number, number, number]; accent: string }) {
  const books = useMemo(() => Array.from({ length: 22 }, (_, i) => ({ w: 0.035 + ((i * 7) % 5) * 0.008, h: 0.22 + ((i * 11) % 6) * 0.02, c: ["#6b3e26", "#2f4a5a", "#7a6a48", "#3d5a3a", "#5a2a2a", "#c9c2b0"][i % 6] })), []);
  return (
    <group position={position} rotation={[0, -Math.PI / 2, 0]}>
      <mesh position={[0, 1.05, 0]} castShadow><boxGeometry args={[1.6, 2.1, 0.34]} /><meshStandardMaterial color="#4a3020" roughness={0.6} /></mesh>
      {[0.35, 0.85, 1.35, 1.85].map((y, r) => (
        <group key={y}>
          <mesh position={[0, y - 0.02, 0.02]}><boxGeometry args={[1.5, 0.03, 0.3]} /><meshStandardMaterial color="#5a3a26" /></mesh>
          {books.slice(r * 5, r * 5 + 9).reduce<{ x: number; el: React.ReactElement[] }>((acc, b, i) => {
            acc.el.push(<mesh key={i} position={[-0.68 + acc.x + b.w / 2, y + b.h / 2, 0.04]} castShadow><boxGeometry args={[b.w, b.h, 0.22]} /><meshStandardMaterial color={b.c} roughness={0.8} /></mesh>);
            acc.x += b.w + 0.006;
            return acc;
          }, { x: 0, el: [] }).el}
        </group>
      ))}
      {/* a framed print in this part's color */}
      <mesh position={[0.45, 1.6, 0.18]}><boxGeometry args={[0.36, 0.28, 0.02]} /><meshStandardMaterial color="#1c1c1c" /></mesh>
      <mesh position={[0.45, 1.6, 0.191]}><planeGeometry args={[0.3, 0.22]} /><meshStandardMaterial color={accent} emissive={accent} emissiveIntensity={0.25} /></mesh>
    </group>
  );
}

function fallbackSky(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = 4; c.height = 256;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, "#0c2638"); grad.addColorStop(0.6, "#1b4a62"); grad.addColorStop(0.85, "#e0956a"); grad.addColorStop(1, "#58737f");
  g.fillStyle = grad; g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export default function CityOffice({ data, cityView, onMonitor, still, onReady }: {
  data: OfficeData;
  cityView: THREE.Texture | null;
  onMonitor: (id: MonitorId) => void;
  still: boolean;
  onReady?: () => void;   // the room has mounted (its code loaded): safe to cut to it
}) {
  useLayoutEffect(() => { onReady?.(); }, [data.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const floor = useFloorTexture([W / 2.5, D / 2.5]);
  const [sky] = useState(fallbackSky);
  const accent = data.color;
  const finish = OFFICE_FINISH[data.key];
  const mood = moodFor(data);
  // mood lighting: bright and warm when favorable, dimmer and cooler when not
  const light = mood === "favorable" ? { main: 6.2, color: "#ffe4b8", fill: 2.8 } : mood === "mixed" ? { main: 5, color: "#ffe2b8", fill: 2.4 } : { main: 3.4, color: "#d9e2f0", fill: 1.6 };
  const monitors: MonitorId[] = data.key === "tower" ? ["score", "feeds", "history", "signals"] : ["score", "history", "signals", "feeds"];
  return (
    <group position={OFFICE_ORIGIN}>
      {/* the room */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow><planeGeometry args={[W, D]} /><meshStandardMaterial map={floor} roughness={0.55} /></mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, -0.4]} receiveShadow><planeGeometry args={[3.4, 2.4]} /><meshStandardMaterial color="#5b4a3c" roughness={0.95} /></mesh>
      <mesh position={[0, H, 0]} rotation={[Math.PI / 2, 0, 0]}><planeGeometry args={[W, D]} /><meshStandardMaterial color="#d9d3c7" roughness={0.9} side={THREE.DoubleSide} /></mesh>
      {/* walls: back (behind the camera), left, right — warm plaster over walnut wainscot */}
      {([[0, D / 2, W, Math.PI], [-W / 2, 0, D, Math.PI / 2], [W / 2, 0, D, -Math.PI / 2]] as const).map(([x, z, len, ry], i) => (
        <group key={i} position={[x, 0, z]} rotation={[0, ry, 0]}>
          <mesh position={[0, H / 2, 0]} receiveShadow><planeGeometry args={[len, H]} /><meshStandardMaterial color={finish.wall} roughness={0.9} /></mesh>
          <mesh position={[0, 0.5, 0.02]} receiveShadow><boxGeometry args={[len, 1.0, 0.03]} /><meshStandardMaterial color={finish.wainscot} roughness={0.55} /></mesh>
          <mesh position={[0, 1.02, 0.04]}><boxGeometry args={[len, 0.04, 0.05]} /><meshStandardMaterial color={finish.trim} /></mesh>
        </group>
      ))}
      {/* window wall: floor-to-ceiling glass, mullions, and the city beyond */}
      <group position={[0, 0, -D / 2]}>
        {Array.from({ length: 6 }, (_, i) => (
          <mesh key={i} position={[-W / 2 + i * (W / 5), H / 2, 0]}><boxGeometry args={[0.07, H, 0.1]} /><meshStandardMaterial color="#2a2f33" metalness={0.5} roughness={0.4} /></mesh>
        ))}
        <mesh position={[0, 0.06, 0]}><boxGeometry args={[W, 0.12, 0.16]} /><meshStandardMaterial color="#2a2f33" /></mesh>
        <mesh position={[0, H - 0.06, 0]}><boxGeometry args={[W, 0.12, 0.16]} /><meshStandardMaterial color="#2a2f33" /></mesh>
        <mesh position={[0, H / 2, 0.01]}><planeGeometry args={[W, H]} /><meshPhysicalMaterial color="#9fc4d0" transparent opacity={0.08} roughness={0.05} metalness={0} depthWrite={false} /></mesh>
      </group>
      {/* the view: the real city, captured from this building looking at the Regime Tower */}
      <mesh position={[0, 1.6, -D / 2 - 7]} raycast={() => {}}>
        <planeGeometry args={[24, 12]} />
        <meshBasicMaterial map={cityView ?? sky} toneMapped={!!cityView} fog={false} />
      </mesh>
      {/* ceiling light strips */}
      {[-1.2, 1.2].map((x) => (
        <mesh key={x} position={[x, H - 0.01, 0.2]} rotation={[Math.PI / 2, 0, 0]}><planeGeometry args={[0.18, 2.6]} /><meshBasicMaterial color="#fff1d6" toneMapped={false} /></mesh>
      ))}
      <pointLight position={[0, H - 0.3, 0.6]} intensity={light.main} distance={7} color={light.color} castShadow={false} />
      <pointLight position={[-1.8, H - 0.4, -0.8]} intensity={light.fill} distance={5} color={light.color} />
      <hemisphereLight args={["#ffe7c8", "#3a2a1e", 0.35]} position={[0, H, 0]} />

      {/* the desk: walnut top, steel legs, four monitors in an arc */}
      <group position={[0, 0, -1.05]}>
        <mesh position={[0, 0.74, 0]} castShadow receiveShadow><boxGeometry args={[2.7, 0.05, 0.85]} /><meshStandardMaterial color="#5a3a26" roughness={0.45} /></mesh>
        {[[-1.28, -0.36], [1.28, -0.36], [-1.28, 0.36], [1.28, 0.36]].map(([x, z]) => (
          <mesh key={`${x}${z}`} position={[x, 0.36, z]}><boxGeometry args={[0.05, 0.72, 0.05]} /><meshStandardMaterial color="#2b3236" metalness={0.6} roughness={0.35} /></mesh>
        ))}
        {monitors.map((id, i) => {
          const x = (i - 1.5) * (MON_W + 0.07);
          return <Monitor key={id} id={id} data={data} position={[x, 0.74 + 0.2 + MON_H / 2, -0.18 + Math.abs(i - 1.5) * 0.09]} rotY={-(i - 1.5) * 0.22} onMonitor={onMonitor} />;
        })}
        {/* keyboard, mouse, notepad */}
        <mesh position={[0, 0.775, 0.2]} castShadow><boxGeometry args={[0.44, 0.02, 0.14]} /><meshStandardMaterial color="#2a2e31" roughness={0.5} /></mesh>
        <mesh position={[0.34, 0.772, 0.22]}><boxGeometry args={[0.06, 0.018, 0.1]} /><meshStandardMaterial color="#2a2e31" roughness={0.4} /></mesh>
        <mesh position={[-0.6, 0.768, 0.22]} rotation={[-Math.PI / 2, 0, 0.2]}><planeGeometry args={[0.2, 0.28]} /><meshStandardMaterial color="#f1ead8" roughness={0.9} /></mesh>
        <BankersLamp position={[1.12, 0.765, -0.12]} />
        <CoffeeCup position={[-0.95, 0.765, 0.18]} />
      </group>

      <group position={[0, 0, -0.32]}>
        <OfficeChair />
        <group position={[0, 0, 0.02]}><Analyst still={still} shirt="#2f6b6e" mood={mood} /></group>
      </group>

      <Shelf position={[W / 2 - 0.2, 0, 0.6]} accent={accent} />
      <OfficeDecor data={data} still={still} />
      <Plant position={[-W / 2 + 0.45, 0, -D / 2 + 0.5]} />
      <Plant position={[W / 2 - 0.45, 0, -D / 2 + 0.5]} />
    </group>
  );
}

"use client";

import { useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

// The room the vault sits in: a gentleman's office. Walnut paneling, a hardwood floor with
// an oriental rug, a bourbon shelf, a fireplace, and a leather armchair beside a side table
// where two cigars burn. Textures are painted on canvases at load (no image downloads).
// Scene materials, not UI chrome: WebGL can't read CSS variables, so colors are constants.

const WOOD = { dark: "#2a170d", mid: "#3d2414", light: "#5a3820", trim: "#1c0f08", brass: "#b08a4a" };
const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function canvasTexture(w: number, h: number, paint: (c: CanvasRenderingContext2D) => void, repeat: [number, number] = [1, 1]) {
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  paint(canvas.getContext("2d")!);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Rows of planks in slightly different browns, with grain streaks and staggered seams.
export function useFloorTexture(repeat: [number, number]) {
  const [tex] = useState(() => canvasTexture(512, 512, (c) => {
    const rows = 8, rowH = 512 / rows;
    for (let r = 0; r < rows; r++) {
      let x = -((r * 97) % 180);
      while (x < 512) {
        const len = 160 + ((r * 53 + x) % 120);
        const shade = 28 + ((r * 31 + x * 7) % 22);
        c.fillStyle = `hsl(24, 45%, ${shade}%)`;
        c.fillRect(x, r * rowH, len, rowH);
        c.strokeStyle = "rgba(0,0,0,0.12)";
        for (let g = 0; g < 6; g++) {
          c.beginPath();
          const gy = r * rowH + 6 + g * (rowH / 6);
          c.moveTo(x, gy); c.bezierCurveTo(x + len / 3, gy + 3, x + (2 * len) / 3, gy - 3, x + len, gy);
          c.stroke();
        }
        c.fillStyle = "rgba(0,0,0,0.55)";
        c.fillRect(x + len - 2, r * rowH, 2, rowH);
        x += len;
      }
      c.fillStyle = "rgba(0,0,0,0.6)";
      c.fillRect(0, r * rowH, 512, 2);
    }
  }, repeat));
  return tex;
}

// Raised panels with darker rails: the classic study wall.
function usePanelTexture(repeat: [number, number]) {
  const [tex] = useState(() => canvasTexture(256, 512, (c) => {
    c.fillStyle = WOOD.mid; c.fillRect(0, 0, 256, 512);
    c.fillStyle = WOOD.dark;
    c.fillRect(0, 0, 256, 20); c.fillRect(0, 492, 256, 20); c.fillRect(0, 0, 18, 512); c.fillRect(238, 0, 18, 512);
    c.fillRect(0, 250, 256, 14);
    for (const [y, h] of [[40, 190], [284, 190]] as const) {
      const g = c.createLinearGradient(40, y, 216, y + h);
      g.addColorStop(0, "#4a2c18"); g.addColorStop(1, "#33200f");
      c.fillStyle = g; c.fillRect(40, y, 176, h);
      c.strokeStyle = "rgba(255,220,170,0.08)"; c.lineWidth = 3; c.strokeRect(40, y, 176, h);
      c.strokeStyle = "rgba(0,0,0,0.35)"; c.lineWidth = 2; c.strokeRect(46, y + 6, 164, h - 12);
    }
  }, repeat));
  return tex;
}

// Deep red rug with a navy border and a gold medallion pattern.
function useRugTexture() {
  const [tex] = useState(() => canvasTexture(512, 512, (c) => {
    c.fillStyle = "#5c1414"; c.fillRect(0, 0, 512, 512);
    c.fillStyle = "#16213a"; c.fillRect(0, 0, 512, 44); c.fillRect(0, 468, 512, 44); c.fillRect(0, 0, 44, 512); c.fillRect(468, 0, 44, 512);
    c.strokeStyle = "#b08a4a"; c.lineWidth = 4; c.strokeRect(52, 52, 408, 408); c.strokeRect(20, 20, 472, 472);
    c.fillStyle = "rgba(176,138,74,0.55)";
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      c.beginPath(); c.ellipse(256 + Math.cos(a) * 90, 256 + Math.sin(a) * 90, 26, 12, a, 0, Math.PI * 2); c.fill();
    }
    c.beginPath(); c.arc(256, 256, 48, 0, Math.PI * 2); c.fillStyle = "#16213a"; c.fill();
    c.beginPath(); c.arc(256, 256, 30, 0, Math.PI * 2); c.fillStyle = "#b08a4a"; c.fill();
    for (let x = 70; x < 450; x += 38) for (let y = 70; y < 450; y += 38) {
      if (Math.hypot(x - 256, y - 256) < 140) continue;
      c.fillStyle = "rgba(22,33,58,0.6)"; c.fillRect(x, y, 6, 6);
    }
  }));
  return tex;
}

function Bottle({ position, color, height = 0.62, label = "#e9dcc0" }: { position: [number, number, number]; color: string; height?: number; label?: string }) {
  return (
    <group position={position}>
      <mesh position={[0, height / 2, 0]} castShadow>
        <cylinderGeometry args={[0.1, 0.11, height, 16]} />
        <meshStandardMaterial color={color} roughness={0.15} metalness={0.1} transparent opacity={0.82} emissive={color} emissiveIntensity={0.25} />
      </mesh>
      <mesh position={[0, height + 0.08, 0]}><cylinderGeometry args={[0.035, 0.06, 0.16, 12]} /><meshStandardMaterial color={color} transparent opacity={0.85} /></mesh>
      <mesh position={[0, height + 0.19, 0]}><cylinderGeometry args={[0.04, 0.04, 0.07, 12]} /><meshStandardMaterial color="#111" roughness={0.5} /></mesh>
      <mesh position={[0, height * 0.45, 0]}><cylinderGeometry args={[0.112, 0.112, height * 0.32, 16, 1, true]} /><meshStandardMaterial color={label} roughness={0.9} /></mesh>
    </group>
  );
}

function BourbonShelf({ position }: { position: [number, number, number] }) {
  const ambers = ["#b5651d", "#8b4513", "#c9822b", "#a0522d", "#d2913a", "#7a3b10"];
  return (
    <group position={position}>
      <mesh position={[0, 1.9, -0.05]}><boxGeometry args={[3.2, 3.8, 0.1]} /><meshStandardMaterial color={WOOD.trim} /></mesh>
      {[0, 1, 2, 3].map((k) => (
        <mesh key={k} position={[0, 0.35 + k * 1.05, 0.2]} castShadow receiveShadow>
          <boxGeometry args={[3.2, 0.08, 0.55]} /><meshStandardMaterial color={WOOD.light} roughness={0.6} />
        </mesh>
      ))}
      {[-1.6, 1.6].map((x) => (
        <mesh key={x} position={[x, 1.9, 0.2]}><boxGeometry args={[0.1, 3.8, 0.55]} /><meshStandardMaterial color={WOOD.dark} /></mesh>
      ))}
      {[0, 1, 2].map((shelf) =>
        Array.from({ length: 6 }, (_, i) => (
          <Bottle key={`${shelf}-${i}`} position={[-1.25 + i * 0.5, 0.39 + shelf * 1.05, 0.22]}
            color={ambers[(i + shelf * 2) % ambers.length]} height={0.5 + ((i * 7 + shelf * 3) % 4) * 0.06} />
        )))}
      {/* a decanter and glasses on the top shelf */}
      <mesh position={[-0.9, 3.65, 0.22]} castShadow><sphereGeometry args={[0.22, 20, 16]} /><meshStandardMaterial color="#c47a2c" transparent opacity={0.75} roughness={0.1} emissive="#7a3b10" emissiveIntensity={0.3} /></mesh>
      {[0.2, 0.6, 1.0].map((x) => (
        <mesh key={x} position={[x, 3.5, 0.22]}><cylinderGeometry args={[0.09, 0.08, 0.18, 14]} /><meshStandardMaterial color="#e8eef0" transparent opacity={0.35} roughness={0.05} /></mesh>
      ))}
      {/* warm light from inside the shelf makes the glass glow */}
      <pointLight position={[0, 2.2, 0.8]} intensity={6} distance={4.5} color="#ffb060" />
    </group>
  );
}

// One cigar resting on the ashtray: an ember that flickers, and smoke that drifts up.
function Cigar({ position, rotation = 0 }: { position: [number, number, number]; rotation?: number }) {
  const ember = useRef<THREE.MeshStandardMaterial>(null);
  const points = useRef<THREE.Points>(null);
  const [still] = useState(prefersReducedMotion);
  const N = 36;
  const particles = useRef(Array.from({ length: N }, (_, i) => ({ age: (i / N) * 3.2, seed: (i * 1.7) % 10 })));
  const [startPositions] = useState(() => new Float32Array(N * 3));
  const [sprite] = useState(() => canvasTexture(64, 64, (c) => {
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(220,220,220,0.9)"); g.addColorStop(1, "rgba(220,220,220,0)");
    c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  }));
  // the burning end, in the cigar's own coordinates
  const tip: [number, number, number] = [0.27, 0.035, 0];
  useFrame((s, dt) => {
    if (ember.current) ember.current.emissiveIntensity = still ? 1.4 : 1.1 + Math.sin(s.clock.elapsedTime * 7) * 0.25 + Math.random() * 0.25;
    if (!points.current || still) return;
    const attr = points.current.geometry.attributes.position as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    particles.current.forEach((p, i) => {
      p.age += dt;
      if (p.age > 3.2) { p.age = 0; p.seed = (p.seed + 3.7) % 10; }
      const t = p.age;
      arr[i * 3] = tip[0] + Math.sin(t * 1.3 + p.seed) * 0.08 * t;
      arr[i * 3 + 1] = tip[1] + t * 0.32;
      arr[i * 3 + 2] = Math.cos(t * 1.1 + p.seed) * 0.06 * t;
    });
    attr.needsUpdate = true;
  });
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.035, 0.035, 0.5, 12]} /><meshStandardMaterial color="#5b3a1e" roughness={0.9} />
      </mesh>
      <mesh position={[-0.12, 0, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.037, 0.037, 0.05, 12]} /><meshStandardMaterial color="#b08a4a" metalness={0.6} roughness={0.3} /></mesh>
      <mesh position={[0.255, 0, 0]}><sphereGeometry args={[0.036, 12, 10]} /><meshStandardMaterial ref={ember} color="#3a0d00" emissive="#ff5a1a" emissiveIntensity={1.2} /></mesh>
      <points ref={points}>
        <bufferGeometry><bufferAttribute attach="attributes-position" args={[startPositions, 3]} /></bufferGeometry>
        <pointsMaterial map={sprite} size={0.22} transparent opacity={still ? 0 : 0.32} depthWrite={false} color="#cfcfcf" sizeAttenuation />
      </points>
      <pointLight position={[0.27, 0.05, 0]} intensity={0.6} distance={1.2} color="#ff6a2a" />
    </group>
  );
}

function SideTableWithCigars({ position }: { position: [number, number, number] }) {
  return (
    <group position={position}>
      {/* table */}
      <mesh position={[0, 0.62, 0]} castShadow receiveShadow><cylinderGeometry args={[0.6, 0.6, 0.06, 32]} /><meshStandardMaterial color={WOOD.light} roughness={0.4} /></mesh>
      <mesh position={[0, 0.31, 0]}><cylinderGeometry args={[0.07, 0.12, 0.6, 16]} /><meshStandardMaterial color={WOOD.dark} /></mesh>
      <mesh position={[0, 0.03, 0]}><cylinderGeometry args={[0.35, 0.4, 0.06, 24]} /><meshStandardMaterial color={WOOD.dark} /></mesh>
      {/* crystal ashtray with two cigars resting on it */}
      <mesh position={[0.05, 0.69, 0]}><cylinderGeometry args={[0.2, 0.18, 0.07, 24]} /><meshStandardMaterial color="#d8e6ea" transparent opacity={0.45} roughness={0.05} /></mesh>
      <Cigar position={[-0.05, 0.75, 0.05]} rotation={0.3} />
      <Cigar position={[0.05, 0.75, -0.06]} rotation={-2.4} />
      {/* a pour of bourbon */}
      <mesh position={[-0.32, 0.74, 0.22]}><cylinderGeometry args={[0.085, 0.075, 0.18, 16]} /><meshStandardMaterial color="#eef3f4" transparent opacity={0.3} roughness={0.05} /></mesh>
      <mesh position={[-0.32, 0.7, 0.22]}><cylinderGeometry args={[0.075, 0.07, 0.08, 16]} /><meshStandardMaterial color="#b5651d" transparent opacity={0.85} emissive="#7a3b10" emissiveIntensity={0.4} /></mesh>
    </group>
  );
}

function Armchair({ position, rotation = 0 }: { position: [number, number, number]; rotation?: number }) {
  const leather = { color: "#4a1410", roughness: 0.55 };
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh position={[0, 0.35, 0]} castShadow><boxGeometry args={[1.1, 0.4, 1]} /><meshStandardMaterial {...leather} /></mesh>
      <mesh position={[0, 0.95, -0.42]} castShadow><boxGeometry args={[1.1, 1.0, 0.22]} /><meshStandardMaterial {...leather} /></mesh>
      {[-0.5, 0.5].map((x) => (
        <mesh key={x} position={[x, 0.65, 0]} castShadow><boxGeometry args={[0.18, 0.5, 1]} /><meshStandardMaterial {...leather} /></mesh>
      ))}
      {[[-0.45, -0.4], [0.45, -0.4], [-0.45, 0.4], [0.45, 0.4]].map(([x, z]) => (
        <mesh key={`${x}${z}`} position={[x, 0.08, z]}><cylinderGeometry args={[0.04, 0.03, 0.16, 8]} /><meshStandardMaterial color={WOOD.trim} /></mesh>
      ))}
    </group>
  );
}

// A flame tongue: white-hot core fading through yellow and orange to nothing.
function useFlameTexture() {
  const [tex] = useState(() => canvasTexture(128, 256, (c) => {
    const g = c.createRadialGradient(64, 200, 4, 64, 170, 120);
    g.addColorStop(0, "rgba(255,250,220,1)");
    g.addColorStop(0.25, "rgba(255,210,90,0.95)");
    g.addColorStop(0.55, "rgba(255,120,30,0.7)");
    g.addColorStop(1, "rgba(200,40,0,0)");
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(64, 4);
    c.bezierCurveTo(100, 80, 124, 150, 110, 210);
    c.bezierCurveTo(98, 250, 30, 250, 18, 210);
    c.bezierCurveTo(4, 150, 28, 80, 64, 4);
    c.fill();
  }));
  return tex;
}

function Flame({ position, height, seed, map, still }: { position: [number, number, number]; height: number; seed: number; map: THREE.Texture; still: boolean }) {
  const mesh = useRef<THREE.Mesh>(null);
  useFrame((s) => {
    const m = mesh.current;
    if (!m) return;
    m.quaternion.copy(s.camera.quaternion); // always faces the viewer
    if (still) return;
    const t = s.clock.elapsedTime * 1.6 + seed;
    const f = 0.82 + Math.sin(t * 3.1) * 0.1 + Math.sin(t * 7.3 + seed) * 0.07 + Math.sin(t * 13.7) * 0.04;
    m.scale.set(0.9 + Math.sin(t * 2.3) * 0.08, f, 1);
    m.position.x = position[0] + Math.sin(t * 2.7 + seed) * 0.03;
    (m.material as THREE.MeshBasicMaterial).opacity = 0.75 + Math.sin(t * 9.1 + seed) * 0.2;
  });
  return (
    <mesh ref={mesh} position={position}>
      <planeGeometry args={[height * 0.55, height]} />
      <meshBasicMaterial map={map} transparent opacity={0.9} depthWrite={false} blending={THREE.AdditiveBlending} side={THREE.DoubleSide} />
    </mesh>
  );
}

// Sparks that float up from the logs and fade.
function Embers({ count = 24, still }: { count?: number; still: boolean }) {
  const points = useRef<THREE.Points>(null);
  const sparks = useRef(Array.from({ length: count }, (_, i) => ({ age: (i / count) * 2.2, x: ((i * 37) % 10) / 10 - 0.5 })));
  const [start] = useState(() => new Float32Array(count * 3));
  useFrame((_, dt) => {
    if (!points.current || still) return;
    const attr = points.current.geometry.attributes.position as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    sparks.current.forEach((p, i) => {
      p.age += dt;
      if (p.age > 2.2) { p.age = 0; p.x = (p.x + 0.37) % 1 - 0.5; }
      arr[i * 3] = p.x * 0.7 + Math.sin(p.age * 4 + i) * 0.05;
      // every few seconds a handful pop and leap higher
      const pop = Math.floor((p.age + i) / 2.2) % 5 === 0 && i % 4 === 0;
      arr[i * 3 + 1] = 0.3 + p.age * (pop ? 1.1 : 0.45);
      arr[i * 3 + 2] = Math.cos(p.age * 3 + i) * 0.06;
    });
    attr.needsUpdate = true;
  });
  return (
    <points ref={points}>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[start, 3]} /></bufferGeometry>
      <pointsMaterial size={0.04} color="#ffb347" transparent opacity={still ? 0 : 0.9} depthWrite={false} blending={THREE.AdditiveBlending} sizeAttenuation />
    </points>
  );
}

function useBrickTexture() {
  const [tex] = useState(() => canvasTexture(256, 256, (c) => {
    c.fillStyle = "#2a1a14"; c.fillRect(0, 0, 256, 256);
    const bh = 32, bw = 64;
    for (let r = 0; r < 8; r++) for (let k = -1; k < 5; k++) {
      const x = k * bw + (r % 2 ? bw / 2 : 0);
      c.fillStyle = `hsl(${8 + ((r * 7 + k * 3) % 10)}, 45%, ${18 + ((r * 5 + k * 11) % 9)}%)`;
      c.fillRect(x + 3, r * bh + 3, bw - 6, bh - 6);
    }
  }, [2, 2]));
  return tex;
}

// A candle that burns down over a few minutes, then is replaced with a fresh one.
function Candle({ seed, flame, still }: { seed: number; flame: THREE.Texture; still: boolean }) {
  const wax = useRef<THREE.Mesh>(null);
  const tip = useRef<THREE.Group>(null);
  useFrame((s) => {
    if (still || !wax.current || !tip.current) return;
    const life = ((s.clock.elapsedTime + Math.abs(seed) * 40) % 240) / 240; // a 4-minute candle
    const h = 0.18 * (1 - life * 0.7);
    wax.current.scale.y = h / 0.18;
    wax.current.position.y = 0.29 + h / 2;
    tip.current.position.y = 0.29 + h + 0.05;
  });
  return (
    <>
      <mesh ref={wax} position={[0, 0.38, 0]}><cylinderGeometry args={[0.025, 0.025, 0.18, 10]} /><meshStandardMaterial color="#f2ead6" /></mesh>
      <group ref={tip} position={[0, 0.52, 0]}><Flame position={[0, 0, 0]} height={0.1} seed={seed * 3} map={flame} still={still} /></group>
    </>
  );
}

function Fireplace({ position }: { position: [number, number, number] }) {
  const light = useRef<THREE.PointLight>(null);
  const logs = useRef<THREE.Group>(null);
  const [still] = useState(prefersReducedMotion);
  const flame = useFlameTexture();
  const bricks = useBrickTexture();
  useFrame((s) => {
    if (still || !light.current) return;
    const t = s.clock.elapsedTime;
    light.current.intensity = 9 * (0.85 + Math.sin(t * 5.3) * 0.08 + Math.sin(t * 11.7) * 0.05 + Math.sin(t * 23.1) * 0.03);
    // the light source dances a little, so the firelight on the room wavers
    light.current.position.x = Math.sin(t * 3.7) * 0.12;
    light.current.position.y = 0.7 + Math.sin(t * 5.9) * 0.06;
    // every so often the logs settle with a small shift
    if (logs.current) {
      const settle = Math.floor(t / 17);
      logs.current.rotation.y += ((settle % 3) * 0.04 - logs.current.rotation.y) * 0.03;
      logs.current.position.y += (-(settle % 2) * 0.015 - logs.current.position.y) * 0.03;
    }
  });
  const stone = { color: "#6b625a", roughness: 0.85 };
  return (
    <group position={position} rotation={[0, Math.PI / 2, 0]}>
      {/* stone surround, mantel, hearth */}
      <mesh position={[-0.95, 0.9, 0.05]}><boxGeometry args={[0.4, 1.8, 0.5]} /><meshStandardMaterial {...stone} /></mesh>
      <mesh position={[0.95, 0.9, 0.05]}><boxGeometry args={[0.4, 1.8, 0.5]} /><meshStandardMaterial {...stone} /></mesh>
      <mesh position={[0, 1.6, 0.05]}><boxGeometry args={[1.5, 0.4, 0.5]} /><meshStandardMaterial {...stone} /></mesh>
      <mesh position={[0, 1.86, 0.12]} castShadow><boxGeometry args={[2.6, 0.12, 0.7]} /><meshStandardMaterial color={WOOD.light} roughness={0.5} /></mesh>
      <mesh position={[0, 1.97, 0.12]}><boxGeometry args={[2.45, 0.1, 0.6]} /><meshStandardMaterial color={WOOD.dark} /></mesh>
      <mesh position={[0, 0.04, 0.45]} receiveShadow><boxGeometry args={[2.6, 0.08, 0.7]} /><meshStandardMaterial color="#4a4340" roughness={0.7} /></mesh>
      {/* brick firebox */}
      <mesh position={[0, 0.7, -0.15]}><planeGeometry args={[1.5, 1.4]} /><meshStandardMaterial map={bricks} roughness={0.95} /></mesh>
      <mesh position={[-0.75, 0.7, 0.05]} rotation={[0, Math.PI / 2, 0]}><planeGeometry args={[0.4, 1.4]} /><meshStandardMaterial map={bricks} roughness={0.95} /></mesh>
      <mesh position={[0.75, 0.7, 0.05]} rotation={[0, -Math.PI / 2, 0]}><planeGeometry args={[0.4, 1.4]} /><meshStandardMaterial map={bricks} roughness={0.95} /></mesh>
      {/* iron grate and logs, glowing underneath */}
      <mesh position={[0, 0.16, 0.05]}><boxGeometry args={[1.0, 0.04, 0.35]} /><meshStandardMaterial color="#1a1a1a" metalness={0.6} roughness={0.5} /></mesh>
      <group ref={logs}>
      {[[-0.15, 0.25, 0.05, 0.2], [0.18, 0.27, 0.02, -0.25], [0.0, 0.4, 0.04, 1.4]].map(([x, y, z, rot], i) => (
        <group key={i} position={[x, y, z]} rotation={[0, rot, Math.PI / 2]}>
          <mesh castShadow><cylinderGeometry args={[0.08, 0.09, 0.85, 12]} /><meshStandardMaterial color="#3b2416" roughness={0.95} /></mesh>
          <mesh scale={[1.04, 0.7, 1.04]} position={[0.02, 0, 0]}><cylinderGeometry args={[0.08, 0.09, 0.85, 12, 1, true]} /><meshStandardMaterial color="#1a0a04" emissive="#ff4a10" emissiveIntensity={0.9} transparent opacity={0.6} /></mesh>
        </group>
      ))}
      </group>
      {/* the fire itself */}
      {[[-0.28, 0.62, 0.08, 0.7, 0.3], [-0.08, 0.72, 0.1, 0.95, 1.7], [0.14, 0.68, 0.06, 0.85, 3.1], [0.32, 0.6, 0.09, 0.6, 4.4], [0.03, 0.55, 0.14, 0.55, 5.8], [-0.18, 0.55, 0.0, 0.5, 7.2]].map(([x, y, z, h, seed], i) => (
        <Flame key={i} position={[x, y, z]} height={h} seed={seed} map={flame} still={still} />
      ))}
      <group position={[0, 0, 0.08]}><Embers still={still} /></group>
      <pointLight ref={light} position={[0, 0.7, 0.9]} intensity={9} distance={8} color="#ff7a30" castShadow={false} />
      {/* mantel clock and candlesticks */}
      <group position={[0, 2.02, 0.15]}>
        <mesh position={[0, 0.18, 0]} castShadow><boxGeometry args={[0.36, 0.36, 0.14]} /><meshStandardMaterial color={WOOD.dark} /></mesh>
        <mesh position={[0, 0.2, 0.072]}><circleGeometry args={[0.12, 24]} /><meshStandardMaterial color="#efe6cf" /></mesh>
        <mesh position={[0, 0.2, 0.074]} rotation={[0, 0, 0.6]}><planeGeometry args={[0.012, 0.09]} /><meshBasicMaterial color="#111" /></mesh>
        <mesh position={[0, 0.22, 0.075]} rotation={[0, 0, -1.4]}><planeGeometry args={[0.01, 0.12]} /><meshBasicMaterial color="#111" /></mesh>
        {[-0.85, 0.85].map((x) => (
          <group key={x} position={[x, 0, 0]}>
            <mesh position={[0, 0.03, 0]}><cylinderGeometry args={[0.07, 0.08, 0.06, 16]} /><meshStandardMaterial color={WOOD.brass} metalness={0.7} roughness={0.3} /></mesh>
            <mesh position={[0, 0.17, 0]}><cylinderGeometry args={[0.02, 0.03, 0.24, 10]} /><meshStandardMaterial color={WOOD.brass} metalness={0.7} roughness={0.3} /></mesh>
            <Candle seed={x} flame={flame} still={still} />
          </group>
        ))}
      </group>
    </group>
  );
}

// Floor-to-ceiling books: spines in leather tones with gold bands, a few leaning.
function Bookcase({ position, rotationY = 0, perShelf = 13 }: { position: [number, number, number]; rotationY?: number; perShelf?: number }) {
  const spines = ["#5a1a14", "#1f3a2a", "#2b2f4a", "#6b4a20", "#3a1f2e", "#7a6040", "#203040"];
  const shelves = 5;
  const gap = 1.97 / perShelf;
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <mesh position={[0, 2.1, -0.18]}><boxGeometry args={[2.2, 4.2, 0.06]} /><meshStandardMaterial color={WOOD.trim} /></mesh>
      {[-1.1, 1.1].map((x) => <mesh key={x} position={[x, 2.1, 0]}><boxGeometry args={[0.08, 4.2, 0.42]} /><meshStandardMaterial color={WOOD.dark} /></mesh>)}
      {Array.from({ length: shelves + 1 }, (_, k) => (
        <mesh key={k} position={[0, 0.1 + k * 0.8, 0]} receiveShadow><boxGeometry args={[2.2, 0.06, 0.42]} /><meshStandardMaterial color={WOOD.light} /></mesh>
      ))}
      {Array.from({ length: shelves }, (_, k) =>
        Array.from({ length: perShelf }, (_, i) => {
          const h = 0.48 + ((i * 7 + k * 5) % 5) * 0.05;
          const w = 0.11 + ((i * 3 + k) % 3) * 0.025;
          const lean = i === perShelf - 1 ? -0.18 : 0;
          return (
            <group key={`${k}-${i}`} position={[-0.98 + i * gap, 0.13 + k * 0.8 + h / 2, 0.02]} rotation={[0, 0, lean]}>
              <mesh castShadow><boxGeometry args={[w, h, 0.3]} /><meshStandardMaterial color={spines[(i + k * 3) % spines.length]} roughness={0.7} /></mesh>
              <mesh position={[0, h * 0.3, 0.151]}><planeGeometry args={[w * 0.8, 0.02]} /><meshStandardMaterial color={WOOD.brass} metalness={0.6} roughness={0.4} /></mesh>
              <mesh position={[0, -h * 0.3, 0.151]}><planeGeometry args={[w * 0.8, 0.02]} /><meshStandardMaterial color={WOOD.brass} metalness={0.6} roughness={0.4} /></mesh>
            </group>
          );
        }))}
    </group>
  );
}

// The red ledger, open on the desk: every debt written in by hand, with the total owed.
function OpenLedger({ position, debts, isPrivate }: { position: [number, number, number]; debts: { label: string; value: number }[]; isPrivate: boolean }) {
  const pages = useMemo(() => canvasTexture(768, 480, (c) => {
    c.fillStyle = "#6b1a14"; c.fillRect(0, 0, 768, 480);
    for (const x of [16, 392]) {
      const g = c.createLinearGradient(x, 0, x + 360, 0);
      g.addColorStop(0, "#efe3c4"); g.addColorStop(x === 16 ? 0.92 : 0.08, "#f6edd5"); g.addColorStop(1, "#e2d3ae");
      c.fillStyle = g; c.fillRect(x, 16, 360, 448);
      c.strokeStyle = "rgba(60,90,140,0.25)"; c.lineWidth = 1;
      for (let y = 84; y < 450; y += 30) { c.beginPath(); c.moveTo(x + 14, y); c.lineTo(x + 346, y); c.stroke(); }
      c.strokeStyle = "rgba(170,40,40,0.45)"; c.beginPath(); c.moveTo(x + 250, 30); c.lineTo(x + 250, 450); c.stroke();
    }
    c.fillStyle = "rgba(0,0,0,0.25)"; c.fillRect(376, 16, 16, 448);
    c.fillStyle = "#2a2018"; c.font = "italic bold 30px Georgia, serif"; c.fillText("Debts owed", 36, 66);
    c.font = "italic 22px Georgia, serif";
    const money = (n: number) => (isPrivate ? "••••" : `$${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`);
    const rows = debts.length ? debts : [{ label: "Nothing owed", value: 0 }];
    rows.slice(0, 11).forEach((d, i) => {
      const y = 108 + i * 30;
      c.fillStyle = "#2a2018"; c.fillText(d.label.length > 18 ? `${d.label.slice(0, 17)}…` : d.label, 36, y);
      if (debts.length) { c.fillStyle = "#8a1c14"; c.fillText(money(d.value), 286, y); }
    });
    c.font = "italic bold 30px Georgia, serif"; c.fillStyle = "#2a2018"; c.fillText("Total", 412, 66);
    c.fillStyle = "#8a1c14"; c.font = "italic bold 44px Georgia, serif";
    c.fillText(money(debts.reduce((s, d) => s + d.value, 0)), 412, 140);
    c.fillStyle = "#2a2018"; c.font = "italic 20px Georgia, serif";
    c.fillText(`${debts.length} account${debts.length === 1 ? "" : "s"}`, 412, 176);
    c.strokeStyle = "#8a1c14"; c.lineWidth = 3; c.beginPath(); c.moveTo(412, 150); c.lineTo(740, 150); c.stroke();
  }), [debts, isPrivate]);
  return (
    <group position={position}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} castShadow receiveShadow>
        <planeGeometry args={[0.72, 0.45]} />
        <meshStandardMaterial map={pages} roughness={0.85} />
      </mesh>
      <mesh position={[0.15, 0.006, 0.08]} rotation={[0, 0.4, Math.PI / 2]}><cylinderGeometry args={[0.008, 0.008, 0.16, 8]} /><meshStandardMaterial color="#1a1a1a" metalness={0.5} roughness={0.3} /></mesh>
    </group>
  );
}

// A cup of coffee on the desk, still steaming.
export function CoffeeCup({ position }: { position: [number, number, number] }) {
  const points = useRef<THREE.Points>(null);
  const [still] = useState(prefersReducedMotion);
  const N = 18;
  const puffs = useRef(Array.from({ length: N }, (_, i) => ({ age: (i / N) * 2.4, seed: i * 1.3 })));
  const [start] = useState(() => new Float32Array(N * 3));
  useFrame((_, dt) => {
    if (!points.current || still) return;
    const attr = points.current.geometry.attributes.position as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    puffs.current.forEach((p, i) => {
      p.age += dt; if (p.age > 2.4) p.age = 0;
      arr[i * 3] = Math.sin(p.age * 2 + p.seed) * 0.03 * p.age;
      arr[i * 3 + 1] = 0.1 + p.age * 0.16;
      arr[i * 3 + 2] = Math.cos(p.age * 1.7 + p.seed) * 0.03 * p.age;
    });
    attr.needsUpdate = true;
  });
  return (
    <group position={position}>
      <mesh position={[0, 0.003, 0]}><cylinderGeometry args={[0.1, 0.1, 0.01, 20]} /><meshStandardMaterial color="#f2efe8" /></mesh>
      <mesh position={[0, 0.05, 0]} castShadow><cylinderGeometry args={[0.05, 0.042, 0.09, 18]} /><meshStandardMaterial color="#f2efe8" roughness={0.3} /></mesh>
      <mesh position={[0, 0.088, 0]} rotation={[-Math.PI / 2, 0, 0]}><circleGeometry args={[0.045, 18]} /><meshStandardMaterial color="#3b2414" roughness={0.2} /></mesh>
      <mesh position={[0.06, 0.05, 0]} rotation={[0, 0, Math.PI / 2]}><torusGeometry args={[0.022, 0.007, 6, 12]} /><meshStandardMaterial color="#f2efe8" /></mesh>
      <points ref={points}>
        <bufferGeometry><bufferAttribute attach="attributes-position" args={[start, 3]} /></bufferGeometry>
        <pointsMaterial size={0.09} color="#e8e8e8" transparent opacity={still ? 0 : 0.18} depthWrite={false} sizeAttenuation />
      </points>
    </group>
  );
}

// Green-glass banker's lamp, glowing on the side table.
export function BankersLamp({ position }: { position: [number, number, number] }) {
  return (
    <group position={position}>
      <mesh position={[0, 0.02, 0]}><cylinderGeometry args={[0.1, 0.12, 0.04, 20]} /><meshStandardMaterial color={WOOD.brass} metalness={0.8} roughness={0.25} /></mesh>
      <mesh position={[0, 0.2, 0]}><cylinderGeometry args={[0.012, 0.012, 0.34, 8]} /><meshStandardMaterial color={WOOD.brass} metalness={0.8} roughness={0.25} /></mesh>
      <mesh position={[0, 0.38, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.08, 0.08, 0.36, 20, 1, true, 0, Math.PI]} />
        <meshStandardMaterial color="#0f5a32" emissive="#0a3a20" emissiveIntensity={0.6} roughness={0.2} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[0, 0.34, 0]}><boxGeometry args={[0.32, 0.01, 0.12]} /><meshBasicMaterial color="#ffe2a8" /></mesh>
      <pointLight position={[0, 0.25, 0]} intensity={2.2} distance={2.2} color="#ffd38a" />
    </group>
  );
}

function Sconce({ position, rotationY = 0 }: { position: [number, number, number]; rotationY?: number }) {
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <mesh><boxGeometry args={[0.12, 0.3, 0.06]} /><meshStandardMaterial color={WOOD.brass} metalness={0.7} roughness={0.3} /></mesh>
      <mesh position={[0, 0.12, 0.16]}><cylinderGeometry args={[0.1, 0.14, 0.18, 16, 1, true]} /><meshStandardMaterial color="#f3e3c3" emissive="#ffcf8a" emissiveIntensity={0.8} side={THREE.DoubleSide} /></mesh>
      <pointLight position={[0, 0.15, 0.3]} intensity={5} distance={5} color="#ffc27a" />
    </group>
  );
}

// A wall (and whatever hangs on it) that steps aside when the camera is behind it, so the
// room can be turned a full 360° and the money is never hidden: the Sims-style cutaway.
function Cutaway({ point, inward, children }: { point: [number, number, number]; inward: [number, number, number]; children: React.ReactNode }) {
  const group = useRef<THREE.Group>(null);
  const [p] = useState(() => new THREE.Vector3(...point));
  const [n] = useState(() => new THREE.Vector3(...inward));
  const [tmp] = useState(() => new THREE.Vector3());
  useFrame(({ camera }) => {
    if (!group.current) return;
    group.current.visible = tmp.copy(camera.position).sub(p).dot(n) > -0.3;
  });
  return <group ref={group}>{children}</group>;
}

function usePaintingTexture(kind: "landscape" | "hunt" | "portrait") {
  const [tex] = useState(() => canvasTexture(256, 192, (c) => {
    if (kind === "portrait") {
      c.fillStyle = "#1d1a17"; c.fillRect(0, 0, 256, 192);
      const g = c.createRadialGradient(128, 80, 10, 128, 90, 120); g.addColorStop(0, "#5a4a36"); g.addColorStop(1, "#1d1a17");
      c.fillStyle = g; c.fillRect(0, 0, 256, 192);
      c.fillStyle = "#c9a27a"; c.beginPath(); c.ellipse(128, 74, 26, 32, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#1a1612"; c.beginPath(); c.ellipse(128, 168, 62, 52, 0, Math.PI, 0); c.fill();
      c.fillStyle = "#e9e1d0"; c.beginPath(); c.moveTo(118, 118); c.lineTo(128, 140); c.lineTo(138, 118); c.fill();
      return;
    }
    const sky = c.createLinearGradient(0, 0, 0, 120);
    sky.addColorStop(0, kind === "hunt" ? "#7d6a4a" : "#46617a"); sky.addColorStop(1, kind === "hunt" ? "#c8a86a" : "#c9b98f");
    c.fillStyle = sky; c.fillRect(0, 0, 256, 192);
    c.fillStyle = "#3e4a2c"; c.beginPath(); c.moveTo(0, 120); c.bezierCurveTo(60, 90, 120, 130, 256, 100); c.lineTo(256, 192); c.lineTo(0, 192); c.fill();
    c.fillStyle = "#2a321e"; c.beginPath(); c.moveTo(0, 150); c.bezierCurveTo(90, 130, 170, 165, 256, 140); c.lineTo(256, 192); c.lineTo(0, 192); c.fill();
    c.fillStyle = "#1f2618";
    for (const x of [30, 190, 215]) { c.beginPath(); c.moveTo(x, 150); c.lineTo(x - 14, 150); c.lineTo(x - 7, 92); c.fill(); }
    if (kind === "hunt") {
      c.fillStyle = "#3a2a1a";
      for (const [x, y] of [[100, 140], [130, 146], [160, 138]]) { c.fillRect(x, y, 18, 8); c.fillRect(x + 14, y - 6, 5, 8); c.fillRect(x + 2, y + 8, 3, 8); c.fillRect(x + 13, y + 8, 3, 8); }
    }
  }));
  return tex;
}

function Painting({ position, rotationY = 0, size = [1.6, 1.1], kind = "landscape" }: { position: [number, number, number]; rotationY?: number; size?: [number, number]; kind?: "landscape" | "hunt" | "portrait" }) {
  const tex = usePaintingTexture(kind);
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <mesh><boxGeometry args={[size[0], size[1], 0.07]} /><meshStandardMaterial color={WOOD.brass} metalness={0.65} roughness={0.35} /></mesh>
      <mesh position={[0, 0, 0.04]}><planeGeometry args={[size[0] - 0.2, size[1] - 0.2]} /><meshStandardMaterial map={tex} roughness={0.9} /></mesh>
      <mesh position={[0, size[1] / 2 + 0.06, 0.12]} rotation={[0.4, 0, 0]}><boxGeometry args={[0.5, 0.04, 0.06]} /><meshStandardMaterial color={WOOD.brass} metalness={0.7} roughness={0.3} emissive="#ffcf8a" emissiveIntensity={0.3} /></mesh>
    </group>
  );
}

// Tall window: moonlight through the panes, velvet curtains drawn back.
export type WindowWeather = "clear" | "clouds" | "fog" | "rain" | "snow" | "storm";

// Raindrops running down the glass.
function RainOnGlass({ heavy }: { heavy: boolean }) {
  const group = useRef<THREE.Group>(null);
  const N = heavy ? 34 : 20;
  const [drops] = useState(() => Array.from({ length: N }, (_, i) => {
    const r = (k: number) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
    return { x: (r(1) - 0.5) * 1.2, y0: r(2), speed: 0.35 + r(3) * 0.7, len: 0.05 + r(4) * 0.08 };
  }));
  useFrame((s) => {
    if (!group.current) return;
    const t = s.clock.elapsedTime;
    group.current.children.forEach((m, i) => {
      const d = drops[i];
      const y = 1 - ((d.y0 + t * d.speed * 0.4) % 1); // top → bottom of the pane, looping
      m.position.set(d.x + Math.sin(t * 2 + i) * 0.004, 1.15 + y * 2.5, 0.01);
    });
  });
  return (
    <group ref={group}>
      {drops.map((d, i) => (
        <mesh key={i}><planeGeometry args={[0.008, d.len]} /><meshBasicMaterial color="#cfe2ff" transparent opacity={0.55} depthWrite={false} /></mesh>
      ))}
    </group>
  );
}

// Snow falling past the window.
function SnowOutside() {
  const points = useRef<THREE.Points>(null);
  const N = 60;
  const [start] = useState(() => {
    const a = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) { const v = Math.sin(i * 12.9898) * 43758.5453; a[i * 3] = ((v - Math.floor(v)) - 0.5) * 1.2; a[i * 3 + 1] = 1.1 + ((i * 37) % 100) / 100 * 2.6; a[i * 3 + 2] = -0.01; }
    return a;
  });
  useFrame((s) => {
    if (!points.current) return;
    const attr = points.current.geometry.attributes.position as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const t = s.clock.elapsedTime;
    for (let i = 0; i < N; i++) {
      arr[i * 3] = start[i * 3] + Math.sin(t * 0.8 + i) * 0.05;
      arr[i * 3 + 1] = 1.1 + ((start[i * 3 + 1] - 1.1 - t * (0.15 + (i % 5) * 0.03)) % 2.6 + 2.6) % 2.6;
    }
    attr.needsUpdate = true;
  });
  return (
    <points ref={points}>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[Float32Array.from(start), 3]} /></bufferGeometry>
      <pointsMaterial size={0.035} color="#ffffff" transparent opacity={0.9} depthWrite={false} sizeAttenuation />
    </points>
  );
}

// Day, dusk or night outside, from the viewer's clock.
function skyFor(hour: number): "day" | "dusk" | "night" {
  return hour >= 7 && hour < 17.5 ? "day" : (hour >= 17.5 && hour < 19.5) || (hour >= 5.5 && hour < 7) ? "dusk" : "night";
}

function TallWindow({ position, rotationY = 0, hour = 21, weather = null }: { position: [number, number, number]; rotationY?: number; hour?: number; weather?: WindowWeather | null }) {
  const sky = skyFor(hour);
  const wet = weather === "rain" || weather === "storm";
  const flash = useRef<THREE.MeshBasicMaterial>(null);
  const windowLight = useRef<THREE.PointLight>(null);
  // Thunderstorm: every so often the window flashes white and lights up the room.
  useFrame((st) => {
    if (weather !== "storm" || !flash.current || !windowLight.current) return;
    const t = st.clock.elapsedTime;
    const phase = t % 11;
    const on = (phase > 10.2 && phase < 10.32) || (phase > 10.45 && phase < 10.52);
    flash.current.opacity = on ? 0.85 : 0;
    windowLight.current.intensity = on ? 18 : 1.2;
  });
  const [night] = useState(() => canvasTexture(128, 256, (c) => {
    const stops = sky === "day" ? ["#5f9bd8", "#bfe0f5"] : sky === "dusk" ? ["#3a2a5a", "#f08a4b"] : ["#0c1630", "#24365e"];
    const g = c.createLinearGradient(0, 0, 0, 256); g.addColorStop(0, stops[0]); g.addColorStop(1, stops[1]);
    c.fillStyle = g; c.fillRect(0, 0, 128, 256);
    if (sky === "night") {
      c.fillStyle = "#f4f1dc"; c.beginPath(); c.arc(88, 46, 14, 0, Math.PI * 2); c.fill();
      for (let i = 0; i < 40; i++) { c.fillStyle = "rgba(255,255,255,0.7)"; c.fillRect((i * 53) % 128, (i * 31) % 150, 1.5, 1.5); }
    } else if (sky === "day") {
      c.fillStyle = "rgba(255,255,255,0.85)";
      for (const [x, y, r] of [[30, 60, 14], [44, 56, 18], [60, 62, 13], [90, 120, 12], [104, 116, 16]]) { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); }
      c.fillStyle = "#4e6b3a"; c.fillRect(0, 210, 128, 46);
    } else {
      c.fillStyle = "#ffd27a"; c.beginPath(); c.arc(64, 200, 22, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#2b1f2e"; c.fillRect(0, 214, 128, 42);
    }
  }));
  const folds = Array.from({ length: 5 }, (_, i) => i);
  const curtains = useRef<THREE.Group>(null);
  const [still] = useState(prefersReducedMotion);
  useFrame((s) => {
    if (!curtains.current || still) return;
    const t = s.clock.elapsedTime;
    curtains.current.children.forEach((m, i) => { m.rotation.z = Math.sin(t * 0.6 + i * 0.5) * 0.015; m.rotation.x = Math.sin(t * 0.45 + i) * 0.01; });
  });
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <mesh position={[0, 2.4, -0.02]}><planeGeometry args={[1.3, 2.6]} /><meshBasicMaterial map={night} /></mesh>
      {/* the weather outside, over the sky */}
      {weather && weather !== "clear" && (
        <mesh position={[0, 2.4, -0.015]}>
          <planeGeometry args={[1.3, 2.6]} />
          <meshBasicMaterial transparent depthWrite={false}
            color={weather === "fog" ? "#c9ced3" : weather === "snow" ? "#dfe5ea" : "#55606b"}
            opacity={weather === "fog" ? 0.7 : weather === "clouds" ? 0.35 : weather === "snow" ? 0.4 : 0.5} />
        </mesh>
      )}
      {weather === "snow" && <SnowOutside />}
      {wet && <RainOnGlass heavy={weather === "storm"} />}
      {weather === "storm" && <mesh position={[0, 2.4, -0.01]}><planeGeometry args={[1.3, 2.6]} /><meshBasicMaterial ref={flash} color="#f2f6ff" transparent opacity={0} depthWrite={false} /></mesh>}
      {[-0.65, 0.65].map((x) => <mesh key={x} position={[x, 2.4, 0.02]}><boxGeometry args={[0.08, 2.7, 0.1]} /><meshStandardMaterial color={WOOD.trim} /></mesh>)}
      {[1.1, 2.4, 3.7].map((y) => <mesh key={y} position={[0, y, 0.02]}><boxGeometry args={[1.38, 0.07, 0.1]} /><meshStandardMaterial color={WOOD.trim} /></mesh>)}
      <mesh position={[0, 2.4, 0.02]}><boxGeometry args={[0.05, 2.6, 0.08]} /><meshStandardMaterial color={WOOD.trim} /></mesh>
      <mesh position={[0, 4.0, 0.16]}><cylinderGeometry args={[0.035, 0.035, 2.4, 10]} /><meshStandardMaterial color={WOOD.brass} metalness={0.7} roughness={0.3} /></mesh>
      <group ref={curtains}>
        {[-1, 1].map((side) => folds.map((f) => (
          <mesh key={`${side}${f}`} position={[side * (0.78 + f * 0.07), 2.2, 0.16 + (f % 2) * 0.04]}>
            <cylinderGeometry args={[0.06, 0.09, 3.6, 8]} /><meshStandardMaterial color="#5a1018" roughness={0.85} />
          </mesh>
        )))}
      </group>
      <mesh position={[0, 0.85, 0.12]}><boxGeometry args={[1.5, 0.08, 0.3]} /><meshStandardMaterial color={WOOD.light} /></mesh>
      <pointLight ref={windowLight} position={[0, 2.4, 0.8]} intensity={(sky === "day" ? 5 : sky === "dusk" ? 2.5 : 1.6) * (weather && weather !== "clear" ? 0.6 : 1)} distance={sky === "day" ? 7 : 4}
        color={sky === "day" ? "#fff6e4" : sky === "dusk" ? "#ffb07a" : "#8fb0ff"} />
    </group>
  );
}

function GrandfatherClock({ position, rotationY = 0 }: { position: [number, number, number]; rotationY?: number }) {
  const pendulum = useRef<THREE.Group>(null);
  const [still] = useState(prefersReducedMotion);
  useFrame((s) => { if (pendulum.current && !still) pendulum.current.rotation.z = Math.sin(s.clock.elapsedTime * 2.2) * 0.18; });
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <mesh position={[0, 0.2, 0]} castShadow><boxGeometry args={[0.8, 0.4, 0.5]} /><meshStandardMaterial color={WOOD.dark} /></mesh>
      <mesh position={[0, 1.4, 0]} castShadow><boxGeometry args={[0.6, 2.0, 0.42]} /><meshStandardMaterial color={WOOD.mid} /></mesh>
      <mesh position={[0, 1.35, 0.215]}><planeGeometry args={[0.36, 1.5]} /><meshStandardMaterial color="#120a05" transparent opacity={0.7} /></mesh>
      <group ref={pendulum} position={[0, 2.0, 0.2]}>
        <mesh position={[0, -0.5, 0]}><boxGeometry args={[0.015, 1.0, 0.01]} /><meshStandardMaterial color={WOOD.brass} metalness={0.8} roughness={0.25} /></mesh>
        <mesh position={[0, -1.02, 0]}><cylinderGeometry args={[0.09, 0.09, 0.02, 20]} /><meshStandardMaterial color={WOOD.brass} metalness={0.8} roughness={0.2} /></mesh>
      </group>
      <mesh position={[0, 2.75, 0]} castShadow><boxGeometry args={[0.76, 0.7, 0.48]} /><meshStandardMaterial color={WOOD.dark} /></mesh>
      <mesh position={[0, 2.78, 0.245]}><circleGeometry args={[0.24, 32]} /><meshStandardMaterial color="#efe6cf" /></mesh>
      <mesh position={[0, 2.78, 0.247]}><ringGeometry args={[0.22, 0.24, 32]} /><meshStandardMaterial color={WOOD.brass} metalness={0.7} roughness={0.3} /></mesh>
      <mesh position={[0, 2.82, 0.25]} rotation={[0, 0, 0.3]}><planeGeometry args={[0.014, 0.12]} /><meshBasicMaterial color="#111" /></mesh>
      <mesh position={[0.03, 2.78, 0.25]} rotation={[0, 0, -1.2]}><planeGeometry args={[0.01, 0.17]} /><meshBasicMaterial color="#111" /></mesh>
      <mesh position={[0, 3.18, 0]}><boxGeometry args={[0.86, 0.14, 0.52]} /><meshStandardMaterial color={WOOD.trim} /></mesh>
    </group>
  );
}

export function Globe({ position }: { position: [number, number, number] }) {
  const ball = useRef<THREE.Mesh>(null);
  const [still] = useState(prefersReducedMotion);
  const [map] = useState(() => canvasTexture(256, 128, (c) => {
    c.fillStyle = "#c9b88a"; c.fillRect(0, 0, 256, 128);
    c.fillStyle = "#7d6a3e";
    for (const [x, y, rx, ry] of [[50, 45, 28, 22], [70, 85, 14, 24], [130, 40, 30, 18], [140, 80, 16, 22], [200, 50, 34, 20], [215, 95, 16, 10]]) { c.beginPath(); c.ellipse(x, y, rx, ry, 0.3, 0, Math.PI * 2); c.fill(); }
    c.strokeStyle = "rgba(60,40,20,0.35)"; for (let i = 0; i < 256; i += 32) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i, 128); c.stroke(); }
  }));
  useFrame((_, dt) => { if (ball.current && !still) ball.current.rotation.y += dt * 0.15; });
  return (
    <group position={position}>
      {[0, 2.1, 4.2].map((a) => <mesh key={a} position={[Math.cos(a) * 0.22, 0.3, Math.sin(a) * 0.22]} rotation={[Math.sin(a) * 0.25, 0, -Math.cos(a) * 0.25]}><cylinderGeometry args={[0.03, 0.03, 0.62, 8]} /><meshStandardMaterial color={WOOD.dark} /></mesh>)}
      <mesh position={[0, 0.62, 0]}><torusGeometry args={[0.3, 0.025, 8, 32]} /><meshStandardMaterial color={WOOD.mid} /></mesh>
      <mesh ref={ball} position={[0, 0.92, 0]} rotation={[0.4, 0, 0]} castShadow><sphereGeometry args={[0.32, 32, 24]} /><meshStandardMaterial map={map} roughness={0.6} /></mesh>
      <mesh position={[0, 0.92, 0]} rotation={[0, 0, 0.4]}><torusGeometry args={[0.36, 0.012, 6, 40]} /><meshStandardMaterial color={WOOD.brass} metalness={0.8} roughness={0.25} /></mesh>
    </group>
  );
}

// A partners desk: green leather top, drawers, a lamp, papers and a fountain pen.
function Desk({ position, rotationY = 0, ledger = [], isPrivate = false }: { position: [number, number, number]; rotationY?: number; ledger?: { label: string; value: number }[]; isPrivate?: boolean }) {
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <mesh position={[0, 0.78, 0]} castShadow receiveShadow><boxGeometry args={[2.2, 0.08, 1.1]} /><meshStandardMaterial color={WOOD.mid} roughness={0.45} /></mesh>
      <mesh position={[0, 0.825, 0]}><boxGeometry args={[1.8, 0.012, 0.8]} /><meshStandardMaterial color="#1f4a32" roughness={0.6} /></mesh>
      {[-0.82, 0.82].map((x) => (
        <group key={x} position={[x, 0.38, 0]}>
          <mesh castShadow><boxGeometry args={[0.5, 0.74, 1.0]} /><meshStandardMaterial color={WOOD.dark} /></mesh>
          {[0.2, -0.05, -0.28].map((y) => (
            <group key={y} position={[0, y, 0.505]}>
              <mesh><planeGeometry args={[0.42, 0.2]} /><meshStandardMaterial color={WOOD.mid} /></mesh>
              <mesh position={[0, 0, 0.01]}><sphereGeometry args={[0.018, 8, 8]} /><meshStandardMaterial color={WOOD.brass} metalness={0.8} roughness={0.3} /></mesh>
            </group>
          ))}
        </group>
      ))}
      {[[-0.3, 0.1, 0.2], [0.05, -0.1, -0.15], [0.35, 0.05, 0.35]].map(([x, z, r], i) => (
        <mesh key={i} position={[x, 0.833 + i * 0.002, z]} rotation={[-Math.PI / 2, 0, r]}><planeGeometry args={[0.3, 0.4]} /><meshStandardMaterial color="#f1ead8" roughness={0.9} /></mesh>
      ))}
      <mesh position={[0.15, 0.85, 0.1]} rotation={[0, 0.5, Math.PI / 2]}><cylinderGeometry args={[0.012, 0.012, 0.18, 8]} /><meshStandardMaterial color="#111" metalness={0.4} roughness={0.3} /></mesh>
      <mesh position={[-0.7, 0.87, -0.3]}><cylinderGeometry args={[0.06, 0.07, 0.1, 16]} /><meshStandardMaterial color={WOOD.brass} metalness={0.7} roughness={0.3} /></mesh>
      <BankersLamp position={[0.75, 0.82, -0.32]} />
      <CoffeeCup position={[-0.45, 0.82, 0.25]} />
      <OpenLedger position={[0.05, 0.83, 0.02]} debts={ledger} isPrivate={isPrivate} />
      {/* desk chair */}
      <group position={[0, 0, -0.95]}>
        <mesh position={[0, 0.5, 0]} castShadow><boxGeometry args={[0.65, 0.12, 0.6]} /><meshStandardMaterial color="#4a1410" roughness={0.55} /></mesh>
        <mesh position={[0, 0.98, -0.27]} castShadow><boxGeometry args={[0.65, 0.9, 0.12]} /><meshStandardMaterial color="#4a1410" roughness={0.55} /></mesh>
        <mesh position={[0, 0.25, 0]}><cylinderGeometry args={[0.04, 0.04, 0.45, 8]} /><meshStandardMaterial color="#222" metalness={0.6} /></mesh>
        <mesh position={[0, 0.03, 0]}><cylinderGeometry args={[0.3, 0.3, 0.04, 16]} /><meshStandardMaterial color="#222" metalness={0.6} /></mesh>
      </group>
    </group>
  );
}

export function Plant({ position }: { position: [number, number, number] }) {
  return (
    <group position={position}>
      <mesh position={[0, 0.3, 0]} castShadow><cylinderGeometry args={[0.28, 0.22, 0.6, 20]} /><meshStandardMaterial color="#6b3e26" roughness={0.8} /></mesh>
      {Array.from({ length: 9 }, (_, i) => {
        const a = (i / 9) * Math.PI * 2;
        return (
          <mesh key={i} position={[Math.cos(a) * 0.18, 1.0 + (i % 3) * 0.18, Math.sin(a) * 0.18]} rotation={[Math.sin(a) * 0.5, a, Math.cos(a) * 0.5]} castShadow>
            <coneGeometry args={[0.14, 0.9, 6]} /><meshStandardMaterial color={i % 2 ? "#2f5a2a" : "#3d6e33"} roughness={0.7} />
          </mesh>
        );
      })}
    </group>
  );
}

function Sideboard({ position, rotationY = 0 }: { position: [number, number, number]; rotationY?: number }) {
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <mesh position={[0, 0.45, 0]} castShadow><boxGeometry args={[2.0, 0.9, 0.55]} /><meshStandardMaterial color={WOOD.dark} /></mesh>
      <mesh position={[0, 0.92, 0]}><boxGeometry args={[2.1, 0.05, 0.6]} /><meshStandardMaterial color={WOOD.light} roughness={0.4} /></mesh>
      {[-0.5, 0.5].map((x) => <mesh key={x} position={[x, 0.45, 0.28]}><planeGeometry args={[0.85, 0.7]} /><meshStandardMaterial color={WOOD.mid} /></mesh>)}
      <mesh position={[-0.4, 1.15, 0]} castShadow><sphereGeometry args={[0.18, 20, 16]} /><meshStandardMaterial color="#c47a2c" transparent opacity={0.75} roughness={0.1} emissive="#7a3b10" emissiveIntensity={0.3} /></mesh>
      <mesh position={[-0.4, 1.38, 0]}><cylinderGeometry args={[0.03, 0.05, 0.12, 10]} /><meshStandardMaterial color="#e8eef0" transparent opacity={0.5} /></mesh>
      {[0.1, 0.35].map((x) => <mesh key={x} position={[x, 1.03, 0.05]}><cylinderGeometry args={[0.07, 0.06, 0.16, 14]} /><meshStandardMaterial color="#e8eef0" transparent opacity={0.35} roughness={0.05} /></mesh>)}
      <mesh position={[0.75, 1.0, 0]}><boxGeometry args={[0.3, 0.12, 0.22]} /><meshStandardMaterial color="#3a2416" /></mesh>
    </group>
  );
}

// ── Things that move on their own ────────────────────────────────────────────

// The office cat: walks laps around the edge of the room (clear of the money and the
// furniture), and every so often stops by the fire to curl up for a nap.
function OfficeCat({ loop, napSpot }: { loop: [number, number][]; napSpot: [number, number] }) {
  const cat = useRef<THREE.Group>(null);
  const legs = useRef<(THREE.Mesh | null)[]>([]);
  const tail = useRef<THREE.Group>(null);
  const [still] = useState(prefersReducedMotion);
  const st = useRef({ x: loop[0][0], z: loop[0][1], target: 1, napping: 0, heading: 0, napNext: 2 });
  useFrame((s, dt) => {
    const g = cat.current;
    if (!g) return;
    const t = s.clock.elapsedTime;
    const c = st.current;
    if (still) { g.position.set(napSpot[0], 0, napSpot[1]); return; }
    if (tail.current) tail.current.rotation.z = 0.6 + Math.sin(t * (c.napping > 0 ? 0.8 : 2.4)) * 0.35;
    if (c.napping > 0) {
      c.napping -= dt;
      g.scale.y += (0.62 - g.scale.y) * 0.08; // curled up, lower
      legs.current.forEach((l) => { if (l) l.rotation.x = 0; });
      return;
    }
    g.scale.y += (1 - g.scale.y) * 0.08;
    const goal = c.target === -1 ? napSpot : loop[c.target];
    const dx = goal[0] - c.x, dz = goal[1] - c.z, d = Math.hypot(dx, dz);
    if (d < 0.05) {
      if (c.target === -1) { c.napping = 9 + (Math.sin(t) + 1) * 5; c.target = 0; }
      else {
        c.target = (c.target + 1) % loop.length;
        if (--c.napNext <= 0) { c.target = -1; c.napNext = 3; } // a nap every few corners
      }
      return;
    }
    const speed = 0.55 * dt;
    c.x += (dx / d) * Math.min(speed, d); c.z += (dz / d) * Math.min(speed, d);
    const want = Math.atan2(dx, dz);
    let diff = want - c.heading; while (diff > Math.PI) diff -= Math.PI * 2; while (diff < -Math.PI) diff += Math.PI * 2;
    c.heading += diff * 0.12;
    g.position.set(c.x, Math.abs(Math.sin(t * 9)) * 0.015, c.z);
    g.rotation.y = c.heading;
    legs.current.forEach((l, i) => { if (l) l.rotation.x = Math.sin(t * 9 + (i % 2 ? Math.PI : 0) + (i > 1 ? Math.PI : 0)) * 0.5; });
  });
  const fur = { color: "#2b2420", roughness: 0.9 };
  return (
    <group ref={cat} position={[loop[0][0], 0, loop[0][1]]}>
      <mesh position={[0, 0.2, 0]} scale={[0.16, 0.13, 0.3]} castShadow><sphereGeometry args={[1, 16, 12]} /><meshStandardMaterial {...fur} /></mesh>
      <group position={[0, 0.3, 0.27]}>
        <mesh castShadow><sphereGeometry args={[0.1, 16, 12]} /><meshStandardMaterial {...fur} /></mesh>
        {[-0.055, 0.055].map((x) => <mesh key={x} position={[x, 0.09, -0.01]}><coneGeometry args={[0.035, 0.07, 4]} /><meshStandardMaterial {...fur} /></mesh>)}
        {[-0.04, 0.04].map((x) => <mesh key={x} position={[x, 0.015, 0.088]}><sphereGeometry args={[0.014, 8, 8]} /><meshBasicMaterial color="#d9c24a" /></mesh>)}
      </group>
      {[[-0.08, 0.17], [0.08, 0.17], [-0.08, -0.17], [0.08, -0.17]].map(([x, z], i) => (
        <mesh key={i} ref={(el) => { legs.current[i] = el; }} position={[x, 0.08, z]}><cylinderGeometry args={[0.025, 0.022, 0.16, 6]} /><meshStandardMaterial {...fur} /></mesh>
      ))}
      <group ref={tail} position={[0, 0.24, -0.28]} rotation={[-0.9, 0, 0.6]}>
        <mesh position={[0, 0.14, 0]}><cylinderGeometry args={[0.02, 0.03, 0.3, 6]} /><meshStandardMaterial {...fur} /></mesh>
      </group>
    </group>
  );
}

// Dust motes drifting through the lamplight.
function DustMotes({ center, size }: { center: [number, number, number]; size: [number, number, number] }) {
  const points = useRef<THREE.Points>(null);
  const N = 140;
  const [still] = useState(prefersReducedMotion);
  const [base] = useState(() => {
    const a = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const r1 = Math.sin(i * 12.9898) * 43758.5453, r2 = Math.sin(i * 78.233) * 12345.678, r3 = Math.sin(i * 39.425) * 24634.633;
      a[i * 3] = center[0] + ((r1 - Math.floor(r1)) - 0.5) * size[0];
      a[i * 3 + 1] = 0.4 + (r2 - Math.floor(r2)) * size[1];
      a[i * 3 + 2] = center[2] + ((r3 - Math.floor(r3)) - 0.5) * size[2];
    }
    return a;
  });
  const [start] = useState(() => Float32Array.from(base));
  useFrame((s) => {
    if (!points.current || still) return;
    const attr = points.current.geometry.attributes.position as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const t = s.clock.elapsedTime * 0.15;
    for (let i = 0; i < N; i++) {
      arr[i * 3] = base[i * 3] + Math.sin(t + i) * 0.4;
      arr[i * 3 + 1] = base[i * 3 + 1] + Math.sin(t * 0.7 + i * 1.3) * 0.3;
      arr[i * 3 + 2] = base[i * 3 + 2] + Math.cos(t * 0.8 + i * 0.7) * 0.4;
    }
    attr.needsUpdate = true;
  });
  return (
    <points ref={points}>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[start, 3]} /></bufferGeometry>
      <pointsMaterial size={0.025} color="#ffe3b0" transparent opacity={0.55} depthWrite={false} blending={THREE.AdditiveBlending} sizeAttenuation />
    </points>
  );
}

// A moth that can't leave the banker's lamp alone.
function Moth({ around }: { around: [number, number, number] }) {
  const moth = useRef<THREE.Group>(null);
  const wings = useRef<THREE.Group>(null);
  const [still] = useState(prefersReducedMotion);
  useFrame((s) => {
    if (!moth.current || still) return;
    const t = s.clock.elapsedTime;
    moth.current.position.set(
      around[0] + Math.cos(t * 1.7) * 0.22 + Math.sin(t * 5.1) * 0.04,
      around[1] + 0.08 + Math.sin(t * 2.3) * 0.08,
      around[2] + Math.sin(t * 1.7) * 0.22 + Math.cos(t * 4.3) * 0.04,
    );
    moth.current.rotation.y = -t * 1.7;
    if (wings.current) wings.current.scale.x = 0.4 + Math.abs(Math.sin(t * 28)) * 0.6;
  });
  return (
    <group ref={moth} position={around}>
      <group ref={wings}>
        <mesh rotation={[-Math.PI / 2, 0, 0]}><circleGeometry args={[0.03, 3]} /><meshStandardMaterial color="#8a7a62" side={THREE.DoubleSide} /></mesh>
      </group>
    </group>
  );
}

// Four paneled walls (each steps aside when the camera is behind it) and the floor.
export default function OfficeRoom({ width, zBack, zFront, rugCenter, rugSize, hour = 21, weather = null, ledger = [], isPrivate = false, lowPower = false }: {
  width: number; zBack: number; zFront: number; rugCenter: [number, number]; rugSize: [number, number]; hour?: number;
  weather?: WindowWeather | null;
  ledger?: { label: string; value: number }[];  // every debt, written in the ledger open on the desk
  isPrivate?: boolean;
  lowPower?: boolean;   // phones: skip the dust and thin out the books and sparks
}) {
  const depth = zFront - zBack;
  const xLeft = -width / 2, xRight = width / 2, zMid = (zBack + zFront) / 2;
  const floorTex = useFloorTexture([width / 4, depth / 4]);
  const backPanels = usePanelTexture([width / 1.6, 1]);
  const sidePanels = usePanelTexture([depth / 1.6, 1]);
  const rugTex = useRugTexture();
  const wallH = 5.2;
  const wall = (len: number, map: THREE.Texture) => (
    <>
      <mesh position={[0, wallH / 2, 0]} receiveShadow><boxGeometry args={[len, wallH, 0.15]} /><meshStandardMaterial map={map} roughness={0.7} /></mesh>
      <mesh position={[0, wallH - 0.1, 0.12]}><boxGeometry args={[len, 0.2, 0.12]} /><meshStandardMaterial color={WOOD.trim} /></mesh>
      <mesh position={[0, 0.1, 0.1]}><boxGeometry args={[len, 0.2, 0.08]} /><meshStandardMaterial color={WOOD.trim} /></mesh>
    </>
  );
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, zMid]} receiveShadow>
        <planeGeometry args={[width, depth]} />
        <meshStandardMaterial map={floorTex} roughness={0.55} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[rugCenter[0], 0.006, rugCenter[1]]} receiveShadow>
        <planeGeometry args={rugSize} />
        <meshStandardMaterial map={rugTex} roughness={0.95} />
      </mesh>

      {/* back wall: bourbon shelf, grandfather clock, portrait, sconce */}
      <Cutaway point={[0, 0, zBack]} inward={[0, 0, 1]}>
        <group position={[0, 0, zBack]}>{wall(width, backPanels)}</group>
        <BourbonShelf position={[xRight - 2.4, 0, zBack + 0.1]} />
        <GrandfatherClock position={[xLeft + 3.2, 0, zBack + 0.35]} />
        <Painting position={[-0.4, 3.2, zBack + 0.12]} kind="portrait" size={[1.1, 1.4]} />
        <Sconce position={[-1.6, 3.2, zBack + 0.1]} />
        <Sconce position={[0.8, 3.2, zBack + 0.1]} />
      </Cutaway>

      {/* left wall: bookcase, fireplace with a painting above, sconce */}
      <Cutaway point={[xLeft, 0, 0]} inward={[1, 0, 0]}>
        <group position={[xLeft, 0, zMid]} rotation={[0, Math.PI / 2, 0]}>{wall(depth, sidePanels)}</group>
        <Bookcase position={[xLeft + 0.32, 0, zBack + 1.6]} rotationY={Math.PI / 2} perShelf={lowPower ? 7 : 13} />
        <Fireplace position={[xLeft + 0.25, 0, zBack + depth * 0.45]} />
        <Painting position={[xLeft + 0.1, 3.4, zBack + depth * 0.45]} rotationY={Math.PI / 2} kind="hunt" />
        <Sconce position={[xLeft + 0.1, 3.2, zBack + depth * 0.72]} rotationY={Math.PI / 2} />
      </Cutaway>

      {/* right wall: tall windows, a landscape between them */}
      <Cutaway point={[xRight, 0, 0]} inward={[-1, 0, 0]}>
        <group position={[xRight, 0, zMid]} rotation={[0, -Math.PI / 2, 0]}>{wall(depth, sidePanels)}</group>
        <TallWindow position={[xRight - 0.1, 0, zBack + depth * 0.3]} rotationY={-Math.PI / 2} hour={hour} weather={weather} />
        <TallWindow position={[xRight - 0.1, 0, zBack + depth * 0.72]} rotationY={-Math.PI / 2} hour={hour} weather={weather} />
        <Painting position={[xRight - 0.1, 3.2, zBack + depth * 0.51]} rotationY={-Math.PI / 2} />
      </Cutaway>

      {/* front wall: sideboard and a painting */}
      <Cutaway point={[0, 0, zFront]} inward={[0, 0, -1]}>
        <group position={[0, 0, zFront]} rotation={[0, Math.PI, 0]}>{wall(width, backPanels)}</group>
        <Sideboard position={[0, 0, zFront - 0.4]} rotationY={Math.PI} />
        <Painting position={[0, 2.9, zFront - 0.1]} rotationY={Math.PI} kind="landscape" size={[2.2, 1.3]} />
      </Cutaway>

      {/* furniture, clear of the money in the middle */}
      <Desk position={[xRight - 1.9, 0, zMid + 0.5]} rotationY={-Math.PI / 2} ledger={ledger} isPrivate={isPrivate} />
      <Globe position={[xRight - 1.5, 0, zBack + 2.2]} />
      <Plant position={[xRight - 0.7, 0, zFront - 0.7]} />
      <Plant position={[xLeft + 0.7, 0, zBack + 3.2]} />
      <Armchair position={[xLeft + 1.6, 0, zFront - 1.6]} rotation={Math.PI * 0.75} />
      <SideTableWithCigars position={[xLeft + 2.8, 0, zFront - 1.2]} />
      <BankersLamp position={[xLeft + 2.55, 0.65, zFront - 1.45]} />

      {/* life in the room */}
      <OfficeCat
        loop={[[xLeft + 2.0, zBack + 1.0], [xRight - 3.0, zBack + 1.0], [xRight - 3.0, zFront - 2.4], [xLeft + 2.0, zFront - 2.4]]}
        napSpot={[xLeft + 1.5, zBack + depth * 0.45]} />
      {!lowPower && <DustMotes center={[0, 0, zMid]} size={[width - 2, 3.4, depth - 2]} />}
      <Moth around={[xLeft + 2.55, 1.05, zFront - 1.45]} />
    </group>
  );
}

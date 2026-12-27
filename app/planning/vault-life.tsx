"use client";

import { useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

// Characters and moments in the vault: a dog that trots to whatever you center on, a butler
// who brings a bourbon when net worth hits a new high, and a shower of bills when it crosses
// a round number. Scene materials use constants (WebGL can't read CSS variables). Everything
// holds still for people who've asked their device for less motion.

const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function turnToward(current: number, want: number, k: number): number {
  let d = want - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return current + d * k;
}

// A golden retriever: lies by the armchair, trots over to the pile you center on and sits.
export function OfficeDog({ rest, goTo }: { rest: [number, number]; goTo: [number, number] | null }) {
  const dog = useRef<THREE.Group>(null);
  const legs = useRef<(THREE.Mesh | null)[]>([]);
  const tail = useRef<THREE.Group>(null);
  const [still] = useState(prefersReducedMotion);
  const st = useRef({ x: rest[0], z: rest[1], heading: 0 });
  useFrame((s, dt) => {
    const g = dog.current;
    if (!g) return;
    const t = s.clock.elapsedTime, c = st.current;
    // stop a little short of the pile, on the camera-ish side
    const goal: [number, number] = goTo ? [goTo[0] + 1.1, goTo[1] + 1.3] : rest;
    if (still) { g.position.set(goal[0], 0, goal[1]); return; }
    const dx = goal[0] - c.x, dz = goal[1] - c.z, d = Math.hypot(dx, dz);
    const moving = d > 0.06;
    if (moving) {
      const step = Math.min(d, 1.4 * dt);
      c.x += (dx / d) * step; c.z += (dz / d) * step;
      c.heading = turnToward(c.heading, Math.atan2(dx, dz), 0.15);
    }
    g.position.set(c.x, moving ? Math.abs(Math.sin(t * 11)) * 0.03 : 0, c.z);
    g.rotation.y = c.heading;
    legs.current.forEach((l, i) => { if (l) l.rotation.x = moving ? Math.sin(t * 11 + (i % 2 ? Math.PI : 0) + (i > 1 ? Math.PI : 0)) * 0.6 : 0; });
    if (tail.current) tail.current.rotation.z = Math.sin(t * (goTo ? 14 : 3)) * (goTo ? 0.6 : 0.25); // wags when it's with you
  });
  const fur = { color: "#c08a4a", roughness: 0.85 };
  return (
    <group ref={dog} position={[rest[0], 0, rest[1]]}>
      <mesh position={[0, 0.36, 0]} scale={[0.2, 0.18, 0.42]} castShadow><sphereGeometry args={[1, 16, 12]} /><meshStandardMaterial {...fur} /></mesh>
      <group position={[0, 0.52, 0.42]}>
        <mesh castShadow><sphereGeometry args={[0.14, 16, 12]} /><meshStandardMaterial {...fur} /></mesh>
        <mesh position={[0, -0.03, 0.13]} scale={[0.7, 0.6, 1]}><sphereGeometry args={[0.09, 12, 10]} /><meshStandardMaterial {...fur} /></mesh>
        <mesh position={[0, -0.01, 0.22]}><sphereGeometry args={[0.025, 8, 8]} /><meshStandardMaterial color="#1a1110" /></mesh>
        {[-0.1, 0.1].map((x) => <mesh key={x} position={[x, -0.02, 0]} rotation={[0, 0, x > 0 ? -0.3 : 0.3]} scale={[0.4, 1, 0.8]}><sphereGeometry args={[0.1, 10, 8]} /><meshStandardMaterial color="#a8763c" /></mesh>)}
        {[-0.05, 0.05].map((x) => <mesh key={x} position={[x, 0.04, 0.12]}><sphereGeometry args={[0.018, 8, 8]} /><meshBasicMaterial color="#1a1110" /></mesh>)}
      </group>
      {[[-0.1, 0.25], [0.1, 0.25], [-0.1, -0.25], [0.1, -0.25]].map(([x, z], i) => (
        <mesh key={i} ref={(el) => { legs.current[i] = el; }} position={[x, 0.15, z]}><cylinderGeometry args={[0.04, 0.035, 0.3, 8]} /><meshStandardMaterial {...fur} /></mesh>
      ))}
      <group ref={tail} position={[0, 0.42, -0.4]} rotation={[-0.7, 0, 0]}>
        <mesh position={[0, 0.14, 0]}><cylinderGeometry args={[0.025, 0.04, 0.3, 8]} /><meshStandardMaterial {...fur} /></mesh>
      </group>
    </group>
  );
}

// The butler: steps out with a bourbon on a silver tray when net worth is at a new high,
// stands by the money a moment, then goes back.
export function Butler({ from, to, active }: { from: [number, number]; to: [number, number]; active: boolean }) {
  const man = useRef<THREE.Group>(null);
  const [still] = useState(prefersReducedMotion);
  const st = useRef({ phase: active ? 0 : 3, t: 0, x: from[0], z: from[1] }); // 0 walk in, 1 wait, 2 walk out, 3 gone
  useFrame((s, dt) => {
    const g = man.current, c = st.current;
    if (!g) return;
    if (c.phase === 3 || still) { g.visible = false; return; }
    g.visible = true;
    const goal = c.phase === 2 ? from : to;
    const dx = goal[0] - c.x, dz = goal[1] - c.z, d = Math.hypot(dx, dz);
    if (c.phase === 1) {
      c.t += dt;
      if (c.t > 6) c.phase = 2;
    } else if (d < 0.05) {
      c.phase = c.phase === 0 ? 1 : 3;
    } else {
      const step = Math.min(d, 0.9 * dt);
      c.x += (dx / d) * step; c.z += (dz / d) * step;
      g.rotation.y = Math.atan2(dx, dz);
    }
    const walking = c.phase === 0 || c.phase === 2;
    g.position.set(c.x, walking ? Math.abs(Math.sin(s.clock.elapsedTime * 7)) * 0.02 : 0, c.z);
  });
  const black = { color: "#141414", roughness: 0.6 };
  return (
    <group ref={man} position={[from[0], 0, from[1]]} visible={false}>
      {[-0.1, 0.1].map((x) => <mesh key={x} position={[x, 0.45, 0]}><cylinderGeometry args={[0.07, 0.06, 0.9, 10]} /><meshStandardMaterial {...black} /></mesh>)}
      <mesh position={[0, 1.2, 0]} castShadow><cylinderGeometry args={[0.24, 0.2, 0.75, 14]} /><meshStandardMaterial {...black} /></mesh>
      <mesh position={[0, 1.3, 0.2]}><planeGeometry args={[0.16, 0.45]} /><meshStandardMaterial color="#f2efe8" /></mesh>
      <mesh position={[0, 1.5, 0.215]}><boxGeometry args={[0.12, 0.05, 0.02]} /><meshStandardMaterial color="#111" /></mesh>
      <mesh position={[0, 1.72, 0]} castShadow><sphereGeometry args={[0.15, 16, 12]} /><meshStandardMaterial color="#d6a77f" roughness={0.7} /></mesh>
      <mesh position={[0, 1.82, -0.02]} scale={[1, 0.5, 1]}><sphereGeometry args={[0.15, 16, 12]} /><meshStandardMaterial color="#6b6b6b" /></mesh>
      {/* arm out with the tray */}
      <mesh position={[0.28, 1.25, 0.15]} rotation={[-1.2, 0, 0]}><cylinderGeometry args={[0.05, 0.05, 0.45, 8]} /><meshStandardMaterial {...black} /></mesh>
      <mesh position={[0.28, 1.36, 0.38]}><cylinderGeometry args={[0.2, 0.2, 0.02, 24]} /><meshStandardMaterial color="#d9dde0" metalness={0.9} roughness={0.15} /></mesh>
      <mesh position={[0.28, 1.43, 0.38]}><cylinderGeometry args={[0.06, 0.055, 0.12, 14]} /><meshStandardMaterial color="#eef3f4" transparent opacity={0.35} /></mesh>
      <mesh position={[0.28, 1.4, 0.38]}><cylinderGeometry args={[0.055, 0.05, 0.06, 14]} /><meshStandardMaterial color="#b5651d" transparent opacity={0.85} emissive="#7a3b10" emissiveIntensity={0.4} /></mesh>
    </group>
  );
}

// A shower of bills from above (net worth crossed a round number), drifting down and settling.
export function BillShower({ center, active, billTexture }: { center: [number, number, number]; active: boolean; billTexture: THREE.Texture | null }) {
  const N = 70;
  const group = useRef<THREE.Group>(null);
  const [still] = useState(prefersReducedMotion);
  // where each bill starts (drawn once) and its falling state (updated every frame)
  const [initial] = useState(() => Array.from({ length: N }, (_, i) => {
    const r = (k: number) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
    return { x: center[0] + (r(1) - 0.5) * 9, z: center[2] + (r(2) - 0.5) * 7, y: 5 + r(3) * 4, spin: r(4) * 6, speed: 0.7 + r(5) * 0.5, settled: false };
  }));
  const bills = useRef(initial.map((b) => ({ ...b })));
  const age = useRef(0);
  useFrame((_, dt) => {
    const g = group.current;
    if (!g || !active || still) return;
    age.current += dt;
    g.children.forEach((m, i) => {
      const b = bills.current[i];
      if (!b.settled) {
        b.y -= b.speed * dt;
        b.spin += dt * 3;
        if (b.y <= 0.02) { b.y = 0.02; b.settled = true; }
      }
      m.position.set(b.x + (b.settled ? 0 : Math.sin(b.spin) * 0.25), b.y, b.z + (b.settled ? 0 : Math.cos(b.spin * 0.7) * 0.2));
      m.rotation.set(b.settled ? -Math.PI / 2 : Math.sin(b.spin) * 1.2, b.spin, b.settled ? 0 : Math.cos(b.spin) * 0.8);
      const mat = (m as THREE.Mesh).material as THREE.MeshStandardMaterial;
      mat.opacity = age.current > 14 ? Math.max(0, 1 - (age.current - 14) / 3) : 1;
    });
    if (age.current > 17) g.visible = false;
  });
  if (!active || still) return null;
  return (
    <group ref={group}>
      {initial.map((b, i) => (
        <mesh key={i} position={[b.x, b.y, b.z]}>
          <planeGeometry args={[0.34, 0.15]} />
          <meshStandardMaterial map={billTexture ?? undefined} color={billTexture ? "#ffffff" : "#cfe3c4"} side={THREE.DoubleSide} transparent />
        </mesh>
      ))}
    </group>
  );
}

// One bill fluttering off the top of a stack that's up today, every so often.
export function FlutterBill({ top, billTexture, every = 9 }: { top: [number, number, number]; billTexture: THREE.Texture | null; every?: number }) {
  const bill = useRef<THREE.Mesh>(null);
  const [still] = useState(prefersReducedMotion);
  // stagger stacks so they don't all flutter at once (deterministic, from where the stack is)
  const clock = useRef(Math.abs(top[0] * 7.3 + top[2] * 3.1) % every);
  useFrame((_, dt) => {
    const m = bill.current;
    if (!m || still) return;
    clock.current += dt;
    const t = clock.current % every;
    const mat = m.material as THREE.MeshStandardMaterial;
    if (t > 4.5) { mat.opacity = 0; return; }
    const fall = Math.min(1, t / 2.6);
    m.position.set(top[0] + Math.sin(t * 2.2) * 0.25 + fall * 0.5, top[1] - fall * (top[1] - 0.02) + Math.sin(t * 5) * 0.03 * (1 - fall), top[2] + Math.cos(t * 1.8) * 0.18 + fall * 0.35);
    m.rotation.set(fall >= 1 ? -Math.PI / 2 : Math.sin(t * 4) * 1.1, t * 2, fall >= 1 ? 0 : Math.cos(t * 3) * 0.7);
    mat.opacity = t > 3.5 ? Math.max(0, 1 - (t - 3.5)) : 1;
  });
  if (still) return null;
  return (
    <mesh ref={bill} position={top}>
      <planeGeometry args={[0.34, 0.15]} />
      <meshStandardMaterial map={billTexture ?? undefined} color={billTexture ? "#ffffff" : "#cfe3c4"} side={THREE.DoubleSide} transparent opacity={0} />
    </mesh>
  );
}

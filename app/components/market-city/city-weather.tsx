"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { Weather } from "@/lib/regime/city-mapping";

// The sky over the Market City = the overall regime level: clear (risk-on), light clouds
// (constructive), overcast (cautious), rain (defensive), storm (risk-off). Motion is skipped when
// `still` (reduced motion); the picture is the same, just not moving.

// 3D scene materials (constants)
const STAR = "#e8f3ec", MOON = "#f4f1e0", CLOUD = "#3a4a43", CLOUD_DARK = "#26322d", RAIN = "#9fc2d6";

function seeded(seed: number) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}

function Stars({ count }: { count: number }) {
  const positions = useMemo(() => {
    const rnd = seeded(11), arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = rnd() * Math.PI * 2, r = 18 + rnd() * 14, y = 14 + rnd() * 10;
      arr.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3);
    }
    return arr;
  }, [count]);
  return (
    <points raycast={() => {}}>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[positions, 3]} /></bufferGeometry>
      <pointsMaterial color={STAR} size={0.12} sizeAttenuation transparent opacity={0.85} />
    </points>
  );
}

function Clouds({ count, dark, still }: { count: number; dark: boolean; still: boolean }) {
  const group = useRef<THREE.Group>(null);
  const puffs = useMemo(() => {
    const rnd = seeded(29);
    return Array.from({ length: count }, () => {
      const a = rnd() * Math.PI * 2, r = 4 + rnd() * 12;
      return { x: Math.cos(a) * r, z: Math.sin(a) * r, y: 11 + rnd() * 2.5, s: 1.2 + rnd() * 1.6 };
    });
  }, [count]);
  useFrame((_, dt) => { if (!still && group.current) group.current.rotation.y += dt * 0.012; });
  return (
    <group ref={group}>
      {puffs.map((p, i) => (
        <group key={i} position={[p.x, p.y, p.z]} scale={p.s}>
          {[[0, 0, 0, 1], [0.9, -0.15, 0.2, 0.75], [-0.85, -0.1, -0.15, 0.7], [0.2, 0.35, -0.3, 0.6]].map(([x, y, z, r], k) => (
            <mesh key={k} position={[x, y, z]} raycast={() => {}}>
              <sphereGeometry args={[r, 10, 8]} />
              <meshStandardMaterial color={dark ? CLOUD_DARK : CLOUD} roughness={1} transparent opacity={dark ? 0.92 : 0.75} />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}

// Falling streaks: one instanced mesh, positions advanced each frame through the mesh ref.
function Rain({ count, still }: { count: number; still: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const drops = useMemo(() => {
    const rnd = seeded(47);
    return Array.from({ length: count }, () => ({ x: (rnd() - 0.5) * 34, z: (rnd() - 0.5) * 34, y: rnd() * 12, v: 9 + rnd() * 5 }));
  }, [count]);
  const ys = useRef<Float32Array | null>(null);
  useLayoutEffect(() => {
    ys.current = new Float32Array(drops.map((d) => d.y));
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    drops.forEach((d, i) => { m.makeTranslation(d.x, d.y, d.z); mesh.setMatrixAt(i, m); });
    mesh.instanceMatrix.needsUpdate = true;
  }, [drops]);
  useFrame((_, dt) => {
    const mesh = ref.current, y = ys.current;
    if (still || !mesh || !y) return;
    const m = new THREE.Matrix4();
    for (let i = 0; i < drops.length; i++) {
      y[i] -= drops[i].v * Math.min(dt, 0.05);
      if (y[i] < 0) y[i] += 12;
      m.makeTranslation(drops[i].x, y[i], drops[i].z);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} raycast={() => {}}>
      <boxGeometry args={[0.015, 0.45, 0.015]} />
      <meshBasicMaterial color={RAIN} transparent opacity={0.55} />
    </instancedMesh>
  );
}

// A storm's lightning: at each strike, two quick flashes; the next strike 4–10 s later.
// (Not when motion is reduced.)
function Lightning({ still }: { still: boolean }) {
  const light = useRef<THREE.PointLight>(null);
  const strike = useRef({ next: 2, at: -10 });
  useFrame((state) => {
    const l = light.current;
    if (!l || still) return;
    const t = state.clock.elapsedTime, st = strike.current;
    if (t >= st.next) { st.at = t; st.next = t + 4 + Math.random() * 6; }
    const age = t - st.at;
    l.intensity = age < 0.08 || (age > 0.15 && age < 0.24) ? 60 : 0;
  });
  return <pointLight ref={light} position={[4, 16, -6]} intensity={0} distance={60} color="#dfe9ff" />;
}

export default function CityWeather({ weather, still, lowPower }: { weather: Weather; still: boolean; lowPower: boolean }) {
  if (weather === "clear") {
    return (
      <group>
        <Stars count={lowPower ? 140 : 260} />
        <mesh position={[-14, 17, -16]} raycast={() => {}}><sphereGeometry args={[1.1, 18, 14]} /><meshBasicMaterial color={MOON} toneMapped={false} /></mesh>
      </group>
    );
  }
  const clouds = weather === "light-cloud" ? 5 : weather === "overcast" ? 11 : 13;
  return (
    <group>
      {weather === "light-cloud" && <Stars count={lowPower ? 70 : 120} />}
      <Clouds count={lowPower ? Math.ceil(clouds * 0.6) : clouds} dark={weather !== "light-cloud"} still={still} />
      {(weather === "rain" || weather === "storm") && <Rain count={lowPower ? 220 : 520} still={still} />}
      {weather === "storm" && <Lightning still={still} />}
    </group>
  );
}

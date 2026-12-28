"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { Weather } from "@/lib/regime/city-mapping";
import { rng } from "@/lib/regime/city-layout";

// Weather = the overall regime level of the day on screen (clear … storm). It's data, so it says
// so in the legend; it only ever dims the city a little, so everything stays readable.
//   clear: nothing · light-cloud: a few soft high clouds · overcast: a cloud deck + more haze
//   rain: streaks + wetter streets · storm: heavier rain + lightning
// Scene materials: colors are constants.

export const WEATHER_DIM: Record<Weather, number> = { clear: 1, "light-cloud": 0.97, overcast: 0.88, rain: 0.82, storm: 0.76 };
export const WEATHER_FOG: Record<Weather, number> = { clear: 1, "light-cloud": 1, overcast: 0.85, rain: 0.75, storm: 0.68 };

let cloudTex: THREE.Texture | null = null;
function cloudTexture(): THREE.Texture {
  if (cloudTex) return cloudTex;
  const c = document.createElement("canvas");
  c.width = 256; c.height = 128;
  const g = c.getContext("2d")!;
  const r = rng(7);
  for (let i = 0; i < 26; i++) {
    const x = 40 + r() * 176, y = 50 + r() * 40, rad = 18 + r() * 30;
    const grad = g.createRadialGradient(x, y, 0, x, y, rad);
    grad.addColorStop(0, "rgba(255,255,255,0.55)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  cloudTex = new THREE.CanvasTexture(c);
  return cloudTex;
}

function Clouds({ count, color, opacity, still }: { count: number; color: string; opacity: number; still: boolean }) {
  const group = useRef<THREE.Group>(null);
  const clouds = useMemo(() => {
    const r = rng(31);
    // a ring well behind and above the city: always inside the frame's sky, never huge or clipped
    return Array.from({ length: count }, (_, i) => {
      const a = -Math.PI / 2 + (i / count - 0.5) * 2.4 + (r() - 0.5) * 0.2;
      const rad = 70 + r() * 40;
      return { x: Math.cos(a) * rad, z: Math.sin(a) * rad, y: 16 + r() * 14, s: 22 + r() * 18 };
    });
  }, [count]);
  useFrame((_, dt) => { if (!still && group.current) group.current.rotation.y += dt * 0.004; });
  return (
    <group ref={group}>
      {clouds.map((c, i) => (
        <sprite key={i} position={[c.x, c.y, c.z]} scale={[c.s, c.s * 0.42, 1]} raycast={() => {}}>
          <spriteMaterial map={cloudTexture()} color={color} transparent opacity={opacity} depthWrite={false} fog={false} />
        </sprite>
      ))}
    </group>
  );
}

// A flat deck of cloud over the far city (overcast and darker).
function Deck({ color, opacity }: { color: string; opacity: number }) {
  return (
    <mesh position={[0, 34, -40]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => {}}>
      <circleGeometry args={[140, 48]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} fog={false} side={THREE.DoubleSide} />
    </mesh>
  );
}

// Rain: falling streaks in a box around the main district (not around the whole world).
function Rain({ count, still, heavy }: { count: number; still: boolean; heavy: boolean }) {
  const ref = useRef<THREE.LineSegments>(null);
  const box = { x: 30, y: 22, z: 26 };
  // drop state lives in a ref (mutated every frame); the parent remounts Rain if `count` changes
  const drops = useRef(Array.from({ length: count }, (_, i) => {
    const r = rng(77 + i);
    return { x: (r() - 0.5) * box.x * 2, y: r() * box.y, z: -14 + (r() - 0.5) * box.z * 2, v: 14 + r() * 8 };
  }));
  const [positions] = useState(() => new Float32Array(count * 6));
  const len = heavy ? 0.9 : 0.6;
  const write = () => {
    const attr = ref.current?.geometry.attributes.position as THREE.BufferAttribute | undefined;
    if (!attr) return;
    const arr = attr.array as Float32Array;
    drops.current.forEach((d, i) => {
      arr[i * 6] = d.x; arr[i * 6 + 1] = d.y; arr[i * 6 + 2] = d.z;
      arr[i * 6 + 3] = d.x + 0.06; arr[i * 6 + 4] = d.y + len; arr[i * 6 + 5] = d.z;
    });
    attr.needsUpdate = true;
  };
  useLayoutEffect(write);
  useFrame((_, dt) => {
    if (still) return;
    const step = Math.min(dt, 0.05);
    drops.current.forEach((d) => { d.y -= d.v * step; if (d.y < 0) d.y += box.y; });
    write();
  });
  return (
    <lineSegments ref={ref} raycast={() => {}} frustumCulled={false}>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[positions, 3]} /></bufferGeometry>
      <lineBasicMaterial color="#cfe3ef" transparent opacity={heavy ? 0.5 : 0.36} depthWrite={false} />
    </lineSegments>
  );
}

// Lightning: a double flash every few seconds, lighting the sky and the city from above.
function Lightning({ still }: { still: boolean }) {
  const light = useRef<THREE.DirectionalLight>(null);
  const next = useRef(3);
  const flashAt = useRef(-10);
  useFrame((s) => {
    if (!light.current) return;
    const t = s.clock.elapsedTime;
    if (!still && t > next.current) { flashAt.current = t; next.current = t + 4 + ((t * 9301) % 6); }
    const k = t - flashAt.current;
    const on = k >= 0 && (k < 0.08 || (k > 0.16 && k < 0.26));
    light.current.intensity = on ? 2.6 : 0;
  });
  return <directionalLight ref={light} position={[-10, 40, -30]} color="#dfe9ff" intensity={0} />;
}

export default function CityWeather({ weather, still, low }: { weather: Weather; still: boolean; low: boolean }) {
  if (weather === "clear") return null;
  const n = low ? 0.5 : 1;
  return (
    <group>
      {weather === "light-cloud" && <Clouds count={7} color="#e8eef2" opacity={0.75} still={still} />}
      {weather === "overcast" && (<><Deck color="#5b6f78" opacity={0.55} /><Clouds count={12} color="#b8c4ca" opacity={0.8} still={still} /></>)}
      {(weather === "rain" || weather === "storm") && (
        <>
          <Deck color={weather === "storm" ? "#3d4a52" : "#4f6069"} opacity={0.7} />
          <Clouds count={14} color={weather === "storm" ? "#8b979d" : "#a3afb5"} opacity={0.85} still={still} />
          <Rain key={`${weather}-${n}`} count={Math.round((weather === "storm" ? 2200 : 1400) * n)} still={still} heavy={weather === "storm"} />
        </>
      )}
      {weather === "storm" && <Lightning still={still} />}
    </group>
  );
}

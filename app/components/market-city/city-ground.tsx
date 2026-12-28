"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { CITY_COLORS, Halos, glowTexture, makeFacadeMaterial } from "./city-kit";
import {
  CITY_EXTENT, PLAZA, RIVER, STREET_HALF, X_STREETS, Z_STREETS, cityBlocks, fillerBuildings, rng, streetFurniture,
  type CityLayout,
} from "@/lib/regime/city-layout";

// The city around the landmarks: wet asphalt, raised blocks with curbs, lane markings and
// crossings, the plaza, the river with its promenade and bridge, trees, streetlights with warm
// pools on the wet road, and the background city (one instanced mesh). All decorative.

function useInstances<T>(ref: React.RefObject<THREE.InstancedMesh | null>, items: T[], place: (it: T, m: THREE.Matrix4, i: number) => void, color?: (it: T, c: THREE.Color) => void) {
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4(), c = new THREE.Color();
    items.forEach((it, i) => {
      place(it, m, i);
      mesh.setMatrixAt(i, m);
      if (color) { color(it, c); mesh.setColorAt(i, c); }
    });
    mesh.count = items.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [ref, items, place, color]);
}

const Q0 = new THREE.Quaternion();
const box = (m: THREE.Matrix4, x: number, y: number, z: number, sx: number, sy: number, sz: number) =>
  m.compose(new THREE.Vector3(x, y, z), Q0, new THREE.Vector3(sx, sy, sz));

function Blocks() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const blocks = useMemo(() => cityBlocks(), []);
  const place = useMemo(() => (b: (typeof blocks)[number], m: THREE.Matrix4) => box(m, (b.x0 + b.x1) / 2, 0.03, (b.z0 + b.z1) / 2, b.x1 - b.x0, 0.06, b.z1 - b.z0), []);
  useInstances(ref, blocks, place);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, blocks.length]} receiveShadow raycast={() => {}}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color={CITY_COLORS.sidewalk} roughness={0.7} metalness={0.05} />
    </instancedMesh>
  );
}

// Lane dashes down every street, and zebra crossings at intersections near the district.
function Markings() {
  const dashRef = useRef<THREE.InstancedMesh>(null);
  const zebraRef = useRef<THREE.InstancedMesh>(null);
  const { dashes, zebras } = useMemo(() => {
    const dashes: [number, number, boolean][] = [];
    const zebras: [number, number, boolean][] = [];
    for (const z of Z_STREETS) for (let x = -CITY_EXTENT; x < CITY_EXTENT; x += 1.1) {
      if (x > RIVER.x0 - 1 && x < RIVER.x1 + 1 && Math.abs(z - 5.2) > 0.1) continue;
      if (X_STREETS.some((sx) => Math.abs(sx - x) < STREET_HALF + 0.4)) continue;
      dashes.push([x, z, true]);
    }
    for (const x of X_STREETS) for (let z = -CITY_EXTENT; z < CITY_EXTENT; z += 1.1) {
      if (Z_STREETS.some((sz) => Math.abs(sz - z) < STREET_HALF + 0.4)) continue;
      dashes.push([x, z, false]);
    }
    for (const x of X_STREETS) for (const z of Z_STREETS) {
      if (Math.abs(x) > 26 || z < -30) continue;
      for (let k = -2; k <= 2; k++) {
        // crossing the x-street just beside the intersection, and the z-street
        zebras.push([x + k * 0.3, z + STREET_HALF + 0.35, false], [x + k * 0.3, z - STREET_HALF - 0.35, false]);
        zebras.push([x + STREET_HALF + 0.35, z + k * 0.3, true], [x - STREET_HALF - 0.35, z + k * 0.3, true]);
      }
    }
    return { dashes, zebras };
  }, []);
  const placeDash = useMemo(() => ([x, z, alongX]: [number, number, boolean], m: THREE.Matrix4) => box(m, x, 0.012, z, alongX ? 0.45 : 0.05, 0.01, alongX ? 0.05 : 0.45), []);
  const placeZebra = useMemo(() => ([x, z, alongX]: [number, number, boolean], m: THREE.Matrix4) => box(m, x, 0.013, z, alongX ? 0.5 : 0.14, 0.01, alongX ? 0.14 : 0.5), []);
  useInstances(dashRef, dashes, placeDash);
  useInstances(zebraRef, zebras, placeZebra);
  return (
    <group>
      <instancedMesh ref={dashRef} args={[undefined, undefined, dashes.length]} raycast={() => {}}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color={CITY_COLORS.lane} roughness={0.6} />
      </instancedMesh>
      <instancedMesh ref={zebraRef} args={[undefined, undefined, zebras.length]} raycast={() => {}}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color={CITY_COLORS.crossing} roughness={0.6} />
      </instancedMesh>
    </group>
  );
}

function Filler({ layout, density }: { layout: CityLayout; density: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const items = useMemo(() => fillerBuildings(layout, density), [layout, density]);
  const mat = useMemo(() => makeFacadeMaterial({ wall: "#ffffff", glass: "#34505c", lit: 0.24, bay: 0.34, floor: 0.3, seed: 5, frame: [0.26, 0.34] }), []);
  useLayoutEffect(() => () => mat.dispose(), [mat]);
  const place = useMemo(() => (b: (typeof items)[number], m: THREE.Matrix4) => box(m, b.x, b.h / 2 + 0.06, b.z, b.w, b.h, b.d), []);
  const WALLS = useMemo(() => ["#7f8a8f", "#737f88", "#8d867c", "#687680", "#7d786f", "#938f86", "#64716f"].map((c) => new THREE.Color(c)), []);
  const color = useMemo(() => (b: (typeof items)[number], c: THREE.Color) => { c.copy(WALLS[Math.floor(b.tone * WALLS.length) % WALLS.length]); }, [WALLS]);
  useInstances(ref, items, place, color);
  return (
    <instancedMesh ref={ref} args={[undefined, mat, items.length]} castShadow receiveShadow raycast={() => {}}>
      <boxGeometry args={[1, 1, 1]} />
    </instancedMesh>
  );
}

// Far skyline: taller blocks well beyond the street grid, fading into the haze so no camera angle
// finds the edge of the world. Nothing is placed between the camera and the city.
function FarSkyline() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const items = useMemo(() => {
    const r = rng(123);
    const out: { x: number; z: number; w: number; d: number; h: number; tone: number }[] = [];
    for (let i = 0; i < 420; i++) {
      const a = r() * Math.PI * 2, rad = CITY_EXTENT + 3 + r() * 70;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      if (z > 18) continue;
      out.push({ x, z, w: 2 + r() * 4, d: 2 + r() * 4, h: 3 + r() * 9 + (r() < 0.15 ? 8 + r() * 10 : 0), tone: r() });
    }
    return out;
  }, []);
  const mat = useMemo(() => makeFacadeMaterial({ wall: "#ffffff", glass: "#2c4c5a", lit: 0.3, bay: 0.5, floor: 0.42, seed: 9 }), []);
  useLayoutEffect(() => () => mat.dispose(), [mat]);
  const place = useMemo(() => (b: (typeof items)[number], m: THREE.Matrix4) => box(m, b.x, b.h / 2, b.z, b.w, b.h, b.d), []);
  const WALLS = useMemo(() => ["#7d8688", "#8a857b", "#6f7b80"].map((c) => new THREE.Color(c)), []);
  const color = useMemo(() => (b: (typeof items)[number], c: THREE.Color) => { c.copy(WALLS[Math.floor(b.tone * WALLS.length) % WALLS.length]); }, [WALLS]);
  useInstances(ref, items, place, color);
  return (
    <instancedMesh ref={ref} args={[undefined, mat, items.length]} raycast={() => {}}>
      <boxGeometry args={[1, 1, 1]} />
    </instancedMesh>
  );
}

// Pocket lawns and planted strips on the block tops, so blocks aren't bare slabs.
function Lawns() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const items = useMemo(() => {
    const r = rng(55);
    return cityBlocks().filter((b) => Math.abs(b.x0 + b.x1) < 70 && b.z1 > -36).flatMap((b) => {
      const w = b.x1 - b.x0, d = b.z1 - b.z0;
      const out: { x: number; z: number; w: number; d: number }[] = [];
      const n = 1 + Math.floor(r() * 3);
      for (let i = 0; i < n; i++) {
        const lw = Math.min(w - 0.9, 0.9 + r() * 2.2), ld = Math.min(d - 0.9, 0.7 + r() * 1.8);
        if (lw < 0.5 || ld < 0.5) continue;
        out.push({ x: b.x0 + 0.45 + lw / 2 + r() * (w - 0.9 - lw), z: b.z0 + 0.45 + ld / 2 + r() * (d - 0.9 - ld), w: lw, d: ld });
      }
      return out;
    });
  }, []);
  const place = useMemo(() => (l: (typeof items)[number], m: THREE.Matrix4) => box(m, l.x, 0.064, l.z, l.w, 0.01, l.d), []);
  useInstances(ref, items, place);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, items.length]} receiveShadow raycast={() => {}}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color="#56715a" roughness={0.95} />
    </instancedMesh>
  );
}

// Roof boxes for the background city (one per building), so its roofline isn't flat.
function FillerRoofs({ layout, density }: { layout: CityLayout; density: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const items = useMemo(() => fillerBuildings(layout, density).filter((b) => b.w > 0.9 && b.d > 0.9), [layout, density]);
  const place = useMemo(() => (b: (typeof items)[number], m: THREE.Matrix4) => box(m, b.x + (b.tone - 0.5) * b.w * 0.4, b.h + 0.06 + 0.09, b.z + (0.5 - b.tone) * b.d * 0.3, b.w * 0.32, 0.18, b.d * 0.28), []);
  useInstances(ref, items, place);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, items.length]} castShadow raycast={() => {}}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color={CITY_COLORS.steel} roughness={0.7} metalness={0.2} />
    </instancedMesh>
  );
}

function Trees({ layout }: { layout: CityLayout }) {
  const trunks = useRef<THREE.InstancedMesh>(null);
  const crowns = useRef<THREE.InstancedMesh>(null);
  const items = useMemo(() => streetFurniture(layout).trees.map(([x, z], i) => ({ x, z, s: 0.8 + ((i * 37) % 10) / 22 })), [layout]);
  const placeT = useMemo(() => (t: (typeof items)[number], m: THREE.Matrix4) => box(m, t.x, 0.06 + 0.2 * t.s, t.z, t.s, t.s, t.s), []);
  const placeC = useMemo(() => (t: (typeof items)[number], m: THREE.Matrix4) => box(m, t.x, 0.06 + 0.55 * t.s, t.z, t.s, t.s * 1.12, t.s), []);
  const shade = useMemo(() => {
    const a = new THREE.Color(CITY_COLORS.tree), b = new THREE.Color(CITY_COLORS.treeDark);
    return (t: (typeof items)[number], c: THREE.Color) => { c.copy(a).lerp(b, (t.s - 0.8) * 2); };
  }, []);
  useInstances(trunks, items, placeT);
  useInstances(crowns, items, placeC, shade);
  return (
    <group>
      <instancedMesh ref={trunks} args={[undefined, undefined, items.length]} castShadow raycast={() => {}}>
        <cylinderGeometry args={[0.03, 0.045, 0.4, 5]} />
        <meshStandardMaterial color={CITY_COLORS.trunk} roughness={0.9} />
      </instancedMesh>
      <instancedMesh ref={crowns} args={[undefined, undefined, items.length]} castShadow raycast={() => {}}>
        <icosahedronGeometry args={[0.26, 1]} />
        <meshStandardMaterial roughness={0.85} />
      </instancedMesh>
    </group>
  );
}

// Streetlights: pole + arm + warm head, a halo, and a soft warm pool on the wet road.
function Streetlights({ layout }: { layout: CityLayout }) {
  const poles = useRef<THREE.InstancedMesh>(null);
  const pools = useRef<THREE.InstancedMesh>(null);
  const lamps = useMemo(() => streetFurniture(layout).lamps, [layout]);
  const placeP = useMemo(() => ([x, z]: [number, number], m: THREE.Matrix4) => box(m, x, 0.06 + 0.32, z, 1, 1, 1), []);
  const placePool = useMemo(() => ([x, z]: [number, number], m: THREE.Matrix4) =>
    m.compose(new THREE.Vector3(x, 0.016, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)), new THREE.Vector3(1.5, 1.5, 1)), []);
  useInstances(poles, lamps, placeP);
  useInstances(pools, lamps, placePool);
  const heads = useMemo(() => lamps.map(([x, z]) => [x, 0.72, z] as [number, number, number]), [lamps]);
  return (
    <group>
      <instancedMesh ref={poles} args={[undefined, undefined, lamps.length]} raycast={() => {}}>
        <cylinderGeometry args={[0.014, 0.018, 0.64, 5]} />
        <meshStandardMaterial color="#3d4649" roughness={0.6} metalness={0.5} />
      </instancedMesh>
      <instancedMesh ref={pools} args={[undefined, undefined, lamps.length]} raycast={() => {}} renderOrder={2}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={glowTexture()} color="#ffb565" transparent opacity={0.14} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </instancedMesh>
      <Halos points={heads} color={CITY_COLORS.lampHead} size={0.55} />
    </group>
  );
}

function River() {
  const len = CITY_EXTENT * 2;
  const cx = (RIVER.x0 + RIVER.x1) / 2, w = RIVER.x1 - RIVER.x0;
  return (
    <group>
      {/* water between embankment walls */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, 0.006, 0]} receiveShadow raycast={() => {}}>
        <planeGeometry args={[w, len]} />
        <meshStandardMaterial color={CITY_COLORS.water} roughness={0.06} metalness={0.75} envMapIntensity={1.4} />
      </mesh>
      {[RIVER.x0, RIVER.x1].map((x) => (
        <mesh key={x} position={[x, 0.07, 0]} raycast={() => {}}>
          <boxGeometry args={[0.1, 0.14, len]} />
          <meshStandardMaterial color={CITY_COLORS.concreteDark} roughness={0.8} />
        </mesh>
      ))}
      {/* promenades */}
      {[RIVER.x0 - RIVER.promenade / 2, RIVER.x1 + RIVER.promenade / 2].map((x) => (
        <mesh key={x} position={[x, 0.025, 0]} receiveShadow raycast={() => {}}>
          <boxGeometry args={[RIVER.promenade, 0.05, len]} />
          <meshStandardMaterial color={CITY_COLORS.plaza} roughness={0.75} />
        </mesh>
      ))}
      {/* the bridge carrying the front avenue */}
      <group position={[cx, 0, 5.2]}>
        <mesh position={[0, 0.1, 0]} castShadow receiveShadow>
          <boxGeometry args={[w + 0.6, 0.12, STREET_HALF * 2 + 0.3]} />
          <meshStandardMaterial color={CITY_COLORS.asphalt} roughness={0.4} metalness={0.2} />
        </mesh>
        <mesh position={[0, -0.04, 0]}>
          <boxGeometry args={[w + 0.6, 0.18, STREET_HALF * 2 + 0.5]} />
          <meshStandardMaterial color={CITY_COLORS.concreteDark} roughness={0.8} />
        </mesh>
        {[-1, 1].map((s) => (
          <group key={s}>
            <mesh position={[0, 0.24, s * (STREET_HALF + 0.12)]}><boxGeometry args={[w + 0.6, 0.16, 0.05]} /><meshStandardMaterial color={CITY_COLORS.steelLight} roughness={0.5} metalness={0.4} /></mesh>
            {/* arch */}
            {Array.from({ length: 9 }, (_, i) => {
              const t = i / 8, x = (t - 0.5) * w, y = 0.32 + Math.sin(t * Math.PI) * 0.7;
              return <mesh key={i} position={[x, y, s * (STREET_HALF + 0.12)]}><boxGeometry args={[w / 8 + 0.02, 0.05, 0.05]} /><meshStandardMaterial color={CITY_COLORS.steelLight} metalness={0.5} roughness={0.4} /></mesh>;
            })}
          </group>
        ))}
      </group>
    </group>
  );
}

function Plaza() {
  return (
    <group position={[PLAZA.x, 0, PLAZA.z]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.07, 0]} receiveShadow raycast={() => {}}>
        <circleGeometry args={[PLAZA.r, 48]} />
        <meshStandardMaterial color={CITY_COLORS.plaza} roughness={0.55} metalness={0.1} />
      </mesh>
      {/* paving rings */}
      {[1.6, 2.4].map((r) => (
        <mesh key={r} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.072, 0]} raycast={() => {}}>
          <ringGeometry args={[r, r + 0.05, 64]} />
          <meshStandardMaterial color={CITY_COLORS.concreteDark} roughness={0.7} />
        </mesh>
      ))}
    </group>
  );
}

// Cars along the streets near the district: a body, a cabin, and head/tail lights as halos.
// Decorative only (they don't encode anything; the legend says so).
function Traffic({ layout }: { layout: CityLayout }) {
  const bodies = useRef<THREE.InstancedMesh>(null);
  const cabins = useRef<THREE.InstancedMesh>(null);
  const cars = useMemo(() => {
    const r = rng(300);
    const lots = Object.values(layout.lots);
    const out: { x: number; z: number; alongX: boolean; dir: number; color: number }[] = [];
    const ok = (x: number, z: number) => !(x > RIVER.x0 - 0.3 && x < RIVER.x1 + 0.3 && Math.abs(z - 5.2) > 1) && !lots.some((l) => Math.abs(l.x - x) < 0.2 && Math.abs(l.z - z) < 0.2);
    for (const z of Z_STREETS) for (let x = -34; x < 34; x += 0.9 + r() * 2.4) {
      if (X_STREETS.some((sx) => Math.abs(sx - x) < STREET_HALF + 0.5) || !ok(x, z) || r() < 0.25) continue;
      const dir = r() < 0.5 ? 1 : -1;
      out.push({ x, z: z + dir * 0.34, alongX: true, dir, color: r() });
    }
    for (const x of X_STREETS) for (let z = -34; z < 14; z += 0.9 + r() * 2.4) {
      if (Z_STREETS.some((sz) => Math.abs(sz - z) < STREET_HALF + 0.5) || r() < 0.3) continue;
      const dir = r() < 0.5 ? 1 : -1;
      out.push({ x: x - dir * 0.34, z, alongX: false, dir, color: r() });
    }
    return out;
  }, [layout]);
  const PAINT = useMemo(() => ["#c9cdd0", "#2f3b44", "#8b2f2f", "#d9d4c6", "#36506b", "#5d6166", "#a8812f"].map((c) => new THREE.Color(c)), []);
  const placeBody = useMemo(() => (c: (typeof cars)[number], m: THREE.Matrix4) => box(m, c.x, 0.09, c.z, c.alongX ? 0.42 : 0.2, 0.09, c.alongX ? 0.2 : 0.42), []);
  const placeCab = useMemo(() => (c: (typeof cars)[number], m: THREE.Matrix4) => box(m, c.x - (c.alongX ? c.dir * 0.03 : 0), 0.165, c.z - (c.alongX ? 0 : c.dir * 0.03), c.alongX ? 0.22 : 0.17, 0.07, c.alongX ? 0.17 : 0.22), []);
  const paint = useMemo(() => (c: (typeof cars)[number], col: THREE.Color) => { col.copy(PAINT[Math.floor(c.color * PAINT.length) % PAINT.length]); }, [PAINT]);
  useInstances(bodies, cars, placeBody, paint);
  useInstances(cabins, cars, placeCab);
  const heads = useMemo(() => cars.map((c) => [c.x + (c.alongX ? c.dir * 0.22 : 0), 0.1, c.z + (c.alongX ? 0 : c.dir * 0.22)] as [number, number, number]), [cars]);
  const tails = useMemo(() => cars.map((c) => [c.x - (c.alongX ? c.dir * 0.22 : 0), 0.1, c.z - (c.alongX ? 0 : c.dir * 0.22)] as [number, number, number]), [cars]);
  return (
    <group>
      <instancedMesh ref={bodies} args={[undefined, undefined, cars.length]} castShadow raycast={() => {}}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.35} metalness={0.5} />
      </instancedMesh>
      <instancedMesh ref={cabins} args={[undefined, undefined, cars.length]} raycast={() => {}}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#1e2a31" roughness={0.15} metalness={0.6} />
      </instancedMesh>
      <Halos points={heads} color="#fff4dc" size={0.22} />
      <Halos points={tails} color="#ff4d3d" size={0.16} />
    </group>
  );
}

export function CityGround({ layout, density = 1, wet = false }: { layout: CityLayout; density?: number; wet?: boolean }) {
  return (
    <group>
      {/* asphalt everywhere: the streets are the gaps between raised blocks */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow raycast={() => {}}>
        <planeGeometry args={[CITY_EXTENT * 2 + 160, CITY_EXTENT * 2 + 160]} />
        <meshStandardMaterial color={CITY_COLORS.asphalt} roughness={wet ? 0.24 : 0.5} metalness={wet ? 0.22 : 0.12} envMapIntensity={wet ? 1.1 : 0.6} />
      </mesh>
      <Blocks />
      <Lawns />
      <Markings />
      <Plaza />
      <River />
      <Filler layout={layout} density={density} />
      <FillerRoofs layout={layout} density={density} />
      <FarSkyline />
      <Trees layout={layout} />
      <Streetlights layout={layout} />
      <Traffic layout={layout} />
    </group>
  );
}

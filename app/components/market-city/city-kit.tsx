"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { rng } from "@/lib/regime/city-layout";

// Market City building kit: one facade material that draws inset windows, floor lines and warm
// lit rooms procedurally (no textures, no per-window meshes), plus the small parts every
// landmark shares: podium with lit storefronts, score-colored edge lights, rooftop equipment and
// a soft contact shadow. Scene materials, not UI: WebGL can't read CSS variables, so colors here
// are constants.

export const CITY_COLORS = {
  concrete: "#9aa3a5", concreteDark: "#7c8689", stone: "#ada698", steel: "#6f7c82", steelLight: "#9aa6ab",
  glass: "#2d5566", lit: "#ffc77a", litCool: "#cfe6ff", roof: "#7d8684", asphalt: "#2a343a", curb: "#8e9693",
  sidewalk: "#7f8a88", lane: "#d8cfb0", crossing: "#d9d8cf", water: "#1f4d5a", tree: "#3f6a4c", treeDark: "#2f5440",
  trunk: "#5a4a3a", lampHead: "#ffd9a0", plaza: "#9a9f99",
} as const;

// ── the facade shader ────────────────────────────────────────────────────────
// Windows are laid out in each shaft's own frame (uCenter/uSize) so every face starts and ends on
// a whole bay; instanced background blocks pass uSize = 0 and get a plain world-space grid.

export type FacadeOptions = {
  wall: string;          // wall / mullion color
  glass: string;         // unlit glass (score tint mixed in by the caller)
  lit?: number;          // share of lit rooms, 0–1 (decorative, constant per building)
  bay?: number;          // bay width
  floor?: number;        // storey height
  seed?: number;
  radial?: boolean;      // cylinders: wrap the grid around
  glassOnly?: boolean;   // curtain wall: thin mullions, big panes
  litColor?: string;     // room light color (default warm)
  frame?: [number, number]; // wall margin around each window (x, y share of the cell)
};

type FacadeUniforms = {
  uCenter: { value: THREE.Vector3 }; uSize: { value: THREE.Vector3 }; uGlass: { value: THREE.Color };
  uLitColor: { value: THREE.Color }; uLit: { value: number }; uBay: { value: number }; uFloor: { value: number };
  uSeed: { value: number }; uRadial: { value: number }; uFrame: { value: THREE.Vector2 };
};

export function makeFacadeMaterial(o: FacadeOptions): THREE.MeshStandardMaterial & { userData: { uniforms: FacadeUniforms } } {
  const m = new THREE.MeshStandardMaterial({ color: o.wall, roughness: 0.78, metalness: 0.05 });
  const uniforms: FacadeUniforms = {
    uCenter: { value: new THREE.Vector3() },
    uSize: { value: new THREE.Vector3() },
    uGlass: { value: new THREE.Color(o.glass) },
    uLitColor: { value: new THREE.Color(o.litColor ?? CITY_COLORS.lit) },
    uLit: { value: o.lit ?? 0.5 },
    uBay: { value: o.bay ?? 0.42 },
    uFloor: { value: o.floor ?? 0.34 },
    uSeed: { value: o.seed ?? 1 },
    uRadial: { value: o.radial ? 1 : 0 },
    uFrame: { value: o.frame ? new THREE.Vector2(o.frame[0], o.frame[1]) : o.glassOnly ? new THREE.Vector2(0.05, 0.1) : new THREE.Vector2(0.17, 0.26) },
  };
  m.userData.uniforms = uniforms;
  m.customProgramCacheKey = () => "bt-facade-v1";
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vBWPos;\nvarying vec3 vBWNormal;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vec4 bwp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          bwp = instanceMatrix * bwp;
        #endif
        bwp = modelMatrix * bwp;
        vBWPos = bwp.xyz;
        vBWNormal = normalize(mat3(modelMatrix) * objectNormal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vBWPos;
        varying vec3 vBWNormal;
        uniform vec3 uCenter; uniform vec3 uSize; uniform vec3 uGlass; uniform vec3 uLitColor;
        uniform float uLit; uniform float uBay; uniform float uFloor; uniform float uSeed; uniform float uRadial;
        uniform vec2 uFrame;
        float btHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float gWin; float gLit; float gHash; float gRoof; float gFy;`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        {
          vec3 n = normalize(vBWNormal);
          gRoof = step(0.6, abs(n.y));
          vec3 lp = vBWPos - uCenter;
          float framed = step(0.001, uSize.x);
          float side = step(abs(n.z), abs(n.x));
          float u = mix(lp.x + uSize.x * 0.5, lp.z + uSize.z * 0.5, side);
          float faceW = mix(max(uSize.x, 0.001), max(uSize.z, 0.001), side);
          if (uRadial > 0.5) { u = (atan(lp.z, lp.x) + 3.14159) * uSize.x * 0.5; faceW = 6.28318 * uSize.x * 0.5; }
          float bays = mix(1.0, max(1.0, floor(faceW / uBay + 0.5)), framed);
          float bw = mix(uBay, faceW / bays, framed);
          float y = vBWPos.y - (uCenter.y - uSize.y * 0.5) * framed;
          float fy = y / uFloor;
          vec2 cell = vec2(floor(u / bw), floor(fy));
          vec2 f = vec2(fract(u / bw), fract(fy));
          gFy = f.y;
          float win = step(uFrame.x, f.x) * step(f.x, 1.0 - uFrame.x) * step(uFrame.y, f.y) * step(f.y, 0.9);
          // keep the very top storey and the ground storey solid (crown / storefront line)
          float topY = mix(1e5, uSize.y - uFloor * 0.6, framed);
          win *= (1.0 - gRoof) * step(uFloor * 0.7, y) * step(y, topY);
          float faceId = side * 17.0 + step(0.0, n.x + n.z) * 31.0;
          gHash = btHash(cell + vec2(uSeed * 13.0 + faceId, uSeed * 7.0 + floor(vBWPos.x * 0.37) + floor(vBWPos.z * 0.29)));
          gLit = step(1.0 - uLit, gHash) * win;
          gWin = win;
          vec3 wall = diffuseColor.rgb;
          // floor lines: a lighter slab edge and a shadow line under it
          wall *= 1.0 + 0.18 * step(f.y, 0.07) * (1.0 - gRoof) - 0.12 * step(0.07, f.y) * step(f.y, 0.12) * (1.0 - gRoof);
          // inset: the window's top edge is in shadow, the sill catches light
          float inset = smoothstep(0.9, 0.78, f.y);
          vec3 glassCol = uGlass * (0.75 + 0.45 * clamp(f.y, 0.0, 1.0)) * mix(0.55, 1.0, inset);
          vec3 litCol = uLitColor * (0.75 + 0.35 * btHash(cell.yx + 3.1));
          vec3 col = mix(wall, mix(glassCol, litCol * 0.55, gLit), win);
          col = mix(col, wall * 0.82, gRoof);
          diffuseColor.rgb = col;
        }`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.18, gWin * (1.0 - gLit));`)
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.55, gWin * (1.0 - gLit));`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        totalEmissiveRadiance += uLitColor * gLit * (0.55 + 0.6 * gHash);
        totalEmissiveRadiance += uGlass * gWin * (1.0 - gLit) * 0.22;`);
  };
  return m as THREE.MeshStandardMaterial & { userData: { uniforms: FacadeUniforms } };
}

// A box shaft with the facade material framed to its own size.
export function Shaft({ w, d, h, y = 0, x = 0, z = 0, wall = CITY_COLORS.concrete, glass, lit = 0.5, seed = 1, bay, floor, glassOnly, litColor, frame, castShadow = true }: {
  w: number; d: number; h: number; y?: number; x?: number; z?: number; wall?: string; glass: string; lit?: number; seed?: number;
  bay?: number; floor?: number; glassOnly?: boolean; litColor?: string; frame?: [number, number]; castShadow?: boolean;
}) {
  const f0 = frame?.[0], f1 = frame?.[1];
  const mat = useMemo(() => makeFacadeMaterial({ wall, glass, lit, seed, bay, floor, glassOnly, litColor, frame: f0 != null && f1 != null ? [f0, f1] : undefined }), [wall, glass, lit, seed, bay, floor, glassOnly, litColor, f0, f1]);
  const ref = useRef<THREE.Mesh>(null);
  useLayoutEffect(() => {
    // the shaft's frame in world space (groups above only translate)
    const mesh = ref.current;
    if (!mesh) return;
    mesh.updateWorldMatrix(true, false);
    const c = new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld);
    mat.userData.uniforms.uCenter.value.copy(c);
    mat.userData.uniforms.uSize.value.set(w, h, d);
  });
  useLayoutEffect(() => () => mat.dispose(), [mat]);
  return (
    <mesh ref={ref} position={[x, y + h / 2, z]} material={mat} castShadow={castShadow} receiveShadow>
      <boxGeometry args={[w, h, d]} />
    </mesh>
  );
}

export function RadialShaft({ r, h, y = 0, wall = CITY_COLORS.concrete, glass, lit = 0.5, seed = 1, segments = 28, topR, bay, floor, frame }: {
  r: number; h: number; y?: number; wall?: string; glass: string; lit?: number; seed?: number; segments?: number; topR?: number;
  bay?: number; floor?: number; frame?: [number, number];
}) {
  const f0 = frame?.[0], f1 = frame?.[1];
  const mat = useMemo(() => makeFacadeMaterial({ wall, glass, lit, seed, radial: true, glassOnly: true, bay, floor, frame: f0 != null && f1 != null ? [f0, f1] : undefined }), [wall, glass, lit, seed, bay, floor, f0, f1]);
  const ref = useRef<THREE.Mesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    mesh.updateWorldMatrix(true, false);
    mat.userData.uniforms.uCenter.value.setFromMatrixPosition(mesh.matrixWorld);
    mat.userData.uniforms.uSize.value.set(r * 2, h, r * 2);
  });
  useLayoutEffect(() => () => mat.dispose(), [mat]);
  return (
    <mesh ref={ref} position={[0, y + h / 2, 0]} material={mat} castShadow receiveShadow>
      <cylinderGeometry args={[topR ?? r, r, h, segments, 1]} />
    </mesh>
  );
}

// ── landmark look: curtain-wall glass + architectural lighting ───────────────
// The interactive buildings get a sleeker skin than the background city: thin dark mullions, a
// dark spandrel band between floors, deep reflective glass that mirrors the sky, fewer and softer
// lit rooms. The score color comes from light (facade uplighting, edge lines, a ground glow, the
// crown), not from tinting the glass brown.
export const LANDMARK_SKIN = { wall: "#2b3a43", frame: [0.03, 0.22] as [number, number], bay: 0.46, floor: 0.36, lit: 0.3 };
export function landmarkGlass(score: string): string {
  return "#" + new THREE.Color("#1a3848").lerp(new THREE.Color(score), 0.14).getHexString();
}

let washTex: THREE.Texture | null = null;
function washTexture(): THREE.Texture {
  if (washTex) return washTex;
  const c = document.createElement("canvas");
  c.width = 4; c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 128, 0, 0);   // bright at the base, fading up
  grad.addColorStop(0, "rgba(255,255,255,0.9)");
  grad.addColorStop(0.12, "rgba(255,255,255,0.42)");
  grad.addColorStop(0.45, "rgba(255,255,255,0.1)");
  grad.addColorStop(0.8, "rgba(255,255,255,0.02)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad; g.fillRect(0, 0, 4, 128);
  washTex = new THREE.CanvasTexture(c);
  return washTex;
}
const washMats = new Map<string, THREE.Material>();
function washMat(color: string, opacity: number) {
  const k = `${color}|${opacity}`;
  if (!washMats.has(k)) washMats.set(k, new THREE.MeshBasicMaterial({ map: washTexture(), color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide }));
  return washMats.get(k)!;
}

// Light washing up each face from the base (score color), like a lit landmark at night.
export function Uplight({ w, d, y0, h, color, opacity = 0.34, round = false }: { w: number; d: number; y0: number; h: number; color: string; opacity?: number; round?: boolean }) {
  const mat = washMat(color, opacity);
  if (round) {
    return (
      <mesh position={[0, y0 + h / 2, 0]} material={mat} raycast={() => {}} renderOrder={3}>
        <cylinderGeometry args={[w / 2 + 0.03, w / 2 + 0.03, h, 36, 1, true]} />
      </mesh>
    );
  }
  const faces: [number, number, number, number][] = [[0, d / 2 + 0.012, w, 0], [0, -d / 2 - 0.012, w, Math.PI], [w / 2 + 0.012, 0, d, Math.PI / 2], [-w / 2 - 0.012, 0, d, -Math.PI / 2]];
  return (
    <group>
      {faces.map(([x, z, len, ry], i) => (
        <mesh key={i} position={[x, y0 + h / 2, z]} rotation={[0, ry, 0]} material={mat} raycast={() => {}} renderOrder={3}>
          <planeGeometry args={[len, h]} />
        </mesh>
      ))}
    </group>
  );
}

// Vertical LED fins in the score color up each face (merged: one draw call), plus a soft halo at
// the crown. Fins sit at the quarter lines so the corners keep their edge light.
const finMats = new Map<string, THREE.Material>();
export function LightFins({ w, d, y0, h, color, perFace = 2, crown = true }: { w: number; d: number; y0: number; h: number; color: string; perFace?: number; crown?: boolean }) {
  if (!finMats.has(color)) finMats.set(color, new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.6, toneMapped: false }));
  const boxes = useMemo<BoxSpec[]>(() => {
    const out: BoxSpec[] = [];
    const t = 0.028, off = 0.016;
    for (let i = 0; i < perFace; i++) {
      const fx = -w / 2 + ((i + 1) * w) / (perFace + 1), fz = -d / 2 + ((i + 1) * d) / (perFace + 1);
      out.push({ p: [fx, y0 + h / 2, d / 2 + off], s: [t, h, t] }, { p: [fx, y0 + h / 2, -d / 2 - off], s: [t, h, t] });
      out.push({ p: [w / 2 + off, y0 + h / 2, fz], s: [t, h, t] }, { p: [-w / 2 - off, y0 + h / 2, fz], s: [t, h, t] });
    }
    return out;
  }, [w, d, y0, h, perFace]);
  return (
    <group>
      <MergedBoxes boxes={boxes} material={finMats.get(color)!} castShadow={false} />
      {crown && <Halos points={[[0, y0 + h + 0.15, 0]]} color={color} size={Math.max(w, d) * 1.8} />}
    </group>
  );
}

// A pool of score-colored light on the ground around a landmark.
export function GroundGlow({ r, color, opacity = 0.5 }: { r: number; color: string; opacity?: number }) {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} raycast={() => {}} renderOrder={2}>
      <circleGeometry args={[r, 40]} />
      <meshBasicMaterial map={glowTexture()} color={color} transparent opacity={opacity} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
    </mesh>
  );
}

// Score tint for glass: the base glass pulled toward the score color, so color reads on every
// face, not just the roof.
export function tintGlass(score: string, amount = 0.42): string {
  return "#" + new THREE.Color(CITY_COLORS.glass).lerp(new THREE.Color(score), amount).getHexString();
}

// Stone podium with lit storefronts and a thin canopy: the "base" of every landmark. Merged into
// one mesh per material (4 draw calls instead of 10).
const podiumMats = new Map<string, THREE.Material>();
function podiumMat(kind: string, color: string, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  const k = `${kind}|${color}`;
  if (!podiumMats.has(k)) podiumMats.set(k, new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...extra }));
  return podiumMats.get(k)!;
}
export function Podium({ w, d, h = 0.55, color = CITY_COLORS.stone, glow = CITY_COLORS.lit }: { w: number; d: number; h?: number; color?: string; glow?: string }) {
  const parts = useMemo(() => {
    const faces = [[0, d / 2, w, 0], [0, -d / 2, w, Math.PI], [w / 2, 0, d, Math.PI / 2], [-w / 2, 0, d, -Math.PI / 2]] as const;
    const at = (x: number, z: number, ry: number, ox: number, oy: number, oz: number): [number, number, number] =>
      [x + Math.cos(ry) * ox + Math.sin(ry) * oz, oy, z - Math.sin(ry) * ox + Math.cos(ry) * oz];
    return {
      stone: [{ p: [0, h / 2, 0], s: [w, h, d] }] as BoxSpec[],
      glass: faces.map(([x, z, len, ry]) => ({ p: at(x, z, ry, 0, h * 0.42, 0.006), s: [len * 0.86, h * 0.5, 0.004], r: [0, ry, 0] })) as BoxSpec[],
      canopy: faces.map(([x, z, len, ry]) => ({ p: at(x, z, ry, 0, h * 0.74, 0.09), s: [len * 0.9, 0.035, 0.18], r: [0, ry, 0] })) as BoxSpec[],
      cornice: [{ p: [0, h + 0.025, 0], s: [w + 0.08, 0.05, d + 0.08] }] as BoxSpec[],
    };
  }, [w, d, h]);
  return (
    <group>
      <MergedBoxes boxes={parts.stone} material={podiumMat("stone", color, { roughness: 0.85 })} />
      <MergedBoxes boxes={parts.glass} material={podiumMat("glass", glow, { emissive: new THREE.Color(glow), emissiveIntensity: 0.9, roughness: 0.4 })} castShadow={false} />
      <MergedBoxes boxes={parts.canopy} material={podiumMat("canopy", CITY_COLORS.steel, { roughness: 0.5, metalness: 0.4 })} />
      <MergedBoxes boxes={parts.cornice} material={podiumMat("cornice", CITY_COLORS.concreteDark)} />
    </group>
  );
}

// Score-colored light lines on a shaft's four vertical corners and around its top.
export function EdgeLights({ w, d, y0, y1, color, intensity = 2.2, ring = true }: { w: number; d: number; y0: number; y1: number; color: string; intensity?: number; ring?: boolean }) {
  const h = y1 - y0, t = 0.045;
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, toneMapped: false }), [color, intensity]);
  useLayoutEffect(() => () => mat.dispose(), [mat]);
  const boxes = useMemo<BoxSpec[]>(() => [
    ...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([sx, sz]) => ({ p: [sx * (w / 2 + t / 3), y0 + h / 2, sz * (d / 2 + t / 3)] as [number, number, number], s: [t, h, t] as [number, number, number] })),
    ...(ring ? [
      { p: [0, y1, d / 2 + t / 3] as [number, number, number], s: [w + t, t, t] as [number, number, number] },
      { p: [0, y1, -d / 2 - t / 3] as [number, number, number], s: [w + t, t, t] as [number, number, number] },
      { p: [w / 2 + t / 3, y1, 0] as [number, number, number], s: [t, t, d + t] as [number, number, number] },
      { p: [-w / 2 - t / 3, y1, 0] as [number, number, number], s: [t, t, d + t] as [number, number, number] },
    ] : []),
  ], [w, d, y0, y1, h, ring]);
  return <MergedBoxes boxes={boxes} material={mat} castShadow={false} />;
}

// A setback ledge: a slab slightly wider than the shaft below, with a parapet.
export function Ledge({ w, d, y, color = CITY_COLORS.concreteDark }: { w: number; d: number; y: number; color?: string }) {
  return (
    <mesh position={[0, y + 0.04, 0]} castShadow receiveShadow>
      <boxGeometry args={[w + 0.1, 0.08, d + 0.1]} />
      <meshStandardMaterial color={color} roughness={0.8} />
    </mesh>
  );
}

// Rooftop equipment: HVAC units, a water tank, vents, a railing. Deterministic per seed.
export function RoofKit({ w, d, y, seed = 1, tank = true }: { w: number; d: number; y: number; seed?: number; tank?: boolean }) {
  const parts = useMemo(() => {
    const r = rng(seed * 101 + 7);
    const units = Array.from({ length: 2 + Math.floor(r() * 3) }, () => ({
      x: (r() - 0.5) * (w - 0.5), z: (r() - 0.5) * (d - 0.5), sx: 0.22 + r() * 0.3, sy: 0.1 + r() * 0.12, sz: 0.18 + r() * 0.22,
    }));
    return {
      units, tankAt: [(r() - 0.5) * (w - 0.6), (r() - 0.5) * (d - 0.6)] as [number, number],
      unitBoxes: units.map((u) => ({ p: [u.x, u.sy / 2, u.z], s: [u.sx, u.sy, u.sz] })) as BoxSpec[],
      parapets: [
        { p: [0, 0.05, d / 2 - 0.02], s: [w, 0.1, 0.03] }, { p: [0, 0.05, -d / 2 + 0.02], s: [w, 0.1, 0.03] },
        { p: [w / 2 - 0.02, 0.05, 0], s: [0.03, 0.1, d] }, { p: [-w / 2 + 0.02, 0.05, 0], s: [0.03, 0.1, d] },
      ] as BoxSpec[],
    };
  }, [w, d, seed]);
  return (
    <group position={[0, y, 0]}>
      <MergedBoxes boxes={parts.unitBoxes} material={podiumMat("hvac", CITY_COLORS.steel, { roughness: 0.6, metalness: 0.3 })} />
      {tank && (
        <group position={[parts.tankAt[0], 0, parts.tankAt[1]]}>
          <mesh position={[0, 0.2, 0]} castShadow>
            <cylinderGeometry args={[0.13, 0.13, 0.26, 12]} />
            <meshStandardMaterial color="#8a6f55" roughness={0.9} />
          </mesh>
          <mesh position={[0, 0.37, 0]} castShadow>
            <coneGeometry args={[0.15, 0.1, 12]} />
            <meshStandardMaterial color="#6b5644" roughness={0.9} />
          </mesh>
          {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => (
            <mesh key={`${a}${b}`} position={[a * 0.08, 0.04, b * 0.08]}><boxGeometry args={[0.02, 0.08, 0.02]} /><meshStandardMaterial color={CITY_COLORS.steel} /></mesh>
          ))}
        </group>
      )}
      {/* parapet railing */}
      <MergedBoxes castShadow={false} material={podiumMat("parapet", CITY_COLORS.concreteDark)} boxes={parts.parapets} />
    </group>
  );
}

// ── soft textures painted once ───────────────────────────────────────────────
let glowTex: THREE.Texture | null = null;
export function glowTexture(): THREE.Texture {
  if (glowTex) return glowTex;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.25, "rgba(255,255,255,0.55)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}

let blobTex: THREE.Texture | null = null;
function blobTexture(): THREE.Texture {
  if (blobTex) return blobTex;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 6, 32, 32, 32);
  grad.addColorStop(0, "rgba(0,0,0,0.7)");
  grad.addColorStop(0.6, "rgba(0,0,0,0.35)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  blobTex = new THREE.CanvasTexture(c);
  return blobTex;
}

// Baked-style contact shadow under a building so it sits on the ground (works on every tier).
export function BlobShadow({ w, d, y = 0.065, opacity = 0.75 }: { w: number; d: number; y?: number; opacity?: number }) {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, y, 0]} raycast={() => {}} renderOrder={1}>
      <planeGeometry args={[w * 1.6, d * 1.6]} />
      <meshBasicMaterial map={blobTexture()} transparent opacity={opacity} depthWrite={false} />
    </mesh>
  );
}

// Halo sprites for light sources (stand-in for bloom: additive, cheap, on every tier).
export function Halos({ points, color, size }: { points: [number, number, number][]; color: string; size: number }) {
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(points.flat(), 3));
    return g;
  }, [points]);
  useLayoutEffect(() => () => geo.dispose(), [geo]);
  return (
    <points geometry={geo} raycast={() => {}}>
      <pointsMaterial map={glowTexture()} color={color} size={size} sizeAttenuation transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
    </points>
  );
}

// ── merged static parts: many boxes, one draw call ───────────────────────────
export type BoxSpec = { p: [number, number, number]; s: [number, number, number]; r?: [number, number, number]; order?: THREE.EulerOrder };

export function MergedBoxes({ boxes, material, castShadow = true }: { boxes: BoxSpec[]; material: THREE.Material; castShadow?: boolean }) {
  const geo = useMemo(() => {
    const parts = boxes.map((b) => {
      const g = new THREE.BoxGeometry(b.s[0], b.s[1], b.s[2]);
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(...b.p),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...(b.r ?? [0, 0, 0]), b.order ?? "XYZ")),
        new THREE.Vector3(1, 1, 1),
      );
      g.applyMatrix4(m);
      return g;
    });
    const merged = parts.length ? mergeGeometries(parts, false) : new THREE.BufferGeometry();
    parts.forEach((g) => g.dispose());
    return merged ?? new THREE.BufferGeometry();
  }, [boxes]);
  useLayoutEffect(() => () => geo.dispose(), [geo]);
  return <mesh geometry={geo} material={material} castShadow={castShadow} receiveShadow />;
}

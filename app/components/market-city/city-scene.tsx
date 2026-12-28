"use client";

import { useLayoutEffect, useMemo, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { Atmosphere, SKY, type Quality } from "./city-atmosphere";
import { CityGround } from "./city-ground";
import { BlobShadow } from "./city-kit";
import { RegimeTower, StabilityTower, regimeTowerTop, stabilityTop } from "./city-landmarks";
import { GEO_EXTRA, GROWTH_EXTRA, GeoTower, GrowthTower, InflationTower, LiquidityTower, MacroHall, landmarkHeight } from "./city-buildings";
import { cityLayout, type CityLayout, type Lot } from "@/lib/regime/city-layout";
import { type DimensionKey, type RegimeLevel } from "@/lib/regime/city-mapping";

// Market City v2 scene: a river downtown at blue hour. This file wires the world together and
// frames the camera; the art lives in city-kit / city-ground / city-landmarks / city-atmosphere.

export type CityDimensionV2 = { key: DimensionKey; score: number; limited: boolean };

function lotTop(lot: Lot, score: number, dims: Record<DimensionKey, number>): number {
  if (lot.key === "tower") return regimeTowerTop(score);
  if (lot.key === "volatility") return stabilityTop(dims.volatility);
  return landmarkHeight(dims[lot.key] ?? 50) + 0.4 + (lot.key === "growth" ? GROWTH_EXTRA : lot.key === "geopolitical" ? GEO_EXTRA : 0);
}

// One dimension landmark, standing on its lot with a contact shadow.
function Landmark({ lot, score, still }: { lot: Lot; score: number; still: boolean }) {
  const { key, w, d } = lot;
  return (
    <group position={[lot.x, 0.06, lot.z]}>
      {key === "macro" && <MacroHall score={score} w={w} d={d} />}
      {key === "growth" && <GrowthTower score={score} w={w} d={d} />}
      {key === "volatility" && <StabilityTower score={score} w={w} d={d} />}
      {key === "liquidity" && <LiquidityTower score={score} w={w} d={d} lotX={lot.x} still={still} />}
      {key === "inflation" && <InflationTower score={score} w={w} d={d} />}
      {key === "geopolitical" && <GeoTower score={score} w={w} d={d} still={still} />}
      <BlobShadow w={w + 0.3} d={d + 0.3} y={0.004} />
    </group>
  );
}

// Frames the main buildings so they fill ~78% of the frame height (and fit the width), looking
// from a fixed direction. Re-runs on resize and when heights change.
function FitCamera({ layout, score, dims, elevation, only, onFit }: { layout: CityLayout; score: number; dims: Record<DimensionKey, number>; elevation: number; only?: string[]; onFit: (dist: number) => void }) {
  const { camera, size, controls, invalidate } = useThree() as unknown as {
    camera: THREE.PerspectiveCamera; size: { width: number; height: number }; invalidate: () => void;
    controls: { target: THREE.Vector3; update: () => void } | null;
  };
  useLayoutEffect(() => {
    const pts: THREE.Vector3[] = [];
    for (const lot of Object.values(layout.lots)) {
      if (only && !only.includes(lot.key)) continue;
      const top = lotTop(lot, score, dims);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        pts.push(new THREE.Vector3(lot.x + (sx * lot.w) / 2, 0, lot.z + (sz * lot.d) / 2));
        pts.push(new THREE.Vector3(lot.x + (sx * lot.w) / 2, top, lot.z + (sz * lot.d) / 2));
      }
    }
    const box3 = new THREE.Box3().setFromPoints(pts);
    const target = box3.getCenter(new THREE.Vector3());
    const dir = new THREE.Vector3(0, Math.sin(elevation), Math.cos(elevation));
    const cam = camera.clone();
    cam.aspect = size.width / size.height;
    cam.updateProjectionMatrix();
    const MX = 0.94, MY = 0.8;
    const measure = (dist: number) => {
      cam.position.copy(target).addScaledVector(dir, dist);
      cam.lookAt(target);
      cam.updateMatrixWorld(true);
      let minY = Infinity, maxY = -Infinity, maxX = 0;
      const v = new THREE.Vector3();
      for (const p of pts) {
        v.copy(p).project(cam);
        minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y); maxX = Math.max(maxX, Math.abs(v.x));
      }
      return { minY, maxY, maxX };
    };
    let dist = 30;
    for (let pass = 0; pass < 4; pass++) {
      let lo = 4, hi = 300;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2, m = measure(mid);
        const fit = Math.max(m.maxX / MX, (m.maxY - m.minY) / (2 * MY));
        if (fit > 1) lo = mid; else hi = mid;
      }
      dist = hi;
      const m = measure(dist);
      // centre vertically: move the target by the ndc offset of the span's middle
      const mid = (m.minY + m.maxY) / 2;
      target.y += mid * dist * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    }
    camera.position.copy(target).addScaledVector(dir, dist);
    camera.lookAt(target);
    if (controls) { controls.target.copy(target); controls.update(); }
    // haze grows with distance from wherever the camera ended up
    onFit(Math.round(dist));
    invalidate();
  }, [layout, score, dims, elevation, size.width, size.height, camera, controls, invalidate, only, onFit]);
  return null;
}

export default function CityScene({ score, level, dimensions, active = true, quality: forced, compact: forcedCompact, frameOnly, reduced = false }: {
  score: number;
  level: RegimeLevel;
  dimensions: CityDimensionV2[];
  active?: boolean;
  quality?: Quality;
  compact?: boolean;
  frameOnly?: string[];   // frame just these lots (review shots)
  reduced?: boolean;      // prefers-reduced-motion: decorative motion stays still
}) {
  const [auto] = useState<{ quality: Quality; compact: boolean }>(() => {
    if (typeof window === "undefined") return { quality: "high", compact: false };
    const coarse = window.matchMedia?.("(pointer: coarse)").matches;
    const narrow = window.matchMedia?.("(max-width: 640px)").matches;
    return { quality: coarse || narrow ? "low" : "high", compact: !!narrow };
  });
  const quality = forced ?? auto.quality;
  const compact = forcedCompact ?? auto.compact;
  const layout = useMemo(() => cityLayout(compact), [compact]);
  const dims = useMemo(() => Object.fromEntries(dimensions.map((d) => [d.key, d.score])) as Record<DimensionKey, number>, [dimensions]);
  const { tower } = layout.lots;
  const elevation = compact ? 0.55 : 0.25;
  const [camDist, setCamDist] = useState(40);
  return (
    <Canvas frameloop={active ? "demand" : "never"} shadows={quality !== "low"} dpr={quality === "low" ? [1, 1.5] : [1, 2]}
      camera={{ position: [0, 12, 30], fov: compact ? 42 : 30, near: 0.5, far: 400 }}
      gl={{ antialias: quality !== "low", powerPreference: quality === "low" ? "low-power" : "high-performance", toneMappingExposure: 1 }}>
      <color attach="background" args={[SKY.upper]} />
      {/* haze grows with distance from wherever the camera ended up */}
      <Atmosphere quality={quality} fogNear={camDist * 0.9} fogFar={camDist * 2.7} />
      {/* React's dev double-mount drops the FIRST drei <Html> root in a canvas; this one takes the hit. */}
      <Html position={[0, -50, 0]} style={{ display: "none" }}><span /></Html>
      <CityGround layout={layout} density={quality === "low" ? 0.6 : 1} />
      <group position={[tower.x, 0.07, tower.z]}>
        <RegimeTower score={score} level={level} dims={dims} />
        <BlobShadow w={2.3} d={2.3} y={0.002} />
      </group>
      {Object.values(layout.lots).filter((l) => l.key !== "tower").map((l) => (
        <Landmark key={l.key} lot={l} score={dims[l.key as DimensionKey] ?? 50} still={reduced} />
      ))}
      <OrbitControls makeDefault enablePan={false} enableZoom={false} minPolarAngle={0.7} maxPolarAngle={1.3}
        minAzimuthAngle={-0.75} maxAzimuthAngle={0.75} rotateSpeed={0.5} />
      <FitCamera layout={layout} score={score} dims={dims} elevation={elevation} only={frameOnly} onFit={setCamDist} />
    </Canvas>
  );
}

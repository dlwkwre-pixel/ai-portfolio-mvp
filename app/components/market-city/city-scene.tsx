"use client";

import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { Canvas, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html, OrbitControls, PerformanceMonitor } from "@react-three/drei";
import * as THREE from "three";
import { Atmosphere, SKY, type Quality } from "./city-atmosphere";
import { CityGround } from "./city-ground";
import { BlobShadow } from "./city-kit";
import { RegimeTower, StabilityTower, regimeTowerTop, stabilityTop } from "./city-landmarks";
import { GEO_EXTRA, GROWTH_EXTRA, GeoTower, GrowthTower, InflationTower, LiquidityTower, MacroHall, landmarkHeight } from "./city-buildings";
import { CameraRig, CityCapture, ViewOffset, focusShot, useOverviewShot, type Shot } from "./city-camera";
import { OFFICE_ENTRY, OFFICE_ENTRY_TALL, OFFICE_ORIGIN, OFFICE_VIEW, OFFICE_VIEW_TALL } from "./office-constants";
import type { MonitorId, OfficeData } from "./office-data";

// offices load on demand, one at a time
const CityOffice = lazy(() => import("./city-office"));

// lens: city scale outside; human scale (close near plane, wider view) inside an office
function Lens({ near, fov }: { near: number; fov: number }) {
  const { camera } = useThree();
  useEffect(() => { setLens(camera as THREE.PerspectiveCamera, near, fov); }, [camera, near, fov]);
  return null;
}
function setLens(cam: THREE.PerspectiveCamera, near: number, fov: number) { cam.near = near; cam.fov = fov; cam.updateProjectionMatrix(); }

// Idle ticks at 30 fps (smooth for slow decorative motion, half the GPU work); interaction invalidates on its own.
function FrameCap({ fps }: { fps: number }) {
  const { invalidate } = useThree();
  useEffect(() => {
    const id = window.setInterval(() => invalidate(), 1000 / fps);
    return () => window.clearInterval(id);
  }, [fps, invalidate]);
  return null;
}

// Shadows are baked: the shadow map re-renders only when the city changes (scores, layout,
// weather, office), not every frame. Moving things (trains, cars, rain) don't cast shadows.
function ShadowBaker({ version }: { version: string }) {
  const { gl, invalidate } = useThree();
  useEffect(() => { bakeShadows(gl); invalidate(); }, [gl, version, invalidate]);
  return null;
}
function bakeShadows(gl: THREE.WebGLRenderer) { gl.shadowMap.autoUpdate = false; gl.shadowMap.needsUpdate = true; }

// Builds an office once, off-camera, right after the city loads and compiles its shaders in the
// background (compileAsync), then removes it — so the first real fly-in has nothing to compile.
function OfficeWarmup({ data }: { data: OfficeData }) {
  const { gl, scene, camera } = useThree();
  const [state, setState] = useState<"wait" | "mount" | "done">("wait");
  useEffect(() => {
    if (state !== "wait") return;
    const id = window.setTimeout(() => setState("mount"), 1500);   // let the city settle first
    return () => window.clearTimeout(id);
  }, [state]);
  if (state !== "mount") return null;
  return (
    <Suspense fallback={null}>
      <CityOffice data={data} cityView={null} onMonitor={() => {}} still onReady={() => {
        const done = () => setState("done");
        const g = gl as THREE.WebGLRenderer & { compileAsync?: (s: THREE.Object3D, c: THREE.Camera) => Promise<unknown> };
        if (g.compileAsync) g.compileAsync(scene, camera).then(done, done); else { gl.compile(scene, camera); done(); }
      }} />
    </Suspense>
  );
}

// dev only: expose renderer stats for performance checks
function DevStats() {
  const { gl, camera } = useThree();
  useEffect(() => { if (process.env.NODE_ENV !== "production") Object.assign(window, { __cityGl: gl, __cityCam: camera }); }, [gl, camera]);
  return null;
}
import { Beam, Labels, RailNetwork, beamHeight, type CityLabel } from "./city-data-layer";
import CityWeather, { WEATHER_DIM, WEATHER_FOG } from "./city-weather";
import { cityLayout, type Lot } from "@/lib/regime/city-layout";
import {
  DIMENSION_LABELS, bandColor, beaconColor, dimensionMeaning, weatherFor,
  type DimensionKey, type RegimeLevel,
} from "@/lib/regime/city-mapping";

// Market City v2 scene: a river downtown at blue hour. This file wires the world, the data layer
// and the camera together; the art lives in city-kit / city-ground / city-landmarks /
// city-buildings / city-atmosphere.

export type CitySelection = DimensionKey | "tower";
export type CityDimensionV2 = { key: DimensionKey; score: number; limited: boolean };
export type CityChange = { key: DimensionKey; delta: number; from: number; to: number };

function lotTop(lot: Lot, score: number, dims: Record<DimensionKey, number>): number {
  if (lot.key === "tower") return regimeTowerTop(score);
  if (lot.key === "volatility") return stabilityTop(dims.volatility);
  return landmarkHeight(dims[lot.key] ?? 50) + 0.4 + (lot.key === "growth" ? GROWTH_EXTRA : lot.key === "geopolitical" ? GEO_EXTRA : 0);
}
// where a building's label and beam sit (its roofline, not the top of a mast)
function roofTop(lot: Lot, score: number, dims: Record<DimensionKey, number>): number {
  if (lot.key === "tower") return regimeTowerTop(score) - 1.2;
  if (lot.key === "volatility") return stabilityTop(dims.volatility);
  return landmarkHeight(dims[lot.key] ?? 50) + 0.5;
}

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

// A soft ring on the ground under the hovered / selected building.
function HoverRing({ lot, color }: { lot: Lot; color: string }) {
  const r = Math.max(lot.w, lot.d) * 0.75 + 0.2;
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[lot.x, 0.075, lot.z]} raycast={() => {}}>
      <ringGeometry args={[r, r + 0.16, 48]} />
      <meshBasicMaterial color={color} transparent opacity={0.9} toneMapped={false} />
    </mesh>
  );
}

export default function CityScene({
  score, level, label, dimensions, changes = [], changeLabel = null, readings = {}, updatedLabel = null,
  selected = null, hovered = null, onSelect, onHover, active = true, drift = false, onInteract, reduced = false,
  quality: forced, compact: forcedCompact, frameOnly, office = null, onMonitor, entering = false, arriving = false, onOfficeShown, prewarm = null,
}: {
  score: number;
  level: RegimeLevel;
  label: string;
  dimensions: CityDimensionV2[];
  changes?: CityChange[];                          // comparable moves vs the previous saved day
  changeLabel?: string | null;                     // "since Dec 27"
  readings?: Partial<Record<DimensionKey, string | null>>;  // each chip's second line
  updatedLabel?: string | null;                    // tower chip second line
  selected?: CitySelection | null;
  hovered?: CitySelection | null;
  onSelect?: (s: CitySelection) => void;
  onHover?: (s: CitySelection | null) => void;
  active?: boolean;
  drift?: boolean;
  onInteract?: () => void;
  reduced?: boolean;
  quality?: Quality;
  compact?: boolean;
  frameOnly?: string[];
  office?: OfficeData | null;                      // inside this landmark's office
  onMonitor?: (m: MonitorId) => void;
  entering?: boolean;                              // pushing in toward the selected building's glass
  arriving?: boolean;                              // just came back out of an office
  onOfficeShown?: (key: string) => void;           // the office is on screen (lift the fade)
  prewarm?: OfficeData | null;                     // an office to build + compile in the background after load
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
  const colors = useMemo(() => Object.fromEntries(dimensions.map((d) => [d.key, bandColor(d.score)])), [dimensions]);
  const changeBy = useMemo(() => Object.fromEntries(changes.map((c) => [c.key, c])) as Partial<Record<DimensionKey, CityChange>>, [changes]);
  // resolution steps down automatically if the frame rate can't keep up (and back up when it can)
  const [dprMax, setDprMax] = useState(quality === "low" ? 1.25 : 1.5);
  // Idle animation (trains, rain, drift) ticks at 30 fps; anything the person does (drag, the office
  // fly-in, hover) asks for frames itself and runs at full speed. Halves GPU work at rest.
  const capped = !reduced;

  return (
    <Canvas frameloop={active ? (reduced || capped ? "demand" : "always") : "never"} shadows={quality !== "low"} dpr={[1, dprMax]}
      camera={{ position: [0, 12, 30], fov: compact ? 42 : 30, near: 0.5, far: 400 }}
      gl={{ antialias: quality !== "low", powerPreference: quality === "low" ? "low-power" : "high-performance" }}
      onPointerMissed={() => onHover?.(null)}>
      <PerformanceMonitor onDecline={() => setDprMax(1)} onIncline={() => setDprMax(quality === "low" ? 1.25 : 1.5)} flipflops={3} />
      {active && capped && <FrameCap fps={30} />}
      <DevStats />
      {quality !== "low" && <ShadowBaker version={`${compact}|${dimensions.map((d) => d.score).join(",")}|${score}|${level}|${office?.key ?? ""}`} />}
      <SceneContents score={score} level={level} label={label} dims={dims} layout={layout} quality={quality} compact={compact} reduced={reduced}
        colors={colors} changeBy={changeBy} changeLabel={changeLabel} readings={readings} updatedLabel={updatedLabel}
        selected={selected} hovered={hovered} onSelect={onSelect} onHover={onHover} drift={drift} onInteract={onInteract} frameOnly={frameOnly}
        office={office} onMonitor={onMonitor} entering={entering} arriving={arriving} onOfficeShown={onOfficeShown} />
      {prewarm && !office && <OfficeWarmup data={prewarm} />}
    </Canvas>
  );
}

function SceneContents({ score, level, label, dims, layout, quality, compact, reduced, colors, changeBy, changeLabel, readings, updatedLabel, selected, hovered, onSelect, onHover, drift, onInteract, frameOnly, office, onMonitor, entering, arriving, onOfficeShown }: {
  score: number; level: RegimeLevel; label: string; dims: Record<DimensionKey, number>; layout: ReturnType<typeof cityLayout>;
  quality: Quality; compact: boolean; reduced: boolean;
  colors: Record<string, string>; changeBy: Partial<Record<DimensionKey, CityChange>>; changeLabel: string | null;
  readings: Partial<Record<DimensionKey, string | null>>; updatedLabel: string | null;
  selected: CitySelection | null; hovered: CitySelection | null; onSelect?: (s: CitySelection) => void; onHover?: (s: CitySelection | null) => void;
  drift: boolean; onInteract?: () => void; frameOnly?: string[];
  office: OfficeData | null; onMonitor?: (m: MonitorId) => void; entering: boolean; arriving: boolean;
  onOfficeShown?: (key: string) => void;
}) {
  const lots = useMemo(() => Object.values(layout.lots), [layout]);
  const dimLots = useMemo(() => lots.filter((l) => l.key !== "tower"), [lots]);
  const { tower } = layout.lots;
  const elevation = compact ? 0.55 : 0.25;
  const fov = compact ? 42 : 30;
  // overview framing over the landmarks (tops include masts and cranes)
  const framePoints = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    for (const lot of lots) {
      if (frameOnly && !frameOnly.includes(lot.key)) continue;
      const top = lotTop(lot, score, dims);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        pts.push(new THREE.Vector3(lot.x + (sx * lot.w) / 2, 0, lot.z + (sz * lot.d) / 2));
        pts.push(new THREE.Vector3(lot.x + (sx * lot.w) / 2, top, lot.z + (sz * lot.d) / 2));
      }
    }
    return pts;
  }, [lots, score, dims, frameOnly]);
  const overview = useOverviewShot(framePoints, elevation, fov);
  const selLot = selected ? layout.lots[selected] : null;
  // office: capture the city from inside the landmark (looking at the tower — or, from the tower,
  // out over the back of the city), then show the room
  const [view, setView] = useState<{ key: string; rt: THREE.WebGLRenderTarget } | null>(null);
  useEffect(() => () => view?.rt.dispose(), [view]);   // free the previous capture
  const officeLot = office ? layout.lots[office.key] : null;
  const cityView = view && office && view.key === office.key ? view.rt.texture : null;
  // the cut happens only once the window view is captured AND the room itself has mounted
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const inOffice = !!office && !!cityView && readyKey === office.key;
  useEffect(() => { if (inOffice && office) onOfficeShown?.(office.key); }, [inOffice, office?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const capture = officeLot ? (() => {
    const eye = office!.key === "tower" ? regimeTowerTop(score) - 2.2 : roofTop(officeLot, score, dims) * 0.7;
    const from: [number, number, number] = [officeLot.x, eye, officeLot.z];
    const toward: [number, number, number] = office!.key === "tower" ? [officeLot.x - 3, eye * 0.55, officeLot.z - 20] : [tower.x, regimeTowerTop(score) * 0.55, tower.z];
    return { from, toward };
  })() : null;
  const { size } = useThree();
  const tall = size.width / size.height < 1;
  const ov = tall ? OFFICE_VIEW_TALL : OFFICE_VIEW;
  const oe = tall ? OFFICE_ENTRY_TALL : OFFICE_ENTRY;
  const at = (v: [number, number, number]): [number, number, number] => [OFFICE_ORIGIN[0] + v[0], OFFICE_ORIGIN[1] + v[1], OFFICE_ORIGIN[2] + v[2]];
  // the office: cut (inside the fade) to the corner, then settle into the desk view, slowing to a stop
  const officeShot: Shot = { target: at(ov.target), position: at(ov.position), ms: 2400, ease: "out", from: { target: at(oe.target), position: at(oe.position) }, id: `office:${office?.key ?? ""}` };
  const focus = selLot ? focusShot(selLot.x, selLot.z, lotTop(selLot, score, dims), Math.max(elevation, 0.3)) : null;
  // right up at the building's glass, at office height
  const push = selLot ? focusShot(selLot.x, selLot.z, lotTop(selLot, score, dims), Math.max(elevation, 0.3) * 0.5, { y: roofTop(selLot, score, dims) * 0.55, dist: Math.max(selLot.w, selLot.d) / 2 + 1.7 }) : null;
  const goal: Shot | null = inOffice ? officeShot
    : (entering || office) && push ? { ...push, ms: 650, ease: "in" }                     // speeding into the glass (and holding there while the room loads)
    : arriving && focus && push ? { ...focus, ms: 1100, ease: "out", from: push }          // backing out of the building
    : focus ? { ...focus, ms: 850, ease: "inOut" }                                         // the approach
    : overview && selected === null && !office ? { ...overview, ms: 1300, ease: "inOut" } // back to the whole city
    : overview;
  const camDist = overview ? Math.hypot(overview.position[0] - overview.target[0], overview.position[1] - overview.target[1], overview.position[2] - overview.target[2]) : 40;

  const pick = (s: CitySelection) => (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onSelect?.(s); };
  const over = (s: CitySelection) => (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); onHover?.(s); document.body.style.cursor = "pointer"; };
  const out = () => { onHover?.(null); document.body.style.cursor = ""; };

  const labels: CityLabel[] = [
    {
      id: "tower", anchor: [tower.x, regimeTowerTop(score) + 0.1, tower.z], title: label, score: `${score}/100`, color: beaconColor(level),
      line2: updatedLabel, detail: "The overall score. Each band is one part, sized by its weight.", priority: 90, strong: true,
    },
    ...dimLots.map((l) => {
      const key = l.key as DimensionKey, s = dims[key] ?? 50, ch = changeBy[key];
      return {
        // above the beam when there is one, so the beam stays visible
        id: key, anchor: [l.x, roofTop(l, score, dims) + 0.15 + (ch && !compact ? beamHeight(ch.delta) + 0.55 : 0), l.z] as [number, number, number],
        title: DIMENSION_LABELS[key], score: String(s), color: bandColor(s), line2: readings[key] ?? null,
        detail: `${dimensionMeaning(key, s)}.${ch && changeLabel ? ` ${ch.from} → ${ch.to} ${changeLabel}.` : ""}`,
        change: ch ? `${ch.delta > 0 ? "▲" : "▼"}${Math.abs(ch.delta)}` : null,
        priority: 20 + Math.min(40, Math.abs(ch?.delta ?? 0) * 2) + (s < 45 ? 10 : 0),
      };
    }),
  ];
  const activeId = selected ?? hovered ?? null;
  const weather = weatherFor(level);

  return (
    <>
      <color attach="background" args={[SKY.upper]} />
      {/* haze grows with distance from wherever the camera ended up */}
      <Atmosphere quality={quality} dim={WEATHER_DIM[weather]} fogNear={camDist * 0.9 * WEATHER_FOG[weather]} fogFar={camDist * 2.7 * WEATHER_FOG[weather]} />
      {/* React's dev double-mount drops the FIRST drei <Html> root in a canvas; this one takes the hit. */}
      <Html position={[0, -50, 0]} style={{ display: "none" }}><span /></Html>
      <group visible={!inOffice}>
      <CityGround layout={layout} density={quality === "low" ? 0.6 : 1} wet={weather === "rain" || weather === "storm"} />
      <CityWeather weather={weather} still={reduced} low={quality === "low"} />
      {office?.key !== "tower" && (
        <group position={[tower.x, 0.07, tower.z]} onClick={pick("tower")} onPointerOver={over("tower")} onPointerOut={out}>
          <RegimeTower score={score} level={level} dims={dims} />
          <BlobShadow w={2.3} d={2.3} y={0.002} />
        </group>
      )}
      {dimLots.filter((l) => l.key !== office?.key).map((l) => (
        <group key={l.key} onClick={pick(l.key as DimensionKey)} onPointerOver={over(l.key as DimensionKey)} onPointerOut={out}>
          <Landmark lot={l} score={dims[l.key as DimensionKey] ?? 50} still={reduced} />
        </group>
      ))}
      {activeId && layout.lots[activeId] && <HoverRing lot={layout.lots[activeId]} color={activeId === "tower" ? beaconColor(level) : bandColor(dims[activeId as DimensionKey] ?? 50)} />}
      <RailNetwork lots={dimLots} tower={tower} colors={colors} still={reduced} />
      {dimLots.map((l) => {
        const ch = changeBy[l.key as DimensionKey];
        return ch ? <Beam key={l.key} x={l.x} z={l.z} base={roofTop(l, score, dims) + 0.1} delta={ch.delta} /> : null;
      })}
      {!office && <Labels labels={labels} active={activeId} compact={compact} onSelect={(id) => onSelect?.(id as CitySelection)} onHover={(id) => onHover?.(id as CitySelection | null)} />}
      </group>
      {office && capture && !cityView && (
        <CityCapture key={office.key} from={capture.from} toward={capture.toward} onDone={(rt) => setView({ key: office.key, rt })} />
      )}
      {office && (
        <Suspense fallback={null}>
          <CityOffice data={office} cityView={cityView} onMonitor={(m) => onMonitor?.(m)} still={reduced} onReady={() => setReadyKey(office.key)} />
        </Suspense>
      )}
      <Lens near={inOffice ? 0.05 : 0.5} fov={inOffice ? (tall ? 70 : 56) : fov} />
      <OrbitControls makeDefault enablePan={false} enableZoom={false} rotateSpeed={0.5} onStart={onInteract}
        minPolarAngle={inOffice ? 1.05 : 0.7} maxPolarAngle={inOffice ? 1.5 : 1.32}
        minAzimuthAngle={inOffice ? -0.1 : -0.8} maxAzimuthAngle={inOffice ? 0.95 : 0.8} />
      <CameraRig goal={goal} reduced={reduced} sway={drift && !selected && !office} />
      <ViewOffset panelOpen={false} />
    </>
  );
}

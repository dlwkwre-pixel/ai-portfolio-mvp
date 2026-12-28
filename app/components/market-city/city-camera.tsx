"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";

// Camera for the Market City: compute the overview framing (main buildings fill ~78% of the frame
// height), glide to a picked building and back, a slow idle sway, and the side-panel view offset.

export type Shot = { target: [number, number, number]; position: [number, number, number] };

type Controls = { target: THREE.Vector3; update: () => void; addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void } | null;

// Points to keep in frame; returns the overview shot for this canvas size.
export function useOverviewShot(points: THREE.Vector3[], elevation: number, fov: number): Shot | null {
  const { size } = useThree();
  return useMemo(() => {
    if (!points.length) return null;
    const box3 = new THREE.Box3().setFromPoints(points);
    const target = box3.getCenter(new THREE.Vector3());
    const dir = new THREE.Vector3(0, Math.sin(elevation), Math.cos(elevation));
    const cam = new THREE.PerspectiveCamera(fov, size.width / size.height, 0.5, 400);
    const MX = 0.94, MY = 0.8;
    const v = new THREE.Vector3();
    const measure = (dist: number) => {
      cam.position.copy(target).addScaledVector(dir, dist);
      cam.lookAt(target);
      cam.updateMatrixWorld(true);
      let minY = Infinity, maxY = -Infinity, maxX = 0;
      for (const p of points) {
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
        if (Math.max(m.maxX / MX, (m.maxY - m.minY) / (2 * MY)) > 1) lo = mid; else hi = mid;
      }
      dist = hi;
      const m = measure(dist);
      target.y += ((m.minY + m.maxY) / 2) * dist * Math.tan(THREE.MathUtils.degToRad(fov / 2));
    }
    const pos = target.clone().addScaledVector(dir, dist);
    return { target: [target.x, target.y, target.z], position: [pos.x, pos.y, pos.z] } as Shot;
  }, [points, elevation, fov, size.width, size.height]);
}

// Glides camera + orbit target to `goal`; snaps on the first shot or with reduced motion. Lets go
// the moment the person drags. With `sway`, drifts slowly side to side around the goal.
export function CameraRig({ goal, reduced, sway, snapKey = "" }: { goal: Shot | null; reduced: boolean; sway: boolean; snapKey?: string }) {
  const { camera, controls, invalidate } = useThree() as unknown as { camera: THREE.PerspectiveCamera; controls: Controls; invalidate: () => void };
  const moving = useRef(true);
  const first = useRef(true);
  const userTurned = useRef(false);
  const [tgt] = useState(() => new THREE.Vector3());
  const [pos] = useState(() => new THREE.Vector3());
  const goalKey = goal ? [...goal.target, ...goal.position].map((n) => n.toFixed(2)).join(",") : "";
  useEffect(() => { moving.current = true; userTurned.current = false; invalidate(); }, [goalKey, invalidate]);
  // jump (no glide) when switching between the city and an office: the fade covers the cut
  useEffect(() => { first.current = true; moving.current = true; invalidate(); }, [snapKey, invalidate]);
  useEffect(() => {
    if (!controls?.addEventListener) return;
    const stop = () => { moving.current = false; userTurned.current = true; };
    controls.addEventListener("start", stop);
    return () => controls.removeEventListener?.("start", stop);
  }, [controls]);
  useFrame((state) => {
    if (!controls || !goal) return;
    if (sway && !moving.current && !userTurned.current && !reduced) {
      // idle: a slow side-to-side drift around the overview (decorative)
      const a = Math.sin(state.clock.elapsedTime * 0.12) * 0.18;
      tgt.set(...goal.target);
      pos.set(...goal.position).sub(tgt).applyAxisAngle(new THREE.Vector3(0, 1, 0), a).add(tgt);
      camera.position.lerp(pos, 0.05);
      controls.target.lerp(tgt, 0.05);
      controls.update();
      return;
    }
    if (!moving.current) return;
    tgt.set(...goal.target);
    pos.set(...goal.position);
    const k = first.current || reduced ? 1 : 0.085;
    controls.target.lerp(tgt, k);
    camera.position.lerp(pos, k);
    controls.update();
    first.current = false;
    if (controls.target.distanceTo(tgt) < 0.02 && camera.position.distanceTo(pos) < 0.03) moving.current = false;
    else invalidate();
  });
  return null;
}

// With the detail panel open on a wide screen, shift the picture left so the picked building sits
// in the visible part instead of behind the panel.
export function ViewOffset({ panelOpen }: { panelOpen: boolean }) {
  const { camera, size, invalidate } = useThree() as unknown as { camera: THREE.PerspectiveCamera; size: { width: number; height: number }; invalidate: () => void };
  useEffect(() => {
    if (panelOpen && size.width > 640) {
      const shift = Math.min(380, size.width * 0.4) / 2;
      camera.setViewOffset(size.width, size.height, shift, 0, size.width, size.height);
    } else camera.clearViewOffset();
    invalidate();
  }, [panelOpen, size.width, size.height, camera, invalidate]);
  return null;
}

// A shot looking at one building: from the front, swung a little toward its side of the city.
export function focusShot(x: number, z: number, top: number, elevation: number): Shot {
  const az = THREE.MathUtils.clamp(Math.atan2(x, 16) * 0.7, -0.65, 0.65);
  const target = new THREE.Vector3(x, top * 0.62, z);
  const dist = Math.max(13, top * 3.6);   // the whole building, its beam and label in frame
  const dir = new THREE.Vector3(Math.sin(az) * Math.cos(elevation), Math.sin(elevation), Math.cos(az) * Math.cos(elevation));
  const p = target.clone().addScaledVector(dir, dist);
  return { target: [target.x, target.y, target.z], position: [p.x, p.y, p.z] };
}

// Renders the city once from inside a landmark (looking at the Regime Tower) into a texture for
// the office window.
// The caller owns the render target afterwards (it backs the window texture) and disposes it.
export function CityCapture({ from, toward, onDone }: { from: [number, number, number]; toward: [number, number, number]; onDone: (rt: THREE.WebGLRenderTarget) => void }) {
  const { gl, scene } = useThree();
  const done = useRef(false);
  const target = useMemo(() => {
    const rt = new THREE.WebGLRenderTarget(1536, 768, { samples: 4 });
    rt.texture.colorSpace = THREE.LinearSRGBColorSpace;
    return rt;
  }, []);
  useFrame(() => {
    if (done.current) return;
    const cam = new THREE.PerspectiveCamera(62, 2, 0.5, 400);
    cam.position.set(...from);
    cam.lookAt(...toward);
    cam.updateMatrixWorld(true);
    const prev = gl.getRenderTarget();
    gl.setRenderTarget(target);
    gl.render(scene, cam);
    gl.setRenderTarget(prev);
    done.current = true;
    onDone(target);
  });
  return null;
}

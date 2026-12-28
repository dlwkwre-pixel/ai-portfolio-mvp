"use client";

import { useLayoutEffect, useMemo } from "react";
import { Environment, Lightformer } from "@react-three/drei";
import * as THREE from "three";

// Blue hour just after rain: a deep teal-blue sky with a warm glow on the horizon behind the
// city, distance haze that fades the skyline to a lighter blue (so nothing goes black), a cool
// key light, a warm rim from the horizon, and a locally built environment for reflections on wet
// streets and glass (no HDRI download).

export const SKY = {
  zenith: "#0b2335", upper: "#184560", horizon: "#e08f62", glowHigh: "#6f8590", below: "#58737f",
  fog: "#58737f", hemiSky: "#8fb5cc", hemiGround: "#3a3c38", key: "#c4d8ff", rim: "#ffa866",
} as const;

export type Quality = "high" | "medium" | "low";

function SkyDome() {
  const mat = useMemo(() => new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uZenith: { value: new THREE.Color(SKY.zenith) }, uUpper: { value: new THREE.Color(SKY.upper) },
      uHorizon: { value: new THREE.Color(SKY.horizon) }, uGlowHigh: { value: new THREE.Color(SKY.glowHigh) },
      uBelow: { value: new THREE.Color(SKY.below) },
    },
    vertexShader: `varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      varying vec3 vDir;
      uniform vec3 uZenith; uniform vec3 uUpper; uniform vec3 uHorizon; uniform vec3 uGlowHigh; uniform vec3 uBelow;
      void main() {
        float y = vDir.y;
        // the warm glow sits behind the city (toward -z) and fades around the sides
        float back = smoothstep(-0.2, -1.0, vDir.z) * 0.75 + 0.25;
        vec3 col = mix(uUpper, uZenith, smoothstep(0.08, 0.75, y));
        vec3 glow = mix(uHorizon, uGlowHigh, smoothstep(0.0, 0.16, y));
        col = mix(col, glow, (1.0 - smoothstep(0.0, 0.13, y)) * back);
        col = mix(col, uBelow, smoothstep(0.0, -0.08, y));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }), []);
  useLayoutEffect(() => () => mat.dispose(), [mat]);
  return (
    <mesh material={mat} scale={180} raycast={() => {}} renderOrder={-10}>
      <sphereGeometry args={[1, 32, 16]} />
    </mesh>
  );
}

// Filmic tone mapping (R3F's default, ACES) at exposure 1 — set on the Canvas.
export function Atmosphere({ quality, dim = 1, fogNear = 34, fogFar = 105 }: { quality: Quality; dim?: number; fogNear?: number; fogFar?: number }) {
  const shadows = quality !== "low";
  return (
    <>
      <SkyDome />
      <fog attach="fog" args={[SKY.fog, fogNear, fogFar]} />
      <hemisphereLight args={[SKY.hemiSky, SKY.hemiGround, 0.72 * dim]} />
      <ambientLight intensity={0.12 * dim} color="#c9d8e0" />
      {/* cool key from the front-left, high */}
      <directionalLight position={[-16, 26, 20]} intensity={0.8 * dim} color={SKY.key} castShadow={shadows}
        shadow-mapSize={quality === "high" ? [2048, 2048] : [1024, 1024]} shadow-bias={-0.0004} shadow-normalBias={0.03}
        shadow-camera-left={-24} shadow-camera-right={24} shadow-camera-top={24} shadow-camera-bottom={-24} shadow-camera-near={1} shadow-camera-far={90} />
      {/* warm rim from the horizon behind the city */}
      <directionalLight position={[8, 7, -40]} intensity={1.9 * dim} color={SKY.rim} />
      <Environment resolution={quality === "low" ? 64 : 128} frames={1}>
        <color attach="background" args={[SKY.upper]} />
        <Lightformer form="rect" intensity={2.2} color={SKY.horizon} position={[0, 2, -30]} scale={[90, 8, 1]} />
        <Lightformer form="rect" intensity={0.9} color={SKY.hemiSky} position={[0, 30, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[80, 80, 1]} />
      </Environment>
    </>
  );
}

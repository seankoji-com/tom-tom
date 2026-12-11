import {
  Color, CubeTexture, DirectionalLight, KeepStencilOp, Mesh, NotEqualStencilFunc, ShaderMaterial, UniformsLib,
  UniformsUtils, Vector3, type Camera, type Scene,
} from "three";
import type { Boat } from "../sim/boat";
import { COCKPIT_STENCIL, type Quality } from "./frame";
import { createRippleTexture } from "./water/detail";
import { waterFragment } from "./water/fragment";
import { createChop, createWaterGrid, gridStep, RIVER_HORIZON, waveVertex } from "./water/surface";
import { createWakeMask } from "./water/wake";

export interface WaterFrame {
  /** Seconds since page load; continuous, not reset by restarts. */
  time: number;
  /** Seconds since the previous rendered frame. */
  dt: number;
  wind: { speed: number; from: number };
  /** Player first, then rivals. Read-only. */
  boats: readonly Boat[];
  camera: Camera;
}

export interface WaterView {
  update(frame: WaterFrame): void;
  /** Water surface height in metres at a sim-space position and render time. */
  heightAt(x: number, z: number, time: number): number;
  dispose(): void;
}

export function createWater(scene: Scene, quality: Quality): WaterView {
  const geometry = createWaterGrid(quality);
  const chop = createChop(quality);
  const ripple = createRippleTexture();
  const wake = createWakeMask(quality);
  const sky = scene.environment;
  const hasCubemap = sky instanceof CubeTexture;
  const sun = scene.children.find((object) => object instanceof DirectionalLight);
  const sunDirection = new Vector3(-0.68, 0.62, -0.39).normalize();
  const defines: Record<string, number | string> = {
    WAVE_COUNT: chop.vectors.length,
    GRID_STEP: gridStep(quality).toFixed(6),
  };
  if (hasCubemap) defines.HAS_SKY = 1;
  if (quality === "high") defines.HIGH_QUALITY = 1;
  const uniforms = {
    ...UniformsUtils.clone(UniformsLib.lights),
    time: { value: 0 },
    sunDirection: { value: sunDirection },
    waves: { value: chop.vectors },
    phases: { value: chop.phases },
    downwind: { value: chop.wind },
    windStrength: { value: 1 },
    skyMap: { value: sky },
    skyMaxLod: { value: Math.max(0, (sky?.mipmaps.length ?? 1) - 1) },
    horizon: { value: new Color(RIVER_HORIZON) },
    subsurface: { value: new Color(0x596b57) },
    rippleMap: { value: ripple },
    wakeMap: { value: wake.texture },
    wakeOrigin: { value: wake.origin },
  };
  const material = new ShaderMaterial({
    uniforms,
    defines,
    lights: quality === "high",
    vertexShader: waveVertex,
    fragmentShader: waterFragment,
    // Skip pixels marked by a boat's cockpit lid so the sea never shows inside a hull.
    stencilWrite: true,
    stencilRef: COCKPIT_STENCIL,
    stencilFunc: NotEqualStencilFunc,
    stencilFail: KeepStencilOp,
    stencilZFail: KeepStencilOp,
    stencilZPass: KeepStencilOp,
  });
  const mesh = new Mesh(geometry, material);
  mesh.receiveShadow = quality === "high";
  mesh.frustumCulled = false; // The vertex shader positions the grid around the camera.
  scene.add(mesh);
  return {
    update(frame) {
      const { time, camera, wind } = frame;
      uniforms.time.value = time;
      uniforms.windStrength.value = Math.min(1.15, Math.max(0, wind.speed / 9));
      if (sun) sunDirection.copy(sun.position).sub(sun.target.position).normalize();
      chop.setWind(wind.from, wind.speed);
      chop.centre.copy(camera.position);
      wake.update(frame.boats, camera.position.x, camera.position.z, time);
    },
    heightAt: chop.heightAt,
    dispose() {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
      ripple.dispose();
      wake.texture.dispose();
    },
  };
}

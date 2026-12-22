import { unit } from "../sim/math";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { washAt, type Pass } from "../sim/wash";
import {
  ClampToEdgeWrapping, Color, CubeTexture, DataTexture, DirectionalLight, KeepStencilOp, LinearFilter, Mesh,
  NotEqualStencilFunc, RGFormat, ShaderMaterial, UniformsLib, UniformsUtils, Vector3, Vector4, type Camera,
  type ColorRepresentation, type Object3D, type Scene,
} from "three";
import type { Boat } from "../sim/boat";
import { GUST_PATCHES, GUST_RANGE, patchState, type GustField, type PatchState } from "../sim/gusts";
import { COCKPIT_STENCIL, type Quality } from "./frame";
import { createRippleTexture } from "./water/detail";
import { waterFragment } from "./water/fragment";
import { featherShoreMask, OPEN_WATER, type ShoreMask } from "./water/shore";
import { createChop, createWaterGrid, gridStep, RIVER_HORIZON, waveVertex } from "./water/surface";
import { createSlaps, type Slap } from "./water/slap";
import { createWakeMask } from "./water/wake";

export interface WaterFrame {
  waveScale?: number;
  /** Seconds since page load; continuous, not reset by restarts. */
  time: number;
  /** Seconds since the previous rendered frame. */
  dt: number;
  wind: { speed: number; from: number };
  /** Player first, then rivals. Read-only. */
  boats: readonly Boat[];
  camera: Camera;
  /** The race's gust and lull patches and the race time (tick × TICK) they are drawn at; null for a steady breeze. */
  gusts?: GustField | null;
  raceSeconds?: number;
  pass?: Pass | null;
  /** Waves that broke on a hull this frame, filled in by WaterView.update for the spray. */
  slaps?: readonly Slap[];
}

export type { ShoreMask } from "./water/shore";

export interface WaterLook {
  reflections?: boolean;
  /** Colour the water fades to in the distance. */
  horizon?: ColorRepresentation;
  /** Colour under the surface. */
  body?: ColorRepresentation;
}

export interface WaterView {
  update(frame: WaterFrame): void;
  /** Tells the water where the banks are. Without it the whole river is treated as open water. */
  setShore(mask: ShoreMask): void;
  /** Marks the cached reflection skip-list stale after scene-graph changes (environment load or fleet rebuild). */
  invalidateReflectCache(): void;
  /** Water surface height in metres at a sim-space position and render time. */
  heightAt(x: number, z: number, time: number): number;
  /** Slope of the water a hull sits on at a sim-space position and heading: rise per metre toward the bow and starboard. */
  slopeAt(x: number, z: number, heading: number, time: number): { fore: number; side: number };
  dispose(): void;
}

/** Fills the shaders' gust uniforms from the sim's own patch states, so the water shows the breeze the boats feel. */
export function setGustUniforms(uniforms: { gustPatches: { value: Vector4[] }; gustRange: { value: number } },
  field: GustField | null, seconds: number, scratch: PatchState[] = []) {
  uniforms.gustRange.value = field ? GUST_RANGE : 0;
  if (!field) return;
  patchState(field, seconds, scratch).forEach((s, i) =>
    uniforms.gustPatches.value[i].set(s.x, s.z, s.inverseRadiusSquared, s.amplitude));
}

function shoreTexture(data: Uint8Array, width: number, height: number) {
  const texture = new DataTexture(data, width, height, RGFormat);
  texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function createWater(scene: Scene, quality: Quality, look: WaterLook = {}): WaterView {
  const study = !!look.reflections;
  const geometry = createWaterGrid(quality, study);
  const chop = createChop(quality, study);
  const ripple = createRippleTexture();
  const wake = createWakeMask(quality);
  const sky = scene.environment;
  const hasCubemap = sky instanceof CubeTexture;
  const sun = scene.children.find((object) => object instanceof DirectionalLight);
  const sunDirection = new Vector3(-0.68, 0.62, -0.39).normalize();
  const defines: Record<string, number | string> = {
    WAVE_COUNT: chop.vectors.length,
    GRID_STEP: gridStep(quality, study).toFixed(6),
  };
  if (hasCubemap) defines.HAS_SKY = 1;
  if (quality === "high") defines.HIGH_QUALITY = 1;
  // Low quality adds up only the four longest waves, so its crests bunch up less: by 1.29, root mean square.
  defines.FOLD_GAIN = quality === "high" ? "1.0" : "1.29";
  // Open water until setShore is called: far from any bank, no shelter.
  let shore = shoreTexture(new Uint8Array(OPEN_WATER), 1, 1);
  let pass: Pass | null = null;
  const uniforms = {
    motor: { value: new Vector4(0, 0, 0, 0) },
    ...UniformsUtils.clone(UniformsLib.lights),
    ...UniformsUtils.clone(UniformsLib.fog),
    time: { value: 0 },
    sunDirection: { value: sunDirection },
    waves: { value: chop.vectors },
    phases: { value: chop.phases },
    downwind: { value: chop.wind },
    windStrength: { value: 1 },
    skyMap: { value: sky },
    skyMaxLod: { value: Math.max(0, (sky?.mipmaps.length ?? 1) - 1) },
    horizon: { value: new Color(look.horizon ?? RIVER_HORIZON) },
    subsurface: { value: new Color(look.body ?? 0x596b57) },
    shoreMap: { value: shore },
    shoreRect: { value: new Vector4(0, 0, 1, 1) },
    shoreRange: { value: 48 },
    bankReflection: { value: new Color(0x2c3b27) },
    rippleMap: { value: ripple },
    wakeMap: { value: wake.texture },
    wakeOrigin: { value: wake.origin },
    gustPatches: { value: Array.from({ length: GUST_PATCHES }, () => new Vector4()) },
    gustRange: { value: 0 },
    hull: { value: new Vector4(0, 0, 0, -1) },
    hullWash: { value: new Vector4() },
    slaps: { value: [] as Vector4[] },
  };
  const patches: PatchState[] = [];
  const material = new ShaderMaterial({
    uniforms,
    defines,
    lights: quality === "high",
    // Haze follows the scene's fog, so the water recedes with the hills behind it.
    fog: scene.fog !== null,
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
  // Only borrow the mirror's clipped camera pass. The displaced grid draws the result.
  // Skipping non-reflective details (42 skinned sailors, ropes, cockpit lids, particles, distant rivals)
  // cuts reflection draw calls in half, allowing 4× sharper 512×288 planar river reflections for less CPU time.
  const mirror = look.reflections && quality === "high" ? new Reflector(geometry, {
    textureWidth: 512, textureHeight: 288, multisample: 0,
  }) : null;
  const REFLECT_SKIP = new Set(["shore-boulders", "house-trim", "far-water", "riverside-scrub"]);
  let reflectDirty = true;
  const cachedSkip: Object3D[] = [];
  const cachedRivals: { obj: Object3D; maxDistSq: number }[] = [];
  const hiddenScratch: Object3D[] = [];
  const refreshReflectCache = (renderScene: Scene) => {
    cachedSkip.length = 0;
    cachedRivals.length = 0;
    renderScene.traverse((obj) => {
      if (obj === mesh) return;
      if (REFLECT_SKIP.has(obj.name) || obj.userData.noReflect) {
        cachedSkip.push(obj);
      } else if (typeof obj.userData.rivalReflectDist === "number") {
        const d = obj.userData.rivalReflectDist as number;
        cachedRivals.push({ obj, maxDistSq: d * d });
      }
    });
    reflectDirty = false;
  };
  if (mirror) {
    mirror.rotation.x = -Math.PI / 2;
    mirror.updateMatrixWorld();
    material.defines.RIVER_MIRROR = 1;
    material.uniforms.riverMap = { value: mirror.getRenderTarget().texture };
    material.uniforms.riverMatrix = (mirror.material as ShaderMaterial).uniforms.textureMatrix;
    // Redraw the mirror every frame. A mirror kept for a few frames is seen from where the camera was, so the
    // reflections jump each time it catches up, several times a second while the boat moves.
    mesh.onBeforeRender = (renderer, renderScene, camera, ...rest) => {
      if (reflectDirty) refreshReflectCache(renderScene);
      hiddenScratch.length = 0;
      for (let i = 0; i < cachedSkip.length; i++) {
        const obj = cachedSkip[i];
        if (obj.visible) {
          hiddenScratch.push(obj);
          obj.visible = false;
        }
      }
      const cx = camera.position.x, cz = camera.position.z;
      for (let i = 0; i < cachedRivals.length; i++) {
        const entry = cachedRivals[i];
        const obj = entry.obj;
        if (!obj.visible) continue;
        const dx = obj.position.x - cx, dz = obj.position.z - cz;
        if (dx * dx + dz * dz > entry.maxDistSq) {
          hiddenScratch.push(obj);
          obj.visible = false;
        }
      }
      mesh.visible = false;
      try {
        mirror.onBeforeRender(renderer, renderScene, camera, ...rest);
      } finally {
        mesh.visible = true;
        for (let i = 0; i < hiddenScratch.length; i++) hiddenScratch[i].visible = true;
        hiddenScratch.length = 0;
      }
    };
  }
  const heightAt = (x: number, z: number, time: number) => {
    const wave = pass && washAt(pass, { x, z, heading: 0 });
    return chop.heightAt(x, z, time) + 0.22 * (wave?.strength ?? 0);
  };
  const slaps = createSlaps(heightAt);
  uniforms.slaps.value = slaps.patches;
  mesh.receiveShadow = quality === "high";
  mesh.frustumCulled = false; // The vertex shader positions the grid around the camera.
  scene.add(mesh);
  return {
    update(frame) {
      const { time, camera, wind } = frame;
      uniforms.time.value = time;
      pass = frame.pass ?? null;
      if (pass) {
        const f = unit(pass.heading);
        uniforms.motor.value.set(pass.x - f.x * pass.stern, -pass.z + f.z * pass.stern, f.x, -f.z);
      } else uniforms.motor.value.set(0, 0, 0, 0);
      uniforms.windStrength.value = Math.min(1.15, Math.max(0, wind.speed / 9));
      if (sun) sunDirection.copy(sun.position).sub(sun.target.position).normalize();
      chop.setWind(wind.from, wind.speed, frame.waveScale);
      chop.centre.copy(camera.position);
      wake.update(frame.boats, camera.position.x, camera.position.z, time);
      setGustUniforms(uniforms, frame.gusts ?? null, frame.raceSeconds ?? 0, patches);
      frame.slaps = slaps.update(frame.boats, camera.position.x, camera.position.z, time, frame.dt);
      // The player's hull, for the water that laps, breaks and spreads around it.
      const boat = frame.boats[0];
      if (boat) {
        const ahead = unit(boat.heading);
        uniforms.hull.value.set(boat.x, -boat.z, ahead.x, -ahead.z);
        const afloat = !boat.wreck && !(boat.recover > 0);
        uniforms.hullWash.value.set(heightAt(boat.x, boat.z, time), Math.min(1, boat.speed / 2.6), afloat ? 1 : 0,
          slaps.patches.some(patch => patch.z > 0) ? 1 : 0);
      } else uniforms.hullWash.value.set(0, 0, 0, 0);
    },
    heightAt,
    slopeAt(x, z, heading, time) {
      const slope = chop.slopeAt(x, z, heading, time);
      if (pass) {
        const { x: fx, z: fz } = unit(heading);
        const wash = (fore: number, side: number) =>
          0.22 * (washAt(pass!, { x: x + fx * fore + fz * side, z: z + fz * fore - fx * side, heading: 0 })?.strength ?? 0);
        slope.fore += (wash(0.9, 0) - wash(-0.9, 0)) / 1.8;
        slope.side += wash(0, 0.5) - wash(0, -0.5);
      }
      return slope;
    },
    setShore(mask) {
      shore.dispose();
      // The mask's border is blended to open water so its edges leave no seam (./water/shore.ts).
      shore = shoreTexture(featherShoreMask(mask), mask.width, mask.height);
      uniforms.shoreMap.value = shore;
      uniforms.shoreRect.value.set(mask.west, mask.south, 1 / (mask.width * mask.cell), 1 / (mask.height * mask.cell));
      uniforms.shoreRange.value = mask.distanceRange;
    },
    invalidateReflectCache() {
      reflectDirty = true;
    },
    dispose() {
      scene.remove(mesh);
      mirror?.dispose();
      geometry.dispose();
      material.dispose();
      ripple.dispose();
      shore.dispose();
      wake.texture.dispose();
    },
  };
}

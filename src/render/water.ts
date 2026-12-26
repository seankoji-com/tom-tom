import { difference, unit, wrap } from "../sim/math";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { passBeam, washAt, type Pass } from "../sim/wash";
import {
  ClampToEdgeWrapping, Color, CubeTexture, DataTexture, DirectionalLight, KeepStencilOp, LinearFilter,
  LinearMipmapLinearFilter, Mesh, MirroredRepeatWrapping, NotEqualStencilFunc, Quaternion, RGFormat, ShaderMaterial, UniformsLib, UniformsUtils, Vector3, Vector4, Vector2, Group, type Camera,
  type ColorRepresentation, type Object3D, type PerspectiveCamera, type Scene, type WebGLRenderer,
} from "three";
import type { Boat } from "../sim/boat";
import { GUST_RANGE, patchState, type GustField, type PatchState } from "../sim/gusts";
import { COCKPIT_STENCIL, type Quality } from "./frame";
import { createRippleTexture, RIPPLE_SPAN } from "./water/detail";
import { createFoamTexture } from "./water/foam";
import { FLOATS, waterFragment } from "./water/fragment";
import { createBowCurls } from "./water/bow-curl";
import { createGustMap } from "./water/gust-map";
import { createLeeMap } from "./water/lee-map";
import { createHullWater } from "./water/hull-wave";
import { featherShoreMask, OPEN_WATER, type ShoreMask } from "./water/shore";
import { createChop, createWaterGrid, FOLD_GAIN, gridStep, RIVER_HORIZON, waveVertex } from "./water/surface";
import { createSlaps, type Slap } from "./water/slap";
import { createWakeMask } from "./water/wake";
import { RIDGE } from "./water/wash";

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
  /** Whether the sails take the breeze from the water behind them (sim castsShadows). */
  lees?: boolean;
  pass?: Pass | null;
  /** Buoys and moored boats, in sim metres and compass degrees: half their length and half their beam at the waterline. */
  floats?: readonly { x: number; z: number; heading: number; length: number; beam: number }[];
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
  /** Draws what the river mirrors, when it is due. Call it before each render of the scene, with the same camera. */
  reflect(renderer: WebGLRenderer, camera: PerspectiveCamera): void;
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

/** How far the camera may move and turn in one frame before the mirror has to be drawn for it afresh. */
const MIRROR_HOLD = { metres: 0.25, radians: 0.02 };

function shoreTexture(data: Uint8Array, width: number, height: number) {
  const texture = new DataTexture(data, width, height, RGFormat);
  texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** Degrees the breeze may shift before the waves turn with it: more than it does in a race. */
const WAVE_HOLD = 8;

export function createWater(scene: Scene, quality: Quality, look: WaterLook = {}): WaterView {
  const study = !!look.reflections;
  const geometry = createWaterGrid(quality, study);
  const chop = createChop(quality, study);
  // How many times its width the sampler follows a pixel along the water.
  const rippleReach = quality === "high" ? 4 : 1;
  const ripple = createRippleTexture(rippleReach);
  const foam = createFoamTexture();
  const wake = createWakeMask(quality);
  const gusts = createGustMap();
  const lees = createLeeMap();
  // The sky as drawn behind everything, clouds and all (../world.ts).
  const sky = scene.background instanceof CubeTexture ? scene.background : null;
  const sun = scene.children.find((object) => object instanceof DirectionalLight);
  const sunDirection = new Vector3(-0.68, 0.62, -0.39).normalize();
  const defines: Record<string, number | string> = {
    WAVE_COUNT: chop.vectors.length,
    RIPPLE_SPAN: RIPPLE_SPAN.toFixed(3),
    RIPPLE_REACH: rippleReach.toFixed(1),
    GRID_STEP: gridStep(quality, study).toFixed(6),
  };
  if (sky) defines.HAS_SKY = 1;
  if (quality === "high") defines.HIGH_QUALITY = 1;
  defines.FOLD_GAIN = FOLD_GAIN[quality].toFixed(3);
  // Open water until setShore is called: far from any bank, no shelter.
  let shore = shoreTexture(new Uint8Array(OPEN_WATER), 1, 1);
  let pass: Pass | null = null;
  const uniforms = {
    motor: { value: new Vector4(0, 0, 0, 0) },
    ...UniformsUtils.clone(UniformsLib.lights),
    ...UniformsUtils.clone(UniformsLib.fog),
    time: { value: 0 },
    drift: { value: 0 },
    sunDirection: { value: sunDirection },
    waves: { value: chop.vectors },
    phases: { value: chop.phases },
    downwind: { value: chop.wind },
    windStrength: { value: 1 },
    sunLight: { value: new Color(0xfff0dc).multiplyScalar(3) },
    skyMap: { value: sky },
    skySize: { value: quality === "high" ? 1024 : 256 },
    horizon: { value: new Color(look.horizon ?? RIVER_HORIZON) },
    subsurface: { value: new Color(look.body ?? 0x2f4a48) },
    shoreMap: { value: shore },
    shoreRect: { value: new Vector4(0, 0, 1, 1) },
    shoreRange: { value: 48 },
    bankReflection: { value: new Color(0x2c3b27) },
    rippleMap: { value: ripple },
    foamMap: { value: foam },
    wakeMap: { value: wake.texture },
    wakeOrigin: { value: wake.origin },
    gustMap: { value: gusts.texture },
    gustRange: { value: 0 },
    leeMap: { value: lees.texture },
    leeOrigin: { value: lees.origin },
    leeing: { value: false },
    hulls: { value: [] as Vector4[] },
    hullSpan: { value: new Vector2() },
    hullRun: { value: [] as number[] },
    hullStates: { value: [] as Vector4[] },
    hullPort: { value: [] as Vector4[] },
    hullStarboard: { value: [] as Vector4[] },
    slaps: { value: [] as Vector4[] },
    slapped: { value: false },
    floats: { value: Array.from({ length: FLOATS }, () => new Vector4()) },
    floatSizes: { value: Array.from({ length: FLOATS }, () => new Vector2()) },
    floatSpan: { value: new Vector2() },
    motorHull: { value: new Vector2(1, 1) },
  };
  const patches: PatchState[] = [];
  let lastTime = 0;
  let waveFrom = NaN;
  const surface = (motor: boolean) => new ShaderMaterial({
    uniforms,
    defines: motor ? { ...defines, MOTOR: 1 } : defines,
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
  // One shader for the quiet river and another for the few seconds a powerboat's wash is on it, which costs a good deal
  // more to work out. Both are in the scene from the start, so both are compiled before the race.
  const quiet = new Mesh(geometry, surface(false)), washed = new Mesh(geometry, surface(true));
  const sheets = [quiet, washed];
  const show = (shown: boolean) => {
    quiet.visible = shown && !pass;
    washed.visible = shown && !!pass;
  };
  // Only borrow the mirror's clipped camera pass. The displaced grid draws the result.
  // Skipping non-reflective details (42 skinned sailors, ropes, cockpit lids, particles, distant rivals)
  // cuts reflection draw calls in half, allowing 512×288 planar river reflections for less CPU time.
  const mirror = look.reflections && quality === "high" ? new Reflector(geometry, {
    textureWidth: 512, textureHeight: 288, multisample: 0,
  }) : null;
  // By the start of their names, as the scenery is split into sections: detail too fine for this picture to hold.
  const REFLECT_SKIP = ["shore-boulders", "house-trim", "far-water", "riverside-scrub", "leaf-clumps", "waterfront-jetties"];
  let reflectDirty = true;
  const cachedSkip: Object3D[] = [];
  /** Plain stand-ins that only the mirror draws. */
  const cachedOnly: Object3D[] = [];
  const cachedRivals: { obj: Object3D; maxDistSq: number }[] = [];
  const hiddenScratch: Object3D[] = [];
  const noGroup = new Group();
  const clearColour = new Color();
  const refreshReflectCache = (renderScene: Scene) => {
    cachedSkip.length = 0;
    cachedOnly.length = 0;
    cachedRivals.length = 0;
    renderScene.traverse((obj) => {
      if (obj === quiet || obj === washed) return;
      if (obj.userData.onlyReflect) cachedOnly.push(obj);
      else if (obj.userData.noReflect || REFLECT_SKIP.some((name) => obj.name.startsWith(name))) {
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
    // Smaller copies of the picture, for the blur a breeze puts on it.
    const picture = mirror.getRenderTarget().texture;
    picture.generateMipmaps = true;
    picture.minFilter = LinearMipmapLinearFilter;
    // A ripple at the edge of the screen can reflect what is just past it: near enough the same as what is just inside.
    picture.wrapS = picture.wrapT = MirroredRepeatWrapping;
    for (const { material } of sheets) material.defines.RIVER_MIRROR = 1;
    Object.assign(uniforms, { riverMap: { value: picture }, riverMatrix: (mirror.material as ShaderMaterial).uniforms.textureMatrix });
  }
  // Redraw the mirror every other frame. It is looked up by where its camera stood, so what it shows stays put on the
  // river in between, and a boat has moved a few centimetres. Kept for longer, or while the camera swings or jumps, the
  // reflections would be seen to catch up, so then it is redrawn at once.
  const mirroredFrom = { place: new Vector3(Infinity, 0, 0), turn: new Quaternion() };
  let kept = false;
  const stillGood = (camera: PerspectiveCamera) => {
    kept = !kept && camera.position.distanceToSquared(mirroredFrom.place) < MIRROR_HOLD.metres ** 2
      && camera.quaternion.angleTo(mirroredFrom.turn) < MIRROR_HOLD.radians;
    if (!kept) {
      mirroredFrom.place.copy(camera.position);
      mirroredFrom.turn.copy(camera.quaternion);
    }
    return kept;
  };
  // It is drawn ahead of the picture, not from the water's onBeforeRender: a render inside a render has lights of its
  // own in three, so every lit material would look its program up again twice a frame, and the picture's own pass
  // would be broken in two.
  const reflect = (renderer: WebGLRenderer, camera: PerspectiveCamera) => {
    if (mirror && !stillGood(camera)) {
      if (reflectDirty) refreshReflectCache(scene);
      camera.updateMatrixWorld();
      hiddenScratch.length = 0;
      for (const obj of cachedOnly) obj.visible = true;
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
      show(false);
      // The shadows are the picture's to draw, with everything hidden from the mirror casting one.
      const shadowsDue = renderer.shadowMap.needsUpdate;
      renderer.shadowMap.needsUpdate = false;
      // The water looks the sky up for itself, sharper than this picture is. The picture is see-through there.
      const { background } = scene;
      const clearAlpha = renderer.getClearAlpha();
      if (sky) {
        scene.background = null;
        renderer.getClearColor(clearColour);
        renderer.setClearColor(0x000000, 0);
      }
      try {
        mirror.onBeforeRender(renderer, scene, camera, mirror.geometry, mirror.material as ShaderMaterial, noGroup);
      } finally {
        renderer.shadowMap.needsUpdate = shadowsDue;
        scene.background = background;
        if (sky) renderer.setClearColor(clearColour, clearAlpha);
        show(true);
        for (const obj of cachedOnly) obj.visible = false;
        for (let i = 0; i < hiddenScratch.length; i++) hiddenScratch[i].visible = true;
        hiddenScratch.length = 0;
      }
    }
  };
  // As the shader rounds the ridges of a wash off (./water/wash.ts).
  const rounded = (t: number) => t * t * (3 - 2 * t);
  const heightAt = (x: number, z: number, time: number) => {
    const wave = pass && washAt(pass, { x, z, heading: 0 });
    return chop.heightAt(x, z, time) + RIDGE * rounded(wave?.strength ?? 0);
  };
  const slaps = createSlaps(heightAt);
  uniforms.slaps.value = slaps.patches;
  const hulls = createHullWater(heightAt, quality === "high");
  uniforms.hulls.value = hulls.places;
  uniforms.hullSpan.value = hulls.span;
  uniforms.hullRun.value = hulls.runs;
  uniforms.hullStates.value = hulls.states;
  uniforms.hullPort.value = hulls.port;
  uniforms.hullStarboard.value = hulls.starboard;
  const curls = quality === "high"
    ? createBowCurls(scene, hulls, heightAt, { foam, sunDirection, sunLight: uniforms.sunLight.value, body: uniforms.subsurface.value }) : null;
  for (const mesh of sheets) {
    mesh.receiveShadow = quality === "high";
    mesh.frustumCulled = false; // The vertex shader positions the grid around the camera.
    scene.add(mesh);
  }
  show(true);
  return {
    update(frame) {
      const { time, camera, wind } = frame;
      uniforms.time.value = time;
      pass = frame.pass ?? null;
      if (pass) {
        const f = unit(pass.heading);
        uniforms.motor.value.set(pass.x - f.x * pass.stern, -pass.z + f.z * pass.stern, f.x, -f.z);
        uniforms.motorHull.value.set(2 * pass.stern, passBeam(pass));
      } else uniforms.motor.value.set(0, 0, 0, 0);
      show(true);
      uniforms.windStrength.value = Math.min(1.15, Math.max(0, wind.speed / 9));
      const passed = time - lastTime;
      if (passed > 0 && passed < 1) uniforms.drift.value += passed * uniforms.windStrength.value;
      lastTime = time;
      if (sun) {
        sunDirection.copy(sun.position).sub(sun.target.position).normalize();
        uniforms.sunLight.value.copy(sun.color).multiplyScalar(sun.intensity);
      }
      // The waves keep their heading while the breeze shifts a few degrees about it. Turned with every shift, all the
      // water would swing round the middle of the river, faster than a boat sails out at the far marks.
      const shift = difference(wind.from, waveFrom);
      if (!(Math.abs(shift) <= WAVE_HOLD)) waveFrom = Number.isNaN(shift) ? wind.from : wrap(wind.from - Math.sign(shift) * WAVE_HOLD);
      chop.setWind(waveFrom, wind.speed, frame.waveScale);
      chop.centre.copy(camera.position);
      wake.update(frame.boats, camera.position.x, camera.position.z, time);
      // The water shows the breeze the boats feel: the patches come from the sim's own numbers.
      uniforms.gustRange.value = frame.gusts ? GUST_RANGE : 0;
      if (frame.gusts) gusts.update(patchState(frame.gusts, frame.raceSeconds ?? 0, patches));
      frame.slaps = slaps.update(frame.boats, camera.position.x, camera.position.z, time, frame.dt);
      uniforms.slapped.value = slaps.patches.some(patch => patch.z > 0);
      hulls.update(frame.boats, camera, time);
      curls?.update(time);
      uniforms.leeing.value = !!frame.lees && lees.update(frame.boats, wind.from, camera.position.x, camera.position.z);
      // The nearest few, which are all that are close enough to see where they meet the water.
      const away = (float: { x: number; z: number }) => Math.hypot(float.x - camera.position.x, -float.z - camera.position.z);
      const near = (frame.floats ?? []).filter(float => away(float) < 100).sort((a, b) => away(a) - away(b));
      const span = uniforms.floatSpan.value.set(Infinity, 0);
      for (let i = 0; i < FLOATS; i++) {
        const float = near[i];
        uniforms.floatSizes.value[i].set(float?.length ?? 0, float?.beam ?? 0);
        if (!float) continue;
        const reach = float.length + 1.6, off = Math.hypot(away(float), camera.position.y);
        span.set(Math.min(span.x, off - reach), Math.max(span.y, off + reach));
        const ahead = unit(float.heading);
        uniforms.floats.value[i].set(float.x, -float.z, ahead.x, -ahead.z);
      }
      if (!near.length) span.set(0, 0);
    },
    reflect,
    heightAt,
    slopeAt(x, z, heading, time) {
      const slope = chop.slopeAt(x, z, heading, time);
      if (pass) {
        const { x: fx, z: fz } = unit(heading);
        const wash = (fore: number, side: number) =>
          RIDGE * rounded(washAt(pass!, { x: x + fx * fore + fz * side, z: z + fz * fore - fx * side, heading: 0 })?.strength ?? 0);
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
      scene.remove(...sheets);
      mirror?.dispose();
      geometry.dispose();
      for (const { material } of sheets) material.dispose();
      ripple.dispose();
      foam.dispose();
      gusts.texture.dispose();
      lees.texture.dispose();
      curls?.dispose();
      shore.dispose();
      wake.texture.dispose();
    },
  };
}

// Sky, light, the Lane Cove River scenery and the course marks.
// The far bank used to be a photo wrapped on a cylinder; it is now modelled in 3D from open
// map and elevation data (see ./environment and docs/CREDITS-environment.md).
import {
  ACESFilmicToneMapping, Color, CubeCamera, DirectionalLight, FogExp2, Group, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, MeshBasicMaterial,
  UnsignedByteType, Vector3, HemisphereLight, PMREMGenerator, Scene, SRGBColorSpace, WebGLCubeRenderTarget, WebGLRenderer,
} from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { coursePoint, markPoint, RACE_MARKS, RIVER_COURSE, startLine } from "../sim/boat";
import { MeshBuilder } from "./environment/build";
import { createEnvironment, type Environment } from "./environment";
import { lightingFor, type Lighting, type TimeOfDay } from "./environment/sun";
import { toWorld, type Quality } from "./frame";
import { FINISH_FLAG, startBuoy, turningMark } from "./marks";
import { horizonHaze, useHaze } from "./haze";
import { lightFor } from "./picture";

export interface World {
  scene: Scene;
  sun: DirectionalLight;
  /** Sun position and colours for the chosen time of day. */
  lighting: Lighting;
  /** The river banks, trees, houses, club and moorings; loads shortly after start-up. */
  environment: Environment;
  /** Keeps the sun's shadow camera centred on the player. */
  follow(x: number, z: number, time: number): void;
  /**
   * The shadows are drawn every few frames. Call `keepShadow` after a frame that drew them, and `carryShadow` before
   * one that does not: the shadow goes along with the player's boat, rather than wait on the water and catch up.
   */
  keepShadow(): void;
  carryShadow(): void;
  markBobs: { mesh: Group; phase: number }[];
}

export function configureRenderer(renderer: WebGLRenderer, quality: Quality, pixelRatio?: number) {
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.55;
  renderer.shadowMap.enabled = quality === "high";
  renderer.setPixelRatio(pixelRatio ?? Math.min(window.devicePixelRatio, quality === "high" ? 1.5 : 1));
}

export function createWorld(renderer: WebGLRenderer, quality: Quality, time: TimeOfDay = "afternoon", riverStudy = false, developed = false): World {
  const lighting = lightingFor(time);
  if (riverStudy && time === "afternoon") {
    lighting.hazeDensity = 0.00091;
    lighting.waterHorizon = 0x6488a9;
    lighting.sunIntensity = 3.3;
  }
  renderer.toneMappingExposure = lighting.exposure;
  const scene = new Scene();
  scene.background = new Color(lighting.haze);
  // Aerial perspective: the far bank stays crisp, the hills behind it step back into haze.
  scene.fog = new FogExp2(lighting.haze, lighting.hazeDensity);
  // The haze is chosen as it looks on the screen. Drawn in open-ended light, it has to be as bright as looks that way.
  if (developed) lightFor(scene.fog.color, lighting.exposure, scene.fog.color);

  const sky = new Sky();
  sky.scale.setScalar(4000);
  const sunDirection = lighting.direction;
  const uniforms = sky.material.uniforms;
  uniforms.turbidity.value = lighting.turbidity;
  uniforms.rayleigh.value = lighting.rayleigh;
  uniforms.mieCoefficient.value = lighting.mie;
  uniforms.mieDirectionalG.value = 0.82;
  uniforms.sunPosition.value.copy(sunDirection);
  uniforms.cloudCoverage.value = time === "afternoon" ? 0.58 : 0.54;
  uniforms.cloudScale.value = .00055;
  uniforms.cloudDensity.value = 0.91;
  uniforms.cloudSpeed.value = 0.000001;
  if (riverStudy && time === "afternoon") {
    uniforms.cloudCoverage.value = 0.43;
    uniforms.cloudScale.value = 0.00057;
    sky.material.fragmentShader = sky.material.fragmentShader
      .replace("i < 4", "i < 7")
      .replace("direction.y * elevation", "(direction.y + 0.085) * elevation")
      .replace("texColor = mix( texColor, cloudAerial, alpha );", `
        float altitude = smoothstep(0.0, 0.52, direction.y);
        vec3 blue = mix(vec3(0.84, 1.16, 1.66), vec3(0.05, 0.30, 0.90), sqrt(altitude));
        float sunDot = max(0.0, dot(direction, vSunDirection));
        // Warm golden solar aureole and sunlit atmospheric scatter toward the sun.
        vec3 aureole = vec3(1.15, 0.88, 0.52) * (0.28 * pow(sunDot, 10.0) + 0.55 * pow(sunDot, 72.0)) * (1.0 - 0.55 * altitude);
        // Sample towards the sun for a bright windward rim and a slate underside.
        float occlusion = fbm(cloudUV * 1000.0 + vSunDirection.xz * 0.24, evolve);
        float shadeCloud = smoothstep(-0.2, 0.85, occlusion + depth * 0.4);
        float silverLining = pow(sunDot, 5.0) * (1.0 - smoothstep(0.25, 0.85, depth)) * 0.95;
        vec3 cumulus = mix(vec3(3.4, 3.5, 3.72), vec3(0.42, 0.56, 0.84), shadeCloud) + vec3(1.1, 0.95, 0.72) * silverLining;
        alpha *= smoothstep(0.02, 0.21, direction.y) * smoothstep(0.0, 0.16, depth);
        texColor = mix(blue + aureole, cumulus, alpha) + sundiscColor * (1.0 - alpha);
      `);
  } else if (time === "afternoon") {
    // Deep blue overhead with a softer band of marine haze above the far bank.
    sky.material.fragmentShader = sky.material.fragmentShader.replace("#include <colorspace_fragment>", `
      #include <colorspace_fragment>
      float blue = smoothstep(0.0, 0.40, direction.y);
      gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.31, 0.51, 0.78),
        blue * (1.0 - 0.84 * smoothstep(0.78, 0.98, gl_FragColor.r)));
    `);
  }

  // Environment lighting from the sky so water and sail pick up real reflections.
  const pmrem = new PMREMGenerator(renderer);
  const envScene = new Scene();
  envScene.add(sky.clone());
  scene.environment = pmrem.fromScene(envScene, 0).texture;
  pmrem.dispose();
  if (riverStudy) {
    // Bake the 7-octave procedural sky once into a cubemap so main + reflection passes
    // sample a single texture instead of running 14 FBM octaves per sky pixel every frame.
    const halfFloat = renderer.extensions.has("EXT_color_buffer_half_float")
      || (renderer.capabilities.isWebGL2 && renderer.extensions.has("EXT_color_buffer_float"));
    // Baked once at startup (zero ongoing per-frame cost): 1024px per face gives crisp clouds & reflections.
    const skyTarget = new WebGLCubeRenderTarget(quality === "high" ? 1024 : 256, {
      type: halfFloat ? HalfFloatType : UnsignedByteType,
      // Smaller copies for the water, whose ripples blur the sky they mirror.
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      generateMipmaps: true,
      depthBuffer: false,
      stencilBuffer: false,
    });
    const cubeCam = new CubeCamera(1, 10000, skyTarget);
    cubeCam.update(renderer, envScene);
    sky.geometry.dispose();
    sky.material.dispose();
    scene.background = skyTarget.texture;
    if (developed) {
      const haze = horizonHaze(renderer, skyTarget.texture, sunDirection);
      (scene.fog as FogExp2).color.copy(haze.away);
      // Haze mixed into open-ended light tells sooner than it did over the finished picture.
      (scene.fog as FogExp2).density *= 0.82;
      useHaze(haze, haze.away, sunDirection);
    }
    scene.add(northSydney());
  } else {
    scene.add(sky, northSydney());
  }

  scene.add(new HemisphereLight(lighting.skyColour, lighting.groundColour, lighting.hemisphere));
  const sun = new DirectionalLight(lighting.sunColour, lighting.sunIntensity);
  sun.position.copy(sunDirection).multiplyScalar(80);
  sun.castShadow = quality === "high";
  // 1024² soft PCF shadow map over a 10 m radius keeps boat, sail and sailor shadows crisp (~2 cm/texel). Only boats
  // and marks take shadows, and those further off are too small to show them.
  const shadowSize = 1024;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  if (riverStudy && renderer.shadowMap.enabled) {
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
  }
  const range = 10;
  Object.assign(sun.shadow.camera, { left: -range, right: range, top: range, bottom: -range, near: 1, far: 200 });
  // Small, with the offset taken along the surface instead, so shade starts where a boot or a hip touches.
  sun.shadow.bias = -0.00012;
  sun.shadow.normalBias = 0.022;
  sun.shadow.radius = 2.5;
  scene.add(sun, sun.target);

  const environment = createEnvironment(scene, quality, lighting, riverStudy);
  const markBobs = addMarks(scene, quality, riverStudy);
  const shadowAt = new Vector3(), shadowKept = new Matrix4(), carried = new Matrix4();
  let shadowDrawn = false;

  return {
    scene,
    sun,
    lighting,
    environment,
    markBobs,
    follow(x, z, time) {
      uniforms.time.value = time;
      const centre = toWorld(x, z);
      sun.target.position.copy(centre);
      sun.position.copy(sunDirection).multiplyScalar(80).add(centre);
    },
    keepShadow() {
      shadowKept.copy(sun.shadow.matrix);
      shadowAt.copy(sun.target.position);
      shadowDrawn = true;
    },
    carryShadow() {
      if (!shadowDrawn) return;
      const { x, z } = sun.target.position;
      sun.shadow.matrix.multiplyMatrices(shadowKept, carried.makeTranslation(shadowAt.x - x, 0, shadowAt.z - z));
    },
  };
}

// A compressed, hazy silhouette beyond the eastern ridge. One draw for the whole cluster.
function northSydney() {
  const blocks = new MeshBuilder();
  const heights = [72, 91, 83, 122, 104, 151, 146, 99, 85, 134, 118, 78, 69, 94];
  heights.forEach((height, i) => {
    const bearing = (68 + i * 1.04) * Math.PI / 180;
    const distance = 1710 + (i * 71) % 170;
    const x = Math.sin(bearing) * distance, z = -Math.cos(bearing) * distance;
    const width = 24 + i * 11 % 16;
    const box = (y: number, w: number, h: number, colour: number) =>
      blocks.box(new Vector3(x, y, z), new Vector3(w, h, w * .78), .33, colour);
    box(height / 2, width, height, [0x526073, 0x727b88, 0x415369][i % 3]);
    // The ridge hides the lower floors. Keep a band on shorter towers too.
    const firstBand = Math.min(54, height * .8);
    for (let y = firstBand; y < height; y += 8) box(y, width + .6, 1.6, 0xa2aab1);
    box(height + 3, width * .56, 6, 0x677480);
    if (i === 5 || i === 9) box(height + 10, 1.3, 18, 0x627183);
  });
  return new Mesh(blocks.build(), new MeshBasicMaterial({ vertexColors: true }));
}

function addMarks(scene: Scene, quality: Quality, study: boolean) {
  const bobs: { mesh: Group; phase: number }[] = [];
  const place = (mesh: Group, x: number, z: number, phase: number) => {
    toWorld(x, z, 0, mesh.position);
    scene.add(mesh);
    bobs.push({ mesh, phase });
  };
  const pin = coursePoint(startLine.along, -startLine.halfWidth);
  const boat = coursePoint(startLine.along, startLine.halfWidth);
  const segments = quality === "high" ? 32 : 16;
  place(startBuoy(segments, undefined, study), pin.x, pin.z, 0);
  place(startBuoy(segments, undefined, study), boat.x, boat.z, 1.7);
  // Orange turning marks: enough buoys for the largest course (Full river's 6 marks); main.ts hides unused ones.
  const markCount = Math.max(RACE_MARKS.length, RIVER_COURSE.marks.length);
  for (let i = 0; i < markCount; i++) {
    const mark = markPoint(RACE_MARKS[i] ?? RIVER_COURSE.marks[i]);
    place(turningMark(segments, i + 1, study), mark.x, mark.z, 3.1 + 2.3 * i);
  }
  // The far end of a course's own finish line (finishPin), last: main.ts places and shows it for the course.
  place(startBuoy(segments, FINISH_FLAG, study), boat.x, boat.z, 5.3);
  return bobs;
}

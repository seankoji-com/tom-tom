// Sky, light, the Lane Cove River scenery and the course marks.
// The far bank used to be a photo wrapped on a cylinder; it is now modelled in 3D from open
// map and elevation data (see ./environment and docs/CREDITS-environment.md).
import {
  ACESFilmicToneMapping, Color, DirectionalLight, FogExp2, Group, Mesh, MeshBasicMaterial, Vector3, HemisphereLight, PMREMGenerator, Scene,
  SRGBColorSpace, WebGLRenderer,
} from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { coursePoint, markPoint, RACE_MARKS, startLine } from "../sim/boat";
import { MeshBuilder } from "./environment/build";
import { createEnvironment, type Environment } from "./environment";
import { lightingFor, type Lighting, type TimeOfDay } from "./environment/sun";
import { toWorld, type Quality } from "./frame";
import { FINISH_FLAG, startBuoy, turningMark } from "./marks";

export interface World {
  scene: Scene;
  sun: DirectionalLight;
  /** Sun position and colours for the chosen time of day. */
  lighting: Lighting;
  /** The river banks, trees, houses, club and moorings; loads shortly after start-up. */
  environment: Environment;
  /** Keeps the sun's shadow camera centred on the player. */
  follow(x: number, z: number, time: number): void;
  markBobs: { mesh: Group; phase: number }[];
}

export function configureRenderer(renderer: WebGLRenderer, quality: Quality, pixelRatio?: number) {
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.55;
  renderer.shadowMap.enabled = quality === "high";
  renderer.setPixelRatio(pixelRatio ?? Math.min(window.devicePixelRatio, quality === "high" ? 1.5 : 1));
}

export function createWorld(renderer: WebGLRenderer, quality: Quality, time: TimeOfDay = "afternoon"): World {
  const lighting = lightingFor(time);
  renderer.toneMappingExposure = lighting.exposure;
  const scene = new Scene();
  scene.background = new Color(lighting.haze);
  // Aerial perspective: the far bank stays crisp, the hills behind it step back into haze.
  scene.fog = new FogExp2(lighting.haze, lighting.hazeDensity);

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
  if (time === "afternoon") {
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
  scene.add(sky, northSydney());

  scene.add(new HemisphereLight(lighting.skyColour, lighting.groundColour, lighting.hemisphere));
  const sun = new DirectionalLight(lighting.sunColour, lighting.sunIntensity);
  sun.position.copy(sunDirection).multiplyScalar(80);
  sun.castShadow = quality === "high";
  // 1024² over an 18 m radius keeps boat shadows crisp (~3.5 cm/texel) at 4× fewer shadow pixels.
  sun.shadow.mapSize.set(1024, 1024);
  const range = 18;
  Object.assign(sun.shadow.camera, { left: -range, right: range, top: range, bottom: -range, near: 1, far: 200 });
  sun.shadow.bias = -0.0004;
  scene.add(sun, sun.target);

  const environment = createEnvironment(scene, quality, lighting);
  const markBobs = addMarks(scene, quality);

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

function addMarks(scene: Scene, quality: Quality) {
  const bobs: { mesh: Group; phase: number }[] = [];
  const place = (mesh: Group, x: number, z: number, phase: number) => {
    toWorld(x, z, 0, mesh.position);
    scene.add(mesh);
    bobs.push({ mesh, phase });
  };
  const pin = coursePoint(startLine.along, -startLine.halfWidth);
  const boat = coursePoint(startLine.along, startLine.halfWidth);
  const segments = quality === "high" ? 32 : 16;
  place(startBuoy(segments), pin.x, pin.z, 0);
  place(startBuoy(segments), boat.x, boat.z, 1.7);
  // The orange turning marks the laps go round, laid round the river's bend (RACE_MARKS).
  RACE_MARKS.forEach((course, i) => {
    const mark = markPoint(course);
    place(turningMark(segments, i + 1), mark.x, mark.z, 3.1 + 2.3 * i);
  });
  // The far end of a course's own finish line (finishPin), last: main.ts places and shows it for the course.
  place(startBuoy(segments, FINISH_FLAG), boat.x, boat.z, 5.3);
  return bobs;
}

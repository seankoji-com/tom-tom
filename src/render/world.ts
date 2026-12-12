// Sky, light, the Lane Cove River scenery and the course marks.
// The far bank used to be a photo wrapped on a cylinder; it is now modelled in 3D from open
// map and elevation data (see ./environment and docs/CREDITS-environment.md).
import {
  ACESFilmicToneMapping, Color, DirectionalLight, FogExp2, Group, HemisphereLight, PMREMGenerator, Scene,
  SRGBColorSpace, WebGLRenderer,
} from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { coursePoint, markPoint, RACE_MARKS, startLine } from "../sim/boat";
import { createEnvironment, type Environment } from "./environment";
import { lightingFor, type Lighting, type TimeOfDay } from "./environment/sun";
import { toWorld, type Quality } from "./frame";
import { startBuoy, turningMark } from "./marks";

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

export function configureRenderer(renderer: WebGLRenderer, quality: Quality) {
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.55;
  renderer.shadowMap.enabled = quality === "high";
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality === "high" ? 2 : 1));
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
  uniforms.cloudCoverage.value = time === "afternoon" ? 0.61 : 0.54;
  uniforms.cloudDensity.value = 0.72;
  uniforms.cloudSpeed.value = 0.000001;
  if (time === "afternoon") {
    // Deep blue overhead with a softer band of marine haze above the far bank.
    sky.material.fragmentShader = sky.material.fragmentShader.replace("#include <colorspace_fragment>", `
      #include <colorspace_fragment>
      float blue = smoothstep(0.0, 0.40, direction.y);
      gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.22, 0.58, 0.91),
        blue * (1.0 - 0.84 * smoothstep(0.78, 0.98, gl_FragColor.r)));
    `);
  }

  // Environment lighting from the sky so water and sail pick up real reflections.
  const pmrem = new PMREMGenerator(renderer);
  const envScene = new Scene();
  envScene.add(sky.clone());
  scene.environment = pmrem.fromScene(envScene, 0).texture;
  pmrem.dispose();
  scene.add(sky);

  scene.add(new HemisphereLight(lighting.skyColour, lighting.groundColour, lighting.hemisphere));
  const sun = new DirectionalLight(lighting.sunColour, lighting.sunIntensity);
  sun.position.copy(sunDirection).multiplyScalar(80);
  sun.castShadow = quality === "high";
  sun.shadow.mapSize.set(2048, 2048);
  const range = 24;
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
  // The orange turning marks the laps go round: the top mark out past the line and the bottom mark behind it.
  RACE_MARKS.forEach((course, i) => {
    const mark = markPoint(course);
    place(turningMark(segments), mark.x, mark.z, 3.1 + 2.3 * i);
  });
  return bobs;
}

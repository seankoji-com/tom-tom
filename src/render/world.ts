// Sky, light, far-bank backdrop and course marks.
// The backdrop is the ImageGen Lane Cove River plate from the 2D prototype,
// wrapped on a cylinder as an M1 placeholder until M4 models the river in 3D.
import {
  ACESFilmicToneMapping, BackSide, Color, CylinderGeometry, DirectionalLight, Fog, Group, HemisphereLight, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, MirroredRepeatWrapping, PMREMGenerator, Scene, SphereGeometry,
  SRGBColorSpace, TextureLoader, Vector3, WebGLRenderer,
} from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { coursePoint, markAcross, markAlong, startLine } from "../sim/boat";
import { toWorld, type Quality } from "./frame";

export interface World {
  scene: Scene;
  sun: DirectionalLight;
  /** Keeps the sun's shadow camera centred on the player. */
  follow(x: number, z: number): void;
  markBobs: { mesh: Group; phase: number }[];
}

/** Afternoon sun from the north-west, as on the river in summer. */
const SUN_ELEVATION = 38;
const SUN_AZIMUTH = 300;

export function configureRenderer(renderer: WebGLRenderer, quality: Quality) {
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.55;
  renderer.shadowMap.enabled = quality === "high";
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality === "high" ? 2 : 1));
}

export function createWorld(renderer: WebGLRenderer, quality: Quality): World {
  const scene = new Scene();
  scene.background = new Color(0x9cc7e6);
  scene.fog = new Fog(0xb7d2e3, 160, 900);

  const sky = new Sky();
  sky.scale.setScalar(4000);
  const sunDirection = new Vector3().setFromSphericalCoords(
    1, ((90 - SUN_ELEVATION) * Math.PI) / 180, (-SUN_AZIMUTH * Math.PI) / 180 + Math.PI,
  );
  const uniforms = sky.material.uniforms;
  uniforms.turbidity.value = 3.2;
  uniforms.rayleigh.value = 1.4;
  uniforms.mieCoefficient.value = 0.004;
  uniforms.mieDirectionalG.value = 0.82;
  uniforms.sunPosition.value.copy(sunDirection);

  // Environment lighting from the sky so water and sail pick up real reflections.
  const pmrem = new PMREMGenerator(renderer);
  const envScene = new Scene();
  envScene.add(sky.clone());
  scene.environment = pmrem.fromScene(envScene, 0).texture;
  pmrem.dispose();
  scene.add(sky);

  scene.add(new HemisphereLight(0xcfe6ff, 0x34505a, 0.6));
  const sun = new DirectionalLight(0xfff1dc, 2.6);
  sun.position.copy(sunDirection).multiplyScalar(80);
  sun.castShadow = quality === "high";
  sun.shadow.mapSize.set(2048, 2048);
  const range = 24;
  Object.assign(sun.shadow.camera, { left: -range, right: range, top: range, bottom: -range, near: 1, far: 200 });
  sun.shadow.bias = -0.0004;
  scene.add(sun, sun.target);

  addBackdrop(scene);
  const markBobs = addMarks(scene);

  return {
    scene,
    sun,
    markBobs,
    follow(x, z) {
      const centre = toWorld(x, z);
      sun.target.position.copy(centre);
      sun.position.copy(sunDirection).multiplyScalar(80).add(centre);
    },
  };
}

function addBackdrop(scene: Scene) {
  const texture = new TextureLoader().load("lane-cove-river-view.jpg");
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = MirroredRepeatWrapping;
  texture.repeat.set(4, 0.52);
  texture.offset.set(0, 0.47); // upper part of the plate: far bank and sky, no foreground water
  const radius = 700;
  const height = 300;
  const geometry = new CylinderGeometry(radius, radius, height, 96, 1, true);
  // Writes depth so the sky dome (drawn later, farther away) cannot paint over it.
  const material = new MeshBasicMaterial({ map: texture, side: BackSide, fog: false });
  const band = new Mesh(geometry, material);
  band.position.y = height / 2 - 6;
  scene.add(band);
  // A soft horizon skirt hides the seam where the plate meets the water plane.
  const skirt = new Mesh(
    new SphereGeometry(690, 48, 8, 0, Math.PI * 2, Math.PI / 2 - 0.02, 0.06),
    new MeshBasicMaterial({ color: 0x5f7f86, side: BackSide, fog: false, transparent: true, opacity: 0.55, depthWrite: false }),
  );
  scene.add(skirt);
}

function buoy(colour: number, radius: number) {
  const group = new Group();
  const body = new Mesh(new SphereGeometry(radius, 24, 16), new MeshStandardMaterial({ color: colour, roughness: 0.45 }));
  body.castShadow = true;
  group.add(body);
  const flagPole = new Mesh(new CylinderGeometry(0.02, 0.02, 1.4, 6), new MeshStandardMaterial({ color: 0x333333 }));
  flagPole.position.y = radius + 0.6;
  group.add(flagPole);
  return group;
}

function addMarks(scene: Scene) {
  const bobs: { mesh: Group; phase: number }[] = [];
  const place = (mesh: Group, x: number, z: number, phase: number) => {
    toWorld(x, z, 0, mesh.position);
    scene.add(mesh);
    bobs.push({ mesh, phase });
  };
  const pin = coursePoint(startLine.along, -startLine.halfWidth);
  const boat = coursePoint(startLine.along, startLine.halfWidth);
  place(buoy(0xf2c230, 0.42), pin.x, pin.z, 0);
  place(buoy(0xf2c230, 0.42), boat.x, boat.z, 1.7);
  const mark = coursePoint(markAlong, markAcross);
  place(buoy(0xff6a1a, 0.6), mark.x, mark.z, 3.1);
  return bobs;
}

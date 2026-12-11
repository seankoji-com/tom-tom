// Houses on the slopes: one instanced box per building for the walls and one hipped roof, sized
// from the baked footprints. Windows are drawn in the wall shader on a storey grid, so two draw
// calls cover every building however many there are.
import {
  BoxGeometry, Color, Group, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Vector3,
} from "three";
import type { Quality } from "../frame";
import { MeshBuilder, sceneryMaterial, sceneryShader } from "./build";
import { hash, type EnvironmentData } from "./data";
import type { Lighting } from "./sun";

/** Wall colours by style: cream render, red brick, white, sandstone, grey, pale weatherboard. */
const WALLS = [0xe2d6b6, 0xa2604a, 0xe9e5db, 0xc8b08a, 0xa5a39b, 0xdadfd7];
/** Roof colours by style: terracotta tile, dark tile, slate, flat membrane, pale metal. */
const ROOFS = [0xb0603c, 0x80503e, 0x62676a, 0xb4b2a9, 0xa4abad];
const FLAT = 3;
const METAL = 4;

/** Unit hipped roof: base ±0.5 in x and z, ridge along x at height 1. */
function hipRoof() {
  const builder = new MeshBuilder();
  const inset = 0.27;
  const corner = (x: number, z: number) => new Vector3(x * 0.5, 0, z * 0.5);
  const ridgeA = new Vector3(-(0.5 - inset), 1, 0);
  const ridgeB = new Vector3(0.5 - inset, 1, 0);
  const white = 0xffffff;
  builder.tint = 1;
  builder.quad(corner(-1, 1), corner(1, 1), ridgeB, ridgeA, white, new Vector3(0, 1, 1));
  builder.quad(corner(1, -1), corner(-1, -1), ridgeA, ridgeB, white, new Vector3(0, 1, -1));
  builder.tri(corner(1, 1), corner(1, -1), ridgeB, white, new Vector3(1, 1, 0));
  builder.tri(corner(-1, -1), corner(-1, 1), ridgeA, white, new Vector3(-1, 1, 0));
  builder.quad(corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1), 0x9a958c, new Vector3(0, -1, 0));
  return builder.build();
}

function wallMaterial(lighting: Lighting) {
  return sceneryShader(new MeshLambertMaterial(), "house-walls", (shader) => {
    shader.uniforms.windowGlow = { value: lighting.windowGlow };
    shader.vertexShader = "varying vec3 vWall;\nvarying float vHouse;\n" + shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
       // Wall coordinates in metres: along the wall and up it. Roof-facing faces are flagged in z.
       vec3 size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
       float along = abs(normal.x) > 0.5 ? position.z * size.z : position.x * size.x;
       vWall = vec3(along, (position.y + 0.5) * size.y, abs(normal.y));
       vHouse = fract(instanceMatrix[3].x * 0.137 + instanceMatrix[3].z * 0.291);`,
    );
    shader.fragmentShader = "uniform float windowGlow;\nvarying vec3 vWall;\nvarying float vHouse;\n" + shader.fragmentShader.replace(
      "#include <color_fragment>",
      `#include <color_fragment>
       // Windows on a 3.1 m bay and 3 m storey grid, fading out where a bay is under two pixels.
       vec2 bay = vec2(vWall.x / 3.1 + 0.5, vWall.y / 3.0);
       vec2 inBay = fract(bay);
       vec2 edge = fwidth(bay) * 1.5;
       float pane = smoothstep(0.24 - edge.x, 0.24 + edge.x, inBay.x) * smoothstep(0.76 + edge.x, 0.76 - edge.x, inBay.x)
         * smoothstep(0.3 - edge.y, 0.3 + edge.y, inBay.y) * smoothstep(0.8 + edge.y, 0.8 - edge.y, inBay.y);
       pane *= (1.0 - vWall.z) * (1.0 - smoothstep(0.25, 0.5, max(edge.x, edge.y)));
       float lit = step(0.62, fract(sin(dot(floor(bay) + vHouse * 31.0, vec2(12.9898, 78.233))) * 43758.5453));
       diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.07, 0.10, 0.13), pane * 0.86);
       float glow = pane * lit * windowGlow;`,
    ).replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
       totalEmissiveRadiance += glow * vec3(1.0, 0.66, 0.3) * 1.6;`,
    );
  });
}

export function createHouses(data: EnvironmentData, quality: Quality, lighting: Lighting) {
  const group = new Group();
  group.name = "houses";
  const { count, stride } = data.manifest.sections.buildings;
  const view = data.buildings;
  // Sorted nearest first; low quality drops the far ones, which are a few pixels each.
  const limit = quality === "high" ? 1700 : 950;
  const chosen: number[] = [];
  for (let k = 0; k < count; k++) {
    const x = view.getInt16(k * stride, true) * 0.1;
    const z = view.getInt16(k * stride + 2, true) * 0.1;
    if (Math.hypot(x, z) <= limit) chosen.push(k);
  }

  const walls = new InstancedMesh(new BoxGeometry(1, 1, 1), wallMaterial(lighting), chosen.length);
  const roofs = new InstancedMesh(hipRoof(), sceneryMaterial({ tinted: true }), chosen.length);
  walls.name = "house-walls";
  roofs.name = "house-roofs";

  const matrix = new Matrix4();
  const position = new Vector3();
  const scale = new Vector3();
  const turn = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const colour = new Color();
  chosen.forEach((k, index) => {
    const o = k * stride;
    const x = view.getInt16(o, true) * 0.1;
    const z = view.getInt16(o + 2, true) * 0.1;
    const base = view.getInt16(o + 4, true) * 0.05 - 0.4;
    const w = Math.max(3, view.getUint8(o + 6) * 0.25);
    const d = Math.max(3, view.getUint8(o + 7) * 0.25);
    const angle = (view.getUint8(o + 8) / 256) * Math.PI;
    const height = view.getUint8(o + 9) * 0.1 + 0.4;
    const wall = view.getUint8(o + 10);
    const roof = view.getUint8(o + 11);
    const tone = view.getUint8(o + 12) / 255;
    // The footprint's long side lies along `angle`, measured from east toward north; Three's
    // rotation.y of the same value points local +X that way.
    turn.setFromAxisAngle(up, angle);
    matrix.compose(position.set(x, base + height / 2, -z), turn, scale.set(w, height, d));
    walls.setMatrixAt(index, matrix);
    walls.setColorAt(index, colour.setHex(WALLS[wall] ?? WALLS[0]).multiplyScalar(0.86 + 0.24 * tone));

    const flat = roof === FLAT;
    const pitch = flat ? 0.3 : Math.min(w, d) * (roof === METAL ? 0.16 : 0.27);
    const eaves = flat ? 0.15 : 0.5;
    matrix.compose(position.set(x, base + height, -z), turn, scale.set(w + 2 * eaves, pitch, d + 2 * eaves));
    roofs.setMatrixAt(index, matrix);
    roofs.setColorAt(index, colour.setHex(ROOFS[roof] ?? ROOFS[0]).multiplyScalar(0.84 + 0.3 * hash(k, 3)));
  });
  for (const mesh of [walls, roofs]) {
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  group.userData = { houses: chosen.length };
  return group;
}

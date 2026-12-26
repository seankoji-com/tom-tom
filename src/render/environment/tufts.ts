// What breaks up the ground close to the water, on high quality: clumps of long grass on the slopes, and the shade the
// jetties throw on the river. One draw call each.
import {
  BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, LinearMipmapLinearFilter, Matrix4, Mesh,
  MeshBasicMaterial, MeshLambertMaterial, Quaternion, SRGBColorSpace, Vector3,
} from "three";
import { sceneryShader } from "./build";
import { hash, type EnvironmentData } from "./data";
import type { Lighting } from "./sun";

/** Metres between the places a clump might stand, and how far from the middle of the course any do. */
const SPACING = 1.7, REACH = 210;
/** Height of a jetty's deck, as ./jetties.ts builds it, and of the shade above the still river. */
const DECK = 1.35, SHADE_HEIGHT = 0.07;

/** A clump of blades, some green and some gone to straw, drawn once for all of them. */
function blades() {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.lineCap = "round";
  for (let i = 0; i < 74; i++) {
    const foot = 14 + 100 * hash(i, 1), lean = (hash(i, 2) - 0.5) * 44 + (foot - 64) * 0.35, tall = 24 + 36 * hash(i, 3);
    const straw = hash(i, 4) < 0.38, light = 30 + 26 * hash(i, 5);
    ctx.strokeStyle = straw ? `hsl(${42 + 8 * hash(i, 6)} 26% ${light + 8}%)` : `hsl(${76 + 24 * hash(i, 6)} 27% ${light - 4}%)`;
    ctx.lineWidth = 1.5 + 1.6 * hash(i, 7);
    ctx.beginPath();
    ctx.moveTo(foot, 64);
    ctx.quadraticCurveTo(foot + lean * 0.25, 64 - tall * 0.7, foot + lean, 64 - tall);
    ctx.stroke();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  return texture;
}

/** Two cards crossed, a metre high and two wide, lit as the ground they stand on. */
function clump() {
  const position: number[] = [], uv: number[] = [], normal: number[] = [];
  for (const [x, z] of [[1, 0], [0.2, 1]]) {
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
      position.push((u * 2 - 1) * x, v, (u * 2 - 1) * z);
      uv.push(u, v);
      normal.push(0, 1, 0);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  geometry.setAttribute("normal", new Float32BufferAttribute(normal, 3));
  return geometry;
}

/** Where clumps stand: on dry ground within reach of the river, gathered in drifts, and clear of the houses. */
export function tuftPlaces(data: EnvironmentData, nearWater: (x: number, z: number) => boolean, ground: (x: number, z: number) => number = data.ground) {
  const { count, stride } = data.manifest.sections.buildings;
  const houses: [x: number, z: number, clear: number][] = [];
  for (let k = 0; k < count; k++) {
    const o = k * stride, x = data.buildings.getInt16(o, true) * 0.1, z = data.buildings.getInt16(o + 2, true) * 0.1;
    if (Math.hypot(x, z) < REACH + 20) houses.push([x, z, Math.hypot(data.buildings.getUint8(o + 6), data.buildings.getUint8(o + 7)) * 0.125 + 1]);
  }
  const { club } = data.manifest;
  houses.push([club.x, club.z, Math.hypot(club.w, club.d) / 2 + 2]);
  const places: { x: number; z: number; y: number; seed: number }[] = [];
  const steps = Math.ceil(REACH / SPACING);
  for (let i = -steps; i <= steps; i++) for (let j = -steps; j <= steps; j++) {
    const seed = (i + 500) * 1009 + j + 500;
    const x = (i + hash(seed, 2) - 0.5) * SPACING, z = (j + hash(seed, 3) - 0.5) * SPACING;
    // Drifts a dozen metres across that run together, with mown ground between them.
    const drift = Math.sin(x * 0.21 + 1.7 * Math.sin(z * 0.13)) + Math.sin(z * 0.24 + 1.4 * Math.sin(x * 0.11));
    if (hash(seed, 1) > Math.max(0.05, (drift - 0.1) * 0.8)) continue;
    if (Math.hypot(x, z) > REACH || !nearWater(x, z)) continue;
    const y = ground(x, z);
    if (y < 1.1 || houses.some(([hx, hz, clear]) => Math.hypot(x - hx, z - hz) < clear)) continue;
    places.push({ x, z, y, seed });
  }
  return places;
}

/** Dark water under and down sun of each fixed jetty. */
function jettyShade(data: EnvironmentData, lighting: Lighting) {
  const sun = lighting.direction, position: number[] = [];
  const throwX = -sun.x / sun.y * DECK, throwZ = -sun.z / sun.y * DECK;
  for (const pier of data.manifest.piers) {
    if (pier.floating || pier.area || Math.hypot(pier.points[0], pier.points[1]) > 400) continue;
    for (let k = 2; k < pier.points.length; k += 2) {
      const [ax, an, bx, bn] = pier.points.slice(k - 2, k + 2), length = Math.hypot(bx - ax, bn - an);
      if (length < 0.5 || data.ground((ax + bx) / 2, (an + bn) / 2) > 0.4) continue;
      const wx = -(bn - an) / length * 0.75, wn = (bx - ax) / length * 0.75;
      const corner = (x: number, n: number) => [x + throwX, SHADE_HEIGHT, -n + throwZ];
      const [a, b, c, d] = [corner(ax + wx, an + wn), corner(bx + wx, bn + wn), corner(bx - wx, bn - wn), corner(ax - wx, an - wn)];
      position.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: 0x04100f, transparent: true, opacity: 0.45, depthWrite: false, side: DoubleSide }));
  mesh.name = "jetty-shade";
  return mesh;
}

export function createTufts(data: EnvironmentData, lighting: Lighting, nearWater: (x: number, z: number) => boolean, ground?: (x: number, z: number) => number) {
  const group = new Group();
  group.name = "ground-cover";
  const places = tuftPlaces(data, nearWater, ground);
  const material = sceneryShader(new MeshLambertMaterial({ map: blades(), side: DoubleSide, alphaTest: 0.4, alphaToCoverage: true }), "tufts", (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `
      #include <map_fragment>
      // Smaller mips average blades with air: keep far clumps as full as near ones.
      vec2 texels = fwidth(vMapUv * vec2(128.0, 64.0));
      diffuseColor.a *= 1.0 + .16 * clamp(log2(max(texels.x, texels.y)), 0.0, 3.0);
      // Dark at the roots, where the light does not reach.
      diffuseColor.rgb *= mix(.62, 1.0, smoothstep(0.0, .7, vMapUv.y));`);
  });
  const mesh = new InstancedMesh(clump(), material, places.length);
  mesh.name = "ground-tufts";
  const matrix = new Matrix4(), at = new Vector3(), size = new Vector3(), turn = new Quaternion(), up = new Vector3(0, 1, 0), colour = new Color();
  places.forEach(({ x, y, z, seed }, i) => {
    const tall = 0.28 + 0.62 * hash(seed, 4) ** 2, wide = tall * (0.7 + 0.6 * hash(seed, 5));
    mesh.setMatrixAt(i, matrix.compose(at.set(x, y - 0.06, -z), turn.setFromAxisAngle(up, hash(seed, 6) * Math.PI * 2), size.set(wide, tall, wide)));
    const light = 0.62 + 0.3 * hash(seed, 7), dry = hash(seed, 8);
    mesh.setColorAt(i, colour.setRGB(light * (0.9 + 0.3 * dry), light, light * (0.9 - 0.25 * dry)));
  });
  mesh.frustumCulled = false;
  group.add(mesh, jettyShade(data, lighting));
  for (const part of group.children) {
    part.matrixAutoUpdate = false;
    part.userData.noReflect = true;
  }
  return group;
}

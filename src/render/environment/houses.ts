// Houses on the slopes: one instanced box per building for the walls and one hipped roof, sized
// from the baked footprints. Windows are drawn in the wall shader on a storey grid, so two draw
// calls cover every building however many there are.
import {
  BoxGeometry, Color, Group, InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, Quaternion, Vector3,
  SRGBColorSpace, type Texture,
} from "three";
import type { Quality } from "../frame";
import { MeshBuilder, sceneryMaterial, sceneryShader, tintPatch } from "./build";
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

function wallMaterial(lighting: Lighting, study: boolean) {
  return sceneryShader(new MeshLambertMaterial(), study ? "river-walls" : "house-walls", (shader) => {
    if (study) shader.defines = { ...shader.defines, RIVER_WALLS: 1 };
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
       #ifdef RIVER_WALLS
         // Recessed glazing, white joinery and alternating strips of weatherboard.
         bay.x *= .76 + .47 * vHouse;
         inBay = fract(bay);
         vec2 border = abs(inBay - vec2(.5, .52));
         vec2 aa = max(fwidth(bay) * .52, vec2(.001));
         vec2 size = vec2(.28 + .11 * vHouse, .31);
         vec2 outer = 1.0 - smoothstep(size - aa, size + aa, border);
         vec2 inner = 1.0 - smoothstep(size - .038 - aa, size - .038 + aa, border);
         float detail = (1.0 - vWall.z) * (1.0 - smoothstep(.2, .5, max(aa.x, aa.y)));
         float mullion = smoothstep(.012 - aa.x, .012 + aa.x, border.x);
         float boards = .92 + .08 * sin(vWall.y * 36.0) * (1.0 - smoothstep(.025, .10, aa.y));
         diffuseColor.rgb *= mix(1.0, boards * (.72 + .28 * smoothstep(.0,.2,1.0-inBay.y)), detail);
         diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.83,.8,.72), outer.x * outer.y * detail);
         pane = inner.x * inner.y * detail * mullion;
         vec3 glass = mix(vec3(.017,.028,.035), vec3(.14,.21,.27), inBay.y * (.36 + lit * .64));
         diffuseColor.rgb = mix(diffuseColor.rgb, glass, pane);
       #else
         diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.07, 0.10, 0.13), pane * 0.86);
       #endif
       float glow = pane * lit * windowGlow;`,
    ).replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
       totalEmissiveRadiance += glow * vec3(1.0, 0.66, 0.3) * 1.6;`,
    );
  });
}

function facadeMaterial(atlas: Texture, lighting: Lighting) {
  atlas.colorSpace = SRGBColorSpace;
  // The side walls are seen at a slant: without this their windows smear into stripes.
  atlas.anisotropy = 4;
  const material = sceneryShader(new MeshLambertMaterial({ map: atlas }), "river-elevations", shader => {
    shader.uniforms.windowGlow = { value: lighting.windowGlow };
    shader.vertexShader = "varying vec2 facadeTile; varying vec2 bays; varying float rise;\n" + shader.vertexShader.replace(
      "#include <begin_vertex>", `#include <begin_vertex>
      vec3 origin = instanceMatrix[3].xyz;
      float style = floor(4.0 * fract(dot(origin.xz, vec2(.137, .291))));
      facadeTile = vec2(mod(style, 2.0), floor(style * .5));
      float span = length(abs(normal.x) > .5 ? instanceMatrix[2].xyz : instanceMatrix[0].xyz);
      float tall = length(instanceMatrix[1].xyz);
      bays = uv * vec2(span < 7.5 ? .333 : max(1.0, floor(span / 10.0 + .5)), tall < 4.3 ? .5 : max(1.0, floor(tall / 7.0 + .5)));
      rise = (position.y + .5) * length(instanceMatrix[1].xyz);
    `);
    shader.fragmentShader = "uniform float windowGlow; varying vec2 facadeTile; varying vec2 bays; varying float rise;\n" + shader.fragmentShader.replace(
      "#include <map_fragment>", `
      vec2 cell = fract(bays);
      vec2 sampleUv = (facadeTile + .012 + cell * .976) * .5;
      vec3 wall = textureGrad(map, sampleUv, .488 * dFdx(bays), .488 * dFdy(bays)).rgb;
      float shade = 1.0 - .44 * smoothstep(.91, 1.0, cell.y);
      diffuseColor.rgb *= wall * shade * mix(.5, 1.0, smoothstep(.3, 2.2, rise));
      // Dark glass takes some of the sky, more toward the top of each pane.
      float glass = 1.0 - smoothstep(.02, .09, max(wall.r, max(wall.g, wall.b)));
      diffuseColor.rgb += glass * vec3(.035, .075, .13) * (.35 + cell.y);
      totalEmissiveRadiance += vec3(.54,.32,.13) * windowGlow * (1.0 - smoothstep(.04,.13,wall.b));
    `);
  });
  material.addEventListener("dispose", () => atlas.dispose());
  return material;
}

function tiledRoof() {
  return sceneryShader(new MeshLambertMaterial({ vertexColors: true }), "river-tiles", shader => {
    tintPatch(shader);
    shader.vertexShader = "varying vec2 tileGrid;\n" + shader.vertexShader.replace("#include <begin_vertex>", `
      #include <begin_vertex>
      vec2 scale = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz));
      tileGrid = (abs(normal.z) > .5 ? position.xz * scale : position.zx * scale.yx) / vec2(.26,.34);
    `);
    shader.fragmentShader = "varying vec2 tileGrid;\n" + shader.fragmentShader.replace("#include <color_fragment>", `
      #include <color_fragment>
      vec2 aa = 1.0 - smoothstep(vec2(.22), vec2(.65), fwidth(tileGrid));
      float overlap = smoothstep(.74,1.0,fract(tileGrid.y));
      diffuseColor.rgb *= .9 + .14 * aa.x * cos(6.283 * tileGrid.x) - .28 * aa.y * overlap;
    `);
  });
}

export function createHouses(data: EnvironmentData, quality: Quality, lighting: Lighting, study = false, facades?: Texture) {
  const group = new Group();
  group.name = "houses";
  const { count, stride } = data.manifest.sections.buildings;
  const view = data.buildings;
  // Sorted nearest first; low quality drops the far ones, which are a few pixels each.
  const limit = quality === "high" ? (study ? 1050 : 1700) : 950;
  const chosen: number[] = [];
  for (let k = 0; k < count; k++) {
    const x = view.getInt16(k * stride, true) * 0.1;
    const z = view.getInt16(k * stride + 2, true) * 0.1;
    if (Math.hypot(x, z) <= limit) chosen.push(k);
  }

  const trimContainer = new Group();
  trimContainer.name = "house-trim";
  const trimMat = sceneryMaterial();
  const wallGeom = new BoxGeometry(1, 1, 1);
  const roofGeom = hipRoof();
  const wallMat = facades ? facadeMaterial(facades, lighting) : wallMaterial(lighting, study);
  const roofMat = study ? tiledRoof() : sceneryMaterial({ tinted: true });
  const sectors = [chosen];
  // A lower wing off one end of about half the near houses, so the roofline is not one box after another.
  const winged = (k: number) => study && hash(k, 11) < 0.55
    && Math.hypot(view.getInt16(k * stride, true) * 0.1, view.getInt16(k * stride + 2, true) * 0.1) < 520;

  const matrix = new Matrix4();
  const position = new Vector3();
  const scale = new Vector3();
  const turn = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const colour = new Color();
  sectors.forEach((sector, sIdx) => {
    const trim = new MeshBuilder();
    const count = sector.length + sector.filter(winged).length;
    const walls = new InstancedMesh(wallGeom, wallMat, count);
    const roofs = new InstancedMesh(roofGeom, roofMat, count);
    let wing = sector.length;
    walls.name = sIdx === 0 ? "house-walls" : `house-walls-${sIdx}`;
    roofs.name = sIdx === 0 ? "house-roofs" : `house-roofs-${sIdx}`;
    sector.forEach((k, index) => {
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
      colour.setHex(WALLS[wall] ?? WALLS[0]);
      if (facades) colour.lerp(new Color(0xffffff), .71);
      walls.setColorAt(index, colour.multiplyScalar(0.86 + 0.24 * tone));

      const flat = roof === FLAT;
      const pitch = flat ? 0.3 : Math.min(w, d) * (roof === METAL ? 0.16 : 0.27);
      const eaves = flat ? 0.15 : 0.5;
      matrix.compose(position.set(x, base + height, -z), turn, scale.set(w + 2 * eaves, pitch, d + 2 * eaves));
      roofs.setMatrixAt(index, matrix);
      roofs.setColorAt(index, colour.setHex(ROOFS[roof] ?? ROOFS[0]).multiplyScalar(0.84 + 0.3 * hash(k, 3)));
      if (winged(k)) {
        const end = hash(k, 12) < 0.5 ? -1 : 1;
        const wide = Math.max(3.4, w * (0.42 + 0.22 * hash(k, 13))), tall = Math.min(height * (0.36 + 0.2 * hash(k, 14)), 4.2), deep = d * (0.7 + 0.3 * hash(k, 15));
        const centre = new Vector3(end * (w + wide) / 2, 0, d * 0.14 * (hash(k, 16) - 0.5)).applyQuaternion(turn).add(new Vector3(x, base, -z));
        walls.setMatrixAt(wing, matrix.compose(position.copy(centre).setY(base + tall / 2), turn, scale.set(wide, tall, deep)));
        walls.setColorAt(wing, colour.setHex(WALLS[(wall + (hash(k, 17) < 0.35 ? 2 : 0)) % WALLS.length]).lerp(new Color(0xffffff), facades ? 0.6 : 0).multiplyScalar(0.84 + 0.2 * tone));
        roofs.setMatrixAt(wing, matrix.compose(position.copy(centre).setY(base + tall), turn, scale.set(wide + 0.5, flat ? 0.3 : Math.min(wide, deep) * 0.25, deep + 0.7)));
        roofs.setColorAt(wing, colour.setHex(ROOFS[roof] ?? ROOFS[0]).multiplyScalar(0.74 + 0.3 * hash(k, 18)));
        wing++;
      }
      if (study && Math.hypot(x, z) < 420) {
        const part = (u: number, y: number, v: number, a: number, b: number, c: number, tint: number) =>
          trim.box(new Vector3(u, y, v).applyQuaternion(turn).add(new Vector3(x, base, -z)),
            new Vector3(a, b, c), angle, tint);
        part(0, height - .095, 0, w + eaves * 2, .19, d + eaves * 2, 0x49443c);
        // Sandstone footings, which take up the slope the house stands on.
        if (quality !== "high" || Math.hypot(x, z) > 260) part(0, .3, 0, w + .3, 1.3, d + .3, tone < .5 ? 0x6b5f4a : 0x5e594e);
        else for (let j = 0; j < 5; j++) {
          // Courses of cut stone, each a shade of its own and a little proud of the one above, in the shadow of the house.
          const stone = new Color(tone < .5 ? 0x96825f : 0x877d6b).multiplyScalar((.72 + .34 * hash(k * 7 + j, 71)) * (j === 4 ? .5 : 1));
          part(0, -.22 + j * .26, 0, w + .42 - j * .03, .235, d + .42 - j * .03, stone.getHex());
          part(0, -.09 + j * .26, 0, w + .3, .03, d + .3, 0x3b352b);
        }
        // A paling fence down one side of the block, stepping with the ground and running toward the water.
        if (quality === "high" && tone < .6) {
          const range = Math.hypot(x, z) || 1, rx = -x / range, rz = -z / range;
          const edge = (hash(k, 80) < .5 ? -1 : 1) * (Math.max(w, d) / 2 + 3.4);
          const run = Math.atan2(rz, rx);
          for (let i = 0; i < 4; i++) {
            const along = i * 2.4 - 1;
            const px = x + rx * along - rz * edge, pn = z + rz * along + rx * edge;
            const foot = data.ground(px, pn);
            if (foot > .9) trim.box(new Vector3(px, foot + .42, -pn), new Vector3(2.45, 1.1, .08), run, i % 2 ? 0x7d6d58 : 0x746552);
          }
        }
        if (!flat && tone > .52) part(-w * .21, height + pitch * .55, d * .16, .82, pitch + .82, .65, 0x955944);
        if (height < 5.7 || w < 6) return;
        // Select the facade whose outward normal points most directly at the course.
        const localX = -x * Math.cos(angle) - z * Math.sin(angle);
        const localZ = z * Math.cos(angle) - x * Math.sin(angle);
        const end = Math.abs(localX) > Math.abs(localZ);
        const side = Math.sign(end ? localX : localZ);
        const depth = (end ? w : d) * .5;
        const span = Math.min((end ? d : w) * (.62 + tone * .34), 16);
        const veranda = (u: number, y: number, v: number, a: number, b: number, c: number, tint: number) => {
          if (end) part(side * (depth + v), y, u, c, b, a, tint);
          else part(u, y, side * (depth + v), a, b, c, tint);
        };
        const floor = facades ? height / (2 * Math.max(1, Math.round(height / 7))) : height > 8.7 && tone < .48 ? 6 : 3;
        const frame = tone < .5 ? 0xf6f3e9 : 0x434441;
        veranda(0, floor, .84, span, .25, 1.84, 0xd2cbbb);
        veranda(0, floor + 2.58, .84, span + .24, .18, 1.94, frame);
        if (!facades) veranda(0, floor + 1.35, .04, span - .25, 2.36, .1, 0x243038);
        for (const y of [.52, 1.08]) veranda(0, floor + y, 1.68, span, .065, .075, frame);
        for (let i = 0; i <= 6; i++) {
          const u = span * (i / 6 - .5);
          veranda(u, floor + 1.3, .12, .1, 2.6, .1, frame);
          veranda(u, floor + .55, 1.68, .085, 1.1, .085, frame);
          if (i % 3 === 0) veranda(u, (floor + 2.58) / 2, 1.52, .17, floor + 2.58, .17, frame);
        }
      }
    });
    for (const mesh of [walls, roofs]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.matrixAutoUpdate = false;
      if (sectors.length > 1) {
        mesh.computeBoundingSphere();
        mesh.frustumCulled = true;
      } else {
        mesh.frustumCulled = false;
      }
      group.add(mesh);
    }
    if (trim.triangles) {
      const geom = trim.build();
      geom.computeBoundingSphere();
      const trimMesh = new Mesh(geom, trimMat);
      trimMesh.name = `house-trim-${sIdx}`;
      trimMesh.frustumCulled = sectors.length > 1;
      trimMesh.matrixAutoUpdate = false;
      trimContainer.add(trimMesh);
    }
  });
  if (trimContainer.children.length) group.add(trimContainer);
  group.userData = { houses: chosen.length };
  return group;
}

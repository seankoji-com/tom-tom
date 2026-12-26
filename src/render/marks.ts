// Course marks: inflatable cylinder-cone buoys like the ones the club lays on the river.
// Each mark's origin is at its waterline so main.ts can bob it by moving the group.
import { CanvasTexture, CatmullRomCurve3, CylinderGeometry, DoubleSide, Group, KeepStencilOp, LatheGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial, NotEqualStencilFunc, PlaneGeometry, RepeatWrapping, SRGBColorSpace, TorusGeometry, TubeGeometry, Vector2, Vector3 } from "three";
import { seeded } from "./sabot/dims";
import { Bucket } from "./sabot/hull";
import { dimSkyLight } from "./sabot/skylight";
import { courseHeading, coursePoint, startLine, type RaceLine } from "../sim/boat";
import { clothNormals } from "./cloth-normals";
import { COCKPIT_STENCIL, toWorld, yawFor } from "./frame";
import { asShown } from "./picture";

/**
 * A slim line of light lying on the water between the pins: gold to start, a small chequer to finish. Depth
 * testing keeps it behind passing hulls.
 */
export function raceLine(finish: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  // A soft glow across the width round a fine bright core.
  const glow = ctx.createLinearGradient(0, 0, 0, 64);
  const tint = finish ? "255,255,255" : "255,244,120";
  for (const [at, alpha] of [[0, 0], [0.3, 0.08], [0.5, 0.24], [0.7, 0.08], [1, 0]]) glow.addColorStop(at, `rgba(${tint},${alpha})`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 128, 64);
  if (finish) {
    // Two rows of fine checks along the core.
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 2 ? "#072f59" : "#ffffff";
      ctx.fillRect(i * 16, 24, 16, 8);
      ctx.fillStyle = i % 2 ? "#ffffff" : "#072f59";
      ctx.fillRect(i * 16, 32, 16, 8);
    }
  } else {
    ctx.fillStyle = "rgba(255,252,160,0.46)";
    ctx.fillRect(0, 29, 128, 6);
  }
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.wrapS = RepeatWrapping;
  map.repeat.x = 16;
  const mesh = new Mesh(new PlaneGeometry(startLine.halfWidth * 2, 0.7).rotateX(-Math.PI / 2),
    asShown(new MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: DoubleSide,
      // It lies a hand above the water, which is above a cockpit's floor: kept out of a hull the way the river is.
      stencilWrite: true, stencilRef: COCKPIT_STENCIL, stencilFunc: NotEqualStencilFunc,
      stencilFail: KeepStencilOp, stencilZFail: KeepStencilOp, stencilZPass: KeepStencilOp })));
  placeRaceLine(mesh, { centre: coursePoint(startLine.along), heading: courseHeading, halfWidth: startLine.halfWidth });
  mesh.visible = false;
  return mesh;
}

/** Seconds a line takes to fade once it has been crossed. */
const LINE_FADE = 1.2;

/** Shows a line while it is wanted, then lets it fade away rather than blink out. */
export function fadeRaceLine(mesh: ReturnType<typeof raceLine>, wanted: boolean, dt: number) {
  const opacity = wanted ? 1 : Math.max(0, mesh.material.opacity - Math.max(0, dt) / LINE_FADE);
  mesh.material.opacity = opacity;
  mesh.visible = wanted || (mesh.visible && opacity > 0);
}

/** Lays a ribbon made by raceLine across a line. */
export function placeRaceLine(mesh: Mesh, line: RaceLine) {
  toWorld(line.centre.x, line.centre.z, 0.26, mesh.position);
  mesh.rotation.y = yawFor(line.heading);
  mesh.scale.x = line.halfWidth / startLine.halfWidth;
}

/** Outline of the turning mark, as (radius, height): a fat collar at the water, straight sides, a cone top. */
const PROFILE: [number, number][] = [
  [0, -0.3], [0.3, -0.29], [0.44, -0.2], [0.475, -0.05], [0.47, 0.06], [0.452, 0.14], [0.445, 0.4], [0.44, 0.54],
  [0.41, 0.64], [0.31, 0.84], [0.21, 1.03], [0.15, 1.13], [0.08, 1.188], [0, 1.2],
];

function fabric(base: string, shade: string, letter: string | null, study: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  const random = seeded(12);
  // v runs up the profile, so the canvas top is the tip of the cone.
  const wash = ctx.createLinearGradient(0, 0, 0, 512);
  wash.addColorStop(0, base);
  wash.addColorStop(0.72, base);
  wash.addColorStop(1, shade);
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, 1024, 512);
  // Welded seams between the fabric panels, and a little scuffing.
  ctx.strokeStyle = "rgba(0,0,0,0.13)";
  ctx.lineWidth = 3;
  for (let x = 0; x <= 1024; x += 256) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }
  for (const y of [150, 330]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(1024, y);
    ctx.stroke();
  }
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = random() < 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.05)";
    ctx.fillRect(random() * 1024, random() * 512, 20 + random() * 90, 4 + random() * 14);
  }
  if (study) {
    // Folds in the PVC catch light on one edge and darken on the other.
    for (let i = 0; i < 190; i++) {
      const x = random() * 1024, y = random() * 512;
      const dy = (random() - .5) * 76;
      for (const offset of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(x + offset, y);
        ctx.quadraticCurveTo(x + offset + dy * .16, y + dy * .45, x - offset, y + dy);
        ctx.strokeStyle = offset > 0 ? "rgba(255,228,197,.15)" : "rgba(75,35,14,.13)";
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
    }
    for (let i = 0; i < 4200; i++) {
      ctx.fillStyle = "rgba(52,46,25,.23)";
      ctx.fillRect(random() * 1024, 374 + random() * 96, random() * 3, random() * 2);
    }
  }
  for (const x of [40, 381, 722]) {
    if (!study) {
      // Grab line looping down the side.
      ctx.strokeStyle = "rgba(245,245,240,0.95)";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(x + 150, 130);
      ctx.bezierCurveTo(x + 130, 250, x + 175, 320, x + 150, 400);
      ctx.stroke();
      // Inflation valves.
      for (const y of [150, 185]) {
        ctx.fillStyle = "#f1f1ec";
        ctx.beginPath();
        ctx.arc(x + 60, y, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#33312e";
        ctx.beginPath();
        ctx.arc(x + 60, y, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (letter) {
      ctx.fillStyle = "#1c1a18";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      // The club's marks carry a black "LC" (Lane Cove), here above the buoy's number in the course.
      ctx.font = '900 64px "Helvetica Neue", Arial, sans-serif';
      ctx.fillText("LC", x + 250, 190);
      ctx.font = `900 ${study ? 98 : 120}px "Helvetica Neue", Arial, sans-serif`;
      ctx.fillText(letter, x + 250, study ? 288 : 295);
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

// A shared height map for the puckered welds, independent of the printed numbers.
let vinyl: CanvasTexture | undefined;
function vinylRelief() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const random = seeded(817);
  for (let i = 0; i < 650; i++) {
    const x = random() * 1024, y = random() > .5 ? 158 : 320;
    const length = (random() - .5) * 105;
    ctx.strokeStyle = random() > .5 ? "rgba(255,255,255,.23)" : "rgba(0,0,0,.22)";
    ctx.lineWidth = 1 + random() * 3;
    ctx.beginPath();
    ctx.moveTo(x,y);
    ctx.quadraticCurveTo(x + length * .24,y + length * .6,x + length * .3,y + length);
    ctx.stroke();
  }
  const map = new CanvasTexture(canvas);
  map.wrapS = RepeatWrapping;
  return map;
}

function inflatable(texture: CanvasTexture, height: number, segments: number, study: boolean) {
  const scale = height / 1.2;
  const geometry = new LatheGeometry(PROFILE.map(([r, y]) => new Vector2(r * scale, y * scale)), segments);
  const body = new Mesh(geometry, new MeshStandardMaterial({ map: texture, roughness: study ? .34 : .6 }));
  if (study) {
    body.material.bumpMap = vinyl ??= vinylRelief();
    body.material.bumpScale = .004;
    body.material.color.setHex(0xe4d6c9);
    const p = geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const a = 2 * Math.PI * geometry.attributes.uv.getX(i);
      const y = p.getY(i) / scale;
      const bulge = 1 + .013 * Math.cos(4 * a) + .006 * Math.sin(11 * a + 19 * y);
      p.setXYZ(i, p.getX(i) * bulge, p.getY(i), p.getZ(i) * bulge);
    }
    geometry.computeVertexNormals();
    // Merge the small fittings so each reflected buoy adds only one hardware draw.
    const fittings = new Bucket();
    const rubber = 0x252725;
    for (const [radius, y] of [[.456, .14], [.443, .54]]) {
      fittings.add(new TorusGeometry(radius, .009, 5, segments).rotateX(Math.PI / 2).translate(0,y,0),
        height > 1 ? 0xb93409 : 0xd89800);
    }
    for (let j = 0; j < 3; j++) {
      const a = (j / 3 + .174) * 2 * Math.PI;
      const point = (r: number, y: number, t = a) => new Vector3(r * Math.sin(t), y, r * Math.cos(t));
      const rope = new CatmullRomCurve3([point(.32,.81), point(.43,.65), point(.478,.5),
        point(.496,.28,a+.045), point(.49,.11,a+.02), point(.465,.04)]);
      fittings.add(new TubeGeometry(rope, 18, .008, 6), 0xece4cd);
      for (const [r, y] of [[.33,.81],[.476,.095]]) {
        const eye = point(r, y);
        fittings.add(new TorusGeometry(.026, .006, 5, 12).rotateY(a).translate(eye.x,y,eye.z), rubber);
      }
    }
    fittings.add(new CylinderGeometry(.037,.046,.035,12).rotateX(Math.PI / 2).translate(0,.46,.453), rubber);
    const gear = new Mesh(fittings.build(), new MeshStandardMaterial({vertexColors: true, roughness: .61}));
    gear.scale.setScalar(scale);
    dimSkyLight(gear);
    body.add(gear);
  }
  body.castShadow = true;
  dimSkyLight(body);
  return body;
}

/** The flag a Lane Cove River course mark flies: white, black and white in horizontal bars (sailing instructions 14.2). */
function barFlag() {
  const canvas = document.createElement("canvas");
  canvas.width = 48;
  canvas.height = 36;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#f4f4ef";
  ctx.fillRect(0, 0, 48, 36);
  ctx.fillStyle = "#151515";
  ctx.fillRect(0, 12, 48, 12);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  return map;
}
let markFlag: CanvasTexture | null = null;

/** A flag on a staff above a buoy `top` metres tall, so the buoy reads from a distance. */
function flagStaff(group: Group, top: number, flag: { color?: number; map?: CanvasTexture }, size: [number, number], study: boolean) {
  const staff = new Mesh(new CylinderGeometry(0.012, 0.012, 0.9, 6), new MeshStandardMaterial({ color: 0x2c2c2c, roughness: 0.6 }));
  staff.position.y = top + 0.4;
  group.add(staff);
  const cloth = new Mesh(new PlaneGeometry(...size, study ? 16 : 1, study ? 5 : 1), new MeshStandardMaterial({ ...flag, roughness: 0.8, side: DoubleSide }));
  if (study) {
    dimSkyLight(cloth);
    const { position, uv } = cloth.geometry.attributes;
    group.userData.fly = (seconds: number, wind: number) => {
      const angle = -(wind + 90) * Math.PI / 180;
      cloth.rotation.y = angle;
      cloth.position.x = (.01 + size[0] / 2) * Math.cos(angle);
      cloth.position.z = -(.01 + size[0] / 2) * Math.sin(angle);
      for (let i = 0; i < position.count; i++) {
        const u = uv.getX(i), v = uv.getY(i);
        const phase = 10 * u + v - seconds * 6;
        position.setY(i, (v - .5) * size[1] + u * (.012 * Math.cos(phase) - .04));
        position.setZ(i, u * .056 * Math.sin(phase));
      }
      position.needsUpdate = true;
      clothNormals(cloth.geometry);
    };
  }
  cloth.position.set(size[0] / 2 + 0.01, top + 0.85 - size[1] / 2, 0);
  group.add(cloth);
}

/** The orange turning mark, 1.2 m tall, flying the river course's white-black-white flag. */
export function turningMark(segments = 32, number = 1, study = false) {
  const group = new Group();
  group.add(inflatable(fabric(study ? "#fc530c" : "#cf3d06", "#9c2c03", String(number), study), 1.2, segments, study));
  flagStaff(group, 1.16, { map: markFlag ??= barFlag() }, [0.42, 0.3], study);
  return group;
}

/** Start and finish flags: the club starts on an orange flag and finishes on a blue one (sailing instructions 15.1, 18.1). */
export const START_FLAG = 0xe8590c;
export const FINISH_FLAG = 0x1f4fb4;

/** A yellow line buoy with a flag on a staff so the line reads from a distance. */
export function startBuoy(segments = 24, flag = START_FLAG, study = false) {
  const group = new Group();
  group.add(inflatable(fabric(study ? "#ffca0e" : "#e0ae00", "#b08600", null, study), 0.8, segments, study));
  flagStaff(group, 0.8, { color: flag }, [0.34, 0.22], study);
  return group;
}

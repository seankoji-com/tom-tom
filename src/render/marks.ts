// Course marks: inflatable cylinder-cone buoys like the ones the club lays on the river.
// Each mark's origin is at its waterline so main.ts can bob it by moving the group.
import {
  CanvasTexture, CylinderGeometry, DoubleSide, Group, LatheGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry,
  RepeatWrapping, SRGBColorSpace, Vector2,
} from "three";
import { seeded } from "./sabot/dims";
import { dimSkyLight } from "./sabot/skylight";
import { courseHeading, coursePoint, startLine, type RaceLine } from "../sim/boat";
import { toWorld, yawFor } from "./frame";

/** A low ribbon between the pins. Depth testing keeps it behind passing hulls. */
export function raceLine(finish: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  if (finish) {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 128, 64);
    ctx.fillStyle = "#072f59";
    ctx.fillRect(0, 0, 64, 32);
    ctx.fillRect(64, 32, 64, 32);
  } else {
    ctx.fillStyle = "#ffe047";
    ctx.fillRect(0, 16, 96, 32);
  }
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.wrapS = RepeatWrapping;
  map.repeat.x = 16;
  const mesh = new Mesh(new PlaneGeometry(startLine.halfWidth * 2, 0.44),
    new MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false }));
  placeRaceLine(mesh, { centre: coursePoint(startLine.along), heading: courseHeading, halfWidth: startLine.halfWidth });
  mesh.visible = false;
  return mesh;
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

function fabric(base: string, shade: string, letter: string | null) {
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
  for (const x of [40, 381, 722]) {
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
    if (letter) {
      ctx.fillStyle = "#1c1a18";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      // The club's marks carry a black "LC" (Lane Cove), here above the buoy's number in the course.
      ctx.font = '900 64px "Helvetica Neue", Arial, sans-serif';
      ctx.fillText("LC", x + 250, 190);
      ctx.font = '900 120px "Helvetica Neue", Arial, sans-serif';
      ctx.fillText(letter, x + 250, 295);
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

function inflatable(texture: CanvasTexture, height: number, segments: number) {
  const scale = height / 1.2;
  const geometry = new LatheGeometry(PROFILE.map(([r, y]) => new Vector2(r * scale, y * scale)), segments);
  const body = new Mesh(geometry, new MeshStandardMaterial({ map: texture, roughness: 0.6 }));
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
function flagStaff(group: Group, top: number, flag: { color?: number; map?: CanvasTexture }, size: [number, number]) {
  const staff = new Mesh(new CylinderGeometry(0.012, 0.012, 0.9, 6), new MeshStandardMaterial({ color: 0x2c2c2c, roughness: 0.6 }));
  staff.position.y = top + 0.4;
  group.add(staff);
  const cloth = new Mesh(new PlaneGeometry(...size), new MeshStandardMaterial({ ...flag, roughness: 0.8, side: DoubleSide }));
  cloth.position.set(size[0] / 2 + 0.01, top + 0.85 - size[1] / 2, 0);
  group.add(cloth);
}

/** The orange turning mark, 1.2 m tall, flying the river course's white-black-white flag. */
export function turningMark(segments = 32, number = 1) {
  const group = new Group();
  group.add(inflatable(fabric("#cf3d06", "#9c2c03", String(number)), 1.2, segments));
  flagStaff(group, 1.16, { map: markFlag ??= barFlag() }, [0.42, 0.3]);
  return group;
}

/** Start and finish flags: the club starts on an orange flag and finishes on a blue one (sailing instructions 15.1, 18.1). */
export const START_FLAG = 0xe8590c;
export const FINISH_FLAG = 0x1f4fb4;

/** A yellow line buoy with a flag on a staff so the line reads from a distance. */
export function startBuoy(segments = 24, flag = START_FLAG) {
  const group = new Group();
  group.add(inflatable(fabric("#e0ae00", "#b08600", null), 0.8, segments));
  flagStaff(group, 0.8, { color: flag }, [0.34, 0.22]);
  return group;
}

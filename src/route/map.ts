// The route map: the course from above, north up, with each boat's track drawn up to a moment of the race.
import { finishLine, lineCentre, lineEnds, markPoint, startLine, coursePoint, type Course } from "../sim/boat";
import type { Point } from "../sim/math";
import { trackAt, type RouteLog, type RouteTrack } from "./log";

/** The sailor's track. Gold, as her boat is on the race minimap's course line. */
export const PLAYER_COLOUR = "#ffd23f";
/** One colour per rival, each clear of the gold, the water's blue and the orange marks. */
const RIVAL_COLOURS = ["#ff8a7a", "#7cf0a6", "#d9adff", "#7fe0ff", "#ffb066", "#ff9ee0", "#cdf56b", "#f2f2f2"];
export const rivalColour = (index: number) => RIVAL_COLOURS[index % RIVAL_COLOURS.length];
const INK = "#042f50";
const WATER = "#22628f";

export interface RouteScene {
  course: Course;
  wind: { from: number; speed: number };
  log: RouteLog;
  /** Ground height in metres (below zero is water), once the river has loaded. */
  ground?: (x: number, z: number) => number;
}

/** Room, in CSS pixels, kept clear at each edge for what the page lays over the map. */
export interface Insets { top: number; right: number; bottom: number; left: number }

function startPins(): [Point, Point] {
  return [coursePoint(startLine.along, -startLine.halfWidth), coursePoint(startLine.along, startLine.halfWidth)];
}

/** Every point the map must show: the marks, the lines and every track, whole. */
function extent(scene: RouteScene) {
  const points: Point[] = [...scene.course.marks.map(markPoint), ...startPins()];
  if (scene.course.finish) points.push(...lineEnds(scene.course.finish));
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (const p of points) {
    left = Math.min(left, p.x); right = Math.max(right, p.x); bottom = Math.min(bottom, p.z); top = Math.max(top, p.z);
  }
  for (const track of scene.log.tracks) {
    for (let i = 0; i < track.xs.length; i++) {
      left = Math.min(left, track.xs[i]); right = Math.max(right, track.xs[i]);
      bottom = Math.min(bottom, track.zs[i]); top = Math.max(top, track.zs[i]);
    }
  }
  // A little water round the outermost mark, and never closer in than 60 m across.
  const grow = (low: number, high: number) => {
    const middle = (low + high) / 2, half = Math.max(30, (high - low) / 2 + 6);
    return [middle - half, middle + half];
  };
  [left, right] = grow(left, right);
  [bottom, top] = grow(bottom, top);
  return { left, right, bottom, top };
}

/** Fits the scene into a width × height map, inside the insets, north up. */
export function routeLayout(scene: RouteScene, width: number, height: number, insets: Insets) {
  const box = extent(scene);
  const room = { w: Math.max(40, width - insets.left - insets.right), h: Math.max(40, height - insets.top - insets.bottom) };
  const scale = Math.min(room.w / (box.right - box.left), room.h / (box.top - box.bottom));
  const cx = (box.left + box.right) / 2, cz = (box.bottom + box.top) / 2;
  const ox = insets.left + room.w / 2, oy = insets.top + room.h / 2;
  return {
    scale,
    x: (p: Point) => ox + (p.x - cx) * scale,
    y: (p: Point) => oy - (p.z - cz) * scale,
    /** The world point under a map pixel. */
    world: (px: number, py: number): Point => ({ x: cx + (px - ox) / scale, z: cz - (py - oy) / scale }),
  };
}
type Layout = ReturnType<typeof routeLayout>;

/** The banks, drawn once per layout: land wherever the ground stands above the water, in cells of two pixels. */
function landLayer(ground: (x: number, z: number) => number, layout: Layout, width: number, height: number) {
  const cell = 2;
  const w = Math.ceil(width / cell), h = Math.ceil(height / cell);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(w, h);
  const [r, g, b] = [0x4d, 0x7a, 0x45];
  let any = false;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const p = layout.world((i + 0.5) * cell, (j + 0.5) * cell);
      if (ground(p.x, p.z) <= -0.3) continue;
      const k = (j * w + i) * 4;
      image.data[k] = r; image.data[k + 1] = g; image.data[k + 2] = b; image.data[k + 3] = 255;
      any = true;
    }
  }
  if (!any) return null;
  ctx.putImageData(image, 0, 0);
  return canvas;
}

export interface DrawOptions {
  /** Draw each boat's position at the tick, as well as her track up to it. */
  heads?: boolean;
  /** The compass and wind, centred here (CSS pixels), or none. */
  compass?: Point | null;
  /** Thinner lines and smaller marks, for a small map. */
  small?: boolean;
  /** The whole race, faint, under the part of it sailed so far. */
  ghost?: boolean;
}

/**
 * Draws the route map onto a canvas sized to its box. Keeps the layout and the banks between frames while the
 * canvas size, insets and scene stay the same, so a frame only redraws the course and the tracks.
 */
export class RouteMap {
  private key = "";
  private scene: RouteScene | null = null;
  private layout: Layout | null = null;
  private land: HTMLCanvasElement | null = null;

  constructor(readonly canvas: HTMLCanvasElement) {}

  draw(scene: RouteScene, tick: number, insets: Insets, options: DrawOptions = {}) {
    const { canvas } = this;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(width * dpr), ph = Math.round(height * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const key = [width, height, insets.top, insets.right, insets.bottom, insets.left, scene.log.endTick, !!scene.ground].join();
    if (key !== this.key || scene !== this.scene) {
      this.key = key;
      this.scene = scene;
      this.layout = routeLayout(scene, width, height, insets);
      this.land = scene.ground ? landLayer(scene.ground, this.layout, width, height) : null;
    }
    const layout = this.layout!;
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = WATER;
    ctx.fillRect(0, 0, width, height);
    if (this.land) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.land, 0, 0, width, height);
    }
    drawLines(ctx, scene.course, layout, !!options.small);
    const { tracks } = scene.log;
    // The whole race lies faint under the boats as they sail it again, so the map is never an empty river.
    if (options.ghost) {
      for (let i = tracks.length - 1; i >= 0; i--) {
        ctx.globalAlpha = i ? 0.2 : 0.45;
        drawTrack(ctx, tracks[i], Infinity, layout, i ? rivalColour(i - 1) : PLAYER_COLOUR, i ? 1.2 : 2.2);
      }
      ctx.globalAlpha = 1;
    }
    // Rivals under the sailor, last boat first so the leaders sit on top.
    for (let i = tracks.length - 1; i >= 1; i--) drawTrack(ctx, tracks[i], tick, layout, rivalColour(i - 1), options.small ? 1.2 : 1.6);
    if (tracks[0]) drawTrack(ctx, tracks[0], tick, layout, PLAYER_COLOUR, options.small ? 2 : 2.6);
    drawMarks(ctx, scene.course, layout, !!options.small);
    if (options.heads) {
      for (let i = tracks.length - 1; i >= 0; i--) {
        const track = tracks[i];
        const at = trackAt(track, tick);
        // A boat that has finished leaves the water to the boats still racing; the sailor, and a boat still out
        // there when the race closed, stay marked.
        if (!at || (i > 0 && track.home && tick >= track.ticks[track.ticks.length - 1])) continue;
        ctx.beginPath();
        ctx.arc(layout.x(at), layout.y(at), i === 0 ? (options.small ? 4 : 5.5) : (options.small ? 2.6 : 3.6), 0, Math.PI * 2);
        ctx.fillStyle = i === 0 ? PLAYER_COLOUR : rivalColour(i - 1);
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = INK;
        ctx.stroke();
      }
    }
    if (options.compass) drawCompass(ctx, options.compass, scene.wind, !!options.small);
  }
}

function drawTrack(ctx: CanvasRenderingContext2D, track: RouteTrack, tick: number, layout: Layout, colour: string, width: number) {
  const { ticks, xs, zs } = track;
  if (ticks.length < 2 || tick <= ticks[0]) return;
  const p = { x: xs[0], z: zs[0] };
  ctx.beginPath();
  ctx.moveTo(layout.x(p), layout.y(p));
  let i = 1;
  for (; i < ticks.length && ticks[i] <= tick; i++) {
    p.x = xs[i];
    p.z = zs[i];
    ctx.lineTo(layout.x(p), layout.y(p));
  }
  if (i < ticks.length && Number.isFinite(tick)) {
    const head = trackAt(track, tick)!;
    ctx.lineTo(layout.x(head), layout.y(head));
  }
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(4, 47, 80, 0.75)";
  ctx.lineWidth = width + 1.8;
  ctx.stroke();
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.stroke();
}

function line(ctx: CanvasRenderingContext2D, [a, b]: [Point, Point], layout: Layout, dash: number[], width: number) {
  ctx.beginPath();
  ctx.moveTo(layout.x(a), layout.y(a));
  ctx.lineTo(layout.x(b), layout.y(b));
  ctx.setLineDash(dash);
  ctx.lineWidth = width;
  ctx.strokeStyle = "#fffef7";
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawLines(ctx: CanvasRenderingContext2D, course: Course, layout: Layout, small: boolean) {
  line(ctx, startPins(), layout, [4, 3], small ? 2 : 2.5);
  if (course.finish) line(ctx, lineEnds(course.finish), layout, [], small ? 2 : 2.5);
}

function pill(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, fill: string, colour: string, size: number) {
  ctx.font = `800 ${size}px "Nunito Variable", system-ui, sans-serif`;
  const w = ctx.measureText(text).width + size * 1.3, h = size * 1.6;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.fillStyle = colour;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y + 0.5);
}

function drawMarks(ctx: CanvasRenderingContext2D, course: Course, layout: Layout, small: boolean) {
  // START past one end of the start line, clear of the boats crossing it; the finish flag on the far end of the
  // finish line from it (the other end, when they finish back through the start line).
  const pins = startPins(), centre = lineCentre();
  const out = { x: layout.x(pins[0]) - layout.x(centre), y: layout.y(pins[0]) - layout.y(centre) };
  const length = Math.hypot(out.x, out.y) || 1;
  if (!small) pill(ctx, layout.x(pins[0]) + (out.x / length) * 22, layout.y(pins[0]) + (out.y / length) * 22, "START", "#2fbf71", "#ffffff", 10);
  const flag = lineEnds(finishLine(course)).reduce((a, b) =>
    Math.hypot(b.x - pins[0].x, b.z - pins[0].z) > Math.hypot(a.x - pins[0].x, a.z - pins[0].z) ? b : a);
  drawFlag(ctx, layout.x(flag), layout.y(flag), small ? 0.75 : 1);
  const radius = small ? 7 : 10;
  ctx.font = `${small ? 10 : 13}px "Lilita One", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  course.marks.forEach((mark, i) => {
    const p = markPoint(mark);
    const x = layout.x(p), y = layout.y(p);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = "#e0521f";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#fffef7";
    ctx.stroke();
    ctx.fillStyle = "#fffef7";
    ctx.fillText(String(i + 1), x, y + 1);
  });
}

function drawFlag(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 2);
  ctx.lineTo(0, -22);
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, -22, 15, 10);
  ctx.fillStyle = INK;
  for (let row = 0; row < 2; row++) for (let col = 0; col < 3; col++)
    if ((row + col) % 2 === 0) ctx.fillRect(col * 5, -22 + row * 5, 5, 5);
  ctx.strokeRect(0, -22, 15, 10);
  ctx.restore();
}

function drawCompass(ctx: CanvasRenderingContext2D, at: Point, wind: { from: number; speed: number }, small: boolean) {
  const r = small ? 15 : 22;
  ctx.save();
  ctx.translate(at.x, at.z);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255, 254, 247, 0.94)";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.font = `${small ? 9 : 11}px "Lilita One", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("N", 0, -r + (small ? 6 : 8));
  // The arrow points the way the wind blows, downwind from where it comes.
  ctx.rotate(((wind.from + 180) * Math.PI) / 180);
  ctx.strokeStyle = "#1c8fd6";
  ctx.lineWidth = small ? 2 : 3;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(0, r * 0.5);
  ctx.lineTo(0, -r * 0.55);
  ctx.moveTo(-r * 0.26, -r * 0.27);
  ctx.lineTo(0, -r * 0.55);
  ctx.lineTo(r * 0.26, -r * 0.27);
  ctx.stroke();
  ctx.restore();
  if (small) return;
  ctx.font = `800 11px "Nunito Variable", system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.lineWidth = 3;
  ctx.strokeStyle = INK;
  ctx.strokeText(`Wind ${Math.round(wind.speed)} kn`, at.x, at.z + r + 10);
  ctx.fillStyle = "#fffef7";
  ctx.fillText(`Wind ${Math.round(wind.speed)} kn`, at.x, at.z + r + 10);
}

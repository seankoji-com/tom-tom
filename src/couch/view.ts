// Split-screen overhead chase views drawn with Canvas2D: one canvas, one clipped viewport per player, each
// turned so the player's bow points up. Water, gust patches, wind streaks, the painted banks, marks, wakes,
// boats with heeling sails, a ghost, and a HUD with place, clock, next mark, speed, trim and a mini map.
import { markReminder, coursePoint, finishLine, lineCentre, lineEnds, markPoint, roundings, startLine, type Boat, type Course } from "../sim/boat";
import { GUST_TILE, patchState, type PatchState } from "../sim/gusts";
import { clamp, difference, radians, unit, wrap, type Point } from "../sim/math";
import { HULL_LENGTH } from "../sim/rules";
import {
  COUNTDOWN, countdownLeft, formatTime, knots, ordinal, raceClock, sampleGhost, standings, TICK, TICK_RATE, type CouchRace, type Ghost,
  type GhostPose,
} from "./match";
import type { LandBounds } from "./terrain";

export interface Viewport { x: number; y: number; w: number; h: number }

/** One view fills the screen; two sit side by side on a wide screen and stacked on a tall one. */
export function splitViewports(width: number, height: number, count: number, gap = 4): Viewport[] {
  if (count <= 1) return [{ x: 0, y: 0, w: width, h: height }];
  if (width >= height * 1.05) {
    const w = (width - gap) / 2;
    return [{ x: 0, y: 0, w, h: height }, { x: w + gap, y: 0, w, h: height }];
  }
  const h = (height - gap) / 2;
  return [{ x: 0, y: 0, w: width, h }, { x: 0, y: h + gap, w: width, h }];
}

export interface Camera { x: number; z: number; heading: number; scale: number }

/** Metres of water shown across the shorter side of a view. */
export const VIEW_METRES = 28;

/**
 * Eases a chase camera toward the boat, looking ahead of her bow so more of the water she is sailing into
 * shows. The view turns with her heading, a little behind it, so steering stays readable.
 */
export function followCamera(previous: Camera | null, boat: Pick<Boat, "x" | "z" | "heading">, view: Viewport, dt: number): Camera {
  const scale = Math.min(view.w, view.h) / VIEW_METRES;
  const ahead = unit(boat.heading);
  const look = (view.h / scale) * 0.2;
  const target = { x: boat.x + ahead.x * look, z: boat.z + ahead.z * look };
  if (!previous || dt <= 0) return { ...target, heading: boat.heading, scale };
  const k = 1 - Math.exp(-4.5 * dt);
  const turn = 1 - Math.exp(-2.6 * dt);
  return {
    x: previous.x + (target.x - previous.x) * k,
    z: previous.z + (target.z - previous.z) * k,
    heading: wrap(previous.heading + difference(boat.heading, previous.heading) * turn),
    scale,
  };
}

/** Screen position of a world point in a view. */
export function toScreen(camera: Camera, view: Viewport, point: Point) {
  const dx = point.x - camera.x, dz = point.z - camera.z;
  const a = radians(camera.heading);
  const cos = Math.cos(a), sin = Math.sin(a);
  // Rotate so the camera heading points up the screen.
  const right = dx * cos - dz * sin;
  const up = dx * sin + dz * cos;
  return { x: view.x + view.w / 2 + right * camera.scale, y: view.y + view.h * 0.5 - up * camera.scale };
}

export interface PlayerTag { colour: string; tag: string }

export interface SceneFrame {
  race: CouchRace;
  /** The tick drawn, which falls between two of the race's (../render/glide.ts). */
  tick: number;
  /** Racer index each view follows, in view order. */
  follow: readonly number[];
  players: readonly PlayerTag[];
  ghosts: readonly { ghost: Ghost; label: string }[];
  /** Line shown between the views, such as the series score. */
  banner: string;
  /** Wall-clock seconds, for animation only. */
  time: number;
  /** Real seconds since the last frame, for camera easing. */
  dt: number;
}

const DISPLAY = '"Lilita One", "Arial Rounded MT Bold", sans-serif';
const BODY = '"Nunito Variable", "Nunito", system-ui, sans-serif';
const INK = "#072f59";
// The HUD cards match the single-player instruments: navy glass, a hairline edge, white figures.
const PANEL = "rgba(14, 36, 64, 0.88)";
const EDGE = "rgba(190, 220, 255, 0.25)";
const TEXT = "#f4f8fc";
const MUTED = "#a9c2dc";
const TRACK = "rgba(255, 255, 255, 0.16)";
const WARNING = "#ffa08c";

function makeRipples() {
  if (typeof document === "undefined") return null;
  const tile = document.createElement("canvas");
  tile.width = tile.height = 256;
  const g = tile.getContext("2d");
  if (!g) return null;
  let seed = 11;
  const next = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.lineCap = "round";
  for (let i = 0; i < 70; i++) {
    const x = next() * 256, y = next() * 256, length = 10 + next() * 26, bend = (next() - 0.5) * 10;
    g.strokeStyle = next() < 0.6 ? `rgba(255,255,255,${0.06 + next() * 0.08})` : `rgba(0,40,80,${0.07 + next() * 0.07})`;
    g.lineWidth = 1.2 + next() * 1.6;
    for (const dx of [-256, 0, 256]) {
      for (const dy of [-256, 0, 256]) {
        g.beginPath();
        g.moveTo(x + dx, y + dy);
        g.quadraticCurveTo(x + dx + length / 2, y + dy + bend, x + dx + length, y + dy);
        g.stroke();
      }
    }
  }
  return tile;
}

export class CouchView {
  private ctx: CanvasRenderingContext2D;
  private cameras: (Camera | null)[] = [];
  private ripples: HTMLCanvasElement | null = makeRipples();
  private ripplePattern: CanvasPattern | null = null;
  private land: CanvasImageSource | null = null;
  private landBounds: LandBounds | null = null;
  private patches: PatchState[] = [];
  private width = 0;
  private height = 0;
  private dpr = 1;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("couch: no 2D canvas");
    this.ctx = ctx;
  }

  setLand(image: CanvasImageSource | null, bounds: LandBounds) {
    this.land = image;
    this.landBounds = bounds;
  }

  resetCameras() {
    this.cameras = [];
  }

  /** Sizes the backing store to the element, keeping the pixel count modest on big screens. */
  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width), h = Math.max(1, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(3_600_000 / (w * h)));
    if (w === this.width && h === this.height && dpr === this.dpr) return;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
  }

  draw(frame: SceneFrame) {
    const { ctx } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = "#041e40";
    ctx.fillRect(0, 0, this.width, this.height);
    if (frame.race.gusts) patchState(frame.race.gusts, frame.tick * TICK, this.patches);
    const views = splitViewports(this.width, this.height, frame.follow.length);
    views.forEach((view, i) => {
      const racer = frame.race.racers[frame.follow[i]];
      this.cameras[i] = followCamera(this.cameras[i] ?? null, racer.boat, view, frame.dt);
      this.drawView(frame, view, this.cameras[i]!, frame.follow[i]);
    });
    if (frame.banner) this.drawBanner(frame.banner, views);
  }

  private drawView(frame: SceneFrame, view: Viewport, camera: Camera, follow: number) {
    const { ctx } = this;
    const { race } = frame;
    ctx.save();
    ctx.beginPath();
    ctx.rect(view.x, view.y, view.w, view.h);
    ctx.clip();
    const water = ctx.createLinearGradient(view.x, view.y, view.x, view.y + view.h);
    water.addColorStop(0, "#0a6d9c");
    water.addColorStop(1, "#0b84b3");
    ctx.fillStyle = water;
    ctx.fillRect(view.x, view.y, view.w, view.h);
    // World space: metres, x east, y south (−z), turned so the camera heading points up.
    ctx.save();
    ctx.translate(view.x + view.w / 2, view.y + view.h / 2);
    ctx.scale(camera.scale, camera.scale);
    ctx.rotate(-radians(camera.heading));
    ctx.translate(-camera.x, camera.z);
    const reach = Math.hypot(view.w, view.h) / camera.scale / 2 + 4;
    this.drawWater(frame, camera, reach);
    this.drawGusts(race, camera, reach);
    this.drawLand();
    this.drawWind(frame, camera, reach);
    this.drawCourse(race, follow, frame.time, frame.players[follow]);
    for (const racer of race.racers) this.drawWake(racer.boat);
    for (const { ghost } of frame.ghosts) {
      const pose = sampleGhost(ghost, frame.tick);
      if (pose) this.drawGhost(pose, ghost.colour);
    }
    for (const racer of race.racers) this.drawBoat(racer.boat, racer.fleet.livery, frame.time, racer.bumpTick > race.tick - 20);
    ctx.restore();
    // Screen space.
    race.racers.forEach((racer, i) => this.drawTag(camera, view, racer.boat, frame.players[i], i === follow));
    frame.ghosts.forEach(({ ghost, label }) => {
      const pose = sampleGhost(ghost, frame.tick);
      if (pose) this.drawGhostTag(camera, view, pose, label);
    });
    this.drawHud(frame, view, camera, follow);
    ctx.restore();
  }

  private drawWater(frame: SceneFrame, camera: Camera, reach: number) {
    const { ctx } = this;
    if (!this.ripples) return;
    this.ripplePattern ??= ctx.createPattern(this.ripples, "repeat");
    const pattern = this.ripplePattern;
    if (!pattern || typeof pattern.setTransform !== "function" || typeof DOMMatrix === "undefined") return;
    // Ripples 14 m across, drifting slowly downwind.
    const drift = unit(frame.race.wind.from + 180);
    const s = 14 / 256;
    const t = frame.time * 0.35;
    pattern.setTransform(new DOMMatrix([s, 0, 0, s, drift.x * t, -drift.z * t]));
    ctx.fillStyle = pattern;
    ctx.fillRect(camera.x - reach, -camera.z - reach, reach * 2, reach * 2);
  }

  private drawGusts(race: CouchRace, camera: Camera, reach: number) {
    if (!race.gusts) return;
    const { ctx } = this;
    for (const patch of this.patches) {
      const radius = 1 / Math.sqrt(patch.inverseRadiusSquared);
      const r = radius * 1.8;
      // The nearest copies of this patch on the repeating tile.
      const baseX = patch.x + GUST_TILE * Math.round((camera.x - patch.x) / GUST_TILE);
      const baseZ = patch.z + GUST_TILE * Math.round((camera.z - patch.z) / GUST_TILE);
      for (const ox of [-GUST_TILE, 0, GUST_TILE]) {
        for (const oz of [-GUST_TILE, 0, GUST_TILE]) {
          const x = baseX + ox, z = baseZ + oz;
          if (Math.abs(x - camera.x) > reach + r || Math.abs(z - camera.z) > reach + r) continue;
          const strength = clamp(Math.abs(patch.amplitude), 0, 1);
          const gradient = ctx.createRadialGradient(x, -z, 0, x, -z, r);
          const colour = patch.amplitude > 0 ? `rgba(2, 38, 92, ${0.32 * strength})` : `rgba(210, 245, 255, ${0.2 * strength})`;
          gradient.addColorStop(0, colour);
          gradient.addColorStop(1, patch.amplitude > 0 ? "rgba(2, 38, 92, 0)" : "rgba(210, 245, 255, 0)");
          ctx.fillStyle = gradient;
          ctx.fillRect(x - r, -z - r, r * 2, r * 2);
        }
      }
    }
  }

  private drawLand() {
    if (!this.land || !this.landBounds) return;
    const b = this.landBounds;
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.drawImage(this.land, b.west, -b.north, b.east - b.west, b.north - b.south);
  }

  private drawWind(frame: SceneFrame, camera: Camera, reach: number) {
    const { ctx } = this;
    const down = unit(frame.race.wind.from + 180);
    const cell = 7;
    const i0 = Math.floor((camera.x - reach) / cell), i1 = Math.ceil((camera.x + reach) / cell);
    const j0 = Math.floor((camera.z - reach) / cell), j1 = Math.ceil((camera.z + reach) / cell);
    ctx.lineCap = "round";
    ctx.lineWidth = 0.09;
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const h = hash(i, j);
        if (h > 0.55) continue;
        const phase = (frame.time * 0.45 + hash(j, i) * 7) % 1;
        const travel = phase * 4;
        const x = i * cell + hash(i + 3, j) * cell + down.x * travel;
        const z = j * cell + hash(i, j + 5) * cell + down.z * travel;
        const alpha = Math.sin(phase * Math.PI) * 0.32;
        ctx.strokeStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(x, -z);
        ctx.lineTo(x + down.x * 1.8, -(z + down.z * 1.8));
        ctx.stroke();
      }
    }
  }

  private drawCourse(race: CouchRace, follow: number, time: number, player: PlayerTag) {
    const { ctx } = this;
    const boat = race.racers[follow].boat;
    // The start line, and a course's own finish line when it has one. The one she is sailing for stands out:
    // yellow to start, chequered to finish.
    const { finish } = boat.course;
    const lines = [{ pins: [-1, 1].map((side) => coursePoint(startLine.along, side * startLine.halfWidth)), starts: true, finishes: !finish }];
    if (finish) lines.push({ pins: lineEnds(finish), starts: false, finishes: true });
    ctx.save();
    for (const { pins, starts, finishes } of lines) {
      const chequered = finishes && boat.phase === 2;
      const active = chequered || starts && boat.phase === 0;
      ctx.lineWidth = active ? 0.22 : 0.12;
      ctx.lineDashOffset = 0;
      ctx.setLineDash(chequered ? [0.6, 0.6] : [0.9, 0.7]);
      ctx.strokeStyle = chequered ? "rgba(255,255,255,0.95)" : active ? "rgba(255,219,64,0.95)" : "rgba(255,255,255,0.35)";
      ctx.beginPath();
      ctx.moveTo(pins[0].x, -pins[0].z);
      ctx.lineTo(pins[1].x, -pins[1].z);
      ctx.stroke();
      if (chequered) {
        ctx.lineDashOffset = 0.6;
        ctx.strokeStyle = "rgba(20,20,30,0.85)";
        ctx.stroke();
      }
      ctx.setLineDash([]);
      for (const pin of pins) {
        ctx.fillStyle = "#ffdb40";
        ctx.beginPath();
        ctx.arc(pin.x, -pin.z, 0.33, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 0.08;
        ctx.strokeStyle = INK;
        ctx.stroke();
      }
    }
    ctx.lineDashOffset = 0;
    // A faint guide from the boat to where she is going next.
    const target = nextTarget(boat);
    if (!boat.finished) {
      ctx.setLineDash([0.5, 0.9]);
      ctx.lineWidth = 0.12;
      ctx.strokeStyle = hexAlpha(player.colour, 0.55);
      ctx.beginPath();
      ctx.moveTo(boat.x, -boat.z);
      ctx.lineTo(target.x, -target.z);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const nextIndex = boat.phase === 1 ? boat.leg % boat.course.marks.length : -1;
    boat.course.marks.forEach((mark, i) => {
      const at = markPoint(mark);
      const next = i === nextIndex;
      const bob = Math.sin(time * 2 + i) * 0.04;
      // Ripple ring round the buoy.
      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.lineWidth = 0.07;
      ctx.beginPath();
      ctx.arc(at.x, -at.z, 0.75 + ((time * 0.6 + i * 0.3) % 1) * 0.6, 0, Math.PI * 2);
      ctx.stroke();
      if (next) {
        const pulse = 2.2 + Math.sin(time * 4) * 0.25;
        ctx.strokeStyle = hexAlpha(player.colour, 0.9);
        ctx.lineWidth = 0.16;
        ctx.beginPath();
        ctx.arc(at.x, -at.z, pulse, 0, Math.PI * 2);
        ctx.stroke();
        this.drawRoundingArrow(at, mark.approach ?? 0, player.colour);
      }
      ctx.fillStyle = "rgba(0,20,40,0.35)";
      ctx.beginPath();
      ctx.ellipse(at.x + 0.18, -at.z + 0.22, 0.5, 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
      const ball = ctx.createRadialGradient(at.x - 0.15, -at.z - 0.18 + bob, 0.05, at.x, -at.z + bob, 0.5);
      ball.addColorStop(0, "#ffb37a");
      ball.addColorStop(1, "#d9480f");
      ctx.fillStyle = ball;
      ctx.beginPath();
      ctx.arc(at.x, -at.z + bob, 0.48, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  }

  /** Clockwise arrow round the next mark: every mark is kept to starboard. */
  private drawRoundingArrow(at: Point, approach: number, colour: string) {
    const { ctx } = this;
    const dir = unit(approach);
    // Port of the approach track, in canvas coordinates (y = −z).
    const start = Math.atan2(-dir.x, -dir.z) - 0.35;
    const end = start + Math.PI * 1.15;
    const r = 3.4;
    ctx.strokeStyle = hexAlpha(colour, 0.8);
    ctx.lineWidth = 0.2;
    ctx.setLineDash([0.5, 0.35]);
    ctx.beginPath();
    ctx.arc(at.x, -at.z, r, start, end, false);
    ctx.stroke();
    ctx.setLineDash([]);
    const tip = { x: at.x + Math.cos(end) * r, y: -at.z + Math.sin(end) * r };
    const tangent = end + Math.PI / 2;
    ctx.fillStyle = hexAlpha(colour, 0.9);
    ctx.beginPath();
    ctx.moveTo(tip.x + Math.cos(tangent) * 0.7, tip.y + Math.sin(tangent) * 0.7);
    ctx.lineTo(tip.x + Math.cos(tangent + 2.5) * 0.6, tip.y + Math.sin(tangent + 2.5) * 0.6);
    ctx.lineTo(tip.x + Math.cos(tangent - 2.5) * 0.6, tip.y + Math.sin(tangent - 2.5) * 0.6);
    ctx.closePath();
    ctx.fill();
  }

  private drawWake(boat: Boat) {
    const { ctx } = this;
    const points = boat.wake;
    if (points.length < 2) return;
    ctx.lineCap = "round";
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1], b = points[k];
      const ageA = boat.time - a.time, ageB = boat.time - b.time;
      const fade = clamp(1 - ageB / 4, 0, 1) * clamp(b.power / 2.2, 0.25, 1);
      if (fade <= 0.02) continue;
      for (const side of [-1, 1]) {
        const spreadA = 0.42 + ageA * 0.6, spreadB = 0.42 + ageB * 0.6;
        ctx.strokeStyle = `rgba(255,255,255,${(0.55 * fade).toFixed(3)})`;
        ctx.lineWidth = 0.1 + ageB * 0.05;
        ctx.beginPath();
        ctx.moveTo(a.x + a.direction.z * spreadA * side, -(a.z - a.direction.x * spreadA * side));
        ctx.lineTo(b.x + b.direction.z * spreadB * side, -(b.z - b.direction.x * spreadB * side));
        ctx.stroke();
      }
      ctx.strokeStyle = `rgba(230,250,255,${(0.35 * fade).toFixed(3)})`;
      ctx.lineWidth = 0.45 * fade + 0.1;
      ctx.beginPath();
      ctx.moveTo(a.x, -a.z);
      ctx.lineTo(b.x, -b.z);
      ctx.stroke();
    }
  }

  private drawGhost(pose: GhostPose, colour: string) {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = 0.42;
    this.drawHull(pose, { hull: "#ffffff", sail: colour, lifeJacket: "#ffffff" }, 0, false, false);
    ctx.restore();
  }

  private drawBoat(boat: Boat, livery: { hull: string; sail: string; lifeJacket: string; rig?: { cockpit: string } },
    time: number, bumped: boolean) {
    this.drawHull(boat, livery, time, boat.trimState === "flapping" || boat.trimState === "into wind", boat.recover > 0, boat);
    if (bumped) {
      const { ctx } = this;
      ctx.strokeStyle = "rgba(255,240,120,0.8)";
      ctx.lineWidth = 0.12;
      ctx.beginPath();
      ctx.arc(boat.x, -boat.z, 1.9, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private drawHull(pose: { x: number; z: number; heading: number; heel: number; boom: number },
    livery: { hull: string; sail: string; lifeJacket: string; rig?: { cockpit: string } }, time: number,
    luffing: boolean, capsized: boolean, boat?: Boat) {
    const { ctx } = this;
    const half = HULL_LENGTH / 2;
    const lean = clamp(pose.heel, -80, 80);
    const squash = Math.max(0.55, Math.cos(radians(lean)));
    ctx.save();
    ctx.translate(pose.x, -pose.z);
    ctx.rotate(radians(pose.heading));
    // Shadow on the water.
    ctx.fillStyle = "rgba(0,20,45,0.3)";
    ctx.save();
    ctx.translate(0.22, 0.28);
    pramPath(ctx, half, squash);
    ctx.fill();
    ctx.restore();
    // Hull and deck.
    ctx.fillStyle = livery.hull;
    pramPath(ctx, half, squash);
    ctx.fill();
    ctx.lineWidth = 0.07;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.fillStyle = livery.rig?.cockpit ?? "#d8b98a";
    ctx.save();
    ctx.scale(0.8, 0.86);
    pramPath(ctx, half, squash);
    ctx.fill();
    ctx.restore();
    // Rudder and tiller.
    const steer = boat?.steer ?? 0;
    ctx.strokeStyle = "#5a3b1e";
    ctx.lineWidth = 0.09;
    ctx.beginPath();
    ctx.moveTo(0, half);
    ctx.lineTo(steer * 0.32, half + 0.42);
    ctx.moveTo(0, half);
    ctx.lineTo(-steer * 0.28, half - 0.7);
    ctx.stroke();
    // Sailor: weight athwartships, fore-and-aft.
    const weight = boat?.weight ?? 0, fore = boat?.fore ?? 0;
    const sx = weight * 0.5 * squash, sy = 0.2 - fore * 0.5;
    ctx.fillStyle = livery.lifeJacket;
    ctx.beginPath();
    ctx.ellipse(sx, sy, 0.27, 0.21, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 0.05;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.fillStyle = "#f2c79a";
    ctx.beginPath();
    ctx.arc(sx + weight * 0.06, sy - 0.04, 0.13, 0, Math.PI * 2);
    ctx.fill();
    // Rig: the sail's foot along the boom, its head leaning out over the water as she heels.
    const mastY = -0.62;
    const boomAngle = capsized ? Math.sign(pose.boom || 1) * 1.45 : pose.boom;
    const boomLength = 1.95;
    const boomEnd = { x: Math.sin(boomAngle) * boomLength, y: mastY + Math.cos(boomAngle) * boomLength };
    const headLean = capsized ? Math.sign(pose.boom || 1) * 3.8 : Math.sin(radians(lean)) * 3.9;
    const head = { x: headLean, y: mastY + 0.35 };
    const side = Math.sign(boomAngle) || 1;
    // The cloth bulges to leeward of the boom; a luffing sail shivers instead.
    const flutter = luffing ? Math.sin(time * 26) * 0.3 : 0;
    const depth = (capsized ? 0.15 : luffing ? 0.12 : 0.5) + flutter;
    const normal = { x: side * Math.cos(boomAngle), y: -side * Math.sin(boomAngle) };
    const mid = { x: boomEnd.x * 0.45 + normal.x * depth * 2, y: mastY + (boomEnd.y - mastY) * 0.45 + normal.y * depth * 2 };
    const alpha = ctx.globalAlpha;
    // Heeled, the top of the sail leans out over the water: a softer triangle toward the masthead.
    if (Math.abs(headLean) > 0.25) {
      ctx.globalAlpha = alpha * 0.45;
      ctx.fillStyle = livery.sail;
      ctx.beginPath();
      ctx.moveTo(0, mastY);
      ctx.lineTo(head.x, head.y);
      ctx.lineTo(boomEnd.x, boomEnd.y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = alpha * (capsized ? 0.7 : 0.96);
    ctx.fillStyle = livery.sail;
    ctx.beginPath();
    ctx.moveTo(0, mastY);
    ctx.quadraticCurveTo(mid.x, mid.y, boomEnd.x, boomEnd.y);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 0.06;
    ctx.strokeStyle = "rgba(7,47,89,0.75)";
    ctx.stroke();
    // Two battens across the leech.
    ctx.lineWidth = 0.04;
    ctx.strokeStyle = "rgba(7,47,89,0.45)";
    ctx.beginPath();
    for (const t of [0.55, 0.78]) {
      const cx = 2 * (1 - t) * t * mid.x + t * t * boomEnd.x;
      const cy = (1 - t) * (1 - t) * mastY + 2 * (1 - t) * t * mid.y + t * t * boomEnd.y;
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx - normal.x * 0.3, cy - normal.y * 0.3);
    }
    ctx.stroke();
    ctx.globalAlpha = alpha;
    // Boom and mast.
    ctx.strokeStyle = "#2b3440";
    ctx.lineWidth = 0.08;
    ctx.beginPath();
    ctx.moveTo(0, mastY);
    ctx.lineTo(boomEnd.x, boomEnd.y);
    ctx.stroke();
    ctx.strokeStyle = "#c9ced6";
    ctx.lineWidth = 0.1;
    ctx.beginPath();
    ctx.moveTo(0, mastY);
    ctx.lineTo(head.x, head.y);
    ctx.stroke();
    ctx.fillStyle = "#2b3440";
    ctx.beginPath();
    ctx.arc(0, mastY, 0.08, 0, Math.PI * 2);
    ctx.fill();
    if (capsized) {
      ctx.strokeStyle = "rgba(255,255,255,0.7)";
      ctx.lineWidth = 0.1;
      ctx.beginPath();
      ctx.arc(0, 0, 1.7 + Math.sin(time * 6) * 0.15, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawTag(camera: Camera, view: Viewport, boat: Boat, player: PlayerTag, own: boolean) {
    const { ctx } = this;
    const at = toScreen(camera, view, boat);
    const u = unitSize(view);
    const inside = at.x > view.x - u && at.x < view.x + view.w + u && at.y > view.y - u && at.y < view.y + view.h + u;
    if (inside) {
      if (own) return;
      const y = at.y - camera.scale * 2.2;
      ctx.font = `${Math.round(u * 1.05)}px ${DISPLAY}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const width = ctx.measureText(player.tag).width + u * 1.1;
      ctx.fillStyle = player.colour;
      roundRect(ctx, at.x - width / 2, y - u * 0.75, width, u * 1.5, u * 0.5);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.fillText(player.tag, at.x, y + u * 0.05);
      return;
    }
    if (own) return;
    this.edgeArrow(view, at, player.colour, player.tag, u);
  }

  private drawGhostTag(camera: Camera, view: Viewport, pose: GhostPose, label: string) {
    const at = toScreen(camera, view, pose);
    const u = unitSize(view);
    const { ctx } = this;
    if (at.x < view.x || at.x > view.x + view.w || at.y < view.y || at.y > view.y + view.h) return;
    ctx.font = `${Math.round(u * 0.9)}px ${BODY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.fillText(label, at.x, at.y - camera.scale * 2.1);
  }

  /** An arrow at the edge of a view pointing at something off it. */
  private edgeArrow(view: Viewport, at: { x: number; y: number }, colour: string, label: string, u: number) {
    const { ctx } = this;
    const cx = view.x + view.w / 2, cy = view.y + view.h / 2;
    const angle = Math.atan2(at.y - cy, at.x - cx);
    const insetX = view.w / 2 - u * 2.6, insetY = view.h / 2 - u * 5.5;
    const t = Math.min(insetX / Math.max(1e-6, Math.abs(Math.cos(angle))), insetY / Math.max(1e-6, Math.abs(Math.sin(angle))));
    const x = cx + Math.cos(angle) * t, y = cy + Math.sin(angle) * t;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = colour;
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = Math.max(1.5, u * 0.15);
    ctx.save();
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(u * 1.3, 0);
    ctx.lineTo(-u * 0.6, u * 0.85);
    ctx.lineTo(-u * 0.3, 0);
    ctx.lineTo(-u * 0.6, -u * 0.85);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    ctx.font = `${Math.round(u * 0.95)}px ${DISPLAY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = Math.max(2, u * 0.3);
    ctx.strokeStyle = "rgba(4,30,64,0.8)";
    const lx = -Math.cos(angle) * u * 1.9, ly = -Math.sin(angle) * u * 1.6;
    ctx.strokeText(label, lx, ly);
    ctx.fillStyle = "#fff";
    ctx.fillText(label, lx, ly);
    ctx.restore();
  }

  private drawHud(frame: SceneFrame, view: Viewport, camera: Camera, follow: number) {
    const { ctx } = this;
    const { race } = frame;
    const racer = race.racers[follow];
    const { boat } = racer;
    const player = frame.players[follow];
    const u = unitSize(view);
    const pad = u * 0.9;
    ctx.textBaseline = "alphabetic";
    // Player card: tag, boat, place.
    const order = standings(race);
    const place = order.indexOf(follow) + 1;
    const cardW = u * 12.5, cardH = u * 3.6;
    this.card(view.x + pad, view.y + pad, cardW, cardH, u);
    ctx.fillStyle = player.colour;
    roundRect(ctx, view.x + pad, view.y + pad, u * 0.7, cardH, u * 0.35);
    ctx.fill();
    ctx.fillStyle = MUTED;
    ctx.textAlign = "left";
    ctx.font = `700 ${Math.round(u * 1.05)}px ${BODY}`;
    ctx.fillText(`${player.tag} · ${racer.fleet.name}`, view.x + pad + u * 1.4, view.y + pad + u * 1.45);
    ctx.fillStyle = TEXT;
    ctx.font = `850 ${Math.round(u * 1.6)}px ${BODY}`;
    const placeText = race.racers.length > 1 ? (boat.finished ? `Finished ${ordinal(place)}` : ordinal(place)) : boat.finished ? "Finished" : "Time trial";
    ctx.fillText(placeText, view.x + pad + u * 1.4, view.y + pad + u * 3.1);
    // Clock, top middle, with the wind arrow under it.
    const clock = race.status === "countdown" ? `-${countdownLeft(race).toFixed(1)}` : formatTime(boat.finished ? boat.finishTime : raceClock(race));
    ctx.textAlign = "center";
    ctx.font = `850 ${Math.round(u * 1.7)}px ${BODY}`;
    const clockW = Math.max(u * 6.5, ctx.measureText(clock).width + u * 1.6);
    const cx = view.x + view.w / 2;
    this.card(cx - clockW / 2, view.y + pad, clockW, u * 2.6, u);
    ctx.fillStyle = TEXT;
    ctx.fillText(clock, cx, view.y + pad + u * 1.95);
    this.drawWindArrow(cx, view.y + pad + u * 4.4, u, race.wind.from - camera.heading, race.wind.speed);
    // Next mark, top right.
    const target = nextTarget(boat);
    const distance = Math.hypot(target.x - boat.x, target.z - boat.z);
    const marks = boat.course.marks;
    const total = roundings(boat.course);
    const next = boat.finished ? "Finished" : boat.phase === 0 ? (racer.recalled ? "Back behind the line" : "Start line")
      : boat.phase === 2 ? "Finish line" : `Mark ${boat.leg + 1}/${total}`;
    const detail = boat.finished ? formatTime(boat.finishTime) : boat.phase === 1 ? `${marks[boat.leg % marks.length].name} · ${Math.round(distance)} m` : `${Math.round(distance)} m`;
    ctx.textAlign = "right";
    const rightX = view.x + view.w - pad;
    const nextW = u * 12;
    this.card(rightX - nextW, view.y + pad, nextW, cardH, u);
    ctx.fillStyle = TEXT;
    ctx.font = `850 ${Math.round(u * 1.35)}px ${BODY}`;
    ctx.fillText(next, rightX - u * 0.9, view.y + pad + u * 1.75);
    ctx.fillStyle = MUTED;
    ctx.font = `700 ${Math.round(u * 0.95)}px ${BODY}`;
    ctx.fillText(detail, rightX - u * 0.9, view.y + pad + u * 3.05);
    // Off-screen next mark.
    if (!boat.finished) {
      const at = toScreen(camera, view, target);
      const margin = u * 3;
      if (at.x < view.x + margin || at.x > view.x + view.w - margin || at.y < view.y + u * 6 || at.y > view.y + view.h - u * 6) {
        this.edgeArrow(view, at, "#ff8a3d", `${Math.round(distance)} m`, u * 0.85);
      }
    }
    this.drawGauges(view, u, boat);
    this.drawMiniMap(frame, view, u, follow);
    // Centre messages: countdown, over early, announcements, finish.
    ctx.textAlign = "center";
    const midY = view.y + view.h * 0.3;
    if (race.status === "countdown") {
      const left = Math.ceil(countdownLeft(race));
      this.bigText(String(left), cx, midY, u * (left <= 3 ? 5 : 3.6), left <= 3 ? "#ffdb40" : "#fff");
    } else if (race.tick - COUNTDOWN * TICK_RATE < TICK_RATE && !racer.recalled) {
      this.bigText("GO!", cx, midY, u * 5, "#80ffdc");
    }
    if (racer.recalled) this.ribbon("Over early! Go back behind the line", cx, view.y + view.h * 0.42, u, "#d7262f");
    else if (markReminder(boat)) this.ribbon(markReminder(boat), cx, view.y + view.h * 0.42, u, "#a53512");
    else if (racer.message && race.tick < racer.messageUntil) this.ribbon(racer.message, cx, view.y + view.h * 0.42, u, "rgba(4,30,64,0.82)");
    if (boat.finished) {
      const text = race.racers.length > 1 ? `${ordinal(place)}! ${formatTime(boat.finishTime)}` : formatTime(boat.finishTime);
      this.bigText(text, cx, midY, u * 3.4, "#ffdb40");
    }
  }

  private drawWindArrow(x: number, y: number, u: number, relative: number, speed: number) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = "rgba(4,30,64,0.6)";
    ctx.beginPath();
    ctx.arc(0, 0, u * 1.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.rotate(radians(relative + 180));
    ctx.fillStyle = "#c5f2ff";
    ctx.beginPath();
    ctx.moveTo(0, -u * 1.15);
    ctx.lineTo(u * 0.6, u * 0.35);
    ctx.lineTo(u * 0.18, u * 0.2);
    ctx.lineTo(u * 0.18, u * 1.05);
    ctx.lineTo(-u * 0.18, u * 1.05);
    ctx.lineTo(-u * 0.18, u * 0.2);
    ctx.lineTo(-u * 0.6, u * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.font = `${Math.round(u * 0.8)}px ${BODY}`;
    ctx.textAlign = "center";
    ctx.fillStyle = "#fff";
    ctx.fillText(`wind ${Math.round(speed)} kn`, x, y + u * 2.5);
  }

  private drawGauges(view: Viewport, u: number, boat: Boat) {
    const { ctx } = this;
    const pad = u * 0.9;
    const w = u * 11.5, h = u * 8;
    const x = view.x + pad, y = view.y + view.h - pad - h;
    this.card(x, y, w, h, u);
    ctx.textAlign = "left";
    ctx.fillStyle = TEXT;
    ctx.font = `850 ${Math.round(u * 2)}px ${BODY}`;
    ctx.fillText(knots(boat.speed).toFixed(1), x + u * 0.9, y + u * 2.3);
    const kw = ctx.measureText(knots(boat.speed).toFixed(1)).width;
    ctx.font = `${Math.round(u * 0.85)}px ${BODY}`;
    ctx.fillText("kn", x + u * 1.1 + kw, y + u * 2.3);
    const trim = boat.recover > 0 ? ["Capsized!", WARNING] : boat.trimState === "into wind" ? ["In irons: bear away", WARNING]
      : boat.trimState === "flapping" ? ["Luffing: sheet in", "#ffc94a"] : boat.trimState === "tight" ? ["Too tight: ease", "#ffc94a"]
      : ["Sail drawing", "#7af2c4"];
    ctx.fillStyle = trim[1];
    ctx.font = `800 ${Math.round(u * 0.95)}px ${BODY}`;
    ctx.fillText(trim[0], x + u * 0.9, y + u * 3.6);
    // Heel bar: centre is flat, red past 25°.
    const barX = x + u * 0.9, barW = w - u * 1.8, barY = y + u * 5.15, barH = u * 0.55;
    ctx.fillStyle = TRACK;
    roundRect(ctx, barX, barY, barW, barH, barH / 2);
    ctx.fill();
    const heel = clamp(boat.heel / 50, -1, 1);
    ctx.fillStyle = Math.abs(boat.heel) > 25 ? "#ff8266" : Math.abs(boat.heel) > 14 ? "#ffc94a" : "#7af2c4";
    const mid = barX + barW / 2;
    ctx.fillRect(Math.min(mid, mid + heel * barW / 2), barY, Math.abs(heel * barW / 2), barH);
    ctx.fillStyle = TEXT;
    ctx.fillRect(mid - 1, barY - u * 0.15, 2, barH + u * 0.3);
    // Sheet bar: how far eased against where the wind wants it.
    const sheetY = y + u * 6.95;
    ctx.fillStyle = TRACK;
    roundRect(ctx, barX, sheetY, barW, barH, barH / 2);
    ctx.fill();
    ctx.fillStyle = "#8fd4f5";
    ctx.fillRect(barX, sheetY, barW * boat.sheet, barH);
    ctx.textAlign = "left";
    ctx.font = `${Math.round(u * 0.7)}px ${BODY}`;
    ctx.fillStyle = MUTED;
    ctx.textAlign = "right";
    ctx.fillText("heel", barX + barW, barY - u * 0.4);
    ctx.fillText("sheet eased", barX + barW, sheetY - u * 0.4);
  }

  private drawMiniMap(frame: SceneFrame, view: Viewport, u: number, follow: number) {
    const { ctx } = this;
    const { race } = frame;
    const size = Math.min(view.w * 0.3, view.h * 0.32, u * 13);
    const pad = u * 0.9;
    const x0 = view.x + view.w - pad - size, y0 = view.y + view.h - pad - size * 0.8;
    const layout = miniMapLayout(race.course, size, size * 0.8);
    this.card(x0, y0, size, size * 0.8, u);
    const px = (p: Point) => x0 + layout.x(p), py = (p: Point) => y0 + layout.y(p);
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = "rgba(197,242,255,0.6)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (const p of layout.route) ctx.lineTo(px(p), py(p));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = "#ffdb40";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px(layout.pins[0]), py(layout.pins[0]));
    ctx.lineTo(px(layout.pins[1]), py(layout.pins[1]));
    ctx.stroke();
    if (layout.finishPins) {
      ctx.strokeStyle = "#fffef7";
      ctx.beginPath();
      ctx.moveTo(px(layout.finishPins[0]), py(layout.finishPins[0]));
      ctx.lineTo(px(layout.finishPins[1]), py(layout.finishPins[1]));
      ctx.stroke();
    }
    const boat = race.racers[follow].boat;
    const nextIndex = boat.phase === 1 ? boat.leg % race.course.marks.length : -1;
    layout.marks.forEach((mark, i) => {
      ctx.fillStyle = i === nextIndex ? "#80ffdc" : "#ff7a1a";
      ctx.beginPath();
      ctx.arc(px(mark), py(mark), i === nextIndex ? u * 0.5 : u * 0.36, 0, Math.PI * 2);
      ctx.fill();
    });
    for (const { ghost } of frame.ghosts) {
      const pose = sampleGhost(ghost, race.tick);
      if (!pose) continue;
      ctx.strokeStyle = "rgba(255,255,255,0.8)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px(pose), py(pose), u * 0.32, 0, Math.PI * 2);
      ctx.stroke();
    }
    race.racers.forEach((racer, i) => {
      ctx.fillStyle = frame.players[i].colour;
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px(racer.boat), py(racer.boat), u * (i === follow ? 0.48 : 0.38), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
    ctx.fillStyle = "#fff";
    ctx.font = `${Math.round(u * 0.75)}px ${DISPLAY}`;
    ctx.textAlign = "right";
    ctx.fillText("N ↑", x0 + size - u * 0.5, y0 + u * 1.1);
  }

  /** One instrument card, as the single-player HUD draws it. */
  private card(x: number, y: number, w: number, h: number, u: number) {
    const { ctx } = this;
    ctx.fillStyle = PANEL;
    roundRect(ctx, x, y, w, h, u * 0.8);
    ctx.fill();
    ctx.strokeStyle = EDGE;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  private bigText(text: string, x: number, y: number, size: number, colour: string) {
    const { ctx } = this;
    ctx.font = `${Math.round(size)}px ${DISPLAY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = size * 0.16;
    ctx.strokeStyle = "rgba(4,30,64,0.85)";
    ctx.strokeText(text, x, y);
    ctx.fillStyle = colour;
    ctx.fillText(text, x, y);
    ctx.textBaseline = "alphabetic";
  }

  private ribbon(text: string, x: number, y: number, u: number, background: string) {
    const { ctx } = this;
    ctx.font = `${Math.round(u * 1.15)}px ${BODY}`;
    const lines = wrapText(ctx, text, u * 26);
    const lineH = u * 1.5;
    const width = Math.max(...lines.map((line) => ctx.measureText(line).width)) + u * 2;
    const height = lines.length * lineH + u * 0.8;
    ctx.fillStyle = background;
    roundRect(ctx, x - width / 2, y - height / 2, width, height, u * 0.7);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    lines.forEach((line, i) => ctx.fillText(line, x, y - height / 2 + u * 0.4 + lineH * (i + 0.5)));
    ctx.textBaseline = "alphabetic";
  }

  private drawBanner(text: string, views: Viewport[]) {
    const { ctx } = this;
    const u = unitSize(views[0]);
    // On the divider, clear of the HUD cards at the corners of each view.
    const sideBySide = views.length > 1 && views[1].x > 0;
    const x = sideBySide ? views[1].x - 2 : views.length > 1 ? this.width * 0.3 : this.width / 2;
    const y = sideBySide ? this.height * 0.62 : views.length > 1 ? views[1].y - 2 : this.height - u * 1.6;
    ctx.font = `${Math.round(u * 1.05)}px ${DISPLAY}`;
    const w = ctx.measureText(text).width + u * 2;
    ctx.fillStyle = "rgba(255,219,64,0.95)";
    roundRect(ctx, x - w / 2, y - u * 0.95, w, u * 1.9, u * 0.9);
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x, y + u * 0.05);
    ctx.textBaseline = "alphabetic";
  }
}

/** Where a boat is sailing next: the line before the start and after the last mark, else her next mark. */
export function nextTarget(boat: Pick<Boat, "phase" | "leg" | "course">): Point {
  if (boat.phase === 2) return finishLine(boat.course).centre;
  if (boat.phase !== 1) return lineCentre();
  const { marks } = boat.course;
  return markPoint(marks[boat.leg % marks.length]);
}

/** Fits the course (marks, line, the route between them) into a box, north up. */
export function miniMapLayout(course: Course, width: number, height: number) {
  const marks = course.marks.map(markPoint);
  const pins = [-1, 1].map((side) => coursePoint(startLine.along, side * startLine.halfWidth));
  /** A course's own finish line, when it has one. */
  const finishPins = course.finish ? lineEnds(course.finish) : null;
  const points = [...marks, ...pins, ...finishPins ?? []];
  const xs = points.map((p) => p.x), zs = points.map((p) => p.z);
  const left = Math.min(...xs), right = Math.max(...xs), bottom = Math.min(...zs), top = Math.max(...zs);
  const scale = Math.min((width * 0.8) / Math.max(1, right - left), (height * 0.74) / Math.max(1, top - bottom));
  const cx = (left + right) / 2, cz = (bottom + top) / 2;
  const route = [lineCentre(), ...Array.from({ length: roundings(course) }, (_, i) => marks[i % marks.length]), finishLine(course).centre];
  return {
    marks, pins, finishPins, route,
    x: (p: Point) => width / 2 + clamp((p.x - cx) * scale, -width / 2 + 4, width / 2 - 4),
    y: (p: Point) => height / 2 + 2 - clamp((p.z - cz) * scale, -height / 2 + 4, height / 2 - 4),
  };
}

/** HUD unit in CSS pixels: scales with the view, readable on a phone and not huge on a TV. */
export const unitSize = (view: Viewport) => clamp(Math.min(view.w, view.h) / 38, 9, 24);

function pramPath(ctx: CanvasRenderingContext2D, half: number, squash: number) {
  // A Sabot is a pram: a short square bow, full sides and a wide transom.
  const bow = 0.34 * squash, beam = 0.6 * squash, stern = 0.5 * squash;
  ctx.beginPath();
  ctx.moveTo(-bow, -half);
  ctx.lineTo(bow, -half);
  ctx.quadraticCurveTo(beam * 1.02, -half * 0.62, beam, -half * 0.05);
  ctx.quadraticCurveTo(beam * 0.98, half * 0.7, stern, half);
  ctx.lineTo(-stern, half);
  ctx.quadraticCurveTo(-beam * 0.98, half * 0.7, -beam, -half * 0.05);
  ctx.quadraticCurveTo(-beam * 1.02, -half * 0.62, -bow, -half);
  ctx.closePath();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
  else ctx.rect(x, y, w, h);
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, width: number) {
  const words = text.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const test = line ? line + " " + word : word;
    if (line && ctx.measureText(test).width > width) {
      lines.push(line);
      line = word;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines.slice(0, 3);
}

function hash(a: number, b: number) {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export function hexAlpha(hex: string, alpha: number) {
  const value = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!value) return hex;
  const n = parseInt(value[1], 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${alpha})`;
}

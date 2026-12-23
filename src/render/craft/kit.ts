// What the powerboats and the rowing quads are built with: curved hulls, moulded parts and pipework, gathered by
// material so that a whole boat is a handful of draws.
import {
  BoxGeometry, CatmullRomCurve3, DoubleSide, type Group, Mesh, MeshStandardMaterial, TubeGeometry, Vector3,
} from "three";
import { ParametricGeometry } from "three/examples/jsm/geometries/ParametricGeometry.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { Bucket } from "../sabot/hull";
import { dimSkyLight } from "../sabot/skylight";

export type Point = [number, number, number];
/** A number, or one that changes along the boat from bow (0) to stern (1). */
type Along = number | ((t: number) => number);
const at = (value: Along, t: number) => (typeof value === "number" ? value : value(t));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** A bent pipe through some points. */
export function pipe(b: Bucket, colour: number, radius: number, ...path: Point[]) {
  b.add(new TubeGeometry(new CatmullRomCurve3(path.map((p) => new Vector3(...p))), path.length < 3 ? 1 : path.length * 3, radius, radius < 0.03 ? 5 : 8), colour);
}

/** A block with rounded edges, tipped back by `rake`. */
export function mould(b: Bucket, colour: number, centre: Point, size: Point, radius: number, rake = 0) {
  // A rounded edge too fine to see costs as much to draw as one that shows.
  const block = radius < 0.015 ? new BoxGeometry(...size) : new RoundedBoxGeometry(...size, radius < 0.06 ? 1 : 2, radius);
  b.add(block.rotateX(rake).translate(...centre), colour);
}

/** A curved sheet: `place` gives the point at u, v, each 0 to 1. */
export function sheet(b: Bucket, colour: number, across: number, up: number, place: (u: number, v: number) => Point) {
  b.add(new ParametricGeometry((u, v, p) => { p.set(...place(u, v)); }, across, up), colour);
}

/** The materials a boat is made of. */
export class Yard {
  /** Gelcoat and gloss paint. */
  readonly gloss = new Bucket();
  /** Rubber, vinyl, decking and cloth. */
  readonly matt = new Bucket();
  readonly metal = new Bucket();
  /** Tinted glass seen from outside: dark, with the sky in it. */
  readonly glass = new Bucket();
  /** Clear screens. */
  readonly screen = new Bucket();

  /** Adds the finished boat to `group`, leaving out materials nothing was made of. */
  launch(group: Group) {
    const finish = (bucket: Bucket, roughness: number, metalness: number, opacity = 1, mirrored = true) => {
      if (bucket.empty) return;
      const geometry = bucket.build();
      geometry.deleteAttribute("uv");
      const mesh = new Mesh(geometry, new MeshStandardMaterial({
        vertexColors: true, roughness, metalness, side: DoubleSide,
        opacity, transparent: opacity < 1, depthWrite: opacity === 1,
      }));
      if (mesh.material.transparent) mesh.material.forceSinglePass = true;
      mesh.castShadow = bucket === this.gloss;
      // Rails and screens are too fine to pick out of the ruffled water.
      mesh.userData.noReflect = !mirrored;
      dimSkyLight(mesh);
      group.add(mesh);
    };
    finish(this.gloss, 0.36, 0);
    finish(this.matt, 0.74, 0);
    finish(this.metal, 0.22, 0.85, 1, false);
    finish(this.glass, 0.07, 0.35);
    finish(this.screen, 0.06, 0.2, 0.34, false);
  }
}

/** A hard-chined hull's lines, each from bow (0) to stern (1). Metres; bow toward −Z, waterline at y = 0. */
export interface Lines {
  bow: number;
  stern: number;
  /** Half the width at the gunwale and at the chine. */
  beam(t: number): number;
  chine(t: number): number;
  sheer(t: number): number;
  chineY(t: number): number;
  keel(t: number): number;
  /** How far the foot of the stem lies aft of its head. */
  rake: number;
  /** Curve of the topsides: out above the chine for a flared bow, in for tumblehome. */
  flare?(t: number): number;
}

const CHINE = 0.4;

/** A point on a hull's skin: `v` runs from the keel (0) by the chine (0.4) to the gunwale (1). */
export function skin(lines: Lines, side: number, t: number, v: number): Point {
  const keel = lines.keel(t), sheer = lines.sheer(t), low = lines.chineY(t);
  let x: number, y: number;
  if (v < CHINE) {
    const s = v / CHINE;
    x = lines.chine(t) * s;
    y = mix(keel, low, s ** 1.15);
  } else {
    const s = (v - CHINE) / (1 - CHINE);
    x = mix(lines.chine(t), lines.beam(t), s) + (lines.flare?.(t) ?? 0.05) * Math.sin(Math.PI * s);
    y = mix(low, sheer, s);
  }
  const up = (y - keel) / Math.max(1e-3, sheer - keel);
  return [side * x, y, mix(lines.bow, lines.stern, t) + lines.rake * (1 - up) * (1 - t) ** 5];
}

/** Paints a band along both sides of a hull, between two heights on its skin and two places along it. */
export function band(b: Bucket, colour: number, lines: Lines, from: Along, to: Along, start = 0, end = 1, proud = 0) {
  const steps = Math.max(4, Math.round(30 * (end - start)));
  for (const side of [-1, 1]) {
    sheet(b, colour, steps, 3, (u, v) => {
      const t = mix(start, end, u);
      const [x, y, z] = skin(lines, side, t, mix(at(from, t), at(to, t), v));
      return [x + side * proud, y, z];
    });
  }
}

/** Closes a hull's stern. */
export function transom(b: Bucket, colour: number, lines: Lines, from = 0) {
  sheet(b, colour, 12, 12, (u, v) => {
    const [x, y, z] = skin(lines, 1, 1, mix(from, 1, v));
    return [x * (2 * u - 1), y, z];
  });
}

/** Decks a hull over from gunwale to gunwale, crowned in the middle, or down each side only when `width` is given. */
export function deck(b: Bucket, colour: number, lines: Lines, start: number, end: number, crown = 0, width?: number) {
  const steps = Math.max(4, Math.round(40 * (end - start)));
  const edge = (t: number) => skin(lines, 1, t, 1);
  if (width === undefined) {
    sheet(b, colour, steps, 14, (u, v) => {
      const [x, y, z] = edge(mix(start, end, u)), across = 2 * v - 1;
      return [x * across, y + crown * (1 - across * across) * Math.min(1, x / 0.8), z];
    });
    return;
  }
  for (const side of [-1, 1]) {
    sheet(b, colour, steps, 4, (u, v) => {
      const [x, y, z] = edge(mix(start, end, u));
      return [side * Math.max(0, x - width * v), y + 0.012 * Math.sin(Math.PI * v), z];
    });
  }
}

/** The inside of an open cockpit: walls down from the side decks, and a sole. */
export function well(b: Bucket, wall: number, sole: number, lines: Lines, start: number, end: number, width: number, floor: number, planks?: Bucket) {
  const steps = Math.max(4, Math.round(30 * (end - start)));
  const inner = (t: number, down: number) => {
    const [x, y, z] = skin(lines, 1, t, 1);
    return [Math.max(0.02, x - width - 0.07 * down), mix(y, floor, down), z] as Point;
  };
  for (const side of [-1, 1]) {
    sheet(b, wall, steps, 4, (u, v) => {
      const [x, y, z] = inner(mix(start, end, u), v);
      return [side * x, y, z];
    });
  }
  sheet(planks ?? b, sole, steps, 2, (u, v) => {
    const [x, y, z] = inner(mix(start, end, u), 1);
    return [x * (2 * v - 1), y, z];
  });
  for (const t of [start, end]) {
    sheet(b, wall, 6, 4, (u, v) => {
      const [x, y, z] = inner(t, v);
      return [x * (2 * u - 1), y, z];
    });
  }
}

/** A rubbing strake, rail or rope that follows the gunwale on both sides, `up` above it and `out` from it. */
export function strake(b: Bucket, colour: number, lines: Lines, radius: number, start = 0, end = 1, up = 0, out = 0) {
  for (const side of [-1, 1]) {
    const path = Array.from({ length: 13 }, (_, i): Point => {
      const [x, y, z] = skin(lines, side, mix(start, end, i / 12), 1);
      return [x + side * out, y + up, z];
    });
    pipe(b, colour, radius, ...path);
  }
}

/** Stanchions with a rail along their tops. */
export function railing(b: Bucket, colour: number, lines: Lines, start: number, end: number, posts: number, height: number, inset = 0.06) {
  for (const side of [-1, 1]) {
    const foot = (i: number): Point => {
      const [x, y, z] = skin(lines, side, mix(start, end, i / (posts - 1)), 1);
      return [side * Math.max(0.02, Math.abs(x) - inset), y, z];
    };
    const tops: Point[] = [];
    for (let i = 0; i < posts; i++) {
      const [x, y, z] = foot(i);
      tops.push([x * 0.97, y + height, z]);
      pipe(b, colour, 0.012, [x, y - 0.01, z], [x * 0.97, y + height, z]);
    }
    const [x, y, z] = foot(posts - 1);
    pipe(b, colour, 0.016, ...tops, [x, y + height * 0.5, z + 0.16], [x, y, z + 0.2]);
  }
}

/** A deckhouse seen from above at one height: half its width, its two ends, and how square its corners are. */
export interface Plan { y: number; width: number; front: number; aft: number }

/** A point round a deckhouse at `turn` 0 to 1, starting amidships at the front and going by the starboard side. */
export function round(plan: Plan, turn: number, square = 5): Point {
  const a = turn * Math.PI * 2;
  const s = Math.sin(a), c = Math.cos(a);
  const r = (Math.abs(s) ** square + Math.abs(c) ** square) ** (-1 / square);
  const middle = (plan.front + plan.aft) / 2, half = (plan.aft - plan.front) / 2;
  return [plan.width * r * s, plan.y, middle - half * r * c];
}

/** The wall of a deckhouse between two heights, or the part of it between two turns. */
export function wall(b: Bucket, colour: number, low: Plan, high: Plan, from = 0, to = 1, proud = 0, square = 5, foot = 0, head = 1) {
  sheet(b, colour, Math.max(3, Math.round(64 * (to - from))), 1, (u, v) => {
    const turn = mix(from, to, u), up = mix(foot, head, v);
    const a = round(low, turn, square), c = round(high, turn, square);
    const middle = mix((low.front + low.aft) / 2, (high.front + high.aft) / 2, up);
    const x = mix(a[0], c[0], up), z = mix(a[2], c[2], up);
    const away = Math.hypot(x, z - middle) || 1;
    return [x + proud * x / away, mix(a[1], c[1], up), z + proud * (z - middle) / away];
  });
}

/** Closes a deckhouse over the top, crowned in the middle. */
export function roof(b: Bucket, colour: number, plan: Plan, crown: number, square = 5) {
  const middle = (plan.front + plan.aft) / 2;
  sheet(b, colour, 48, 4, (u, v) => {
    const [x, y, z] = round(plan, u, square);
    return [x * v, y + crown * (1 - v * v), middle + (z - middle) * v];
  });
}

/** Windows round a deckhouse: panes of dark glass between posts, at these turns. */
export function windows(yard: Yard, low: Plan, high: Plan, panes: readonly [number, number][], tint = 0x1b2a33, square = 5) {
  for (const [from, to] of panes) wall(yard.glass, tint, low, high, from, to, 0.012, square, 0.08, 0.92);
}

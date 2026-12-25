// What the powerboats and the rowing quads are built with: curved hulls, moulded parts and pipework, gathered by
// material so that a whole boat is a handful of draws.
import {
  BoxGeometry, CapsuleGeometry, CatmullRomCurve3, CylinderGeometry, DoubleSide, type Group, Mesh, MeshStandardMaterial,
  Quaternion, SphereGeometry, TubeGeometry, Vector3,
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
    const finish = (bucket: Bucket, roughness: number, metalness: number, opacity = 1, mirrored = true, tone = 1) => {
      if (bucket.empty) return;
      const geometry = bucket.build();
      geometry.deleteAttribute("uv");
      const mesh = new Mesh(geometry, new MeshStandardMaterial({
        vertexColors: true, roughness, metalness, side: DoubleSide,
        opacity, transparent: opacity < 1, depthWrite: opacity === 1,
      }));
      if (mesh.material.transparent) mesh.material.forceSinglePass = true;
      mesh.castShadow = bucket === this.gloss;
      mesh.material.color.setScalar(tone);
      // Rails and screens are too fine to pick out of the ruffled water.
      mesh.userData.noReflect = !mirrored;
      // Glass is what shows the sky; everything else takes it turned down (../sabot/skylight.ts).
      if (bucket !== this.glass && bucket !== this.screen) dimSkyLight(mesh);
      group.add(mesh);
    };
    finish(this.gloss, 0.36, 0);
    finish(this.matt, 0.74, 0);
    finish(this.metal, 0.22, 0.85, 1, false);
    // Glass is a tinted mirror for the sky: the tint is what colours the reflection.
    finish(this.glass, 0.05, 0.85, 1, true, 7);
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

// ── Fittings ────────────────────────────────────────────────────────────────
// Cheap ones: a boat carries dozens, and none is ever seen closer than a few metres.

const UP = new Vector3(0, 1, 0);

/** A straight bar from a to b, open ended. */
export function rod(b: Bucket, colour: number, radius: number, a: Point, c: Point, sides = 5) {
  const from = new Vector3(...a), along = new Vector3(...c).sub(from), length = along.length();
  const bar = new CylinderGeometry(radius, radius, length, sides, 1, true);
  bar.applyQuaternion(new Quaternion().setFromUnitVectors(UP, along.normalize()));
  b.add(bar.translate(...from.addScaledVector(along, length / 2).toArray()), colour);
}

/** A rail or rope as straight bars from point to point. */
export function rods(b: Bucket, colour: number, radius: number, path: readonly Point[], sides = 4) {
  for (let i = 1; i < path.length; i++) rod(b, colour, radius, path[i - 1], path[i], sides);
}

export function cleat(b: Bucket, colour: number, [x, y, z]: Point, size = 0.09) {
  rod(b, colour, size * 0.14, [x, y + size * 0.45, z - size], [x, y + size * 0.45, z + size], 4);
  for (const s of [-0.4, 0.4]) rod(b, colour, size * 0.12, [x, y, z + s * size], [x, y + size * 0.45, z + s * size], 4);
}

/** A fender hanging on a lanyard made fast at `from`. */
export function fender(b: Bucket, colour: number, from: Point, [x, y, z]: Point, radius: number, length: number) {
  b.add(new CapsuleGeometry(radius, length, 3, 8).translate(x, y, z), colour);
  rod(b, 0x1c3152, radius * 0.5, [x, y + length / 2 + radius * 0.6, z], [x, y + length / 2 + radius * 1.15, z], 6);
  rod(b, 0xe8e4d6, 0.007, from, [x, y + length / 2 + radius * 1.1, z], 4);
}

/** A bevelled gunwale: a flat top, a chamfer outboard and a lip back down to the topsides. */
export function capping(b: Bucket, colour: number, lines: Lines, width: number, start = 0, end = 1) {
  const steps = Math.max(6, Math.round(28 * (end - start)));
  const section: [number, number][] = [[-width, 0.006], [-width * 0.25, 0.03], [width * 0.35, 0.012], [width * 0.2, -0.03]];
  for (const side of [-1, 1]) {
    for (let k = 1; k < section.length; k++) {
      sheet(b, colour, steps, 1, (u, v) => {
        const [x, y, z] = skin(lines, side, mix(start, end, u), 1);
        const out = mix(section[k - 1][0], section[k][0], v), up = mix(section[k - 1][1], section[k][1], v);
        return [x + side * out * Math.min(1, Math.abs(x) / (width * 2)), y + up, z];
      });
    }
  }
}

/** A rounded moulding lofted up through plans, centred on x, with its top closed. */
export function loft(b: Bucket, colour: number, x: number, rings: readonly Plan[], around = 16, square = 3.5) {
  sheet(b, colour, around, rings.length - 1, (u, v) => {
    const at = v * (rings.length - 1), i = Math.min(rings.length - 2, Math.floor(at)), f = at - i;
    const a = round(rings[i], u, square), c = round(rings[i + 1], u, square);
    return [x + mix(a[0], c[0], f), mix(a[1], c[1], f), mix(a[2], c[2], f)];
  });
  const top = rings[rings.length - 1], middle = (top.front + top.aft) / 2;
  sheet(b, colour, around, 1, (u, v) => {
    const [px, y, z] = round(top, u, square);
    return [x + px * v, y + 0.015 * (1 - v), middle + (z - middle) * v];
  });
}

/**
 * An outboard hung on a transom at z, `y` the height of its clamp: a raked cowling with a stripe, the leg, the
 * anti-ventilation plate, the gearcase and a three-bladed screw.
 */
export function outboard(gloss: Bucket, metal: Bucket, x: number, y: number, z: number, size: number, cowl: number, stripe: number) {
  const ring = (up: number, width: number, front: number, aft: number): Plan =>
    ({ y: y + up * size, width: width * size, front: z + front * size, aft: z + aft * size });
  const dark = 0x171c21;
  loft(gloss, dark, x, [ring(0.04, 0.13, 0.06, 0.4), ring(0.17, 0.17, 0.02, 0.5)]);
  loft(gloss, stripe, x, [ring(0.17, 0.176, 0.015, 0.505), ring(0.215, 0.18, 0.015, 0.512)]);
  loft(gloss, cowl, x, [ring(0.215, 0.174, 0.02, 0.505), ring(0.38, 0.166, 0.07, 0.5), ring(0.49, 0.11, 0.15, 0.43)]);
  loft(gloss, dark, x, [ring(-0.62, 0.035, 0.14, 0.3), ring(0.06, 0.07, 0.1, 0.34)], 8);
  mould(gloss, dark, [x, y - 0.4 * size, z + 0.25 * size], [0.26 * size, 0.018, 0.36 * size], 0.006);
  gloss.add(new SphereGeometry(1, 8, 6).scale(0.065 * size, 0.065 * size, 0.22 * size).translate(x, y - 0.66 * size, z + 0.23 * size), dark);
  rod(gloss, dark, 0.012 * size, [x, y - 0.7 * size, z + 0.22 * size], [x, y - 0.84 * size, z + 0.27 * size], 4);
  for (let k = 0; k < 3; k++) {
    const a = k * Math.PI * 2 / 3;
    sheet(metal, 0x9aa3a8, 2, 2, (u, v) => {
      const out = 0.02 + 0.11 * u, turn = a + (v - 0.5) * 1.1 * (1 - 0.4 * u);
      return [x + size * out * Math.cos(turn), y - 0.66 * size + size * out * Math.sin(turn), z + size * (0.45 + 0.05 * (v - 0.5))];
    });
  }
  mould(gloss, dark, [x, y - 0.02 * size, z + 0.04 * size], [0.24 * size, 0.2 * size, 0.14 * size], 0.012);
}

/** A window set back in its frame: dark glass just proud of the wall, with a surround standing further out. */
export function framed(
  glass: Bucket, frame: Bucket, colour: number, low: Plan, high: Plan, from: number, to: number, tint = 0x1b2a33, square = 5,
  sky?: number,
) {
  const lip = 0.035 / Math.max(0.3, high.y - low.y), side = 0.0045;
  wall(glass, tint, low, high, from, to, 0.008, square, 0.08 + lip, 0.92 - lip);
  // Where the glass is painted rather than shiny, the sky is painted in along its upper part.
  if (sky !== undefined) wall(glass, sky, low, high, from + side, to - side, 0.01, square, 0.62, 0.92 - lip);
  wall(frame, colour, low, high, from, to, 0.028, square, 0.08, 0.08 + lip);
  wall(frame, colour, low, high, from, to, 0.028, square, 0.92 - lip, 0.92);
  wall(frame, colour, low, high, from, from + side, 0.028, square, 0.08, 0.92);
  wall(frame, colour, low, high, to - side, to, 0.028, square, 0.08, 0.92);
}

/**
 * An inflated collar swept along a path: radius and colour change along it (0 to 1). Seams stand a hair proud, the
 * grab line runs in loops along the upper outside and the valves sit on top.
 */
export function inflatable(
  b: Bucket, path: readonly Point[], radius: (t: number) => number, parts: readonly [number, number, number][],
  options: { around?: number; along?: number; seams?: readonly number[]; line?: Bucket; loops?: number } = {},
) {
  const { around = 10, along = 48, seams = [], line, loops = 8 } = options;
  const curve = new CatmullRomCurve3(path.map((p) => new Vector3(...p)));
  const point = (t: number, angle: number, proud = 0): Point => {
    const p = curve.getPointAt(t), tangent = curve.getTangentAt(t);
    const across = new Vector3(tangent.z, 0, -tangent.x).normalize(), r = radius(t) + proud;
    p.addScaledVector(across, r * Math.cos(angle));
    return [p.x, p.y + r * Math.sin(angle), p.z];
  };
  for (const [from, to, colour] of parts) {
    sheet(b, colour, Math.max(2, Math.round(along * (to - from))), around, (u, v) => point(mix(from, to, u), v * Math.PI * 2));
  }
  for (const t of seams) sheet(b, 0x3f474d, 1, around, (u, v) => point(t + (u - 0.5) * 0.0045, v * Math.PI * 2, 0.004));
  // Cones close the tube aft.
  for (const t of [0, 1]) {
    const tip = curve.getPointAt(t).addScaledVector(curve.getTangentAt(t), (t ? 0.9 : -0.9) * radius(t));
    sheet(b, 0x23292e, 1, around, (u, v) => {
      const [x, y, z] = point(t, v * Math.PI * 2);
      return [mix(x, tip.x, u * 0.9), mix(y, tip.y, u * 0.9), mix(z, tip.z, u * 0.9)];
    });
  }
  if (!line) return;
  // Which side of the path is outboard depends on the way it was drawn.
  const mid = curve.getPointAt(0.25), ahead = curve.getTangentAt(0.25);
  const outboardSide = ahead.z * mid.x - ahead.x * mid.z >= 0;
  const eye = (t: number, sag: number) => point(t, outboardSide ? 0.6 - sag : Math.PI - 0.6 + sag, 0.012);
  for (let i = 0; i < loops; i++) {
    const a = mix(0.07, 0.93, i / loops), c = mix(0.07, 0.93, (i + 1) / loops);
    rods(line, 0xe9e6da, 0.011, [eye(a, 0), eye((a + c) / 2, 0.45), eye(c, 0)], 3);
    line.add(new SphereGeometry(0.036, 6, 4).scale(1, 0.45, 1).translate(...eye(a, 0)), 0x23292e);
  }
  for (const t of [0.13, 0.43, 0.57, 0.87]) {
    line.add(new CylinderGeometry(0.035, 0.035, 0.022, 8).translate(...point(t, Math.PI / 2, 0.006)), 0x15191d);
  }
}

// What the clubhouse and its dock are finished with: windows, boards, concrete, sails, signs and deck gear. Light and
// shade that would cost something per pixel (the sky in the glass, shadow under the eaves, a wet foot on the ramp) is
// painted into the vertex colours instead, and everything goes into the clubhouse's one mesh.
import { BufferGeometry, Color, Float32BufferAttribute, Matrix4, TorusGeometry, TubeGeometry, CatmullRomCurve3, Vector3 } from "three";
import { smoothstep } from "../sabot/dims";
import type { MeshBuilder } from "./build";
import { hash } from "./data";

const colour = new Color();

/** A colour, lightened or darkened. */
export const tone = (hex: number, by = 1) => new Color(hex).multiplyScalar(by);

/** Faces with a colour at every corner, gathered up and grafted into the scenery in one go. */
export class Paint {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colours: number[] = [];

  /** A triangle whose corners each have a colour, and a normal where the surface is curved. */
  tri(p: readonly Vector3[], c: readonly Color[], n?: readonly Vector3[]) {
    const flat = new Vector3().subVectors(p[1], p[0]).cross(new Vector3().subVectors(p[2], p[0])).normalize();
    // Lit from both sides, so a normal has to agree with the winding.
    const order = n && n[0].dot(flat) < 0 ? [0, 2, 1] : [0, 1, 2];
    if (order[1] === 2) flat.negate();
    for (const i of order) {
      const normal = n?.[i] ?? flat;
      this.positions.push(p[i].x, p[i].y, p[i].z);
      this.normals.push(normal.x, normal.y, normal.z);
      this.colours.push(c[i].r, c[i].g, c[i].b);
    }
  }

  quad(p: readonly Vector3[], c: readonly Color[] | Color | number, n?: readonly Vector3[]) {
    const all = Array.isArray(c) ? c : Array<Color>(4).fill(typeof c === "number" ? colour.setHex(c).clone() : c as Color);
    this.tri([p[0], p[1], p[2]], [all[0], all[1], all[2]], n && [n[0], n[1], n[2]]);
    this.tri([p[0], p[2], p[3]], [all[0], all[2], all[3]], n && [n[0], n[2], n[3]]);
  }

  /** A shape made elsewhere, painted one colour. */
  shape(source: BufferGeometry, hex: number, place?: Matrix4) {
    const geometry = source.index ? source.toNonIndexed() : source;
    if (place) geometry.applyMatrix4(place);
    const { position, normal } = geometry.attributes;
    colour.setHex(hex);
    for (let i = 0; i < position.count; i++) {
      this.positions.push(position.getX(i), position.getY(i), position.getZ(i));
      this.normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      this.colours.push(colour.r, colour.g, colour.b);
    }
    geometry.dispose();
    source.dispose();
  }

  /** A rope or hose along some points. */
  line(hex: number, radius: number, path: readonly Vector3[], segments = path.length * 4) {
    this.shape(new TubeGeometry(new CatmullRomCurve3([...path]), segments, radius, 4), hex);
  }

  /** A coil of rope lying flat. */
  coil(hex: number, at: Vector3, radius: number, turns = 3) {
    for (let i = 0; i < turns; i++) {
      const r = radius * (1 - i * 0.22);
      this.shape(new TorusGeometry(r, 0.026, 4, 14).rotateX(Math.PI / 2).translate(at.x + i * 0.012, at.y + 0.028 + i * 0.008, at.z - i * 0.01), hex);
    }
  }

  graftInto(builder: MeshBuilder) {
    if (!this.positions.length) return;
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(this.colours, 3));
    builder.graft(geometry, new Matrix4());
  }
}

/** A wall, as the point `along` it at height `y`, `out` from its face. */
export type Face = (along: number, y: number, out: number) => Vector3;

export function panel(paint: Paint, face: Face, from: number, to: number, low: number, high: number, out: number, below: Color, above = below) {
  paint.quad([face(from, low, out), face(to, low, out), face(to, high, out), face(from, high, out)], [below, below, above, above]);
}

/** A bar standing proud of a wall: front, top, underside and ends. */
export function ledge(paint: Paint, face: Face, from: number, to: number, low: number, high: number, out: number, hex: number) {
  const face4 = (a: Vector3, b: Vector3, c: Vector3, d: Vector3, by: number) => paint.quad([a, b, c, d], tone(hex, by));
  panel(paint, face, from, to, low, high, out, tone(hex, 0.94), tone(hex));
  face4(face(from, high, 0), face(to, high, 0), face(to, high, out), face(from, high, out), 1.12);
  face4(face(from, low, 0), face(to, low, 0), face(to, low, out), face(from, low, out), 0.5);
  for (const s of [from, to]) face4(face(s, low, 0), face(s, low, out), face(s, high, out), face(s, high, 0), 0.78);
}

/** How much light reaches a wall just under an eave or a slab at `top`. */
export const eaveShade = (y: number, top: number, depth = 0.9) => 1 - 0.55 * smoothstep(top - depth, top, y);

/**
 * Windows set back in a frame: lights of equal width from `from` to `to`. Each pane carries the sky in its upper part, a
 * dim room below with a lamp or a chair back here and there, a slant of glare, and the shadow of the head above it.
 */
export function glazing(
  paint: Paint, face: Face, from: number, to: number, low: number, high: number, lights: number,
  options: { frame?: number; sill?: number; seed?: number; fine?: boolean } = {},
) {
  const { frame = 0x6a4a3a, sill = 0xd9d6cc, seed = 1, fine = true } = options;
  const width = (to - from) / lights, h = high - low, glass = 0.045;
  for (let k = 0; k < lights; k++) {
    const a = from + k * width, b = a + width, chance = hash(seed, k);
    const sheen = 0.92 + 0.16 * hash(k, seed);
    // Room, horizon and sky, from the sill up.
    const rows: [number, number][] = [[0, 0x222a2e], [0.34, 0x2e3b42], [0.46, 0x55706c], [0.58, 0x7fa6c4], [0.86, 0xa9cbe6], [1, 0x3d5566]];
    for (let i = 1; i < rows.length; i++) {
      panel(paint, face, a, b, low + h * rows[i - 1][0], low + h * rows[i][0], glass, tone(rows[i - 1][1], sheen), tone(rows[i][1], sheen));
    }
    if (fine) {
      if (chance > 0.55) panel(paint, face, a + width * 0.3, a + width * 0.62, low + h * 0.3, low + h * 0.37, glass + 0.002, tone(0xd9a75c));
      if (chance < 0.7) {
        const x = a + width * (0.15 + 0.4 * hash(seed + 3, k));
        panel(paint, face, x, x + width * 0.24, low, low + h * (0.18 + 0.12 * chance), glass + 0.002, tone(0x141a1d));
      }
      // Glare slanting across the pane.
      const lean = width * 0.3, at = a + width * (0.08 + 0.3 * hash(seed + 5, k));
      paint.quad(
        [face(at, low + h * 0.4, glass + 0.003), face(at + width * 0.12, low + h * 0.4, glass + 0.003), face(at + lean + width * 0.12, high - 0.05, glass + 0.003), face(at + lean, high - 0.05, glass + 0.003)],
        [tone(0x62808f), tone(0x62808f), tone(0xc4dcec), tone(0xc4dcec)],
      );
    }
  }
  const bar = 0.05;
  ledge(paint, face, from - bar, to + bar, high, high + bar * 1.6, 0.13, frame);
  ledge(paint, face, from - bar * 2, to + bar * 2, low - bar * 1.4, low, 0.18, sill);
  for (let k = 0; k <= lights; k++) {
    const s = from + k * width;
    ledge(paint, face, s - bar / 2, s + bar / 2, low, high, k === 0 || k === lights ? 0.12 : 0.1, frame);
  }
  // A transom bar, and the shadow the head of the frame throws down the glass.
  if (fine) ledge(paint, face, from, to, low + h * 0.74, low + h * 0.77, 0.07, frame);
  panel(paint, face, from, to, high - h * 0.1, high, glass + 0.006, tone(0x35505f), tone(0x121a1f));
}

/** Courses of brick, each length a touch different, darker under whatever overhangs at `top`. */
export function brickwork(paint: Paint, face: Face, from: number, to: number, low: number, high: number, hex: number, top = high, seed = 0) {
  const rows = Math.round((high - low) / 0.215), rise = (high - low) / rows;
  for (let j = 0; j < rows; j++) {
    const y = low + j * rise, pieces = 7, step = (to - from) / pieces, shift = (j % 2) * step * 0.5;
    for (let i = 0; i <= pieces; i++) {
      const a = Math.max(from, from + i * step - shift), b = Math.min(to, from + (i + 1) * step - shift);
      if (b <= a) continue;
      const by = (0.91 + 0.18 * hash(i + seed, j)) * eaveShade(y + rise / 2, top);
      panel(paint, face, a, b, y + 0.022, y + rise, 0.006, tone(hex, by));
    }
    // The mortar between courses.
    panel(paint, face, from, to, y, y + 0.022, 0.006, tone(0x8a6255, eaveShade(y, top)));
  }
}

/** Lapped weatherboards: each leans out at its foot and shades the one below. */
export function weatherboards(paint: Paint, face: Face, from: number, to: number, low: number, high: number, hex: number, top = high) {
  const rows = Math.round((high - low) / 0.2), rise = (high - low) / rows;
  for (let j = 0; j < rows; j++) {
    const y = low + j * rise, by = (0.95 + 0.1 * hash(j, 17)) * eaveShade(y, top);
    paint.quad(
      [face(from, y, 0.045), face(to, y, 0.045), face(to, y + rise, 0.008), face(from, y + rise, 0.008)],
      [tone(hex, by * 1.05), tone(hex, by * 1.05), tone(hex, by * 0.8), tone(hex, by * 0.8)],
    );
    panel(paint, face, from, to, y - 0.012, y, 0.045, tone(hex, by * 0.6));
  }
}

/**
 * A slope of terracotta tiles in lapped courses. `slope` gives the point `along` the eave and `up` the slope, each 0 to 1,
 * standing `out` from it.
 */
export function tiles(paint: Paint, slope: (along: number, up: number, out: number) => Vector3, courses: number, columns: number, hex: number, seed = 0) {
  for (let j = 0; j < courses; j++) {
    const low = j / courses, high = (j + 1) / courses;
    for (let i = 0; i < columns; i++) {
      const a = i / columns, b = (i + 1) / columns, by = 0.84 + 0.34 * hash(i + seed * 31, j + 7);
      // Weathered darker toward the ridge and the eave, where the moss takes hold.
      const age = 0.86 + 0.14 * Math.sin(Math.PI * low);
      paint.quad([slope(a, low, 0.075), slope(b, low, 0.075), slope(b, high, 0.02), slope(a, high, 0.02)],
        [tone(hex, 1.12 * by * age), tone(hex, 1.12 * by * age), tone(hex, 0.72 * by * age), tone(hex, 0.72 * by * age)]);
    }
    paint.quad([slope(0, low, 0), slope(1, low, 0), slope(1, low, 0.075), slope(0, low, 0.075)], tone(hex, 0.38));
  }
  // The ridge capping.
  paint.quad([slope(0, 0.965, 0.1), slope(1, 0.965, 0.1), slope(1, 1, 0.14), slope(0, 1, 0.14)], tone(hex, 0.92));
}

const GLYPHS: Record<string, readonly string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  G: ["01111", "10000", "10000", "10011", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["111", "010", "010", "010", "010", "010", "111"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  N: ["10001", "11001", "11001", "10101", "10011", "10011", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  " ": ["000", "000", "000", "000", "000", "000", "000"],
};

/** A painted board with block lettering, centred `middle` along a wall, reading the right way from outside. */
export function sign(paint: Paint, face: Face, words: string, middle: number, low: number, height: number, out: number, board = 0xf1ede0, ink = 0x17345c) {
  const dot = height / 10;
  const widths = [...words].map((c) => GLYPHS[c][0].length + 1);
  const length = (widths.reduce((a, b) => a + b, -1) + 4) * dot;
  // Which way along the wall is the reader's right.
  const right = face(1, low, 0).sub(face(0, low, 0)), outward = face(0, low, 1).sub(face(0, low, 0));
  const way = right.dot(new Vector3(0, 1, 0).cross(outward)) >= 0 ? 1 : -1;
  ledge(paint, face, middle - length / 2, middle + length / 2, low, low + height, out, board);
  let x = 2 * dot - length / 2;
  [...words].forEach((letter, n) => {
    GLYPHS[letter].forEach((row, j) => {
      for (const run of row.matchAll(/1+/g)) {
        const a = middle + way * (x + (run.index - 0.14) * dot), b = middle + way * (x + (run.index + run[0].length + 0.14) * dot);
        const y = low + height - 1.5 * dot - (j + 1) * dot;
        panel(paint, face, a, b, y, y + dot * 1.02, out + 0.006, tone(ink));
      }
    });
    x += widths[n] * dot;
  });
}

/** A point on a deck or ramp: `across` it and `along` it, each 0 to 1. */
export type Floor = (across: number, along: number) => Vector3;

/**
 * Weathered boards laid across a floor with a shadow gap between each: every board silvered or browned on its own,
 * some butted from two lengths, the ends showing. `count` boards run along the floor's length.
 */
export function boards(paint: Paint, floor: Floor, count: number, seed: number, thick = 0.05) {
  const palette = [0x9a978c, 0xa8a59a, 0x8d877a, 0x99917f, 0xb0ada3, 0x857a69];
  const down = new Vector3(0, -thick, 0), under = new Vector3(0, -thick * 0.7, 0);
  // The dark under the boards shows through the gaps.
  paint.quad([floor(0, 0), floor(1, 0), floor(1, 1), floor(0, 1)].map((p) => p.add(under)), 0x4a4439);
  for (let i = 0; i < count; i++) {
    const a = i / count, b = (i + 0.93) / count, joint = 0.3 + 0.4 * hash(seed, i);
    const lengths = hash(i, seed + 9) > 0.45 ? [[0, joint - 0.003], [joint + 0.003, 1]] : [[0, 1]];
    lengths.forEach(([from, to], k) => {
      const base = palette[Math.floor(hash(i * 3 + k, seed) * palette.length)];
      const by = 0.94 + 0.12 * hash(seed + k, i * 7);
      const p = [floor(from, a), floor(to, a), floor(to, b), floor(from, b)];
      paint.quad(p, [tone(base, by), tone(base, by * 0.93), tone(base, by * 0.9), tone(base, by * 1.03)]);
    });
    for (const u of [0, 1]) {
      const p = floor(u, a), q = floor(u, b);
      paint.quad([p, q, q.clone().add(down), p.clone().add(down)], tone(0x6b6253, 0.8 + 0.3 * hash(i, seed)));
    }
  }
}

/**
 * A concrete ramp from `top` (along 0) into the water (along 1): grooved for grip, patched and stained, dark where the
 * river wets it, with a band of weed along the waterline and tufts of it trailing.
 */
export function concrete(paint: Paint, floor: Floor, cells: number, seed: number, fine = true) {
  const across = fine ? 6 : 2, along = fine ? cells : Math.ceil(cells / 2);
  const shade = (p: Vector3, i: number, j: number) => {
    const wet = 1 - smoothstep(0.02, 0.17, p.y), weed = 1 - smoothstep(0.03, 0.11, Math.abs(p.y - 0.01) + 0.05 * hash(i, j + seed));
    return tone(0xaaa69a, 0.86 + 0.22 * hash(i * 13 + seed, j)).lerp(tone(0x55574e), wet * 0.85).lerp(tone(0x46552a), weed * 0.8)
      .multiplyScalar(p.y < -0.05 ? 0.6 : 1);
  };
  const up = new Vector3(0, 1, 0);
  for (let j = 0; j < along; j++) {
    for (let i = 0; i < across; i++) {
      const p = [floor(i / across, j / along), floor((i + 1) / across, j / along), floor((i + 1) / across, (j + 1) / along), floor(i / across, (j + 1) / along)];
      paint.quad(p, [shade(p[0], i, j), shade(p[1], i + 1, j), shade(p[2], i + 1, j + 1), shade(p[3], i, j + 1)]);
    }
  }
  if (!fine) return;
  // Grooves across the slope, an expansion joint down the middle and the kerb faces.
  const groove = (from: Vector3, to: Vector3, width: Vector3) => {
    const lift = up.clone().multiplyScalar(0.004);
    const p = [from, to, to.clone().add(width), from.clone().add(width)].map((q) => q.clone().add(lift));
    paint.quad(p, p.map((q) => shade(q, 3, 5).multiplyScalar(0.78)));
  };
  const rows = along * 2;
  for (let j = 1; j < rows; j++) groove(floor(0.03, j / rows), floor(0.97, j / rows), floor(0, (j + 0.14) / rows).sub(floor(0, j / rows)));
  for (let j = 0; j < along; j++) groove(floor(0.5, j / along), floor(0.5, (j + 1) / along), floor(0.506, 0).sub(floor(0.5, 0)));
  for (const u of [0, 1]) for (let j = 0; j < along; j++) {
    const p = floor(u, j / along), q = floor(u, (j + 1) / along), down = new Vector3(0, -0.2, 0);
    paint.quad([p, q, q.clone().add(down), p.clone().add(down)], tone(0x6e6c63, 1 - 0.5 * smoothstep(0, 1, j / along)));
  }
  // Weed trailing from the waterline, on a ramp that reaches it.
  if (floor(0.5, 1).y > 0) return;
  let lowest = 1;
  while (lowest > 0 && floor(0.5, lowest).y < 0.03) lowest -= 0.02;
  for (let i = 0; i < 70; i++) {
    const u = hash(seed, i), p = floor(u, lowest + 0.09 * (hash(i, seed) - 0.3)), q = floor(Math.min(1, u + 0.012 + 0.02 * hash(i, 5)), lowest);
    const tip = floor(u, Math.min(1, lowest + 0.05 + 0.07 * hash(i, 8)));
    p.y += 0.01; q.y += 0.01; tip.y += 0.012;
    paint.tri([p, q, tip], [tone(0x4f5f24), tone(0x5d6b2c), tone(0x2e3a16)]);
  }
}

/** A round pile, dark and weedy where the river reaches it. */
export function roundPile(builder: MeshBuilder, at: Vector3, radius: number, top: number, hex: number) {
  builder.piles.push({ x: at.x, z: at.z, radius });
  builder.cylinder(at.clone().setY(-1.2), radius * 1.04, 1.42, 0x27301d, 7, radius * 1.04, null);
  builder.cylinder(at.clone().setY(0.22), radius, top - 0.22, hex, 7);
  builder.cylinder(at.clone().setY(0.2), radius * 1.07, 0.07, 0x55584a, 7, radius * 1.02, null);
}

/** A steel bollard with a mushroom head. */
export function bollard(builder: MeshBuilder, at: Vector3) {
  builder.cylinder(at, 0.075, 0.26, 0x23272a, 8, 0.065, null);
  builder.cylinder(at.clone().setY(at.y + 0.26), 0.11, 0.07, 0x34393d, 8, 0.075, 0x5d6468);
}

/** Where a sail hangs: its own rig plan, in the frame of the boat it is set on. */
export interface Rig {
  mastZ: number;
  boom: number;
  luff: number;
  chord(v: number): number;
}

const SEGMENTS: Record<string, string> = {
  0: "abcdef", 1: "bc", 2: "abged", 3: "abgcd", 4: "fgbc", 5: "afgcd", 6: "afgedc", 7: "abc", 8: "abcdefg", 9: "abfgcd",
};
/** Each stroke of a sail number, in a box one wide and two high: left, bottom, right, top. */
const STROKES: Record<string, [number, number, number, number]> = {
  a: [0, 1.78, 1, 2], b: [0.76, 1, 1, 2], c: [0.76, 0, 1, 1], d: [0, 0, 1, 0.22], e: [0, 0, 0.24, 1], f: [0, 1, 0.24, 2], g: [0, 0.89, 1, 1.11],
};

/**
 * A Sabot's sail hanging with shape in it: full in the middle, twisting off at the head, with its roach, luff sleeve,
 * panel seams, battens, window and number. `band` paints the head panel.
 */
export function sail(
  paint: Paint, place: Matrix4, rig: Rig, cloth: number, band: number, number: string, seed: number, fine = true,
) {
  const ROWS = fine ? 16 : 7, COLUMNS = fine ? 8 : 4;
  const at = (u: number, up: number) => {
    const chord = rig.chord(up);
    const belly = 0.17 * chord * Math.sin(Math.PI * u ** 0.62) * (1 - 0.35 * up);
    const crease = 0.014 * Math.sin(up * 31 + u * 6 + seed) * Math.max(0, 1 - u * 3);
    // The boom is eased a little to starboard and the head twists further off than that.
    return new Vector3(0.17 * u * (1 - up) + belly + crease + 0.22 * u * up * up, rig.boom + 0.02 + rig.luff * up + 0.03 * u * (1 - up), rig.mastZ + 0.025 + chord * u);
  };
  const facing = (u: number, up: number) => {
    const du = at(Math.min(1, u + 0.02), up).sub(at(Math.max(0, u - 0.02), up));
    const dv = at(u, Math.min(1, up + 0.02)).sub(at(u, Math.max(0, up - 0.02)));
    return dv.cross(du).normalize();
  };
  const turn = new Matrix4().extractRotation(place);
  const set = (u: number, up: number, lift = 0) => at(u, up).addScaledVector(facing(u, up), lift).applyMatrix4(place);
  const normal = (u: number, up: number) => facing(u, up).applyMatrix4(turn);
  const patch = (u0: number, u1: number, v0: number, v1: number, hex: number, lift: number, shade = 1) => {
    const corners: [number, number][] = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    // Cloth is brighter where it curves to the wind and dimmer toward the leech and the boom.
    paint.quad(
      corners.map(([u, v]) => set(u, v, lift)),
      corners.map(([u, v]) => tone(hex, shade * (0.82 + 0.26 * Math.sin(Math.PI * Math.min(1, u * 0.8 + 0.12))) * (0.86 + 0.16 * smoothstep(0, 0.3, v)))),
      corners.map(([u, v]) => normal(u, v)),
    );
  };
  for (let j = 0; j < ROWS; j++) {
    const v0 = j / ROWS, v1 = (j + 1) / ROWS, panelTone = 0.95 + 0.08 * hash(Math.floor(j / 3), seed);
    for (let i = 0; i < COLUMNS; i++) patch(i / COLUMNS, (i + 1) / COLUMNS, v0, v1, v0 >= 0.72 ? band : cloth, 0, panelTone);
  }
  if (!fine) return;
  for (const side of [-1, 1]) {
    const lift = 0.006 * side;
    // Luff sleeve round the mast, leech tape, foot rope and the panel seams.
    for (let j = 0; j < 8; j++) {
      patch(0, 0.055, j / 8, (j + 1) / 8, 0xb9bec2, lift, 0.9);
      patch(0.975, 1, j / 8, (j + 1) / 8, 0x8f969c, lift);
    }
    for (let i = 0; i < COLUMNS; i++) {
      patch(i / COLUMNS, (i + 1) / COLUMNS, 0, 0.012, 0x8f969c, lift);
      for (const v of [0.24, 0.48, 0.72]) patch(i / COLUMNS, (i + 1) / COLUMNS, v, v + 0.004, 0xbcc1c3, lift);
    }
    // Battens, running in from the leech.
    for (const v of [0.18, 0.4, 0.62, 0.83]) {
      for (let i = 0; i < 3; i++) patch(0.56 + i * 0.147, 0.56 + (i + 1) * 0.147, v - 0.035 * (1 - i / 3), v - 0.035 * (1 - (i + 1) / 3) + 0.009, 0xa3aaae, lift * 1.4);
    }
    // Window, then the number: reading forward to aft on each side.
    for (let i = 0; i < 3; i++) patch(0.3 + i * 0.14, 0.3 + (i + 1) * 0.14, 0.09, 0.18, 0x93aab4, lift * 1.2);
    const wide = 0.125, gap = 0.035;
    [...number].forEach((digit, n) => {
      for (const stroke of SEGMENTS[digit]) {
        const [l, b, r, t] = STROKES[stroke];
        const slot = side > 0 ? number.length - 1 - n : n;
        const x = (k: number) => 0.14 + slot * (wide + gap) + wide * (side > 0 ? 1 - k : k);
        const [u0, u1] = [x(l), x(r)].sort((p, q) => p - q);
        patch(u0, u1, 0.47 + b * 0.07, 0.47 + t * 0.07, 0x1b2430, lift * 1.8);
      }
    });
  }
}

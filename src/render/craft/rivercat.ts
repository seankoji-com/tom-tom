// The river ferry: a nineteen-metre catamaran with a low glazed saloon and a wheelhouse set forward on the roof.
import { CylinderGeometry, Group, SphereGeometry, TorusGeometry } from "three";
import { smoothstep } from "../sabot/dims";
import { mould, type Plan, pipe, type Point, roof, sheet, wall, windows, Yard } from "./kit";

const GREEN = 0x00684b, DEEP = 0x07382c, CREAM = 0xf6efd6, GOLD = 0xf2b21b, GRAPHITE = 0x161c20, STEEL = 0xbfc9ce, BUOY = 0xe4571d;
/** Each hull's middle out from the centreline, and half its width: 2.9 m to the outside, as the race knows her. */
const APART = 2.2, HALF = 0.64;

/** A slender round-bilged hull's skin: `v` from the keel (0) to the deck edge (1). */
function pontoon(side: number, way: number, t: number, v: number): Point {
  const fine = Math.sin((Math.PI / 2) * Math.min(1, t / 0.34)) ** 0.8;
  const width = HALF * fine * (1 - 0.1 * smoothstep(0.75, 1, t));
  const keel = -0.62 + 0.5 * Math.max(0, 1 - t / 0.16) ** 2;
  const top = 1.12 + 0.24 * (1 - t) ** 3;
  const x = width * Math.min(1, v / 0.42) ** 0.55 * (1 - 0.06 * (1 - v));
  const y = keel + (top - keel) * v;
  return [side * APART + way * x, y, -9.5 + 18.9 * t + 0.95 * (1 - v) * (1 - t) ** 6];
}

function hulls(yard: Yard) {
  const { gloss, matt } = yard;
  const bands: [number, number, number][] = [[DEEP, 0, 0.36], [CREAM, 0.36, 0.39], [GREEN, 0.39, 0.84], [GOLD, 0.84, 0.88], [GREEN, 0.88, 1]];
  for (const side of [-1, 1]) {
    for (const way of [-1, 1]) for (const [colour, from, to] of bands) {
      sheet(gloss, colour, 44, 4, (u, v) => pontoon(side, way, u, from + (to - from) * v));
    }
    sheet(gloss, GREEN, 8, 10, (u, v) => {
      const [x, y, z] = pontoon(side, 1, 1, v);
      return [side * APART + (x - side * APART) * (2 * u - 1), y, z];
    });
    sheet(gloss, CREAM, 44, 6, (u, v) => {
      const [x, y, z] = pontoon(side, 1, u, 1), across = 2 * v - 1;
      return [side * APART + (x - side * APART) * across, y + 0.03 * (1 - across * across), z];
    });
    // Rubbing strake down the outside, with its fenders.
    pipe(matt, GRAPHITE, 0.055, ...Array.from({ length: 13 }, (_, i) => {
      const [x, y, z] = pontoon(side, side, 0.06 + 0.93 * i / 12, 0.95);
      return [x + side * 0.03, y, z] as Point;
    }));
    for (const z of [-5.2, 5.6]) mould(matt, GRAPHITE, [side * 2.9, 0.92, z], [0.14, 0.62, 0.34], 0.05);
  }
}

function lifebuoy(yard: Yard, at: Point) {
  yard.gloss.add(new TorusGeometry(0.27, 0.065, 10, 32).rotateY(Math.PI / 2).translate(...at), BUOY);
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2;
    yard.gloss.add(new TorusGeometry(0.27, 0.069, 10, 6, 0.34).rotateZ(a - 0.17).rotateY(Math.PI / 2).translate(...at), CREAM);
  }
}

export function riverCat() {
  const group = new Group(), yard = new Yard();
  const { gloss, matt, metal } = yard;
  hulls(yard);
  const plan = (y: number, width: number, front: number, aft: number): Plan => ({ y, width, front, aft });

  // Bridge deck between the hulls, its leading edge swept up clear of the water.
  sheet(gloss, GREEN, 40, 10, (u, v) => {
    const t = u * 2 - 1, nose = 1 - smoothstep(0, 0.3, v);
    return [2.3 * t, 0.78 + 0.34 * nose, -7.9 + 16.9 * v - 0.5 * (1 - t * t) * nose];
  });
  const low = plan(1.12, 2.86, -7.9, 9.1), side = plan(1.42, 2.86, -7.85, 9.1);
  wall(gloss, GREEN, low, side, 0, 1, 0, 9);
  wall(gloss, GOLD, plan(1.36, 2.86, -7.86, 9.1), plan(1.42, 2.86, -7.85, 9.1), 0, 1, 0.006, 9);
  roof(matt, 0x8f9a98, side, 0, 9);

  // Saloon: a sill, one long run of glass with slim posts, and the roof over it.
  const foot = plan(1.42, 2.62, -6.9, 6.6), sill = plan(1.92, 2.62, -6.8, 6.55);
  const head = plan(2.86, 2.48, -6.1, 6.4), eave = plan(2.98, 2.7, -6.75, 7.4), crown = plan(3.14, 2.66, -6.6, 7.35);
  wall(gloss, CREAM, foot, sill, 0, 1, 0, 9);
  wall(gloss, CREAM, sill, head, 0, 1, 0, 9);
  const panes: [number, number][] = [[-0.105, -0.055], [-0.05, -0.002], [0.002, 0.05], [0.055, 0.105]].map(([a, b]) => [a, b]);
  // Turns round a long, square plan bunch up at its corners: space the side windows by where they fall along her.
  const turnAt = (z: number) => {
    const middle = (sill.front + sill.aft) / 2, half = (sill.aft - sill.front) / 2;
    return Math.atan2(1, (middle - z) / half) / (Math.PI * 2);
  };
  for (let i = 0; i < 10; i++) {
    const from = turnAt(-5.95 + i * 1.18), to = turnAt(-5.95 + i * 1.18 + 1.09);
    panes.push([from, to], [1 - to, 1 - from]);
  }
  windows(yard, sill, head, panes, 0x1d3038, 9);
  wall(gloss, CREAM, head, eave, 0, 1, 0, 9);
  wall(gloss, GREEN, eave, crown, 0, 1, 0, 9);
  wall(gloss, GOLD, plan(3.02, 2.69, -6.72, 7.39), plan(3.06, 2.685, -6.68, 7.38), 0, 1, 0.008, 9);
  roof(gloss, CREAM, crown, 0.12, 9);
  for (const x of [-0.55, 0.55]) mould(yard.glass, 0x1d3038, [x, 2.12, 6.6], [0.98, 1.3, 0.04], 0.015);

  // Wheelhouse: raked forward windows, a brow over them, and its own roof.
  const bridge = plan(3.2, 1.72, -5.7, -2.6), glazed = plan(3.62, 1.7, -5.62, -2.62), brow = plan(4.36, 1.56, -5.0, -2.72);
  wall(gloss, CREAM, bridge, glazed, 0, 1, 0, 6);
  wall(gloss, CREAM, glazed, brow, 0, 1, 0, 6);
  windows(yard, glazed, brow, [[0.01, 0.05], [0.058, 0.102], [0.898, 0.942], [0.95, 0.99], [0.135, 0.235], [0.247, 0.345], [0.655, 0.753], [0.765, 0.865], [0.41, 0.59]], 0x1d3038, 6);
  const lip = plan(4.42, 1.78, -5.5, -2.45), cap = plan(4.54, 1.74, -5.42, -2.5);
  wall(gloss, CREAM, brow, lip, 0, 1, 0, 6);
  wall(gloss, GREEN, lip, cap, 0, 1, 0, 6);
  roof(gloss, CREAM, cap, 0.08, 6);

  // Mast, radar, horns, aerials and air conditioning along the roof.
  pipe(metal, STEEL, 0.05, [0, 4.55, -3.2], [0, 5.95, -3.0]);
  pipe(metal, STEEL, 0.03, [-0.5, 5.35, -3.09], [0.5, 5.35, -3.09]);
  mould(gloss, CREAM, [0, 5.06, -3.55], [1.3, 0.12, 0.18], 0.05);
  gloss.add(new CylinderGeometry(0.13, 0.16, 0.24, 18).translate(0, 4.88, -3.55), CREAM);
  for (const x of [-0.5, 0, 0.5]) gloss.add(new SphereGeometry(0.06, 12, 8).translate(x, x ? 5.42 : 5.98, x ? -3.09 : -3.0), x < 0 ? 0xc62018 : x ? 0x1a8c3a : 0xfff3cf);
  for (const x of [-0.24, 0.24]) metal.add(new CylinderGeometry(0.1, 0.035, 0.42, 16, 1, true).rotateX(-Math.PI / 2).translate(x, 4.78, -4.7), STEEL);
  for (const x of [-1.3, 1.3]) pipe(matt, 0xe8ebec, 0.012, [x, 4.5, -2.8], [x * 1.04, 6.7, -2.4]);
  for (const z of [-0.7, 1.9, 4.5]) {
    mould(gloss, 0xe3e0d2, [0, 3.42, z], [2.1, 0.34, 1.3], 0.09);
    for (const x of [-0.52, 0.52]) matt.add(new CylinderGeometry(0.36, 0.36, 0.03, 24).translate(x, 3.6, z), GRAPHITE);
  }

  // Rails round the bow and stern decks, seats aft, and lifebuoys along the saloon.
  const rail = (path: Point[], posts: number) => {
    for (const up of [0.52, 0.98]) pipe(metal, STEEL, up > 0.9 ? 0.028 : 0.016, ...path.map(([x, y, z]): Point => [x, y + up, z]));
    for (let i = 0; i < posts; i++) {
      const s = i / (posts - 1) * (path.length - 1), k = Math.min(path.length - 2, Math.floor(s)), f = s - k;
      const [a, b] = [path[k], path[k + 1]];
      const x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f, z = a[2] + (b[2] - a[2]) * f;
      pipe(metal, STEEL, 0.02, [x, y - 0.02, z], [x, y + 0.98, z]);
    }
  };
  for (const s of [-1, 1]) {
    rail([[s * 2.74, 1.42, -6.7], [s * 2.62, 1.4, -7.6], [s * 1.6, 1.4, -7.95]], 5);
    rail([[s * 2.72, 1.42, 7.1], [s * 2.72, 1.42, 8.2], [s * 2.6, 1.42, 9.0], [s * 1.2, 1.42, 9.05]], 7);
    for (const z of [-4.8, 0.2, 5.0]) lifebuoy(yard, [s * 2.7, 1.68, z]);
    for (const z of [-7.6, 8.7]) pipe(metal, STEEL, 0.035, [s * 2.3, 1.42, z - 0.16], [s * 2.3, 1.56, z - 0.05], [s * 2.3, 1.56, z + 0.05], [s * 2.3, 1.42, z + 0.16]);
  }
  rail([[-1.6, 1.4, -7.95], [0, 1.4, -8.05], [1.6, 1.4, -7.95]], 5);
  for (const x of [-1.5, 0, 1.5]) {
    mould(matt, DEEP, [x, 1.86, 7.7], [1.2, 0.08, 0.46], 0.03);
    mould(matt, DEEP, [x, 2.16, 7.94], [1.2, 0.5, 0.08], 0.03, -0.18);
    for (const s of [-0.45, 0.45]) pipe(metal, STEEL, 0.02, [x + s, 1.42, 7.7], [x + s, 1.86, 7.7]);
  }
  yard.launch(group);
  return group;
}

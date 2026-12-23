// The boats lying about the club: dinghies and skiffs rigged on the decks, support RIBs and a cabin launch alongside. Each
// is one coloured geometry, bow toward −Z, for the scenery to graft into the clubhouse's own mesh.
import { CylinderGeometry, SphereGeometry, type BufferGeometry } from "three";
import { Bucket } from "../sabot/hull";
import { smoothstep } from "../sabot/dims";
import { band, deck, type Lines, mould, type Plan, pipe, type Point, roof, sheet, strake, transom, wall, well } from "./kit";

const WHITE = 0xf4f4ee, STEEL = 0xaab4ba, RUBBER = 0x1d2226, TIMBER = 0x6b4a2f, GLASS = 0x22313a;

/** An open dinghy's lines, `length` long and `beam` wide, its keel on y = 0. */
const dinghyLines = (length: number, beam: number): Lines => ({
  bow: -length / 2, stern: length / 2, rake: 0.16,
  beam: (t) => (beam / 2) * (0.12 + 0.88 * Math.sin((Math.PI / 2) * Math.min(1, t / 0.55)) ** 0.8) * (1 - 0.14 * smoothstep(0.6, 1, t)),
  chine: (t) => (beam / 2) * 0.82 * Math.sin((Math.PI / 2) * Math.min(1, 0.05 + t / 0.6)) * (1 - 0.12 * smoothstep(0.6, 1, t)),
  sheer: (t) => 0.4 + 0.1 * (1 - t) ** 2,
  chineY: (t) => 0.1 + 0.22 * (1 - t) ** 2.4,
  keel: (t) => 0.2 * Math.max(0, 1 - t / 0.5) ** 2,
});

/** A rigged dinghy on her trolley, or a skiff with a bowsprit; the sail's colours run up from the foot. */
export function dinghy(sail: readonly number[], skiff: boolean): BufferGeometry {
  const b = new Bucket(), length = skiff ? 3.55 : 2.45, beam = skiff ? 1.36 : 1.12, lift = 0.24;
  const flat = dinghyLines(length, beam);
  const lines: Lines = { ...flat, sheer: (t) => lift + flat.sheer(t), chineY: (t) => lift + flat.chineY(t), keel: (t) => lift + flat.keel(t) };
  band(b, WHITE, lines, 0, 0.4);
  band(b, WHITE, lines, 0.4, 1);
  transom(b, WHITE, lines);
  deck(b, 0xe3e6e2, lines, 0, 0.34, 0.03);
  deck(b, 0xe3e6e2, lines, 0.34, 1, 0, 0.13);
  well(b, 0xd4d9d8, 0x59666e, lines, 0.34, 0.97, 0.13, lift + 0.14);
  strake(b, RUBBER, lines, 0.016);
  mould(b, TIMBER, [0, lift + 0.33, 0.12], [beam * 0.72, 0.03, 0.16], 0.01);
  mould(b, TIMBER, [0, lift + 0.12, length / 2 + 0.05], [0.03, 0.56, 0.2], 0.012, 0.08);
  pipe(b, TIMBER, 0.014, [0, lift + 0.45, length / 2 + 0.02], [0.04, lift + 0.5, length * 0.22]);

  // Mast, boom and a sail set with some belly in it, its clew eased a little to starboard.
  const mastZ = -length * 0.22, height = skiff ? 4.9 : 3.65, foot = lift + 0.72, clew = length * 0.6;
  pipe(b, STEEL, 0.028, [0, lift + 0.2, mastZ], [0, lift + 0.2 + height * 0.5, mastZ], [0, lift + 0.2 + height, mastZ + 0.05]);
  pipe(b, STEEL, 0.022, [0, foot - 0.06, mastZ], [0.17, foot - 0.04, mastZ + clew]);
  if (skiff) pipe(b, RUBBER, 0.026, [0, lift + 0.42, -length * 0.3], [0, lift + 0.5, -length * 0.88]);
  sail.forEach((colour, i) => {
    const place = (u: number, v: number): Point => {
      const up = (i + v) / sail.length, chord = clew * ((1 - up) ** 0.72 * 0.94 + (skiff ? 0.16 : 0.05) * (1 - up * 0.5));
      const belly = 0.11 * chord * Math.sin(Math.PI * u ** 0.75) * (1 - 0.5 * up);
      return [0.17 * u * (1 - up) + belly, foot + (height - 0.62) * up + 0.05 * u * (1 - up), mastZ + 0.03 + chord * u + 0.05 * up];
    };
    sheet(b, colour, 8, Math.max(3, Math.round(10 / sail.length)), place);
  });
  // Trolley.
  for (const side of [-1, 1]) {
    pipe(b, STEEL, 0.018, [side * beam * 0.4, 0.16, 0.1], [side * beam * 0.36, 0.2, -length * 0.2], [0, 0.22, -length * 0.62]);
    b.add(new CylinderGeometry(0.15, 0.15, 0.09, 14).rotateZ(Math.PI / 2).translate(side * beam * 0.46, 0.15, 0.1), RUBBER);
  }
  pipe(b, STEEL, 0.018, [-beam * 0.46, 0.15, 0.1], [beam * 0.46, 0.15, 0.1]);
  return b.build();
}

/** A support RIB lying afloat, with a console and screen on the bigger ones. */
export function supportRib(tube: number, withConsole: boolean): BufferGeometry {
  const b = new Bucket(), length = withConsole ? 4.8 : 3.9, half = (withConsole ? 2.05 : 1.75) / 2, r = withConsole ? 0.25 : 0.21;
  const x = half - r, stern = length / 2, bow = -length / 2 + r;
  const collar: Point[] = [
    [-x, 0.3, stern], [-x, 0.28, stern * 0.4], [-x, 0.3, bow * 0.45], [-x * 0.8, 0.4, bow * 0.78], [-x * 0.38, 0.48, bow * 0.97],
    [0, 0.5, bow], [x * 0.38, 0.48, bow * 0.97], [x * 0.8, 0.4, bow * 0.78], [x, 0.3, bow * 0.45], [x, 0.28, stern * 0.4], [x, 0.3, stern],
  ];
  pipe(b, tube, r, ...collar);
  pipe(b, RUBBER, 0.035, ...collar.map(([px, y, z]): Point => [px * (half + 0.01) / x, y - 0.01, z === bow ? z - r : z - (z < bow * 0.7 ? r * 0.75 : 0)]));
  for (const side of [-1, 1]) b.add(new SphereGeometry(r, 12, 8).scale(1, 1, 1.5).translate(side * x, 0.3, stern), tube);
  // Hull, sole, transom and thwart.
  sheet(b, 0xdfe1dc, 14, 8, (u, v) => {
    const across = 2 * v - 1, fine = smoothstep(0, 0.35, u);
    return [x * across * (0.15 + 0.85 * fine), -0.22 + 0.3 * Math.abs(across) + 0.42 * (1 - fine), bow + (stern - bow) * u];
  });
  sheet(b, 0x6c7678, 10, 3, (u, v) => [x * (2 * v - 1) * (0.3 + 0.7 * smoothstep(0, 0.4, u)), 0.2 + 0.1 * (1 - smoothstep(0, 0.4, u)), bow * 0.8 + (stern - bow * 0.8) * u]);
  mould(b, 0xdfe1dc, [0, 0.32, stern - 0.08], [2 * x, 0.42, 0.1], 0.03);
  if (!withConsole) mould(b, 0x30373b, [0, 0.46, 0.35], [2 * x, 0.07, 0.3], 0.025);
  // Outboard.
  mould(b, 0x23282d, [0, 0.78, stern + 0.12], [0.3, 0.34, 0.44], 0.1, -0.1);
  mould(b, 0x3a4148, [0, 0.92, stern + 0.11], [0.27, 0.12, 0.4], 0.05, -0.1);
  mould(b, 0x23282d, [0, 0.34, stern + 0.14], [0.14, 0.72, 0.2], 0.04, -0.1);
  if (withConsole) {
    mould(b, WHITE, [0, 0.62, -0.3], [0.66, 0.84, 0.62], 0.08);
    mould(b, WHITE, [0, 1.02, -0.34], [0.68, 0.16, 0.5], 0.06, 0.25);
    sheet(b, GLASS, 10, 2, (u, v) => [0.33 * Math.sin((2 * u - 1) * 1.2) / Math.sin(1.2), 1.06 + 0.36 * v, -0.6 + 0.22 * (1 - Math.cos((2 * u - 1) * 1.2)) + 0.14 * v]);
    pipe(b, STEEL, 0.02, [-0.36, 0.9, -0.2], [-0.36, 1.42, -0.36], [0, 1.5, -0.42], [0.36, 1.42, -0.36], [0.36, 0.9, -0.2]);
    mould(b, WHITE, [0, 0.48, 0.55], [0.5, 0.5, 0.6], 0.06);
    mould(b, 0x2b3238, [0, 0.77, 0.55], [0.54, 0.12, 0.64], 0.05);
    pipe(b, STEEL, 0.022, [-0.6, 0.4, 1.7], [-0.52, 1.5, 1.6], [0, 1.66, 1.58], [0.52, 1.5, 1.6], [0.6, 0.4, 1.7]);
  }
  return b.build();
}

/** The club's white cabin launch, lying alongside. */
export function cabinLaunch(): BufferGeometry {
  const b = new Bucket();
  const lines: Lines = {
    bow: -3.2, stern: 3.2, rake: 0.5,
    beam: (t) => 1.15 * Math.sin((Math.PI / 2) * Math.min(1, t / 0.45)) ** 0.7 * (1 - 0.1 * smoothstep(0.6, 1, t)),
    chine: (t) => 0.98 * Math.sin((Math.PI / 2) * Math.min(1, t / 0.55)) * (1 - 0.1 * smoothstep(0.6, 1, t)),
    sheer: (t) => 0.72 + 0.3 * (1 - t) ** 2,
    chineY: (t) => 0.04 + 0.3 * (1 - t) ** 2.6,
    keel: (t) => -0.35 + 0.3 * Math.max(0, 1 - t / 0.4) ** 2.2,
  };
  band(b, 0x1c3152, lines, 0, 0.44);
  band(b, WHITE, lines, 0.44, 0.84);
  band(b, 0x1c3152, lines, 0.84, 0.9);
  band(b, WHITE, lines, 0.9, 1);
  transom(b, WHITE, lines);
  deck(b, 0xe9e6da, lines, 0, 0.62, 0.05);
  deck(b, 0xe9e6da, lines, 0.62, 1, 0, 0.16);
  well(b, WHITE, TIMBER, lines, 0.62, 0.98, 0.16, 0.34);
  strake(b, RUBBER, lines, 0.032);
  const plan = (y: number, width: number, front: number, aft: number): Plan => ({ y, width, front, aft });
  const sill = plan(1.12, 0.86, -1.5, 0.85), head = plan(1.72, 0.76, -0.95, 0.82), eave = plan(1.8, 0.84, -1.1, 1.3);
  wall(b, WHITE, plan(0.72, 0.88, -1.7, 0.86), sill);
  wall(b, WHITE, sill, head);
  for (const [from, to] of [[0.012, 0.1], [0.9, 0.988], [0.125, 0.245], [0.258, 0.385], [0.755, 0.875], [0.615, 0.742]]) {
    wall(b, GLASS, sill, head, from, to, 0.012, 5, 0.08, 0.92);
  }
  wall(b, WHITE, head, eave);
  roof(b, 0xf0ead8, eave, 0.06);
  pipe(b, STEEL, 0.014, [0, 1.84, -0.3], [0, 2.6, -0.2]);
  for (const side of [-1, 1]) {
    pipe(b, STEEL, 0.013, [side * 0.1, 1.02, -3.0], [side * 0.3, 1.36, -2.7], [side * 0.8, 1.26, -1.7], [side * 0.9, 0.86, -1.5]);
    for (const z of [-0.6, 1.2]) b.add(new SphereGeometry(1, 10, 8).scale(0.08, 0.22, 0.08).translate(side * 1.2, 0.44, z), 0xf4f4f0);
  }
  mould(b, 0xd9d2bf, [0, 0.62, 2.6], [1.5, 0.14, 0.5], 0.05);
  // Down to her marks: only a strip of the dark bottom paint shows above the water.
  return b.build().translate(0, -0.2, 0);
}

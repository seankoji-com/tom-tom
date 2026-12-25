// A seven-metre sports runabout: deep-V hull, wrapround screen, upholstered cockpit and a pair of outboards.
import { Group, SphereGeometry, TorusGeometry } from "three";
import { smoothstep } from "../sabot/dims";
import { helmsman } from "./helmsman";
import { band, capping, deck, fender, type Lines, mould, outboard, pipe, type Point, rod, rods, sheet, skin, transom, well, Yard } from "./kit";

const WHITE = 0xf3f4f1, RED = 0xa80a12, NAVY = 0x122a44, GRAPHITE = 0x14181d, STEEL = 0xc3ccd2, CREAM = 0xe9e3d3, TAN = 0xa9713f;

/** Fits the hull the race knows: 3.5 m each way from the middle, 1.1 m either side. */
export const SPEEDBOAT: Lines = {
  bow: -3.5, stern: 3.3, rake: 0.75,
  beam: (t) => 1.1 * Math.sin((Math.PI / 2) * Math.min(1, t / 0.52)) ** 0.7 * (1 - 0.07 * smoothstep(0.6, 1, t)),
  chine: (t) => 0.92 * Math.sin((Math.PI / 2) * Math.min(1, t / 0.6)) ** 0.95 * (1 - 0.03 * smoothstep(0.6, 1, t)),
  sheer: (t) => 0.74 + 0.3 * (1 - t) ** 1.8,
  chineY: (t) => 0.03 + 0.62 * (1 - t) ** 2.7,
  keel: (t) => -0.42 + 0.98 * Math.max(0, 1 - t / 0.46) ** 2.3,
  flare: (t) => -0.07 * (1 - smoothstep(0.1, 0.55, t)) + 0.025,
};

const FLOOR = 0.24;

/** A bucket seat facing forward, its cushion at `y`. */
function seat(yard: Yard, x: number, y: number, z: number, width = 0.5) {
  const { matt, gloss } = yard;
  mould(gloss, WHITE, [x, (y + FLOOR) / 2 - 0.05, z], [width * 0.7, y - FLOOR - 0.05, 0.42], 0.05);
  mould(matt, CREAM, [x, y - 0.05, z], [width, 0.13, 0.5], 0.055);
  mould(matt, CREAM, [x, y + 0.24, z + 0.25], [width, 0.52, 0.12], 0.055, -0.2);
  mould(matt, RED, [x, y + 0.27, z + 0.185], [width * 0.52, 0.36, 0.03], 0.014, -0.2);
  for (const s of [-1, 1]) mould(matt, CREAM, [x + s * width * 0.46, y + 0.05, z + 0.04], [0.09, 0.17, 0.42], 0.04);
}

/** The wrapround screen: `a` −1 to 1 from port to starboard, `v` from the deck to the top rail. */
function glazing(a: number, v: number): Point {
  const turn = a * 1.28;
  const x = 0.9 * Math.sin(turn) / Math.sin(1.28);
  const deckAt = 0.955 - 0.1 * a * a;
  const z = -0.92 + 1.02 * (1 - Math.cos(turn));
  return [x * (1 - 0.1 * v), deckAt + (0.47 - 0.17 * a * a) * v, z + 0.36 * v * (1 - 0.35 * a * a)];
}

export function speedboat() {
  const group = new Group(), yard = new Yard(), lines = SPEEDBOAT;
  const { gloss, matt, metal, screen } = yard;

  // Navy bottom, white topsides, and a red flash that sweeps up to the bow and runs out to a point aft.
  band(gloss, NAVY, lines, 0, 0.4);
  band(gloss, NAVY, lines, 0.4, 0.46);
  const low = (t: number) => 0.62 + 0.1 * (1 - t), high = (t: number) => low(t) + 0.2 * Math.sin(Math.PI * Math.min(1, 0.25 + 0.75 * (1 - t))) ** 0.6;
  band(gloss, WHITE, lines, 0.46, low);
  band(gloss, RED, lines, low, high);
  band(gloss, WHITE, lines, high, 1);
  band(gloss, NAVY, lines, (t) => high(t) + 0.035, (t) => high(t) + 0.055, 0.06, 0.93, 0.004);
  transom(gloss, WHITE, lines);
  // Spray rails under the bow.
  for (const side of [-1, 1]) for (const v of [0.18, 0.3]) {
    pipe(gloss, NAVY, 0.018, ...Array.from({ length: 9 }, (_, i) => skin(lines, side, 0.16 + 0.1 * i, v)));
  }
  deck(gloss, WHITE, lines, 0, 0.4, 0.13);
  deck(gloss, WHITE, lines, 0.4, 1, 0, 0.17);
  well(gloss, CREAM, TAN, lines, 0.4, 0.985, 0.17, FLOOR, matt);
  // A bevelled gunwale, and under it a rubbing strake faced with stainless.
  capping(gloss, WHITE, lines, 0.07);
  band(matt, GRAPHITE, lines, 0.915, 0.975, 0, 1, 0.024);
  band(metal, STEEL, lines, 0.937, 0.953, 0.01, 0.99, 0.03);
  // Caulked deck planking on the sole.
  for (let i = -5; i <= 5; i++) mould(matt, 0x6d4626, [i * 0.135, FLOOR + 0.004, 1.1], [0.012, 0.008, 3.5], 0.003);

  // Non-slip panels, hatch, cleats and bow rail on the foredeck.
  sheet(matt, 0xd9dbd6, 16, 8, (u, v) => {
    const t = 0.13 + 0.22 * u, across = (2 * v - 1) * 0.66;
    const [x, y, z] = skin(lines, 1, t, 1);
    return [x * across, y + 0.13 * (1 - across * across) * Math.min(1, x / 0.8) + 0.006, z];
  });
  mould(yard.glass, 0x1d2b33, [0, 1.075, -1.62], [0.5, 0.03, 0.42], 0.014, 0.05);
  for (const side of [-1, 1]) {
    pipe(metal, STEEL, 0.015, [side * 0.12, 1.0, -3.3], [side * 0.2, 1.24, -3.2], [side * 0.58, 1.19, -2.5], [side * 0.84, 1.1, -1.7], [side * 0.88, 0.94, -1.55]);
    pipe(metal, STEEL, 0.012, [side * 0.56, 0.98, -2.5], [side * 0.58, 1.19, -2.5]);
    for (const z of [-2.1, 2.6]) {
      const x = side * (z < 0 ? 0.76 : 0.94), y = z < 0 ? 0.95 : 0.78;
      pipe(metal, STEEL, 0.014, [x, y, z - 0.09], [x, y + 0.04, z - 0.04], [x, y + 0.04, z + 0.04], [x, y, z + 0.09]);
    }
  }
  pipe(metal, STEEL, 0.02, [0, 1.02, -3.4], [0, 1.07, -3.3], [0, 1.05, -3.1]);

  // Screen, its frame and three posts.
  sheet(screen, 0x9fc0cc, 40, 5, (u, v) => glazing(2 * u - 1, v));
  const rim = (v: number) => Array.from({ length: 17 }, (_, i) => glazing(i / 8 - 1, v));
  pipe(metal, STEEL, 0.017, ...rim(1));
  pipe(matt, GRAPHITE, 0.015, ...rim(0.01));
  for (const a of [-1, -0.42, 0.42, 1]) pipe(metal, STEEL, 0.013, glazing(a, 0), glazing(a, 1));

  // Dash, instruments and the wheel.
  mould(gloss, WHITE, [0, 0.72, -0.4], [1.56, 0.42, 0.5], 0.09, 0.12);
  mould(matt, GRAPHITE, [0.4, 0.93, -0.24], [0.6, 0.2, 0.06], 0.025, -0.5);
  for (const x of [0.24, 0.4, 0.56]) {
    yard.glass.add(new SphereGeometry(0.052, 14, 8).scale(1, 1, 0.25).rotateX(-0.5).translate(x, 0.945, -0.2), 0x1c2830);
    metal.add(new TorusGeometry(0.054, 0.006, 6, 20).rotateX(-0.5).translate(x, 0.945, -0.202), STEEL);
  }
  matt.add(new TorusGeometry(0.16, 0.017, 8, 28).rotateX(-0.47).translate(0.4, 1.067, 0.13), GRAPHITE);
  for (let i = 0; i < 3; i++) {
    const a = Math.PI / 2 + i * 2 * Math.PI / 3;
    pipe(metal, STEEL, 0.011, [0.4, 1.06, 0.13], [0.4 + 0.155 * Math.cos(a), 1.06 + 0.138 * Math.sin(a), 0.13 - 0.07 * Math.sin(a)]);
  }
  pipe(matt, GRAPHITE, 0.035, [0.4, 0.92, -0.12], [0.4, 1.06, 0.125]);
  pipe(metal, STEEL, 0.014, [0.78, 0.8, 0.14], [0.77, 0.98, 0.1]);
  mould(matt, GRAPHITE, [0.77, 0.99, 0.1], [0.06, 0.05, 0.08], 0.02);

  // Two seats at the dash, a bench aft and a sunpad over the engine well.
  seat(yard, 0.4, 0.76, 0.66);
  seat(yard, -0.4, 0.76, 0.66);
  mould(gloss, WHITE, [0, 0.42, 2.02], [1.5, 0.36, 0.5], 0.05);
  mould(matt, CREAM, [0, 0.64, 2.0], [1.52, 0.14, 0.54], 0.06);
  mould(matt, CREAM, [0, 0.83, 2.3], [1.52, 0.42, 0.14], 0.06, -0.16);
  for (const x of [-0.38, 0, 0.38]) mould(matt, RED, [x, 0.72, 2.0], [0.3, 0.015, 0.42], 0.007);
  mould(matt, CREAM, [0, 0.8, 2.78], [1.6, 0.16, 0.72], 0.07);
  for (const x of [-0.4, 0, 0.4]) mould(matt, 0xcfc7b4, [x, 0.882, 2.78], [0.012, 0.008, 0.66], 0.003);

  // Twin outboards on the transom, with teak swim steps either side of them.
  for (const side of [-1, 1]) {
    outboard(gloss, metal, side * 0.34, 0.74, 3.3, 1.12, 0x262d34, RED);
    mould(gloss, WHITE, [side * 0.82, 0.3, 3.46], [0.42, 0.07, 0.36], 0.025);
    mould(matt, TAN, [side * 0.82, 0.34, 3.46], [0.36, 0.012, 0.3], 0.005);
    rods(metal, STEEL, 0.013, [[side * 0.98, 0.36, 3.34], [side * 0.98, 0.62, 3.42], [side * 0.7, 0.62, 3.42], [side * 0.7, 0.36, 3.34]], 5);
    // Grab rails along the cockpit, a fender stowed inboard and the navigation light on the bow.
    rods(metal, STEEL, 0.015, [[side * 0.98, 0.8, 1.9], [side * 0.96, 0.9, 2.02], [side * 0.95, 0.9, 2.6], [side * 0.97, 0.79, 2.72]], 6);
    fender(matt, 0xf4f4f0, [side * 0.9, 0.72, 1.2], [side * 0.82, 0.45, 1.2], 0.07, 0.3);
    mould(gloss, side < 0 ? 0xc1271d : 0x1d9150, [side * 0.16, 1.11, -3.06], [0.06, 0.05, 0.11], 0.012);
    // Vents let into the topsides aft.
    for (let i = 0; i < 4; i++) {
      const [x, y, z] = skin(lines, side, 0.77 + i * 0.022, 0.8);
      rod(matt, GRAPHITE, 0.012, [x + side * 0.012, y - 0.05, z + 0.03], [x + side * 0.012, y + 0.05, z - 0.03], 5);
    }
  }
  // Wakeboard arch.
  pipe(metal, STEEL, 0.034, [-0.97, 0.78, 1.55], [-0.93, 1.35, 1.42], [-0.72, 1.86, 1.24], [0, 1.95, 1.2], [0.72, 1.86, 1.24], [0.93, 1.35, 1.42], [0.97, 0.78, 1.55]);
  for (const side of [-1, 1]) pipe(metal, STEEL, 0.022, [side * 0.97, 0.78, 1.0], [side * 0.95, 1.2, 1.2], [side * 0.88, 1.52, 1.35]);

  yard.launch(group);
  helmsman(group, [0.4, 0.815, 0.58], { cap: 0xf4f4f0, jacket: 0xf0a31c, cuffs: 0x20303c });
  return group;
}

// A nine-metre river cruiser: flared bow, raked saloon with wrapround windows, open cockpit aft and a radar arch.
import { CylinderGeometry, Group, SphereGeometry, TorusGeometry } from "three";
import { smoothstep } from "../sabot/dims";
import { helmsman } from "./helmsman";
import { band, capping, deck, framed, type Lines, mould, type Plan, pipe, railing, rod, roof, skin, transom, wall, well, Yard } from "./kit";

const IVORY = 0xf1efe7, BLUE = 0x173e6d, BOTTOM = 0x5e2020, GRAPHITE = 0x171c21, STEEL = 0xc3ccd2, TEAK = 0xa87747, CREAM = 0xe4dccb;

/** Fits the hull the race knows: 4.5 m each way from the middle, 1.45 m either side. */
export const CRUISER: Lines = {
  bow: -4.5, stern: 4.35, rake: 0.95,
  beam: (t) => 1.45 * Math.sin((Math.PI / 2) * Math.min(1, t / 0.5)) ** 0.66 * (1 - 0.06 * smoothstep(0.65, 1, t)),
  chine: (t) => 1.27 * Math.sin((Math.PI / 2) * Math.min(1, t / 0.6)) ** 0.95 * (1 - 0.04 * smoothstep(0.65, 1, t)),
  sheer: (t) => 1.02 + 0.46 * (1 - t) ** 2,
  chineY: (t) => 0.04 + 0.78 * (1 - t) ** 2.9,
  keel: (t) => -0.55 + 1.15 * Math.max(0, 1 - t / 0.42) ** 2.3,
  flare: (t) => -0.11 * (1 - smoothstep(0.08, 0.5, t)) + 0.03,
};

export function cruiser() {
  const group = new Group(), yard = new Yard(), lines = CRUISER;
  const { gloss, matt, metal } = yard;
  band(gloss, BOTTOM, lines, 0, 0.41);
  band(gloss, IVORY, lines, 0.41, 0.435);
  band(gloss, BLUE, lines, 0.435, 0.56);
  band(gloss, IVORY, lines, 0.56, 0.86);
  band(gloss, BLUE, lines, 0.86, 0.9);
  band(gloss, IVORY, lines, 0.9, 1);
  transom(gloss, IVORY, lines);
  deck(gloss, IVORY, lines, 0, 0.36, 0.1);
  deck(gloss, IVORY, lines, 0.36, 1, 0, 0.32);
  well(gloss, IVORY, TEAK, lines, 0.68, 0.985, 0.3, 0.62, matt);
  for (let i = -6; i <= 6; i++) mould(matt, 0x6d4626, [i * 0.15, 0.624, 2.9], [0.012, 0.008, 2.5], 0.003);
  // A bevelled teak capping, and under it a rubbing strake faced with stainless.
  capping(matt, TEAK, lines, 0.085);
  band(matt, GRAPHITE, lines, 0.915, 0.97, 0, 1, 0.028);
  band(metal, STEEL, lines, 0.933, 0.95, 0.01, 0.99, 0.035);
  railing(metal, STEEL, lines, 0.02, 0.5, 7, 0.52);

  // Portlights in the topsides.
  for (const side of [-1, 1]) for (const t of [0.26, 0.33, 0.4]) {
    const [x, y, z] = skin(lines, side, t, 0.74);
    yard.glass.add(new SphereGeometry(1, 16, 8).scale(0.03, 0.085, 0.2).translate(x, y, z), 0x16222b);
    metal.add(new TorusGeometry(1, 0.1, 6, 24).rotateY(Math.PI / 2).scale(0.12, 0.09, 0.21).translate(x + side * 0.012, y, z), STEEL);
  }

  // Trunk cabin forward, then the saloon.
  const plan = (y: number, width: number, front: number, aft: number): Plan => ({ y, width, front, aft });
  const trunk = plan(1.1, 0.86, -3.0, -0.6), crown = plan(1.42, 0.74, -2.62, -0.6);
  wall(gloss, IVORY, trunk, crown, 0, 1, 0, 3);
  roof(gloss, IVORY, crown, 0.06, 3);
  mould(yard.glass, 0x1a2831, [0, 1.485, -1.95], [0.56, 0.03, 0.5], 0.014);
  const base = plan(0.98, 1.14, -1.72, 1.62), sill = plan(1.52, 1.12, -1.5, 1.6);
  const head = plan(2.14, 0.98, -0.78, 1.52), eave = plan(2.22, 1.06, -0.98, 1.98), top = plan(2.28, 1.02, -0.92, 1.94);
  wall(gloss, IVORY, base, sill);
  wall(gloss, IVORY, sill, head);
  // Recessed windows in alloy frames: the raked screen forward, then the side lights.
  for (const [from, to] of [
    [0.012, 0.105], [0.895, 0.988],
    [0.128, 0.225], [0.237, 0.32], [0.332, 0.392],
    [0.775, 0.872], [0.68, 0.763], [0.608, 0.668],
  ]) framed(yard.glass, metal, 0xdfe4e6, sill, head, from, to);
  wall(gloss, IVORY, head, eave);
  wall(gloss, IVORY, eave, top);
  roof(gloss, IVORY, top, 0.07);
  wall(gloss, BLUE, eave, top, 0, 1, 0.006);
  // Saloon doors onto the cockpit, and teak handrails on the roof.
  for (const x of [-0.36, 0.36]) mould(yard.glass, 0x1b2a33, [x, 1.5, 1.6], [0.62, 1.1, 0.03], 0.012);
  mould(metal, STEEL, [0, 1.5, 1.61], [0.04, 1.14, 0.04], 0.01);
  for (const side of [-1, 1]) pipe(matt, TEAK, 0.02, [side * 0.78, 2.3, -0.4], [side * 0.8, 2.37, -0.3], [side * 0.8, 2.37, 1.2], [side * 0.78, 2.3, 1.3]);
  for (const x of [-0.42, 0.42]) pipe(matt, GRAPHITE, 0.012, [x, 1.56, -1.5], [x + 0.2, 2.0, -1.0]);

  // Arch with the radar, a mast light and two aerials.
  pipe(gloss, IVORY, 0.06, [-1.02, 1.0, 2.5], [-0.98, 1.9, 2.1], [-0.76, 2.62, 1.78], [0, 2.72, 1.74], [0.76, 2.62, 1.78], [0.98, 1.9, 2.1], [1.02, 1.0, 2.5]);
  gloss.add(new CylinderGeometry(0.24, 0.27, 0.17, 24).translate(0, 2.88, 1.74), IVORY);
  gloss.add(new SphereGeometry(0.24, 24, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.3, 1).translate(0, 2.965, 1.74), IVORY);
  pipe(metal, STEEL, 0.016, [0.4, 2.68, 1.76], [0.4, 3.25, 1.8]);
  gloss.add(new SphereGeometry(0.04, 10, 8).translate(0.4, 3.27, 1.8), 0xfff3cf);
  for (const side of [-1, 1]) pipe(matt, 0xe8ebec, 0.008, [side * 0.74, 2.62, 1.78], [side * 0.8, 3.7, 2.15], [side * 0.86, 4.4, 2.5]);

  // Cockpit: lounge, table, lifebuoy and the swim platform.
  mould(gloss, IVORY, [0, 0.8, 3.9], [1.9, 0.36, 0.5], 0.05);
  mould(matt, CREAM, [0, 1.02, 3.88], [1.92, 0.13, 0.54], 0.055);
  mould(matt, CREAM, [0, 1.22, 4.12], [1.92, 0.36, 0.13], 0.055, -0.12);
  for (const side of [-1, 1]) mould(matt, CREAM, [side * 0.88, 1.0, 3.1], [0.4, 0.13, 1.1], 0.055);
  mould(matt, TEAK, [0, 1.12, 3.1], [0.7, 0.04, 0.6], 0.018);
  pipe(metal, STEEL, 0.03, [0, 0.64, 3.1], [0, 1.1, 3.1]);
  mould(gloss, IVORY, [0, 0.2, 4.42], [2.3, 0.08, 0.36], 0.035);
  mould(matt, TEAK, [0, 0.247, 4.42], [2.16, 0.02, 0.28], 0.008);
  for (const side of [-1, 1]) {
    // Fenders on their lanyards, and cleats.
    for (const t of [0.52, 0.68, 0.84]) {
      const [x, y, z] = skin(lines, side, t, 1);
      gloss.add(new SphereGeometry(1, 14, 10).scale(0.085, 0.26, 0.085).translate(x + side * 0.1, y - 0.42, z), t === 0.68 ? BLUE : 0xf4f4f0);
      pipe(matt, 0xe8e4d6, 0.008, [x - side * 0.05, y + 0.02, z], [x + side * 0.08, y - 0.02, z], [x + side * 0.1, y - 0.17, z]);
    }
    for (const t of [0.12, 0.95]) {
      const [x, y, z] = skin(lines, side, t, 1);
      pipe(metal, STEEL, 0.016, [x - side * 0.12, y, z - 0.1], [x - side * 0.12, y + 0.05, z - 0.04], [x - side * 0.12, y + 0.05, z + 0.04], [x - side * 0.12, y, z + 0.1]);
    }
    const ring = new TorusGeometry(0.19, 0.05, 10, 28).rotateY(Math.PI / 2).translate(side * 1.15, 1.32, 1.9);
    gloss.add(ring, 0xe2541c);
  }
  // Navigation lights on the roof edge and the exhausts in the transom.
  for (const side of [-1, 1]) {
    mould(gloss, side < 0 ? 0xc1271d : 0x1d9150, [side * 0.99, 2.33, -0.45], [0.06, 0.08, 0.16], 0.014);
    rod(metal, STEEL, 0.06, [side * 0.7, 0.2, 4.3], [side * 0.7, 0.2, 4.4], 10);
  }
  // Anchor on its roller.
  mould(metal, STEEL, [0, 1.47, -4.42], [0.12, 0.05, 0.34], 0.02);
  pipe(metal, STEEL, 0.022, [0, 1.47, -4.5], [0, 1.3, -4.52], [0, 1.18, -4.42]);
  pipe(metal, STEEL, 0.02, [-0.14, 1.24, -4.36], [0, 1.16, -4.44], [0.14, 1.24, -4.36]);

  yard.launch(group);
  helmsman(group, [0.45, 1.36, 0.15], { cap: BLUE, jacket: 0xf4f2ea, cuffs: BLUE });
  return group;
}

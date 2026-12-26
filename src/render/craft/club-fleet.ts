// The boats lying about the club: Sabots and skiffs rigged on launching trolleys on the decks, support RIBs and a cabin
// launch alongside. Each is one coloured geometry, bow toward −Z, for the scenery to graft into the clubhouse's own mesh.
// `fine` adds the small fittings; without it (low quality) the same boats are built from far fewer triangles.
import { CylinderGeometry, SphereGeometry, TorusGeometry, type BufferGeometry } from "three";
import { LOA, MAST_Z, SAIL, sailChord, BOOM_Y, smoothstep } from "../sabot/dims";
import { Bucket, section, zAt } from "../sabot/hull";
import {
  band, capping, cleat, deck, fender, framed, inflatable, type Lines, loft, mould, outboard, type Plan, type Point, rod, rods,
  roof, sheet, transom, wall, well,
} from "./kit";

const WHITE = 0xf4f4ee, STEEL = 0xaab4ba, ALLOY = 0xc3c9cc, RUBBER = 0x1d2226, TIMBER = 0x8a5a32, VARNISH = 0xa56a34;
const GLASS = 0x18262f, SKY = 0x6f93b4, ORANGE = 0xe2641f, NAVY = 0x1c3152;

/** Height of a racked boat's own waterline above the deck her trolley stands on. */
const LIFT = 0.34;

/**
 * Where a racked boat's rig is, for the clubhouse to hang her sail on: the mast's place along the boat, the height of the
 * boom, the length of the luff and the sail's width at a height up it (0 to 1).
 */
export function rigPlan(skiff: boolean) {
  return skiff
    ? { mastZ: -0.78, boom: LIFT + 0.72, luff: 4.0, chord: (v: number) => 2.05 * (1 - v) + 0.12 * v + 0.28 * Math.sin(Math.PI * v) }
    : { mastZ: MAST_Z, boom: LIFT + BOOM_Y, luff: SAIL.luff, chord: sailChord };
}

/** The Sabot's own sections, coarsely: a pram bow, rockered bottom and hard chine. */
function sabotHull(b: Bucket, fine: boolean) {
  const along = fine ? 12 : 7, y = LIFT;
  const point = (side: number, t: number, i: number, inset = 0): Point => {
    const [x, up] = section(t, inset)[i];
    return [side * x, up + y, zAt(t, up)];
  };
  // Keel to chine, then chine to gunwale.
  const half = fine ? [0, 2, 3, 4, 5] : [0, 3, 5];
  for (const side of [-1, 1]) {
    for (let k = 1; k < half.length; k++) {
      sheet(b, half[k] <= 3 ? 0xe4e6e0 : WHITE, along, 1, (u, v) => {
        const a = point(side, u, half[k - 1]), c = point(side, u, half[k]);
        return [a[0] + (c[0] - a[0]) * v, a[1] + (c[1] - a[1]) * v, a[2] + (c[2] - a[2]) * v];
      });
    }
  }
  // The bow board and the transom.
  for (const t of [0, 1]) {
    for (let k = 1; k < half.length; k++) {
      sheet(b, WHITE, 1, 1, (u, v) => {
        const a = point(1, t, half[k - 1]), c = point(1, t, half[k]);
        return [(a[0] + (c[0] - a[0]) * v) * (2 * u - 1), a[1] + (c[1] - a[1]) * v, a[2] + (c[2] - a[2]) * v];
      });
    }
  }
  const top = (t: number) => point(1, t, 5);
  const inner = (t: number): Point => point(1, t, 5, 0.1);
  const floor = (t: number) => y + section(t, 0.02)[0][1] + 0.03;
  // Fore tank, side decks, the tanks' inner faces and the floor between them.
  sheet(b, VARNISH, 3, 4, (u, v) => {
    const [x, py, z] = top(u * 0.26), across = 2 * v - 1;
    return [x * across, py + 0.035 * (1 - across * across), z];
  });
  for (const side of [-1, 1]) {
    sheet(b, WHITE, along - 3, 1, (u, v) => {
      const t = 0.26 + 0.74 * u, [x, py, z] = top(t), [ix] = inner(t);
      return [side * (x + (ix - x) * v), py, z];
    });
    sheet(b, 0xd8dcd8, along - 3, 1, (u, v) => {
      const t = 0.26 + 0.74 * u, [x, py, z] = inner(t);
      return [side * x, py + (floor(t) - py) * v, z];
    });
  }
  sheet(b, 0xc4cac8, along - 3, 2, (u, v) => {
    const t = 0.26 + 0.74 * u, [x, , z] = inner(t);
    return [x * (2 * v - 1), floor(t), z];
  });
  sheet(b, WHITE, 2, 1, (u, v) => {
    const [x, py, z] = inner(0.26);
    return [x * (2 * u - 1), py + (floor(0.26) - py) * v, z];
  });
  // Gunwale rubber, thwart, centreboard case, rudder on the transom and her tiller.
  for (const side of [-1, 1]) {
    const path = Array.from({ length: fine ? 9 : 5 }, (_, i): Point => {
      const [x, py, z] = top(i / (fine ? 8 : 4));
      return [side * (x + 0.008), py, z];
    });
    rods(b, RUBBER, 0.02, path, fine ? 5 : 3);
  }
  rod(b, RUBBER, 0.02, [-top(1)[0], top(1)[1], top(1)[2]], top(1), 4);
  const sheerAt = top(0.55)[1];
  mould(b, TIMBER, [0, sheerAt - 0.05, 0.02], [1.06, 0.03, 0.2], 0.008);
  mould(b, WHITE, [0, floor(0.42) + 0.08, -0.33], [0.08, 0.17, 0.66], 0.006);
  if (!fine) return;
  mould(b, VARNISH, [0, y + 0.2, LOA / 2 + 0.045], [0.026, 0.5, 0.19], 0.006, 0.06);
  mould(b, VARNISH, [0, y + 0.45, LOA / 2 + 0.02], [0.04, 0.09, 0.12], 0.01);
  rod(b, VARNISH, 0.015, [0, y + 0.45, LOA / 2], [0.05, y + 0.47, 0.55], 5);
}

/** A moth-like training skiff: a fine bow, open cockpit and a bowsprit. */
const skiffLines: Lines = (() => {
  const length = 3.55, beam = 1.36;
  return {
    bow: -length / 2, stern: length / 2, rake: 0.16,
    beam: (t) => (beam / 2) * (0.12 + 0.88 * Math.sin((Math.PI / 2) * Math.min(1, t / 0.55)) ** 0.8) * (1 - 0.14 * smoothstep(0.6, 1, t)),
    chine: (t) => (beam / 2) * 0.82 * Math.sin((Math.PI / 2) * Math.min(1, 0.05 + t / 0.6)) * (1 - 0.12 * smoothstep(0.6, 1, t)),
    sheer: (t) => LIFT + 0.34 + 0.1 * (1 - t) ** 2,
    chineY: (t) => LIFT + 0.02 + 0.22 * (1 - t) ** 2.4,
    keel: (t) => LIFT - 0.08 + 0.2 * Math.max(0, 1 - t / 0.5) ** 2,
  };
})();

function skiffHull(b: Bucket, fine: boolean) {
  const lines = skiffLines, y = LIFT;
  band(b, 0xe4e6e0, lines, 0, 0.4);
  band(b, WHITE, lines, 0.4, 1);
  transom(b, WHITE, lines);
  deck(b, 0x2f6f9e, lines, 0, 0.34, 0.03);
  deck(b, WHITE, lines, 0.34, 1, 0, 0.13);
  well(b, 0xd4d9d8, 0x8d979c, lines, 0.34, 0.97, 0.13, y + 0.06);
  capping(b, 0x3a4248, lines, 0.03);
  mould(b, TIMBER, [0, y + 0.29, 0.12], [0.98, 0.03, 0.16], 0.008);
  rod(b, 0x30363a, 0.026, [0, y + 0.3, -1.1], [0, y + 0.4, -2.3], 6);
  if (!fine) return;
  mould(b, VARNISH, [0, y + 0.12, 1.82], [0.028, 0.55, 0.2], 0.008, 0.08);
  rod(b, VARNISH, 0.015, [0, y + 0.42, 1.79], [0.05, y + 0.45, 0.8], 5);
}

/** A two-wheeled launching trolley: tyres on their rims, the axle, a padded cradle, the drawbar and its handle. */
function trolley(b: Bucket, fine: boolean, track: number, nose: number, bottom: (z: number) => number) {
  const axle: Point[] = [[-track, 0.165, 0.12], [track, 0.165, 0.12]];
  rod(b, ALLOY, 0.022, axle[0], axle[1], 6);
  for (const side of [-1, 1]) {
    const x = side * track;
    b.add(new TorusGeometry(0.115, 0.048, fine ? 6 : 4, fine ? 16 : 9).rotateY(Math.PI / 2).translate(x, 0.165, 0.12), RUBBER);
    b.add(new CylinderGeometry(0.075, 0.075, 0.07, fine ? 10 : 6).rotateZ(Math.PI / 2).translate(x, 0.165, 0.12), 0xd9dcdc);
    rods(b, ALLOY, 0.02, [[x * 0.8, 0.165, 0.12], [side * 0.3, 0.19, -0.55], [0, 0.21, -0.95]], 5);
  }
  rod(b, ALLOY, 0.026, [0, 0.21, -0.9], [0, 0.26, nose], 6);
  rod(b, ALLOY, 0.022, [-0.24, 0.265, nose], [0.24, 0.265, nose], 6);
  rod(b, RUBBER, 0.031, [-0.24, 0.265, nose], [-0.12, 0.265, nose], 6);
  rod(b, RUBBER, 0.031, [0.12, 0.265, nose], [0.24, 0.265, nose], 6);
  // Padded bunks the hull sits in.
  for (const z of [-0.45, 0.55]) {
    const y = bottom(z) - 0.035;
    rod(b, 0x2a4f7c, 0.035, [-0.34, y + 0.03, z], [0.34, y + 0.03, z], 6);
    for (const side of [-1, 1]) rod(b, ALLOY, 0.018, [side * 0.26, 0.17, z * 0.7], [side * 0.28, y, z], 4);
  }
}

/** A rigged Sabot on her trolley, or a skiff with a bowsprit. A sail, when asked for, is coloured up from the foot. */
export function dinghy(sail: readonly number[], skiff: boolean, fine = true): BufferGeometry {
  const b = new Bucket(), rig = rigPlan(skiff);
  if (skiff) skiffHull(b, fine);
  else sabotHull(b, fine);
  trolley(b, fine, skiff ? 0.74 : 0.68, skiff ? -2.4 : -1.66, (z) => skiff ? LIFT - 0.06 : LIFT - 0.095 + 0.03 * Math.abs(z));
  // Mast and boom, the boom's clew eased a little to starboard as the sail is.
  const foot = LIFT - 0.05, head = rig.boom + rig.luff + 0.08, length = rig.chord(0);
  rod(b, ALLOY, 0.026, [0, foot, rig.mastZ], [0, rig.boom + rig.luff * 0.6, rig.mastZ + 0.01], 6);
  rod(b, ALLOY, 0.017, [0, rig.boom + rig.luff * 0.6, rig.mastZ + 0.01], [0, head, rig.mastZ + 0.05], 5);
  rod(b, ALLOY, 0.022, [0, rig.boom - 0.035, rig.mastZ], [0.17, rig.boom - 0.02, rig.mastZ + length + 0.06], 6);
  if (fine) {
    // Vang, mainsheet down to the floor and a cleat on the bow.
    rod(b, 0xd8d2c2, 0.007, [0, LIFT + 0.2, rig.mastZ + 0.04], [0.05, rig.boom - 0.05, rig.mastZ + 0.5], 4);
    rod(b, 0xd8d2c2, 0.008, [0.13, rig.boom - 0.04, rig.mastZ + length * 0.82], [0, LIFT + 0.08, rig.mastZ + length * 0.72], 4);
    cleat(b, ALLOY, [0, LIFT + (skiff ? 0.49 : 0.41), skiff ? -1.6 : -1.06], 0.05);
  }
  sail.forEach((colour, i) => {
    sheet(b, colour, 6, Math.max(2, Math.round(8 / sail.length)), (u, v) => {
      const up = (i + v) / sail.length, chord = rig.chord(up);
      return [0.17 * u * (1 - up) + 0.12 * chord * Math.sin(Math.PI * u ** 0.75) * (1 - 0.5 * up), rig.boom + rig.luff * up, rig.mastZ + 0.03 + chord * u];
    });
  });
  return b.build();
}

/** A support RIB lying afloat: V hull, grey and orange tubes, outboard, and a console and jockey seat on the bigger ones. */
export function supportRib(tube: number, withConsole: boolean, fine = true): BufferGeometry {
  const b = new Bucket(), length = withConsole ? 4.8 : 3.9, half = (withConsole ? 2.05 : 1.75) / 2, r = withConsole ? 0.25 : 0.22;
  const x = half - r, stern = length / 2, bow = -length / 2 + r;
  const lines: Lines = {
    bow: bow + 0.22, stern: stern - 0.34, rake: 0.3,
    beam: (t) => x * Math.sin((Math.PI / 2) * Math.min(1, 0.06 + t / 0.55)) ** 0.8,
    chine: (t) => x * 0.86 * Math.sin((Math.PI / 2) * Math.min(1, t / 0.65)),
    sheer: (t) => 0.25 + 0.2 * (1 - t) ** 2.4,
    chineY: (t) => -0.02 + 0.34 * (1 - t) ** 2.6,
    keel: (t) => -0.24 + 0.5 * Math.max(0, 1 - t / 0.5) ** 2.2,
  };
  band(b, 0x4a5258, lines, 0, 0.4);
  band(b, WHITE, lines, 0.4, 1);
  transom(b, WHITE, lines);
  // Sole with non-slip strips, and the bow locker.
  deck(b, 0x767f83, lines, 0.02, 1, 0.005);
  if (fine) for (let i = -3; i <= 3; i++) mould(b, 0x586064, [i * x * 0.2, 0.262, 0.35], [x * 0.1, 0.006, length * 0.5], 0.003);
  mould(b, WHITE, [0, 0.33, bow + 0.62], [x * 0.9, 0.18, 0.5], 0.05);

  const collar: Point[] = [
    [-x, 0.34, stern], [-x, 0.3, stern * 0.4], [-x, 0.32, bow * 0.45], [-x * 0.82, 0.41, bow * 0.79], [-x * 0.42, 0.49, bow * 0.97],
    [0, 0.51, bow], [x * 0.42, 0.49, bow * 0.97], [x * 0.82, 0.41, bow * 0.79], [x, 0.32, bow * 0.45], [x, 0.3, stern * 0.4], [x, 0.34, stern],
  ];
  const taper = (t: number) => r * (1 - 0.3 * (smoothstep(0.93, 1, t) + 1 - smoothstep(0, 0.07, t))) * (1 - 0.08 * Math.max(0, 1 - Math.abs(t - 0.5) * 4));
  inflatable(b, collar, taper, [[0, 0.1, ORANGE], [0.1, 0.38, tube], [0.38, 0.62, ORANGE], [0.62, 0.9, tube], [0.9, 1, ORANGE]], {
    around: fine ? 10 : 7, along: fine ? 46 : 28, seams: fine ? [0.1, 0.2, 0.3, 0.38, 0.62, 0.7, 0.8, 0.9] : [0.38, 0.62],
    line: fine ? b : undefined,
  });
  // Rubbing strake round the outer face.
  rods(b, RUBBER, 0.035, collar.slice(1, -1).map(([px, y, z]): Point => [px * (half + 0.005) / x, y - 0.02, z === bow ? z - r : z - (z < bow * 0.7 ? r * 0.75 : 0)]), fine ? 5 : 3);

  mould(b, WHITE, [0, 0.3, stern - 0.3], [2 * x - 0.1, 0.34, 0.09], 0.02);
  outboard(b, b, 0, 0.55, stern - 0.3, withConsole ? 1 : 0.8, 0x232a31, withConsole ? ORANGE : ALLOY);
  if (withConsole) {
    loft(b, WHITE, 0, [
      { y: 0.26, width: 0.34, front: -0.66, aft: 0.02 }, { y: 0.86, width: 0.32, front: -0.62, aft: 0.02 },
      { y: 1.04, width: 0.27, front: -0.45, aft: -0.04 },
    ], fine ? 16 : 10);
    // Raked screen in a tube frame, the sky caught along its top.
    const screen = (u: number, v: number): Point =>
      [(0.3 - 0.04 * v) * (2 * u - 1), 1.02 + 0.36 * v, -0.58 + 0.24 * v + 0.1 * (2 * u - 1) ** 2];
    sheet(b, GLASS, 6, 1, (u, v) => screen(u, v * 0.55));
    sheet(b, SKY, 6, 1, (u, v) => screen(u, 0.55 + 0.45 * v));
    rods(b, ALLOY, 0.017, [screen(0, -0.05), screen(0, 1), screen(0.5, 1), screen(1, 1), screen(1, -0.05)], 5);
    mould(b, 0x23282d, [0, 0.93, 0.01], [0.42, 0.2, 0.03], 0.008, -0.35);
    b.add(new TorusGeometry(0.15, 0.018, 5, fine ? 18 : 10).rotateX(-0.45).translate(0, 0.9, 0.14), RUBBER);
    rod(b, RUBBER, 0.02, [0, 0.86, -0.02], [0, 0.9, 0.14]);
    // Jockey seat and the A-frame over the engine.
    mould(b, WHITE, [0, 0.47, 0.72], [0.4, 0.44, 0.66], 0.06);
    mould(b, 0x23303a, [0, 0.74, 0.72], [0.42, 0.13, 0.72], 0.05);
    rods(b, ALLOY, 0.026, [[-x + 0.06, 0.45, 1.55], [-x + 0.2, 1.45, 1.66], [x - 0.2, 1.45, 1.66], [x - 0.06, 0.45, 1.55]], 6);
    mould(b, 0xfff1c0, [0, 1.5, 1.66], [0.09, 0.08, 0.09], 0.02);
  } else {
    mould(b, 0x39444c, [0, 0.47, 0.3], [2 * x, 0.06, 0.28], 0.02);
    mould(b, 0xb52e24, [x * 0.45, 0.34, 1.0], [0.3, 0.17, 0.44], 0.05);
    rods(b, RUBBER, 0.014, [[x * 0.45, 0.43, 1.1], [0.1, 0.5, 1.4], [0.02, 0.55, stern - 0.2]], 4);
    rod(b, RUBBER, 0.022, [0, 0.58, stern - 0.22], [-0.1, 0.62, 1.05], 5);
    // A paddle lying along the floor.
    rod(b, ALLOY, 0.014, [-x * 0.6, 0.29, -0.5], [-x * 0.6, 0.29, 0.6], 5);
    mould(b, RUBBER, [-x * 0.6, 0.29, 0.75], [0.14, 0.02, 0.3], 0.008);
  }
  if (fine) {
    cleat(b, ALLOY, [0, 0.43, bow + 0.62], 0.08);
    for (const side of [-1, 1]) cleat(b, ALLOY, [side * (x - 0.3), 0.27, stern - 0.55], 0.07);
  }
  return b.build();
}

/** The club's white cabin launch, lying alongside. */
export function cabinLaunch(fine = true): BufferGeometry {
  const b = new Bucket();
  const lines: Lines = {
    bow: -3.2, stern: 3.05, rake: 0.55,
    beam: (t) => 1.17 * Math.sin((Math.PI / 2) * Math.min(1, t / 0.45)) ** 0.7 * (1 - 0.1 * smoothstep(0.6, 1, t)),
    chine: (t) => 0.94 * Math.sin((Math.PI / 2) * Math.min(1, t / 0.6)) * (1 - 0.1 * smoothstep(0.6, 1, t)),
    sheer: (t) => 0.74 + 0.36 * (1 - t) ** 2.2,
    chineY: (t) => 0.04 + 0.44 * (1 - t) ** 2.6,
    keel: (t) => -0.35 + 0.34 * Math.max(0, 1 - t / 0.4) ** 2.2,
    flare: (t) => -0.1 * (1 - smoothstep(0.1, 0.55, t)) + 0.04,
  };
  // Red bottom paint, a white boot top, ivory topsides and a navy sheer stripe.
  band(b, 0x6a2a24, lines, 0, 0.41);
  band(b, NAVY, lines, 0.41, 0.47);
  band(b, WHITE, lines, 0.47, 0.8);
  band(b, NAVY, lines, 0.8, 0.9);
  band(b, WHITE, lines, 0.9, 1);
  transom(b, WHITE, lines);
  deck(b, 0xd9d6ca, lines, 0, 0.62, 0.07);
  deck(b, 0xd9d6ca, lines, 0.62, 1, 0, 0.17);
  well(b, WHITE, TIMBER, lines, 0.62, 0.98, 0.17, 0.34);
  capping(b, VARNISH, lines, 0.07);
  // Rubbing strake just under the gunwale, faced with stainless.
  band(b, RUBBER, lines, 0.905, 0.955, 0, 1, 0.022);
  band(b, ALLOY, lines, 0.922, 0.938, 0, 1, 0.027);

  const plan = (y: number, width: number, front: number, aft: number): Plan => ({ y, width, front, aft });
  // A low trunk forward, then the wheelhouse with its screen raked back.
  const trunk = plan(0.86, 0.66, -2.35, -1.3), crown = plan(1.09, 0.56, -2.05, -1.3);
  wall(b, WHITE, trunk, crown, 0, 1, 0, 3);
  roof(b, 0xe9e6da, crown, 0.05, 3);
  const base = plan(0.76, 0.9, -1.55, 0.86), sill = plan(1.19, 0.87, -1.38, 0.85);
  const head = plan(1.82, 0.76, -0.82, 0.8), eave = plan(1.89, 0.84, -1.02, 1.34), top = plan(1.96, 0.81, -0.96, 1.3);
  wall(b, WHITE, base, sill);
  wall(b, WHITE, sill, head);
  for (const [from, to] of [[0.008, 0.1], [0.9, 0.992], [0.12, 0.245], [0.262, 0.385], [0.755, 0.88], [0.615, 0.738]]) {
    framed(b, b, 0xfbfbf6, sill, head, from, to, GLASS, 5, SKY);
  }
  // A door onto the cockpit.
  mould(b, VARNISH, [0, 1.16, 0.845], [0.5, 1.0, 0.03], 0.006);
  mould(b, GLASS, [0, 1.38, 0.865], [0.34, 0.4, 0.02], 0.006);
  wall(b, WHITE, head, eave);
  wall(b, NAVY, eave, top);
  roof(b, 0xf0ead8, top, 0.07);
  // Mast with its light, horn and handrails on the roof.
  rod(b, ALLOY, 0.022, [0, 2.0, 0.1], [0, 2.72, 0.2], 6);
  mould(b, 0xfff1c0, [0, 2.75, 0.2], [0.07, 0.08, 0.07], 0.02);
  rod(b, ALLOY, 0.012, [-0.28, 2.5, 0.17], [0.28, 2.5, 0.17], 4);
  for (const side of [-1, 1]) {
    rods(b, ALLOY, 0.016, [[side * 0.66, 2.01, -0.5], [side * 0.66, 2.1, -0.4], [side * 0.66, 2.1, 0.85], [side * 0.66, 2.01, 0.95]], 5);
    // Pulpit on the foredeck.
    const rail: Point[] = [[0, 1.5, -3.16], [side * 0.45, 1.44, -2.65], [side * 0.82, 1.33, -1.9], [side * 0.98, 1.24, -1.3]];
    rods(b, ALLOY, 0.017, [...rail, [side * 1.01, 0.84, -1.05]], 5);
    for (const [x, y, z] of rail.slice(1, 3)) rod(b, ALLOY, 0.013, [x * 1.04, y - 0.45, z], [x, y, z]);
    for (const [z, x] of [[-0.55, 1.22], [1.0, 1.21]]) fender(b, WHITE, [side * 1.1, 0.84, z], [side * x, 0.42, z], 0.085, 0.3);
    // Navigation lights: red to port, green to starboard.
    mould(b, side < 0 ? 0xb3261e : 0x1f8a4c, [side * 0.8, 2.02, -0.6], [0.05, 0.07, 0.12], 0.012);
    if (fine) {
      cleat(b, ALLOY, [side * 1.0, 0.8, 2.6]);
      cleat(b, ALLOY, [side * 0.55, 1.0, -2.6]);
    }
  }
  rod(b, ALLOY, 0.018, [0, 1.12, -3.05], [0, 1.5, -3.16]);
  // Anchor on the stem head.
  mould(b, STEEL, [0, 1.14, -3.14], [0.1, 0.05, 0.3], 0.012);
  // Helm seat under the roof's overhang, a stern locker and a life ring.
  mould(b, WHITE, [-0.46, 0.55, 1.45], [0.42, 0.42, 0.42], 0.05);
  mould(b, NAVY, [-0.46, 0.8, 1.45], [0.44, 0.1, 0.44], 0.04);
  mould(b, 0xd9d2bf, [0, 0.62, 2.5], [1.5, 0.3, 0.45], 0.05);
  b.add(new TorusGeometry(0.17, 0.045, 6, 16).translate(0.5, 1.45, 0.9), ORANGE);
  for (const side of [-1, 1]) rod(b, ALLOY, 0.016, [side * 0.66, 0.6, 1.28], [side * 0.7, 1.93, 1.28]);
  outboard(b, b, 0, 0.82, 3.05, 1.05, 0xeceee9, NAVY);
  if (fine) {
    // Portholes forward and a scupper's stain of shadow.
    for (const side of [-1, 1]) for (const z of [-1.95, -1.45]) {
      const px = side * (z < -1.7 ? 0.95 : 1.1);
      b.add(new SphereGeometry(1, 10, 6).scale(0.035, 0.085, 0.15).translate(px, 0.66, z), GLASS);
    }
  }
  // Down to her marks: only a strip of the bottom paint shows above the water.
  return b.build().translate(0, -0.2, 0);
}

// The Lane Cove 12ft Sailing Skiff Club and Longueville Wharf next door, modelled from photos
// on the mapped footprints: a two-storey clubhouse on piles over the water with a balcony under
// a curved white awning, a rigging deck and launching pontoon; and the wharf's timber jetty with
// its tiled waiting shed on a sandstone base.
import { ShapeUtils, Vector2, Vector3 } from "three";
import type { MeshBuilder } from "./build";
import type { EnvironmentData } from "./data";

const WEATHERBOARD = 0xb8ab94;
const FASCIA = 0x8c7d66;
const BRICK = 0x8d4f3c;
const GLASS = 0x232c31;
const WHITE = 0xeef0ec;
const STEEL = 0xb9bfc2;
const DARK_TIMBER = 0x3d362e;
const DECK = 0x8d877b;
const CONCRETE = 0x8f8c84;
const ROOF = 0x9aa0a0;
const SANDSTONE = 0xc2a87c;
const CREAM = 0xe4dcc4;
const TILE = 0x9c4a2e;
const PONTOON = 0xc9ccc6;

/** Height of the clubhouse floor and decks above the water. */
const FLOOR = 1.6;

export function addClub(builder: MeshBuilder, data: EnvironmentData, study = false) {
  const { club, wharf } = data.manifest;

  // Local frame: u runs along the long side of the footprint, f toward the water.
  const along = new Vector2(Math.cos(club.angle), Math.sin(club.angle));
  let front = new Vector2(-along.y, along.x);
  const reach = club.d / 2 + 7;
  if (data.ground(club.x + front.x * reach, club.z + front.y * reach) > data.ground(club.x - front.x * reach, club.z - front.y * reach)) {
    front = front.negate();
  }
  // The rigging deck goes at whichever end of the building is over the water.
  const end = club.w / 2 + 6;
  const deckSide = data.ground(club.x + along.x * end, club.z + along.y * end) < data.ground(club.x - along.x * end, club.z - along.y * end) ? 1 : -1;
  const yaw = club.angle;
  const at = (u: number, y: number, f: number) =>
    new Vector3(club.x + along.x * u + front.x * f, y, -(club.z + along.y * u + front.y * f));
  /** Box given by its centre in the local frame and its size along u, up and f. */
  const box = (u: number, y: number, f: number, su: number, sy: number, sf: number, tone: number, top?: number) =>
    builder.box(at(u, y, f), new Vector3(su, sy, sf), yaw, tone, top);
  const overWater = (u: number, f: number) => data.ground(club.x + along.x * u + front.x * f, club.z + along.y * u + front.y * f) < 0.4;
  const pile = (u: number, f: number, top: number, size = 0.34, tone = CONCRETE) => {
    if (overWater(u, f)) box(u, (top - 1.2) / 2, f, size, top + 1.2, size, tone);
  };

  const w = club.w;
  const d = club.d;
  const frontFace = d / 2;
  const balcony = 2.4;

  // Piles and bearers under the building.
  for (let u = -w / 2 + 0.6; u <= w / 2 - 0.5; u += (w - 1.2) / 4) {
    for (let f = frontFace - 0.5; f > -d / 2; f -= 3.6) pile(u, f, FLOOR - 0.3);
  }
  box(0, FLOOR - 0.18, 0, w + 0.3, 0.36, d + 0.3, DARK_TIMBER);

  // Lower storey: boat storage behind weatherboards and a band of white-framed windows.
  box(0, FLOOR + 1.5, 0, w, 3, d, 0x848887);
  box(1.5, FLOOR + 1.75, frontFace + 0.03, w * 0.66, 1.9, 0.1, WHITE);
  const panes = 6;
  for (let k = 0; k < panes; k++) {
    const paneWidth = (w * 0.66 - 0.5) / panes;
    box(1.5 - (w * 0.66) / 2 + 0.25 + paneWidth * (k + 0.5), FLOOR + 1.75, frontFace + 0.07, paneWidth - 0.16, 1.62, 0.1, k === 2 ? 0xdcdcd4 : GLASS);
  }
  box(-w / 2 + 1.6, FLOOR + 1.75, frontFace + 0.03, 1.5, 1.9, 0.1, WHITE);
  box(-w / 2 + 1.6, FLOOR + 1.75, frontFace + 0.07, 1.2, 1.6, 0.1, GLASS);

  // Yellow mesh walkway along the shed. Leave a gap in the rails at the rigging deck.
  const walkway = frontFace + 1.02;
  box(0, FLOOR - 0.08, walkway, w, 0.18, 2.04, 0xd59d12, 0xffca18);
  for (const h of [0.48, 1.02]) box(0, FLOOR + h, frontFace + 2, w, 0.07, 0.07, WHITE);
  for (let i = 0; i <= 10; i++) {
    const u = w * (i / 10 - 0.5);
    box(u, FLOOR + 0.54, frontFace + 2, 0.09, 1.08, 0.09, WHITE);
    box(u, FLOOR + 1.1, frontFace + 2, 0.11, 0.05, 0.11, GLASS);
  }
  // The orange life ring is mounted flat against the shed wall.
  const ringPoint = (k: number, r: number) => {
    const a = k * Math.PI / 8;
    return at(-w / 2 + 3.55 + r * Math.cos(a), FLOOR + 1.31 + r * Math.sin(a), frontFace + 0.17);
  };
  for (let k = 0; k < 16; k++) {
    builder.quad(ringPoint(k, 0.45), ringPoint(k + 1, 0.45), ringPoint(k + 1, 0.25), ringPoint(k, 0.25),
      k % 4 === 0 ? WHITE : 0xff5218, at(0, 0, 1).sub(at(0, 0, 0)));
  }

  // Balcony slab across the front, with a stainless rail.
  const upper = FLOOR + 3;
  box(0, upper + 0.02, frontFace + balcony / 2 - 0.2, w + 0.4, 0.26, balcony + 0.4, DARK_TIMBER, DECK);
  const railFront = frontFace + balcony - 0.1;
  for (const height of [0.45, 0.78, 1.1]) box(0, upper + 0.15 + height, railFront, w + 0.3, height > 1 ? 0.07 : 0.03, 0.05, STEEL);
  for (let u = -w / 2 - 0.1; u <= w / 2 + 0.11; u += (w + 0.2) / 10) box(u, upper + 0.7, railFront, 0.05, 1.1, 0.05, STEEL);
  for (const side of [-1, 1]) {
    for (const height of [0.45, 0.78, 1.1]) box(side * (w / 2 + 0.12), upper + 0.15 + height, frontFace + balcony / 2 - 0.1, 0.05, height > 1 ? 0.07 : 0.03, balcony, STEEL);
  }

  // Upper storey: the clubroom, glazed to the balcony, brick at one end, under a deep timber fascia.
  const upperDepth = d - 1.2;
  const upperCentre = -0.6;
  box(0, upper + 1.5, upperCentre, w, 3, upperDepth, WEATHERBOARD);
  box(deckSide * 1.6, upper + 1.45, upperCentre + upperDepth / 2 + 0.04, w - 3.6, 2.5, 0.1, GLASS);
  for (let u = -w / 2 + 3.4; u < w / 2 - 0.4; u += 2.2) box(u + deckSide * 1.6 - 1.4, upper + 1.45, upperCentre + upperDepth / 2 + 0.1, 0.09, 2.5, 0.06, DARK_TIMBER);
  box(-deckSide * (w / 2 - 1.6), upper + 1.5, upperCentre + 0.05, 3.3, 3.02, upperDepth + 0.1, BRICK);
  box(0, upper + 3.45, upperCentre, w + 0.7, 0.9, upperDepth + 0.7, FASCIA, ROOF);
  if (study) {
    // Deep fascia boards, downpipes and glazed sliding doors behind the balcony.
    for (let i = 0; i < 6; i++) {
      box(0, upper + 3.07 + .14 * i, upperCentre + upperDepth / 2 + .36, w + .69, .019, .025, DARK_TIMBER);
    }
    for (let i = 0; i < 8; i++) {
      const bay = (w - 3.6) / 8;
      const u = deckSide * 1.6 + (i - 3.5) * bay;
      const f = upperCentre + upperDepth / 2 + .16;
      box(u, upper + 1.47, f, bay - .06, 2.4, .06, i % 3 ? 0x3c515b : 0x24333c);
      box(u, upper + 2.25, f + .041, bay - .06, .73, .05, i % 3 ? 0x607885 : 0x46545c);
      box(u - bay / 2, upper + 1.47, f + .08, .07, 2.55, .08, WHITE);
      box(u, upper + 1.89, f + .08, bay, .055, .08, WHITE);
    }
    for (const side of [-1,1]) {
      builder.cylinder(at(side * (w / 2 - .12), FLOOR, frontFace + .15), .064, 3.15, STEEL, 8);
      box(side * (w / 2 - .12), upper + 1.55, railFront, .095, 2.81, .095, WHITE);
    }
    // The storage bays wrap around the end walls facing the moorings.
    for (const side of [-1, 1]) {
      const endWall = side * (w / 2 + .015);
      for (let i = 0; i < 15; i++) {
        box(endWall, FLOOR + .12 + i * .19, 0, .045, .032, d, 0x616962);
      }
      for (let i = 0; i < 4; i++) {
        const f = (i - 1.5) * d * .22;
        box(endWall + side * .04, FLOOR + 1.75, f, .09, 1.5, d * .18, WHITE);
        box(endWall + side * .08, FLOOR + 1.75, f, .055, 1.32, d * .18 - .16, 0x2a404a);
        box(endWall + side * .12, FLOOR + 1.75, f, .04, .06, d * .18, WHITE);
      }
      box(endWall + side * .05, upper + 2.92, upperCentre, .25, .15, upperDepth + .6, DARK_TIMBER);
      box(endWall + side * .11, upper + 3.84, upperCentre, .55, .13, upperDepth + .84, WHITE);
      for (let i = 0; i < 5; i++) {
        const f = upperCentre + (i - 2) * upperDepth * .17;
        box(endWall + side * .09, upper + 1.48, f, .08, 1.96, upperDepth * .17, CREAM);
        box(endWall + side * .14, upper + 1.48, f, .065, 1.78, upperDepth * .17 - .14, i % 2 ? 0x40555d : 0x32424f);
      }
    }
  }

  // The curved awning over the middle of the balcony: a shallow white vault on slim posts.
  const awningFrom = -w * 0.2;
  const awningTo = w * 0.42;
  const eaves = upper + 2.65;
  const rise = 0.75;
  const inner = upperCentre + upperDepth / 2 - 0.2;
  const outer = frontFace + balcony + 0.25;
  const segments = 10;
  const arc = (k: number) => {
    const t = k / segments;
    return { u: awningFrom + (awningTo - awningFrom) * t, y: eaves + rise * Math.sin(Math.PI * t) };
  };
  for (let k = 0; k < segments; k++) {
    const a = arc(k);
    const b = arc(k + 1);
    builder.quad(at(a.u, a.y, inner), at(b.u, b.y, inner), at(b.u, b.y, outer), at(a.u, a.y, outer), WHITE, new Vector3(0, 1, 0));
    // Front edge beam so the curve reads from the water.
    builder.quad(at(a.u, a.y - 0.16, outer), at(b.u, b.y - 0.16, outer), at(b.u, b.y, outer), at(a.u, a.y, outer), WHITE, at(0, 0, 1).sub(at(0, 0, 0)));
  }
  for (const u of [awningFrom, (awningFrom + awningTo) / 2, awningTo]) {
    const top = eaves + rise * Math.sin((Math.PI * (u - awningFrom)) / (awningTo - awningFrom));
    box(u, (upper + 0.15 + top) / 2, outer - 0.1, 0.1, top - upper - 0.15, 0.1, WHITE);
  }

  // Flagpoles on the balcony corners, each with a banner.
  for (const [u, banner] of [[awningFrom - 1.4, 0x1c2f52], [w / 2 - 0.3, 0xf2f2ee]] as const) {
    builder.cylinder(at(u, upper + 0.15, railFront - 0.1), 0.05, 6.4, WHITE, 6);
    const hoist = at(u, upper + 6.4, railFront - 0.1);
    const fly = at(u + 0.05, upper + 6.4, railFront + 0.75);
    builder.quad(hoist, fly, fly.clone().setY(upper + 3.6), hoist.clone().setY(upper + 3.6), banner);
  }

  // Rigging deck beside the clubhouse, at floor level, with rails on the water sides.
  const deckLength = 11;
  const deckFrom = deckSide * (w / 2 + 0.1);
  const deckCentre = deckFrom + (deckSide * deckLength) / 2;
  const deckDepth = d * 0.72;
  const deckF = frontFace + balcony - deckDepth / 2;
  box(deckCentre, FLOOR - 0.12, deckF, deckLength, 0.24, deckDepth, DARK_TIMBER, 0x72777a);
  for (let u = 1; u < deckLength; u += 3.3) {
    for (let f = deckF + deckDepth / 2 - 0.4; f > deckF - deckDepth / 2; f -= 3.4) pile(deckFrom + deckSide * u, f, FLOOR - 0.2, 0.3, DARK_TIMBER);
  }
  const deckFront = deckF + deckDepth / 2 - 0.08;
  if (study) {
    const n = Math.floor(deckLength / .21);
    for (let i = 0; i < n; i++) {
      const u = deckFrom + deckSide * (i + .5) * deckLength / n;
      box(u, FLOOR + .005, deckF, deckLength / n - .012, .02, deckDepth, i % 3 ? 0x8c8271 : 0x827a70);
    }
  }
  const deckEnd = deckFrom + deckSide * (deckLength - 0.08);
  // A gap in the front rail leads to the launching ramp.
  const gapFrom = deckCentre - 1.6;
  const gapTo = deckCentre + 1.6;
  for (const [from, to] of [[Math.min(deckFrom, deckEnd), gapFrom], [gapTo, Math.max(deckFrom, deckEnd)]]) {
    for (const height of [0.55, 1.05]) box((from + to) / 2, FLOOR + height, deckFront, to - from, 0.07, 0.07, WHITE);
    for (let u = from; u <= to + 0.01; u += (to - from) / 3) box(u, FLOOR + 0.55, deckFront, 0.08, 1.1, 0.08, WHITE);
  }
  for (const height of [0.55, 1.05]) box(deckEnd, FLOOR + height, deckF, 0.07, 0.07, deckDepth, WHITE);

  // Irregular sandstone ledges where the shed meets the bank. Follow the
  // landward end of the building, since the rigging deck stands over deep water.
  const frontNormal = at(0, 0, 1).sub(at(0, 0, 0));
  const shelf = (i: number, j: number) => {
    const u = -0.6 + 1.7 * i + j * 0.45;
    const f = frontFace + 6.2 + Math.sin(i * 2.3) * 0.45 - 0.52 * j;
    return at(-deckSide * u, -0.45 + 0.47 * i + 0.78 * j + 0.16 * Math.sin(i + j), f);
  };
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 3; j++) {
      const a = shelf(i, j), b = shelf(i + 1, j);
      const c = shelf(i + 1, j + 1), d = shelf(i, j + 1);
      builder.quad(a, b, c, d, [0x866649, 0xa5815b, 0xb99b74][j], frontNormal);
      if (j === 2) builder.quad(c, d, at(-deckSide * (i * 1.7 + 0.75), d.y, frontFace + 2.12),
        at(-deckSide * (i * 1.7 + 2.45), c.y, frontFace + 2.12), SANDSTONE, new Vector3(0, 1, 0));
    }
  }
  // Ramp down to a floating pontoon for launching.
  const rampLength = 6;
  const pontoonLength = 9;
  const rampTop = at(deckCentre - 1.3, FLOOR, deckFront);
  const rampTopB = at(deckCentre + 1.3, FLOOR, deckFront);
  const rampFoot = at(deckCentre - 1.3, 0.42, deckFront + rampLength);
  const rampFootB = at(deckCentre + 1.3, 0.42, deckFront + rampLength);
  builder.quad(rampTop, rampTopB, rampFootB, rampFoot, 0x676d6e, new Vector3(0, 1, 0));
  for (let i = 1; i < 16; i++) {
    box(deckCentre, FLOOR + (0.42 - FLOOR) * i / 16, deckFront + rampLength * i / 16,
      2.6, 0.05, 0.065, 0xaeb2ab);
  }
  box(deckCentre, 0.12, deckFront + rampLength + pontoonLength / 2 - 0.6, 3.4, 0.6, pontoonLength, PONTOON, 0x9c9f99);
  for (const side of [-1, 1]) {
    const u = deckCentre + side * 1.95;
    const f = deckFront + rampLength + pontoonLength / 2 - 0.6 + side * 2.5;
    builder.cylinder(at(u, -1.2, f), 0.16, 3.7, 0x26282a, 6);
    builder.cylinder(at(u, 2.5, f), 0.19, 0.3, WHITE, 6, 0.02);
  }

  // Sabots rigged on the deck, waiting to launch.
  for (let k = 0; k < 4; k++) {
    const u = deckFrom + deckSide * (1.8 + k * 2.4);
    const f = deckF + (k % 2 ? 1.4 : -1.2);
    box(u, FLOOR + 0.42, f, 1.15, 0.34, 2.4, 0xf1f1ec);
    builder.cylinder(at(u, FLOOR + 0.5, f + 0.8), 0.03, 3.9, STEEL, 5);
    const tack = at(u, FLOOR + 1.15, f + 0.78);
    builder.quad(tack, at(u, FLOOR + 1.15, f - 1.05), at(u, FLOOR + 1.4, f - 1.05), at(u, FLOOR + 4.3, f + 0.78), [0xf6f6f2, 0x485a72, 0xe3e9ef, 0x181723][k]);
  }

  // Longueville Wharf: the mapped deck on timber piles with white caps and white rails.
  const ring: Vector2[] = [];
  for (let k = 0; k < wharf.outline.length; k += 2) ring.push(new Vector2(wharf.outline[k], wharf.outline[k + 1]));
  const wharfTop = 1.55;
  const up = new Vector3(0, 1, 0);
  const centre = ring.reduce((sum, p) => sum.add(p), new Vector2()).divideScalar(ring.length);
  const outline = ShapeUtils.isClockWise(ring) ? [...ring].reverse() : ring;
  const lift = (p: Vector2, y: number) => new Vector3(p.x, y, -p.y);
  for (const [a, b, c] of ShapeUtils.triangulateShape(outline, [])) {
    builder.tri(lift(outline[a], wharfTop), lift(outline[b], wharfTop), lift(outline[c], wharfTop), DECK, up);
  }
  outline.forEach((p, k) => {
    const q = outline[(k + 1) % outline.length];
    const out = new Vector3((p.x + q.x) / 2 - centre.x, 0, -((p.y + q.y) / 2 - centre.y));
    builder.quad(lift(p, wharfTop - 0.3), lift(q, wharfTop - 0.3), lift(q, wharfTop), lift(p, wharfTop), DARK_TIMBER, out);
    if (data.ground(p.x, p.y) < 0.5) {
      builder.cylinder(lift(p, -1.2), 0.17, wharfTop + 2.1, DARK_TIMBER, 6);
      builder.cylinder(lift(p, wharfTop + 0.75), 0.19, 0.28, WHITE, 6, 0.1);
    }
    // White post-and-rail along the edges that are over the water.
    const length = p.distanceTo(q);
    if (length > 2.5 && data.ground((p.x + q.x) / 2, (p.y + q.y) / 2) < 0.3) {
      const mid = lift(p.clone().add(q).multiplyScalar(0.5), wharfTop + 0.95);
      builder.box(mid, new Vector3(length, 0.09, 0.07), Math.atan2(q.y - p.y, q.x - p.x), WHITE);
      builder.box(mid.clone().setY(wharfTop + 0.5), new Vector3(length, 0.07, 0.06), Math.atan2(q.y - p.y, q.x - p.x), WHITE);
    }
  });

  // The waiting shed stands on the bank at the head of the jetty: uphill from the deck's centre.
  let inland = new Vector2(0, 1);
  let highest = -Infinity;
  for (let k = 0; k < 24; k++) {
    const direction = new Vector2(Math.cos((k / 24) * Math.PI * 2), Math.sin((k / 24) * Math.PI * 2));
    const ground = data.ground(centre.x + direction.x * 16, centre.y + direction.y * 16);
    if (ground > highest) {
      highest = ground;
      inland = direction;
    }
  }
  const side = new Vector2(-inland.y, inland.x);
  const shed = centre.clone().addScaledVector(inland, 12.5).addScaledVector(side, 5.5);
  const shedGround = Math.max(1.2, data.ground(shed.x, shed.y));
  const shedYaw = Math.atan2(side.y, side.x);
  const shedAt = (u: number, y: number, f: number) => new Vector3(shed.x + side.x * u + inland.x * f, shedGround + y, -(shed.y + side.y * u + inland.y * f));
  builder.box(shedAt(0, 0.2, 0), new Vector3(7, 1.5, 3.4), shedYaw, SANDSTONE);
  builder.box(shedAt(0, 1.9, 0), new Vector3(6.9, 1.9, 3.3), shedYaw, CREAM);
  // Open front toward the water.
  builder.box(shedAt(-0.6, 1.75, -1.62), new Vector3(4.6, 1.4, 0.12), shedYaw, 0x3a3530);
  const ridge = 4.25;
  const eave = 2.85;
  const gable = (u: number) => [shedAt(u, eave, -2.1), shedAt(u, ridge, 0), shedAt(u, eave, 2.1)];
  const [a0, a1, a2] = gable(-3.8);
  const [b0, b1, b2] = gable(3.8);
  builder.quad(a0, b0, b1, a1, TILE, new Vector3(0, 1, 0));
  builder.quad(a2, b2, b1, a1, TILE, new Vector3(0, 1, 0));
  builder.tri(shedAt(-3.45, eave, -1.65), shedAt(-3.45, ridge - 0.15, 0), shedAt(-3.45, eave, 1.65), CREAM);
  builder.tri(shedAt(3.45, eave, -1.65), shedAt(3.45, ridge - 0.15, 0), shedAt(3.45, eave, 1.65), CREAM);
}

// Private jetties, pontoons and mooring piles from the mapped piers, added to the shared
// waterfront mesh. Fixed jetties stand on timber piles; floating pontoons ride low between tall
// black piles with white caps, as along the Hunters Hill and Woolwich foreshore.
import { ShapeUtils, Vector2, Vector3 } from "three";
import type { Quality } from "../frame";
import type { MeshBuilder } from "./build";
import { hash, type EnvironmentData } from "./data";

const DECK = 0x8f887a;
const DECK_EDGE = 0x6c655a;
const TIMBER_PILE = 0x54493c;
const PONTOON = 0xc9ccc6;
const PONTOON_TOP = 0x9a9d98;
const BLACK_PILE = 0x26282a;
const CAP = 0xe9ebe6;

const DECK_HEIGHT = 1.35;
const PONTOON_HEIGHT = 0.38;

function deckPolygon(builder: MeshBuilder, ring: Vector2[], top: number, thickness: number, topColour: number, sideColour: number) {
  const up = new Vector3(0, 1, 0);
  const at = (p: Vector2, y: number) => new Vector3(p.x, y, -p.y);
  for (const [a, b, c] of ShapeUtils.triangulateShape(ring, [])) {
    builder.tri(at(ring[a], top), at(ring[b], top), at(ring[c], top), topColour, up);
  }
  const centre = ring.reduce((sum, p) => sum.add(p), new Vector2()).divideScalar(ring.length);
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k];
    const b = ring[(k + 1) % ring.length];
    const out = new Vector3((a.x + b.x) / 2 - centre.x, 0, -((a.y + b.y) / 2 - centre.y));
    builder.quad(at(a, top - thickness), at(b, top - thickness), at(b, top), at(a, top), sideColour, out);
  }
}

/** A timber pile from the river bed to above the deck. */
function pile(builder: MeshBuilder, x: number, z: number, top: number, floating: boolean) {
  const base = new Vector3(x, -1.2, -z);
  builder.piles.push({ x, z: -z, radius: floating ? 0.16 : 0.14 });
  if (floating) {
    builder.cylinder(base, 0.16, top + 1.2, BLACK_PILE, 6);
    builder.cylinder(new Vector3(x, top, -z), 0.19, 0.3, CAP, 6, 0.02);
  } else {
    builder.cylinder(base, 0.14, top + 1.2, TIMBER_PILE, 5);
  }
}

export function addJetties(builder: MeshBuilder | ((x: number, z: number) => MeshBuilder), data: EnvironmentData, quality: Quality, study = false) {
  const reach = quality === "high" ? (study ? 900 : 1400) : 800;
  const pick = typeof builder === "function" ? builder : () => builder;
  const { piers, piles } = data.manifest;
  piers.forEach((pier, index) => {
    const points: Vector2[] = [];
    for (let k = 0; k < pier.points.length; k += 2) points.push(new Vector2(pier.points[k], pier.points[k + 1]));
    if (points.length < 2 || Math.hypot(points[0].x, points[0].y) > reach) return;
    const b = pick(points[0].x, points[0].y);
    const top = pier.floating ? PONTOON_HEIGHT : DECK_HEIGHT;
    if (pier.area && points.length >= 3) {
      const ring = ShapeUtils.isClockWise(points) ? [...points].reverse() : points;
      if (pier.floating) deckPolygon(b, ring, top, 0.55, PONTOON_TOP, PONTOON);
      else deckPolygon(b, ring, top, 0.22, DECK, DECK_EDGE);
      // A pile at each corner, or the corners of a long deck thinned out.
      const every = Math.max(1, Math.round(ring.length / 6));
      ring.forEach((p, k) => {
        if (k % every === 0 && data.ground(p.x, p.y) < 0.3) pile(b, p.x, p.y, pier.floating ? 2.4 : top + 0.1, pier.floating);
      });
      return;
    }
    // A centreline: lay a deck of typical width along it.
    const width = pier.floating ? 2.4 : 1.5;
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1];
      const pt = points[k];
      const length = a.distanceTo(pt);
      if (length < 0.5) continue;
      const yaw = Math.atan2(pt.y - a.y, pt.x - a.x);
      const mid = new Vector3((a.x + pt.x) / 2, 0, -(a.y + pt.y) / 2);
      if (pier.floating) {
        b.box(mid.setY(top - 0.27), new Vector3(length, 0.55, width), yaw, PONTOON, PONTOON_TOP);
      } else {
        b.box(mid.setY(top - 0.1), new Vector3(length + 0.3, 0.2, width), yaw, DECK_EDGE, DECK);
      }
      const across = new Vector2(-(pt.y - a.y), pt.x - a.x).normalize().multiplyScalar(width / 2 + (pier.floating ? 0.2 : -0.1));
      const close = study && mid.length() < 360 && !pier.floating;
      if (close) {
        const rail = mid.clone().add(new Vector3(across.x, 0, -across.y));
        for (const h of [.48,.93]) b.box(rail.setY(top + h), new Vector3(length,.05,.05), yaw, CAP);
        const planks = Math.ceil(length / .48);
        for (let i = 0; i < planks; i++) {
          const t = (i + .5) / planks;
          const p = new Vector3(a.x + t * (pt.x - a.x), top + .005, -a.y - t * (pt.y - a.y));
          b.box(p, new Vector3(length / planks - .016,.016,width), yaw, hash(i,index) > .5 ? DECK : 0x786e60);
        }
      }
      const count = Math.max(1, Math.round(length / (pier.floating ? 9 : 4.5)));
      for (let step = 0; step <= count; step++) {
        const t = step / count;
        const x = a.x + (pt.x - a.x) * t;
        const z = a.y + (pt.y - a.y) * t;
        if (close) {
          b.cylinder(new Vector3(x + across.x,top,-z - across.y),.05,.95,CAP);
          if (data.ground(x,z) < .3) {
            b.cylinder(new Vector3(x - across.x,top,-z + across.y),.13,.58,BLACK_PILE,8);
            b.cylinder(new Vector3(x - across.x,top + .58,-z + across.y),.15,.17,CAP,8,.03);
          }
        }
        // Only where the jetty is over water; the landward end sits on the bank.
        if (data.ground(x, z) > 0.3) continue;
        const side = pier.floating ? (hash(index, step) < 0.5 ? 1 : -1) : 1;
        pile(b, x + across.x * side, z + across.y * side, pier.floating ? 2.4 : top + 0.05, pier.floating);
        if (!pier.floating) pile(b, x - across.x, z - across.y, top + 0.05, false);
      }
    }
  });
  // Charted piles standing on their own (the Woolwich Baths enclosure, pile berths).
  for (let k = 0; k < piles.length; k += 2) {
    if (Math.hypot(piles[k], piles[k + 1]) > reach) continue;
    const b = pick(piles[k], piles[k + 1]);
    b.piles.push({ x: piles[k], z: -piles[k + 1], radius: 0.17 });
    b.cylinder(new Vector3(piles[k], -1.2, -piles[k + 1]), 0.17, 3.3, TIMBER_PILE, 6);
    b.cylinder(new Vector3(piles[k], 2.1, -piles[k + 1]), 0.19, 0.22, CAP, 6, 0.03);
  }
}

/** Metres from the middle of the course within which a jetty is near enough for its reflection to be missed. */
const MIRRORED = 260;

/** The near jetties as the river mirrors them: a deck, posts and a white rail, in a box apiece. */
export function addMirroredJetties(builder: MeshBuilder, data: EnvironmentData) {
  for (const pier of data.manifest.piers) {
    if (pier.area || Math.hypot(pier.points[0], pier.points[1]) > MIRRORED) continue;
    const top = pier.floating ? PONTOON_HEIGHT : DECK_HEIGHT, width = pier.floating ? 2.4 : 1.5;
    for (let k = 2; k < pier.points.length; k += 2) {
      const [ax, an, bx, bn] = pier.points.slice(k - 2, k + 2), length = Math.hypot(bx - ax, bn - an);
      if (length < 0.5) continue;
      const yaw = Math.atan2(bn - an, bx - ax), wx = -(bn - an) / length * width / 2, wn = (bx - ax) / length * width / 2;
      builder.box(new Vector3((ax + bx) / 2, top - 0.1, -(an + bn) / 2), new Vector3(length, 0.2, width), yaw, DECK_EDGE);
      if (pier.floating) continue;
      builder.box(new Vector3((ax + bx) / 2 + wx, top + 0.93, -(an + bn) / 2 - wn), new Vector3(length, 0.07, 0.07), yaw, CAP);
      const posts = Math.max(1, Math.round(length / 4.5));
      for (let i = 0; i <= posts; i++) {
        const x = ax + (bx - ax) * i / posts, n = an + (bn - an) * i / posts;
        if (data.ground(x, n) > 0.3) continue;
        for (const side of [-1, 1]) builder.box(new Vector3(x + side * wx, top / 2, -n - side * wn), new Vector3(0.26, top + 0.6, 0.26), yaw, BLACK_PILE);
      }
    }
  }
}

// The riverside sailing clubhouse, boatshed, shoreline launch platforms and Longueville
// Wharf next door, modelled from club photos on the mapped footprints: looking inland from the
// river, boatshed -> angled launch area -> long rigging platform -> shallow slip -> second
// platform -> two-storey brick clubhouse with pale grey over-water extension -> Longueville Wharf.
import { type BufferGeometry, Matrix4, ShapeUtils, TorusGeometry, Vector2, Vector3 } from "three";
import { cabinLaunch, dinghy, rigPlan, supportRib } from "../craft/club-fleet";
import type { MeshBuilder } from "./build";
import {
  boards, bollard, brickwork, concrete, type Face, glazing, ledge, Paint, panel, roundPile, sail, sign, tiles, tone, weatherboards,
} from "./club-fittings";
import { hash, type EnvironmentData } from "./data";

const BRICK_DARK = 0x744536;
const BRICK_TRIM = 0x4b2c22;
const BROWN_FRAME = 0x3b2820;
const ROLLER_BROWN = 0x583a2d;
const PALE_WEATHERBOARD = 0xb9bec0;
const SHED_GREY = 0x8e9599;
const FASCIA_METAL = 0x67635c;
const FASCIA_RIB = 0x4f4c47;
const GLASS_TINT = 0x31444e;
const WHITE = 0xeef0ec;
const STEEL = 0xb9bfc2;
const DARK_RAIL = 0x2c3034;
const DARK_TIMBER = 0x3d362e;
const DECK = 0x8d877b;
const GRATING = 0x4d5357;
const BOARD_SILVER = 0x969890;
const SAFETY_YELLOW = 0xffca18;
const SAFETY_EDGE = 0xd59d12;
const CONCRETE = 0x8f8c84;
const ROOF = 0xb8bec0;
const SANDSTONE = 0xc2a87c;
const CREAM = 0xe4dcc4;
const TILE = 0x9c4a2e;

/** Height of the clubhouse floor and decks above the water. */
const FLOOR = 1.6;
/** Height of the separate boatshed and its charcoal grating staging apron. */
const SHED_FLOOR = 1.35;
/** Height of the low shoreline planked launching platforms above the water. */
const PLATFORM_Y = 0.38;

/** `fine` adds the small fittings; without it (low quality) the club is built from far fewer triangles. */
export function addClub(builder: MeshBuilder, data: EnvironmentData, fine = true) {
  const paint = new Paint();
  const { club, wharf } = data.manifest;

  // Local frame: u runs along the long side of the footprint (north/inland is +u, river is -u),
  // f runs perpendicular toward the shoreline cove (+f is left/west when looking inland from the river).
  const along = new Vector2(Math.cos(club.angle), Math.sin(club.angle));
  let front = new Vector2(-along.y, along.x);
  const reach = club.d / 2 + 7;
  if (data.ground(club.x + front.x * reach, club.z + front.y * reach) > data.ground(club.x - front.x * reach, club.z - front.y * reach)) {
    front = front.negate();
  }
  // The rigging deck goes at whichever end of the building is over the water (-u in Lane Cove).
  const end = club.w / 2 + 6;
  const deckSide = data.ground(club.x + along.x * end, club.z + along.y * end) < data.ground(club.x - along.x * end, club.z - along.y * end) ? 1 : -1;
  const yaw = club.angle;
  const up = new Vector3(0, 1, 0);
  // At the shed the bank swings north-west. Use a second rigid frame so
  // roofs, rails, boats and foundations all follow the same shoreline.
  const deckFront = club.d / 2 + .9 - .08;
  const joinF1 = deckFront + 3.2;
  const p2F0 = joinF1 - .2;
  const p2F1 = p2F0 + 7.8;
  const slipF0 = p2F1 + 1.2;
  const slipF1 = slipF0 + 6.4;
  const p1F0 = slipF1 + .2;
  const p1F1 = p1F0 + 11.4;
  const angleF0 = p1F1 - .3;
  const bend = angleF0 + 3.4;
  const turn = -.76;
  const bearing = (f: number) => yaw + (f >= bend ? turn : 0);
  const at = (u: number, y: number, f: number) => {
    if (f >= bend) {
      const offset = f - bend;
      f = bend + u * Math.sin(turn) + offset * Math.cos(turn);
      u = 6 + u * Math.cos(turn) - offset * Math.sin(turn);
    }
    return new Vector3(club.x + along.x * u + front.x * f, y, -(club.z + along.y * u + front.y * f));
  };
  /** Box given by its centre in the local frame and its size along u, up and f. */
  const box = (u: number, y: number, f: number, su: number, sy: number, sf: number, tone: number, top?: number) =>
    builder.box(at(u, y, f), new Vector3(su, sy, sf), bearing(f), tone, top);
  const groundAt = (u: number, f: number) => {
    const p = at(u, 0, f);
    return data.ground(p.x, -p.z);
  };
  const overWater = (u: number, f: number) => groundAt(u, f) < 0.45;
  const pile = (u: number, f: number, top: number, size = 0.34, tone = CONCRETE) => {
    if (!overWater(u, f)) return;
    if (fine) roundPile(builder, at(u, 0, f), size * 0.56, top, tone);
    else box(u, (top - 1.2) / 2, f, size, top + 1.2, size, tone);
  };
  const frontNormal = at(0, 0, 1).sub(at(0, 0, 0));
  const riverNormal = at(deckSide, 0, 0).sub(at(0, 0, 0));

  const w = club.w;
  const d = club.d;
  const frontFace = d / 2;
  const balcony = 2.4;

  // ============================================================================
  // 1. CLUBHOUSE (right side of complex on the mapped footprint)
  //    Two-storey dark brown brick + brown-framed glazing, brown roller doors,
  //    pale grey weatherboard over-water extension, ribbed metal fascia, curved
  //    white balcony canopy, dark railings, flagpoles and rooftop antenna cluster.
  // ============================================================================

  // Exposed piles and bearers under the clubhouse and over-water extension.
  for (let u = -w / 2 + 0.6; u <= w / 2 - 0.5; u += (w - 1.2) / 4) {
    for (let f = frontFace - 0.5; f > -d / 2; f -= 3.5) pile(u, f, FLOOR - 0.28, 0.34, CONCRETE);
  }
  box(0, FLOOR - 0.18, 0, w + 0.3, 0.36, d + 0.3, DARK_TIMBER);

  // Lower storey split: dark brown brick inland + pale grey weatherboard extension projecting over the water.
  const extLen = w * 0.44;
  const brickLen = w - extLen;
  const brickCentre = -deckSide * (w / 2 - brickLen / 2);
  const extCentre = deckSide * (w / 2 - extLen / 2);
  box(brickCentre, FLOOR + 1.5, 0, brickLen, 3, d, BRICK_DARK);
  box(extCentre, FLOOR + 1.5, 0, extLen, 3, d, PALE_WEATHERBOARD);
  const upper = FLOOR + 3;
  // The walls as they are seen: along each, at a height, so far out from the face.
  const facade: Face = (u, y, o) => at(u, y, frontFace + o);
  const riverEnd: Face = (f, y, o) => at(deckSide * (w / 2 + o), y, f);
  const slabFoot = upper - 0.11;
  if (fine) {
    const brickFrom = Math.min(-deckSide * (w / 2), -deckSide * (w / 2 - brickLen));
    brickwork(paint, facade, brickFrom, brickFrom + brickLen, FLOOR, upper, BRICK_DARK, slabFoot, 3);
    brickwork(paint, (f, y, o) => at(-deckSide * (w / 2 + o), y, f), -d / 2, d / 2, FLOOR, upper, BRICK_DARK, upper + 1, 5);
  }
  const extFrom = extCentre - extLen / 2;
  weatherboards(paint, facade, extFrom, extFrom + extLen, FLOOR, upper, PALE_WEATHERBOARD, slabFoot);
  weatherboards(paint, riverEnd, -d / 2, d / 2, FLOOR, upper, PALE_WEATHERBOARD, upper + 0.6);
  // White corner boards.
  for (const u of [extFrom, deckSide * (w / 2)]) box(u, FLOOR + 1.5, frontFace + 0.04, 0.12, 3, 0.08, WHITE);

  // Brown roller doors opening directly onto the rigging area (river end and front bay).
  const rigWall = deckSide * (w / 2 + 0.04);
  for (const f of [-d * 0.24, d * 0.22]) {
    box(rigWall, FLOOR + 1.22, f, 0.1, 2.38, 3.6, BROWN_FRAME);
    box(rigWall + deckSide * 0.03, FLOOR + 1.2, f, 0.08, 2.22, 3.36, ROLLER_BROWN);
    for (let s = 0; s < 6; s++) {
      box(rigWall + deckSide * 0.06, FLOOR + 0.3 + s * 0.34, f, 0.04, 0.035, 3.34, BRICK_TRIM);
    }
    box(rigWall + deckSide * 0.06, FLOOR + 2.46, f, 0.14, 0.14, 3.7, FASCIA_METAL);
  }
  // Front-facing brown roller door & brown-framed window band on lower storey.
  box(brickCentre + deckSide * 0.6, FLOOR + 1.22, frontFace + 0.04, 3.2, 2.35, 0.1, BROWN_FRAME);
  box(brickCentre + deckSide * 0.6, FLOOR + 1.2, frontFace + 0.07, 2.95, 2.2, 0.08, ROLLER_BROWN);
  // Wide river-facing windows on the weatherboard extension, and one in the brick by the door.
  glazing(paint, facade, extFrom + 0.45, extFrom + extLen - 0.45, FLOOR + 1.12, FLOOR + 2.5, 4, { seed: 11, fine });
  const porch = -deckSide * (w / 2 - 1.1);
  glazing(paint, facade, porch - 0.7, porch + 0.7, FLOOR + 1.05, FLOOR + 2.35, 2, { seed: 23, fine });
  sign(paint, facade, "SAILING CLUB", extCentre, FLOOR + 0.24, 0.68, 0.07);

  // Orange life ring mounted on the front wall.
  const ringPoint = (k: number, r: number) => {
    const a = k * Math.PI / 8;
    return at(-deckSide * (w / 2 - 2.4) + r * Math.cos(a), FLOOR + 1.35 + r * Math.sin(a), frontFace + 0.16);
  };
  for (let k = 0; k < 16; k++) {
    builder.quad(ringPoint(k, 0.42), ringPoint(k + 1, 0.42), ringPoint(k + 1, 0.23), ringPoint(k, 0.23),
      k % 4 === 0 ? WHITE : 0xff5218, frontNormal);
  }

  // Narrow vivid yellow safety walkway wrapping the clubhouse perimeter (0.78 m strip).
  const walkW = 0.78;
  box(0, FLOOR - 0.06, frontFace + walkW / 2, w + 0.4, 0.16, walkW, SAFETY_EDGE, SAFETY_YELLOW);
  box(deckSide * (w / 2 + walkW / 2), FLOOR - 0.06, 0, walkW, 0.16, d + walkW * 2, SAFETY_EDGE, SAFETY_YELLOW);
  // White water-side railing along the front walkway where it borders water (leaving launch gap near rigging deck).
  const walkRailU0 = -deckSide * (w / 2);
  const walkRailU1 = deckSide * (w * 0.18);
  const walkRailLen = Math.abs(walkRailU1 - walkRailU0);
  const walkRailMid = (walkRailU0 + walkRailU1) / 2;
  for (const h of [0.5, 1.0]) box(walkRailMid, FLOOR + h, frontFace + walkW + 0.02, walkRailLen, 0.065, 0.065, WHITE);
  for (let i = 0; i <= 5; i++) {
    const u = walkRailU0 + (walkRailU1 - walkRailU0) * (i / 5);
    box(u, FLOOR + 0.54, frontFace + walkW + 0.02, 0.08, 1.08, 0.08, WHITE);
  }

  // Upper storey balcony slab, its balustrade of uprights under a timber handrail.
  box(0, upper + 0.02, frontFace + balcony / 2 - 0.2, w + 0.4, 0.26, balcony + 0.4, DARK_TIMBER, DECK);
  box(0, upper - 0.02, frontFace + balcony + 0.01, w + 0.44, 0.2, 0.05, WHITE);
  const railFront = frontFace + balcony - 0.1;
  box(0, upper + 1.26, railFront, w + 0.3, 0.07, 0.12, 0xa06d42);
  box(0, upper + 0.3, railFront, w + 0.3, 0.035, 0.05, DARK_RAIL);
  for (let u = -w / 2 - 0.1; u <= w / 2 + 0.11; u += (w + 0.2) / 10) box(u, upper + 0.7, railFront, 0.07, 1.12, 0.07, DARK_RAIL);
  const balusters = fine ? 120 : 30;
  for (let i = 0; i <= balusters; i++) {
    const u = -w / 2 - 0.1 + (w + 0.2) * (i / balusters);
    paint.quad([at(u, upper + 0.3, railFront), at(u + 0.025, upper + 0.3, railFront), at(u + 0.025, upper + 1.23, railFront), at(u, upper + 1.23, railFront)], DARK_RAIL);
  }
  for (const side of [-1, 1]) {
    for (const height of [0.42, 0.76, 1.1]) {
      box(side * (w / 2 + 0.12), upper + 0.15 + height, frontFace + balcony / 2 - 0.1, 0.05, height > 1 ? 0.07 : 0.035, balcony, DARK_RAIL);
    }
  }

  // Upper storey: brick with a wide window band onto the balcony, under a ribbed metal fascia.
  const upperDepth = d - 1.0;
  const upperCentre = -0.5;
  box(0, upper + 1.5, upperCentre, w, 3, upperDepth, BRICK_DARK);
  const bandW = w - 2.6;
  const balconyWall: Face = (u, y, o) => at(u, y, upperCentre + upperDepth / 2 + o);
  const eaveFoot = upper + 2.99;
  if (fine) {
    brickwork(paint, balconyWall, -w / 2, w / 2, upper + 0.15, upper + 3, BRICK_DARK, eaveFoot, 7);
    for (const side of [-1, 1]) {
      brickwork(paint, (f, y, o) => at(side * (w / 2 + o), y, f), upperCentre - upperDepth / 2, upperCentre + upperDepth / 2, upper, upper + 3, BRICK_DARK, eaveFoot, side + 9);
    }
  }
  glazing(paint, balconyWall, deckSide * 0.6 - bandW / 2, deckSide * 0.6 + bandW / 2, upper + 0.4, upper + 2.45, 8, { seed: 31, sill: BROWN_FRAME, fine });
  // River-end and inland-end windows.
  for (const side of [-1, 1]) {
    glazing(paint, (f, y, o) => at(side * (w / 2 + o), y, f), upperCentre - upperDepth * 0.39, upperCentre + upperDepth * 0.39, upper + 0.75, upper + 2.4, 4,
      { seed: 41 + side, fine });
  }

  // Deep ribbed metal fascia and roof cap, its gutter and downpipes.
  box(0, upper + 3.42, upperCentre, w + 0.72, 0.86, upperDepth + 0.72, FASCIA_METAL, ROOF);
  for (let i = 0; i < 5; i++) {
    const y = upper + 3.06 + i * 0.16;
    box(0, y, upperCentre + upperDepth / 2 + 0.37, w + 0.72, 0.026, 0.025, FASCIA_RIB);
    box(deckSide * (w / 2 + 0.37), y, upperCentre, 0.025, 0.026, upperDepth + 0.72, FASCIA_RIB);
  }
  box(0, upper + 2.96, upperCentre + upperDepth / 2 + 0.4, w + 0.8, 0.1, 0.12, WHITE);
  box(0, upper + 3.87, upperCentre + upperDepth / 2 + 0.36, w + 0.78, 0.06, 0.06, WHITE);
  for (const [u, f, foot, head] of [
    [-w / 2 + 0.18, upperCentre + upperDepth / 2 + 0.09, upper, upper + 2.95],
    [w / 2 - 0.18, upperCentre + upperDepth / 2 + 0.09, upper, upper + 2.95],
    [-w / 2 + 0.18, frontFace + 0.1, FLOOR, upper - 0.15],
    [w / 2 - 0.18, frontFace + 0.1, FLOOR, upper - 0.15],
  ]) {
    builder.cylinder(at(u, foot, f), 0.055, head - foot, 0xd7dbd8, 6);
    box(u, head - 0.08, f, 0.17, 0.17, 0.15, 0xd7dbd8);
  }

  // Shallow curved white balcony canopy on thin supports.
  const awningFrom = -w * 0.24;
  const awningTo = w * 0.42;
  const eaves = upper + 2.65;
  const rise = 0.72;
  const inner = upperCentre + upperDepth / 2 - 0.2;
  const outer = frontFace + balcony + 0.24;
  const segments = 10;
  const arc = (k: number) => {
    const t = k / segments;
    return { u: awningFrom + (awningTo - awningFrom) * t, y: eaves + rise * Math.sin(Math.PI * t) };
  };
  for (let k = 0; k < segments; k++) {
    const a = arc(k);
    const b = arc(k + 1);
    builder.quad(at(a.u, a.y, inner), at(b.u, b.y, inner), at(b.u, b.y, outer), at(a.u, a.y, outer), WHITE, up);
    builder.quad(at(a.u, a.y - 0.15, outer), at(b.u, b.y - 0.15, outer), at(b.u, b.y, outer), at(a.u, a.y, outer), WHITE, frontNormal);
  }
  for (const u of [awningFrom, (awningFrom + awningTo) / 2, awningTo]) {
    const top = eaves + rise * Math.sin((Math.PI * (u - awningFrom)) / (awningTo - awningFrom));
    box(u, (upper + 0.15 + top) / 2, outer - 0.1, 0.08, top - upper - 0.15, 0.08, WHITE);
  }

  // Flagpoles on the balcony corners with club banners.
  for (const [u, banner] of [[awningFrom - 1.4, 0x1c2f52], [w / 2 - 0.35, 0xf2f2ee]] as const) {
    builder.cylinder(at(u, upper + 0.15, railFront - 0.1), 0.045, 6.2, WHITE, 6);
    const hoist = at(u, upper + 6.2, railFront - 0.1);
    const fly = at(u + 0.05, upper + 6.2, railFront + 0.75);
    builder.quad(hoist, fly, fly.clone().setY(upper + 3.6), hoist.clone().setY(upper + 3.6), banner);
  }

  // Prominent rooftop antenna cluster (mast, Yagi crossbars, UHF whips and anemometer arm).
  const roofY = upper + 3.85;
  const antU = deckSide * 1.4;
  const antF = upperCentre + 1.2;
  builder.cylinder(at(antU, roofY, antF), 0.045, 5.2, STEEL, 6);
  builder.cylinder(at(antU - 1.2, roofY, antF - 0.9), 0.032, 3.6, STEEL, 5);
  builder.cylinder(at(antU + 0.9, roofY, antF - 1.4), 0.028, 2.9, DARK_RAIL, 5);
  for (const [yOff, span] of [[2.8, 1.5], [3.5, 1.2], [4.1, 0.95], [4.65, 0.7]] as const) {
    box(antU, roofY + yOff, antF, span, 0.035, 0.035, STEEL);
    box(antU, roofY + yOff, antF, 0.035, 0.035, span * 0.75, STEEL);
  }
  box(antU - 1.2, roofY + 2.7, antF - 0.9, 0.03, 0.03, 1.1, STEEL);

  // ============================================================================
  // 2. CLUBHOUSE RIGGING APRON (elevated deck beside the clubhouse over water)
  // ============================================================================
  const deckLength = 9.2;
  const deckFrom = deckSide * (w / 2 + 0.1);
  const deckCentre = deckFrom + (deckSide * deckLength) / 2;
  const deckDepth = d * 0.8;
  const deckF = frontFace + 0.9 - deckDepth / 2;
  box(deckCentre, FLOOR - 0.17, deckF, deckLength, 0.24, deckDepth, DARK_TIMBER);
  boards(paint, (across, along) => at(deckFrom + deckSide * deckLength * along, FLOOR, deckF + deckDepth * (across - 0.5)), Math.round(deckLength / (fine ? 0.3 : 0.6)), 71);
  for (let u = 1.2; u < deckLength; u += 3.2) {
    for (let f = deckF + deckDepth / 2 - 0.5; f > deckF - deckDepth / 2; f -= 3.2) {
      pile(deckFrom + deckSide * u, f, FLOOR - 0.22, 0.3, DARK_TIMBER);
    }
  }
  const deckEnd = deckFrom + deckSide * (deckLength - 0.08);
  // White railings on the river-end (-u) and east (-f) sides; leave the +f edge open toward the launch platform.
  for (const height of [0.52, 1.02]) {
    box(deckEnd, FLOOR + height, deckF, 0.07, 0.07, deckDepth, WHITE);
    box(deckCentre, FLOOR + height, deckF - deckDepth / 2 + 0.08, deckLength, 0.07, 0.07, WHITE);
  }
  for (let i = 0; i <= 3; i++) {
    box(deckEnd, FLOOR + 0.54, deckF - deckDepth / 2 + (deckDepth * i) / 3, 0.08, 1.08, 0.08, WHITE);
  }
  // Short sloped/stepped timber join descending from the rigging deck (+f edge) down to the second shoreline platform.
  const joinU0 = deckFrom + deckSide * 1.4;
  const joinU1 = deckFrom + deckSide * 5.2;
  const joinMidU = (joinU0 + joinU1) / 2;
  const joinSpanU = Math.abs(joinU1 - joinU0);
  const joinF0 = deckFront;
  const join: (across: number, along: number) => Vector3 = (across, along) =>
    at(joinU0 + (joinU1 - joinU0) * across, FLOOR + (PLATFORM_Y - FLOOR) * along, joinF0 + (joinF1 - joinF0) * along);
  boards(paint, join, 12, 61);
  for (let i = 1; i < 6; i++) {
    const t = i / 6;
    box(joinMidU, FLOOR + (PLATFORM_Y - FLOOR) * t + 0.02, joinF0 + (joinF1 - joinF0) * t, joinSpanU, 0.04, 0.05, DARK_TIMBER);
  }

  // ============================================================================
  // 3. SHORELINE PLATFORMS, SHALLOW LAUNCH SLIP & ANGLED SHED LAUNCH AREA
  //    Looking inland from river (left -> right):
  //    boatshed -> angled launch area -> long rigging platform -> shallow slip -> second platform -> clubhouse
  // ============================================================================
  const addPlankedPlatform = (fFrom: number, fTo: number, uFrom: number, uTo: number, y: number) => {
    const fMid = (fFrom + fTo) / 2;
    const uMid = (uFrom + uTo) / 2;
    const sf = Math.abs(fTo - fFrom);
    const su = Math.abs(uTo - uFrom);
    // Low timber substructure under weathered boards laid across it.
    box(uMid, y - 0.19, fMid, su - 0.04, 0.28, sf - 0.04, DARK_TIMBER);
    boards(paint, (across, along) => at(uFrom + (uTo - uFrom) * across, y, fFrom + (fTo - fFrom) * along), Math.round(sf / (fine ? 0.3 : 0.6)), Math.round(sf * 10));
    // Corner and mid-span timber fender piles (keep water edge open for launching).
    for (const f of [fFrom + 0.5, fMid, fTo - 0.5]) {
      pile(uFrom + 0.35, f, y - 0.05, 0.26, DARK_TIMBER);
      pile(uTo - 0.35, f, y - 0.05, 0.26, DARK_TIMBER);
    }
  };

  // Second low shoreline platform (between clubhouse ramp and shallow launch slip).
  const p2U0 = deckSide * 14.4;
  const p2U1 = deckSide * 8.4;
  addPlankedPlatform(p2F0, p2F1, p2U0, p2U1, PLATFORM_Y);

  // Diagonal timber fillet joining the second platform smoothly into the launch slip.
  builder.quad(
    at(p2U0, PLATFORM_Y, p2F1), at(p2U1, PLATFORM_Y, p2F1),
    at(p2U1 * 0.72, PLATFORM_Y, p2F1 + 1.4), at(p2U0 * 0.9, PLATFORM_Y - 0.05, p2F1 + 1.4),
    0x8f8c84, up,
  );

  // Broad shallow launch slip interrupting the two platforms: a concrete ramp with a wet, weedy foot.
  const slipUTop = deckSide * 2.2;
  const slipUBot = deckSide * 12.6;
  const slipTopY = 0.52;
  const slipBotY = -0.24;
  concrete(paint, (across, along) => at(slipUTop + (slipUBot - slipUTop) * along, slipTopY + (slipBotY - slipTopY) * along, slipF0 + (slipF1 - slipF0) * across), 18, 83, fine);

  // Long low rigging platform running along the shoreline to the left of the slip.
  const p1U0 = deckSide * 10.2;
  const p1U1 = deckSide * 4.2;
  addPlankedPlatform(p1F0, p1F1, p1U0, p1U1, PLATFORM_Y + 0.02);
  // Step-up join from the shoreline edge behind the long platform to the bank.
  box(p1U1 - deckSide * 1.1, PLATFORM_Y + 0.21, (p1F0 + p1F1) / 2, 2.2, 0.42, p1F1 - p1F0, 0x6e5c46);
  boards(paint, (across, along) => at(p1U1 - deckSide * 2.2 * (1 - across), PLATFORM_Y + 0.48, p1F0 + (p1F1 - p1F0) * along), Math.round((p1F1 - p1F0) / (fine ? 0.3 : 0.6)), 97);

  // Angled sloping launch section meeting the boatshed staging apron.
  const angleU0 = deckSide * 8.2;
  const angleU1 = deckSide * 2.6;
  const edge = (outer: boolean, t: number) =>
    at(outer ? angleU0 : angleU1, PLATFORM_Y + .02, angleF0)
      .lerp(at(outer ? -4.5 : .8, SHED_FLOOR, bend), t);
  concrete(paint, (across, along) => edge(true, along).lerp(edge(false, along), across), 14, 89, fine);

  // ============================================================================
  // 4. SEPARATE BOATSHED & CHARCOAL-GREY STAGING AREA (far left along shoreline)
  //    Single-storey grey horizontal-clad building on dark piles, pale metal
  //    pitched roof with two projecting river gables, open end door, personnel
  //    door, narrow yellow perimeter walkway, white 3-rail water fence, tall
  //    white inland mesh fence, plus trolleys, spars and hull racks.
  // ============================================================================
  const shedF0 = bend + 1.8;
  const shedLen = 13.8;
  const shedF1 = shedF0 + shedLen;
  const shedFMid = (shedF0 + shedF1) / 2;
  const shedDepth = 5.8;
  const shedUMid = -deckSide * 2.8;
  const shedRiverU = shedUMid + deckSide * (shedDepth / 2);
  const shedInlandU = shedUMid - deckSide * (shedDepth / 2);

  // Broad charcoal-grey grating staging apron beside and in front of the boatshed.
  const apronF0 = bend;
  const apronF1 = shedF1 + 10;
  const apronFMid = (apronF0 + apronF1) / 2;
  const apronU0 = shedRiverU + deckSide * 4.4;
  const apronU1 = shedInlandU - deckSide * 1.2;
  const apronUMid = (apronU0 + apronU1) / 2;
  box(apronUMid, SHED_FLOOR - 0.12, apronFMid, Math.abs(apronU1 - apronU0), 0.24, apronF1 - apronF0, DARK_TIMBER, GRATING);
  // Dark piles raising the shed and apron over the sloping bank/shoreline.
  for (let f = apronF0 + 0.8; f <= apronF1 - 0.5; f += 3.4) {
    for (const u of [apronU0 - deckSide * 0.4, shedRiverU, shedInlandU]) {
      pile(u, f, SHED_FLOOR - 0.2, 0.28, DARK_TIMBER);
    }
  }
  // Narrow vivid yellow safety walkway wrapping the boatshed perimeter.
  const sw = 0.62;
  box(shedRiverU + deckSide * (sw / 2 + 0.05), SHED_FLOOR + 0.01, shedFMid, sw, 0.04, shedLen + sw * 2, SAFETY_EDGE, SAFETY_YELLOW);
  box(shedUMid, SHED_FLOOR + 0.01, shedF0 - sw / 2 - 0.05, shedDepth + sw * 2, 0.04, sw, SAFETY_EDGE, SAFETY_YELLOW);
  box(shedUMid, SHED_FLOOR + 0.01, shedF1 + sw / 2 + 0.05, shedDepth + sw * 2, 0.04, sw, SAFETY_EDGE, SAFETY_YELLOW);

  // White three-rail perimeter fence on the water side (leaving gap at the angled launch ramp).
  const fenceU = apronU0 - deckSide * 0.08;
  const fenceStart = shedF0 + 1.4;
  const fenceLength = apronF1 - .08 - fenceStart;
  for (const h of [0.36, 0.7, 1.04]) {
    box(fenceU, SHED_FLOOR + h, fenceStart + fenceLength / 2, 0.06, 0.055, fenceLength, WHITE);
    box(apronUMid, SHED_FLOOR + h, apronF1 - 0.08, Math.abs(apronU1 - apronU0), 0.055, 0.06, WHITE);
  }
  for (let i = 0; i <= 9; i++) {
    const f = fenceStart + fenceLength * i / 9;
    box(fenceU, SHED_FLOOR + 0.54, f, 0.08, 1.08, 0.08, WHITE);
  }
  // Tall white mesh fencing along the inland edge behind the staging area.
  const meshU = apronU1 + deckSide * 0.1;
  for (const h of [0.55, 1.15, 1.75, 2.15]) {
    box(meshU, SHED_FLOOR + h, apronFMid, 0.05, 0.045, apronF1 - apronF0, WHITE);
  }
  for (let i = 0; i <= 6; i++) {
    const f = apronF0 + ((apronF1 - apronF0) * i) / 6;
    box(meshU, SHED_FLOOR + 1.08, f, 0.07, 2.16, 0.07, WHITE);
  }

  // Boatshed body: grey horizontal cladding, dark windows, open end door & smaller personnel door.
  const shedH = 3.1;
  box(shedUMid, SHED_FLOOR + shedH / 2, shedFMid, shedDepth, shedH, shedLen, SHED_GREY);
  const shedRiver: Face = (f, y, o) => at(shedRiverU + deckSide * o, y, f);
  weatherboards(paint, shedRiver, shedF0, shedF1, SHED_FLOOR, SHED_FLOOR + shedH, SHED_GREY);
  weatherboards(paint, (u, y, o) => at(u, y, shedF0 - o), shedUMid - shedDepth / 2, shedUMid + shedDepth / 2, SHED_FLOOR, SHED_FLOOR + shedH, SHED_GREY);
  // Large open end door facing the angled launch apron (f = shedF0).
  box(shedUMid, SHED_FLOOR + 1.35, shedF0 - 0.04, 3.6, 2.55, 0.1, WHITE);
  box(shedUMid, SHED_FLOOR + 1.3, shedF0 - 0.08, 3.3, 2.4, 0.08, 0x202528);
  // Smaller personnel door and dark rectangular windows along the river elevation.
  box(shedRiverU + deckSide * 0.04, SHED_FLOOR + 1.08, shedF0 + 2.1, 0.09, 2.08, 1.05, WHITE);
  box(shedRiverU + deckSide * 0.07, SHED_FLOOR + 1.08, shedF0 + 2.1, 0.07, 1.94, 0.9, 0x4b5154);
  for (const fOff of [4.8, 7.6, 10.6]) {
    glazing(paint, shedRiver, shedF0 + fOff - 0.86, shedF0 + fOff + 0.86, SHED_FLOOR + 1.37, SHED_FLOOR + 2.27, 2, { frame: WHITE, seed: Math.round(fOff * 10), fine });
  }
  sign(paint, shedRiver, "BOATSHED", shedF0 + 7.6, SHED_FLOOR + 2.48, 0.46, 0.08);

  // Pale metal pitched roof on boatshed + two smaller projecting gables along the river elevation.
  const shedEave = SHED_FLOOR + shedH;
  const shedRidge = shedEave + 1.55;
  const rOut = shedDepth / 2 + 0.45;
  const rf0 = shedF0 - 0.4;
  const rf1 = shedF1 + 0.4;
  builder.quad(
    at(shedUMid + deckSide * rOut, shedEave, rf0), at(shedUMid + deckSide * rOut, shedEave, rf1),
    at(shedUMid, shedRidge, rf1), at(shedUMid, shedRidge, rf0),
    ROOF, up,
  );
  builder.quad(
    at(shedUMid - deckSide * rOut, shedEave, rf1), at(shedUMid - deckSide * rOut, shedEave, rf0),
    at(shedUMid, shedRidge, rf0), at(shedUMid, shedRidge, rf1),
    ROOF, up,
  );
  for (const fEnd of [shedF0, shedF1]) {
    builder.tri(
      at(shedUMid - deckSide * (shedDepth / 2), shedEave, fEnd),
      at(shedUMid, shedRidge - 0.06, fEnd),
      at(shedUMid + deckSide * (shedDepth / 2), shedEave, fEnd),
      SHED_GREY,
    );
  }
  // Two smaller projecting gables along the river elevation.
  for (const gF of [shedF0 + 4.6, shedF0 + 9.8]) {
    const gHalf = 1.65;
    const gOut = shedRiverU + deckSide * 0.95;
    const gIn = shedUMid + deckSide * 0.6;
    const gTop = shedEave + 1.02;
    builder.quad(at(gOut, shedEave, gF - gHalf), at(gIn, shedEave, gF - gHalf), at(gIn, gTop, gF), at(gOut, gTop, gF), ROOF, up);
    builder.quad(at(gIn, shedEave, gF + gHalf), at(gOut, shedEave, gF + gHalf), at(gOut, gTop, gF), at(gIn, gTop, gF), ROOF, up);
    builder.tri(at(gOut, shedEave, gF - gHalf), at(gOut, gTop - 0.04, gF), at(gOut, shedEave, gF + gHalf), WHITE, riverNormal);
  }

  // Staging-area racks, spars and hull cradles along the shed apron.
  for (const f of [shedF0 + 1.5, shedF0 + 6.4, shedF0 + 11.4]) {
    box(shedRiverU + deckSide * 0.9, SHED_FLOOR + 0.72, f, 0.85, 1.44, 0.08, STEEL);
  }
  for (const yOff of [0.55, 1.15]) {
    box(shedRiverU + deckSide * 0.9, SHED_FLOOR + yOff, shedFMid, 0.07, 0.07, 10.2, STEEL);
    // Stored spars / masts on the rack.
    builder.cylinder(at(shedRiverU + deckSide * 1.02, SHED_FLOOR + yOff + 0.06, shedF0 + 1.2), 0.032, 0.1, STEEL, 5);
    box(shedRiverU + deckSide * 1.05, SHED_FLOOR + yOff + 0.08, shedFMid, 0.06, 0.06, 9.6, WHITE);
  }

  // ============================================================================
  // 5. SANDSTONE BANK LEDGES & NARROW STAIRS BEHIND THE LAUNCH STRIP
  // ============================================================================
  for (let j = 0; j < 3; j++) {
    for (let i = 0; i < 7; i++) {
      const seed = i * 7 + j;
      const u = -deckSide * (-0.6 + 1.62 * i + j * 0.45 + 0.4 * hash(seed, 1));
      const f = frontFace + 6.2 - 1.05 * j + 0.5 * (hash(seed, 2) - 0.5);
      const height = 0.38 + 0.34 * hash(seed, 3);
      builder.box(at(u, -0.1 + 0.5 * j + 0.3 * i * (j ? 1 : 0.3) + height / 2, f),
        new Vector3(1.2 + 0.8 * hash(seed, 4), height, 0.9 + 0.6 * hash(seed, 5)), bearing(f) + 0.5 * (hash(seed, 6) - 0.5),
        [0x74593e, 0x94744e, 0xa88a63][(seed * 5) % 3], [0x8d7552, 0xa58c66, 0x6f6a45][(seed * 3) % 3]);
    }
  }
  // Narrow sandstone/timber stairs climbing the bank behind the launch slip.
  const stairF = (slipF0 + slipF1) / 2;
  for (let s = 0; s < 10; s++) {
    box(slipUTop - deckSide * (0.8 + s * 0.55), 0.55 + s * 0.28, stairF, 0.52, 0.24, 1.35, SANDSTONE, BOARD_SILVER);
  }

  // ============================================================================
  // 6. STAGED DINGHIES & SKIFFS (8 boats, ../craft/club-fleet.ts)
  // ============================================================================
  type SailKind = "white" | "red" | "blue" | "green" | "striped" | "skiff";
  // Cloth and head panel: mostly white dacron, as a club's boats are, each with her own colour aloft.
  const cloths: Record<SailKind, [number, number]> = {
    white: [0xecece4, 0xecece4], red: [0xecece4, 0xc8372d], blue: [0xecece4, 0x265c99], green: [0xecece4, 0x2d7a4f],
    skiff: [0x8d979f, 0x333c46], striped: [0xf0c63a, 0x245aa6],
  };
  let racked = 0;
  /** Puts a boat down with her bow along +u, turned by `deltaYaw`. */
  const moor = (model: BufferGeometry, u: number, y: number, f: number, deltaYaw: number) => {
    const place = new Matrix4().makeRotationY(bearing(f) + deltaYaw - Math.PI / 2);
    builder.graft(model, place.setPosition(at(u, y, f)));
  };
  const addDinghy = (u: number, f: number, y: number, deltaYaw: number, kind: SailKind) => {
    const skiff = kind === "skiff";
    moor(dinghy([], skiff, fine), u, y, f, deltaYaw);
    const place = new Matrix4().makeRotationY(bearing(f) + deltaYaw - Math.PI / 2).setPosition(at(u, y, f));
    const number = String(1000 + Math.floor(8000 * hash(++racked, 29)));
    sail(paint, place, rigPlan(skiff), ...cloths[kind], number, u + f, fine);
  };

  // 3 dinghies/skiffs on the clubhouse rigging deck
  addDinghy(deckFrom + deckSide * 2.2, deckF - 1.6, FLOOR, 0.18, "skiff");
  addDinghy(deckFrom + deckSide * 5.6, deckF - 1.2, FLOOR, -0.12, "white");
  addDinghy(deckFrom + deckSide * 7.2, deckF + 2.2, FLOOR, 0.35, "striped");
  // 3 dinghies on the long shoreline rigging platform
  addDinghy(p1U1 + deckSide * 2.2, p1F0 + 2.4, PLATFORM_Y + 0.02, -1.42, "blue");
  addDinghy(p1U1 + deckSide * 2.6, p1F0 + 5.8, PLATFORM_Y + 0.02, -1.62, "red");
  addDinghy(p1U1 + deckSide * 2.1, p1F0 + 9.0, PLATFORM_Y + 0.02, -1.35, "green");
  // 2 dinghies/skiffs on the boatshed charcoal grating staging apron
  addDinghy(shedRiverU + deckSide * 2.4, shedF0 + 3.2, SHED_FLOOR, 1.48, "skiff");
  addDinghy(shedRiverU + deckSide * 2.5, shedF0 + 8.6, SHED_FLOOR, 1.66, "white");

  // ============================================================================
  // 7. SAFETY RIBS (3) & WHITE CABIN LAUNCH (1) MOORED OFF THE PLATFORMS
  // ============================================================================
  const addRib = (u: number, f: number, deltaYaw: number, tubeColour: number, withConsole: boolean) =>
    moor(supportRib(tubeColour, withConsole, fine), u, 0, f, deltaYaw);

  // Larger console RIB moored off the second shoreline platform.
  addRib(p2U0 + deckSide * 1.8, p2F0 + 3.6, 1.54, 0x6d7880, true);
  // Compact RIB moored off the long rigging platform.
  addRib(p1U0 + deckSide * 1.7, p1F0 + 4.4, 1.52, 0x8b949b, false);
  // Another moored off the outer edge near the boatshed staging apron.
  addRib(apronU0 + deckSide * 2.1, shedF0 + 6.0, 1.6, 0x7c868e, false);

  // Occasional white cabin launch moored off the outer end of the clubhouse deck.
  const launchU = deckEnd + deckSide * 2.6;
  const launchF = deckF - 1.2;
  moor(cabinLaunch(fine), launchU, 0, launchF, 0.05 + Math.PI / 2);

  // Deck gear: bollards at the water's edges, lines from them to the boats, coiled rope and the wash-down hose.
  const line = (a: Vector3, c: Vector3) => paint.line(0xd8d0ba, 0.016, [a, a.clone().lerp(c, 0.5).setY(Math.min(a.y, c.y) - 0.04), c], 8);
  for (const [edge, centre, reach] of [[p2U0, p2F0 + 3.6, 1.7], [p1U0, p1F0 + 4.4, 1.45], [apronU0, shedF0 + 6, 1.45]] as const) {
    const y = edge === apronU0 ? SHED_FLOOR : PLATFORM_Y + 0.01;
    for (const end of [-1, 1]) {
      const foot = at(edge - deckSide * 0.22, y, centre + end * reach);
      bollard(builder, foot);
      line(foot.clone().setY(y + 0.24), at(edge + deckSide * 0.85, 0.42, centre + end * (reach - 0.1)));
    }
  }
  for (const end of [-1, 1]) {
    const foot = at(deckEnd - deckSide * 0.3, FLOOR, launchF + end * 1.9);
    bollard(builder, foot);
    line(foot.clone().setY(FLOOR + 0.24), at(launchU - deckSide * 0.9, 0.62, launchF + end * 2.3));
  }
  if (fine) {
    const rope = 0xcdbd93;
    paint.coil(rope, at(p2U0 - deckSide * 0.75, PLATFORM_Y, p2F0 + 1.2), 0.24);
    paint.coil(rope, at(p1U0 - deckSide * 0.7, PLATFORM_Y + 0.02, p1F1 - 1.1), 0.26);
    paint.coil(0x2f5f96, at(deckFrom + deckSide * 8.2, FLOOR, deckF - 2.6), 0.22);
    // A hose off its reel by the roller door, snaking down the deck.
    const reel = (u: number, y: number, f: number) => at(deckFrom + deckSide * u, FLOOR + y, deckF + f);
    box(deckFrom + deckSide * 0.35, FLOOR + 0.3, deckF + 1.4, 0.3, 0.6, 0.42, DARK_RAIL);
    paint.coil(0x2e8b57, reel(0.35, 0.6, 1.4), 0.2);
    paint.line(0x2e8b57, 0.022, [reel(0.4, 0.55, 1.6), reel(0.8, 0.05, 2), reel(1.9, 0.035, 1.5), reel(2.8, 0.035, 2.3), reel(3.9, 0.035, 1.9), reel(4.5, 0.035, 2.4)], 30);
    bollard(builder, reel(4.6, 0, 2.4));
    // Tyres hung as fenders along the rigging deck.
    for (let u = 1.4; u < deckLength; u += 2.4) {
      paint.shape(new TorusGeometry(0.2, 0.075, 5, 12), 0x15181a, new Matrix4().makeRotationY(bearing(deckF)).setPosition(at(deckFrom + deckSide * u, FLOOR - 0.42, deckF + deckDepth / 2 + 0.1)));
    }
  }

  // ============================================================================
  // North Shore Rowing Club across the intervening beach. Approximate
  // footprint from the river view, with twin tiled bays and a T landing.
  const rowing = apronF1 + 32;
  const rowingFront: Face = (f, y, o) => at(-3 - o, y, f);
  for (const f of [rowing - 5, rowing + 5]) {
    box(4, 3, f, 14, 4, 9.9, SHED_GREY);
    if (!fine) box(-3.04, 2.66, f, .12, 3.1, 7.8, ROLLER_BROWN);
    for (const sign of [-1,1]) {
      const eave = f + sign * 5.2;
      if (fine) tiles(paint, (s, t, o) => at(-3.55 + 14.95 * s, 5 + 2.1 * t + o, eave - sign * 5.2 * t), 15, 26, TILE, Math.round(f * 3 + sign));
      else builder.quad(at(-3.55,5,eave),at(11.4,5,eave),at(11.4,7.1,f),at(-3.55,7.1,f),TILE,up);
      // Barge boards down the gable, and a gutter along the eave.
      if (fine) {
        builder.quad(at(-3.6, 4.78, eave), at(-3.6, 5.03, eave), at(-3.6, 7.16, f), at(-3.6, 6.9, f), WHITE, riverNormal.clone().negate());
        box(3.9, 4.93, eave + sign * .05, 14.9, .13, .15, 0xd6d3c8);
      }
    }
    if (!fine) {
      builder.tri(at(-3,5,f-5),at(-3,5,f+5),at(-3,7.1,f),SHED_GREY);
      continue;
    }
    // Boards either side of the door, over it and up into the gable; the door itself is a slatted roller.
    for (const side of [-1, 1]) weatherboards(paint, rowingFront, f + (side < 0 ? -4.95 : 3.95), f + (side < 0 ? -3.95 : 4.95), 1.16, 4.2, SHED_GREY, 5.4);
    weatherboards(paint, rowingFront, f - 4.95, f + 4.95, 4.2, 5, SHED_GREY, 5.4);
    for (let j = 0; j < 10; j++) {
      const y = 5 + j * .205, half = 4.95 * (1 - (j + .5) / 10.2);
      weatherboards(paint, rowingFront, f - half, f + half, y, y + .205, SHED_GREY, 8);
    }
    for (let j = 0; j < 14; j++) {
      const y = 1.16 + j * .213;
      panel(paint, rowingFront, f - 3.9, f + 3.9, y, y + .19, .03, tone(ROLLER_BROWN, 1.12 - .02 * j), tone(ROLLER_BROWN, .8 - .02 * j));
      panel(paint, rowingFront, f - 3.9, f + 3.9, y + .19, y + .213, .03, tone(ROLLER_BROWN, .4));
    }
    for (const side of [-1, 1]) ledge(paint, rowingFront, f + side * 3.97 - .07, f + side * 3.97 + .07, 1.16, 4.2, .1, WHITE);
    ledge(paint, rowingFront, f - 4.04, f + 4.04, 4.14, 4.3, .12, WHITE);
    glazing(paint, rowingFront, f - .7, f + .7, 5.35, 5.95, 2, { frame: WHITE, seed: Math.round(f), fine: false });
  }
  if (fine) {
    // The end walls, with a row of high windows over the boat racks.
    for (const side of [-1, 1]) {
      const wall: Face = (u, y, o) => at(u, y, rowing + side * (9.95 + o));
      weatherboards(paint, wall, -3, 11, 1.16, 5, SHED_GREY, 5.1);
      for (const u of [-.6, 3.4, 7.4]) glazing(paint, wall, u, u + 1.9, 3, 4, 2, { frame: WHITE, seed: Math.round(u * 7) + side });
    }
  }
  box(-3,1,rowing,16,.32,22,DARK_TIMBER,DECK);
  box(-7,3,rowing-6,7,3.8,8,PALE_WEATHERBOARD);
  box(-7,5,rowing-6,8,.28,9,ROOF);
  if (fine) {
    // The members' room out over the water: boards under a run of windows, and a ribbed metal roof.
    const room: Face = (f, y, o) => at(-10.5 - o, y, f);
    weatherboards(paint, room, rowing - 10, rowing - 2, 1.16, 2.4, PALE_WEATHERBOARD, 5);
    weatherboards(paint, room, rowing - 10, rowing - 2, 4.42, 4.86, PALE_WEATHERBOARD, 5);
    glazing(paint, room, rowing - 9.8, rowing - 2.2, 2.5, 4.36, 7, { frame: WHITE, seed: 31 });
    for (const side of [-1, 1]) {
      const wall: Face = (u, y, o) => at(u, y, rowing - 6 + side * (4 + o));
      weatherboards(paint, wall, -10.5, -3.5, 1.16, 4.86, PALE_WEATHERBOARD, 5);
      glazing(paint, wall, -9.4, -5.2, 2.5, 4.1, 3, { frame: WHITE, seed: 40 + side });
    }
    for (let f = rowing - 10.2; f <= rowing - 1.7; f += .53) box(-7, 5.17, f, 8, .06, .05, 0xd3d8da);
    box(-11.02, 4.98, rowing - 6, .08, .34, 9.06, 0xe4e6e2);
  } else {
    box(-10.55,3.45,rowing-6,.14,1.85,7.7,GLASS_TINT);
    for (let i=-3;i<=3;i++) box(-10.65,3.45,rowing-6+i,.12,2,.08,WHITE);
  }
  for (let f=rowing-10;f<=rowing+10;f+=2.5) pile(-10.6,f,1,.28,DARK_TIMBER);
  for (let i=0;i<24;i++) box(-11.2-i*.4,1-i*.035,rowing+4,.41,.19,10,i%2?DECK:BOARD_SILVER);
  box(-22,.08,rowing+4,3,.32,21,DARK_TIMBER,BOARD_SILVER);

  // 8. LONGUEVILLE WHARF (preserved on its mapped footprint, right of clubhouse)
  // ============================================================================
  const ring: Vector2[] = [];
  for (let k = 0; k < wharf.outline.length; k += 2) ring.push(new Vector2(wharf.outline[k], wharf.outline[k + 1]));
  const wharfTop = 1.55;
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
  builder.quad(a0, b0, b1, a1, TILE, up);
  builder.quad(a2, b2, b1, a1, TILE, up);
  builder.tri(shedAt(-3.45, eave, -1.65), shedAt(-3.45, ridge - 0.15, 0), shedAt(-3.45, eave, 1.65), CREAM);
  builder.tri(shedAt(3.45, eave, -1.65), shedAt(3.45, ridge - 0.15, 0), shedAt(3.45, eave, 1.65), CREAM);
  paint.graftInto(builder);
}

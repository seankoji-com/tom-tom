// The Lane Cove 12ft Sailing Skiff Club, boatshed, shoreline launch platforms and Longueville
// Wharf next door, modelled from club photos on the mapped footprints: looking inland from the
// river, boatshed -> angled launch area -> long rigging platform -> shallow slip -> second
// platform -> two-storey brick clubhouse with pale grey over-water extension -> Longueville Wharf.
import { ShapeUtils, Vector2, Vector3 } from "three";
import type { MeshBuilder } from "./build";
import type { EnvironmentData } from "./data";

const BRICK_DARK = 0x5c3629;
const BRICK_TRIM = 0x4b2c22;
const BROWN_FRAME = 0x3b2820;
const ROLLER_BROWN = 0x583a2d;
const PALE_WEATHERBOARD = 0xb9bec0;
const SHED_GREY = 0x8e9599;
const SHED_RIB = 0x70777b;
const FASCIA_METAL = 0x67635c;
const FASCIA_RIB = 0x4f4c47;
const GLASS = 0x232c31;
const GLASS_TINT = 0x31444e;
const WHITE = 0xeef0ec;
const STEEL = 0xb9bfc2;
const DARK_RAIL = 0x2c3034;
const DARK_TIMBER = 0x3d362e;
const DECK = 0x8d877b;
const GRATING = 0x4d5357;
const GRATING_WET = 0x3d4347;
const BOARD_SILVER = 0x9fa39e;
const SLAT_DARK = 0x635b52;
const SAFETY_YELLOW = 0xffca18;
const SAFETY_EDGE = 0xd59d12;
const CONCRETE = 0x8f8c84;
const ROOF = 0xb8bec0;
const SANDSTONE = 0xc2a87c;
const CREAM = 0xe4dcc4;
const TILE = 0x9c4a2e;
const BLACK_RUB = 0x1e2022;

/** Height of the clubhouse floor and decks above the water. */
const FLOOR = 1.6;
/** Height of the separate boatshed and its charcoal grating staging apron. */
const SHED_FLOOR = 1.35;
/** Height of the low shoreline planked launching platforms above the water. */
const PLATFORM_Y = 0.38;

export function addClub(builder: MeshBuilder, data: EnvironmentData, study = false) {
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
  const rotBox = (u: number, y: number, f: number, su: number, sy: number, sf: number, deltaYaw: number, tone: number, top?: number) =>
    builder.box(at(u, y, f), new Vector3(su, sy, sf), bearing(f) + deltaYaw, tone, top);
  const groundAt = (u: number, f: number) => {
    const p = at(u, 0, f);
    return data.ground(p.x, -p.z);
  };
  const overWater = (u: number, f: number) => groundAt(u, f) < 0.45;
  const pile = (u: number, f: number, top: number, size = 0.34, tone = CONCRETE) => {
    if (overWater(u, f)) box(u, (top - 1.2) / 2, f, size, top + 1.2, size, tone);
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
  if (study) {
    // Subtle horizontal weatherboard ribs on the pale grey over-water extension.
    for (let i = 0; i < 11; i++) {
      const y = FLOOR + 0.22 + i * 0.25;
      box(extCentre, y, frontFace + 0.02, extLen, 0.03, 0.03, SHED_RIB);
      box(deckSide * (w / 2 + 0.02), y, 0, 0.03, 0.03, d, SHED_RIB);
    }
  }

  // Brown roller doors opening directly onto the rigging area (river end and front bay).
  const rigWall = deckSide * (w / 2 + 0.04);
  for (const f of [-d * 0.24, d * 0.22]) {
    box(rigWall, FLOOR + 1.22, f, 0.1, 2.38, 3.6, BROWN_FRAME);
    box(rigWall + deckSide * 0.03, FLOOR + 1.2, f, 0.08, 2.22, 3.36, ROLLER_BROWN);
    for (let s = 0; s < 6; s++) {
      box(rigWall + deckSide * 0.06, FLOOR + 0.3 + s * 0.34, f, 0.04, 0.035, 3.34, BRICK_TRIM);
    }
  }
  // Front-facing brown roller door & brown-framed window band on lower storey.
  box(brickCentre + deckSide * 0.6, FLOOR + 1.22, frontFace + 0.04, 3.2, 2.35, 0.1, BROWN_FRAME);
  box(brickCentre + deckSide * 0.6, FLOOR + 1.2, frontFace + 0.07, 2.95, 2.2, 0.08, ROLLER_BROWN);
  // Wide river-facing window band on the pale grey weatherboard extension.
  box(extCentre, FLOOR + 1.85, frontFace + 0.04, extLen - 0.9, 1.55, 0.1, BROWN_FRAME);
  const extPanes = 4;
  for (let k = 0; k < extPanes; k++) {
    const pw = (extLen - 1.3) / extPanes;
    box(extCentre - (extLen - 1.3) / 2 + pw * (k + 0.5), FLOOR + 1.85, frontFace + 0.08, pw - 0.12, 1.32, 0.08, k === 1 ? GLASS_TINT : GLASS);
  }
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

  // Upper storey balcony slab with dark railings.
  const upper = FLOOR + 3;
  box(0, upper + 0.02, frontFace + balcony / 2 - 0.2, w + 0.4, 0.26, balcony + 0.4, DARK_TIMBER, DECK);
  const railFront = frontFace + balcony - 0.1;
  for (const height of [0.42, 0.76, 1.1]) box(0, upper + 0.15 + height, railFront, w + 0.3, height > 1 ? 0.07 : 0.035, 0.05, DARK_RAIL);
  for (let u = -w / 2 - 0.1; u <= w / 2 + 0.11; u += (w + 0.2) / 10) box(u, upper + 0.7, railFront, 0.055, 1.1, 0.055, DARK_RAIL);
  for (const side of [-1, 1]) {
    for (const height of [0.42, 0.76, 1.1]) {
      box(side * (w / 2 + 0.12), upper + 0.15 + height, frontFace + balcony / 2 - 0.1, 0.05, height > 1 ? 0.07 : 0.035, balcony, DARK_RAIL);
    }
  }

  // Upper storey: predominantly dark brown brick with wide horizontal brown-framed window band & ribbed metal fascia.
  const upperDepth = d - 1.0;
  const upperCentre = -0.5;
  box(0, upper + 1.5, upperCentre, w, 3, upperDepth, BRICK_DARK);
  // Wide horizontal window band facing the balcony (+f).
  const bandW = w - 2.6;
  box(deckSide * 0.6, upper + 1.52, upperCentre + upperDepth / 2 + 0.04, bandW, 2.15, 0.1, BROWN_FRAME);
  const topPanes = 8;
  for (let i = 0; i < topPanes; i++) {
    const bay = (bandW - 0.4) / topPanes;
    const u = deckSide * 0.6 + (i - (topPanes - 1) / 2) * bay;
    const f = upperCentre + upperDepth / 2 + 0.09;
    box(u, upper + 1.52, f, bay - 0.08, 1.9, 0.06, i % 3 ? GLASS_TINT : GLASS);
    box(u - bay / 2, upper + 1.52, f + 0.04, 0.07, 2.08, 0.07, BROWN_FRAME);
  }
  box(deckSide * 0.6, upper + 2.05, upperCentre + upperDepth / 2 + 0.12, bandW, 0.06, 0.06, BROWN_FRAME);

  // River-end (-u) and inland-end (+u) upper window bands in brown frames.
  for (const side of [-1, 1]) {
    const endWall = side * (w / 2 + 0.04);
    box(endWall, upper + 1.52, upperCentre, 0.1, 1.95, upperDepth * 0.78, BROWN_FRAME);
    for (let i = 0; i < 4; i++) {
      const f = upperCentre + (i - 1.5) * upperDepth * 0.18;
      box(endWall + side * 0.04, upper + 1.52, f, 0.07, 1.72, upperDepth * 0.16, i % 2 ? GLASS_TINT : GLASS);
    }
  }

  // Deep ribbed metal fascia and roof cap.
  box(0, upper + 3.42, upperCentre, w + 0.72, 0.86, upperDepth + 0.72, FASCIA_METAL, ROOF);
  for (let i = 0; i < 5; i++) {
    const y = upper + 3.06 + i * 0.16;
    box(0, y, upperCentre + upperDepth / 2 + 0.37, w + 0.72, 0.026, 0.025, FASCIA_RIB);
    box(deckSide * (w / 2 + 0.37), y, upperCentre, 0.025, 0.026, upperDepth + 0.72, FASCIA_RIB);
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
  box(deckCentre, FLOOR - 0.12, deckF, deckLength, 0.24, deckDepth, DARK_TIMBER, GRATING);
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
  builder.quad(
    at(joinU0, FLOOR, joinF0), at(joinU1, FLOOR, joinF0),
    at(joinU1, PLATFORM_Y, joinF1), at(joinU0, PLATFORM_Y, joinF1),
    SLAT_DARK, up,
  );
  for (let i = 1; i < 8; i++) {
    const t = i / 8;
    box(joinMidU, FLOOR + (PLATFORM_Y - FLOOR) * t + 0.02, joinF0 + (joinF1 - joinF0) * t, joinSpanU, 0.05, 0.08, BOARD_SILVER);
  }

  // ============================================================================
  // 3. SHORELINE PLATFORMS, SHALLOW LAUNCH SLIP & ANGLED SHED LAUNCH AREA
  //    Looking inland from river (left -> right):
  //    boatshed -> angled launch area -> long rigging platform -> shallow slip -> second platform -> clubhouse
  // ============================================================================
  const addPlankedPlatform = (fFrom: number, fTo: number, uFrom: number, uTo: number, y: number, slatCount: number) => {
    const fMid = (fFrom + fTo) / 2;
    const uMid = (uFrom + uTo) / 2;
    const sf = Math.abs(fTo - fFrom);
    const su = Math.abs(uTo - uFrom);
    // Low timber substructure + weathered silver-grey deck surface.
    box(uMid, y - 0.15, fMid, su, 0.28, sf, DARK_TIMBER, BOARD_SILVER);
    // Darker widely spaced timber slats running across the platform.
    for (let i = 0; i < slatCount; i++) {
      const f = fFrom + ((i + 0.5) / slatCount) * (fTo - fFrom);
      box(uMid, y + 0.006, f, su - 0.14, 0.024, 0.22, SLAT_DARK);
    }
    // Corner and mid-span timber fender piles (keep water edge open for launching).
    for (const f of [fFrom + 0.5, fMid, fTo - 0.5]) {
      pile(uFrom + 0.35, f, y - 0.05, 0.26, DARK_TIMBER);
      pile(uTo - 0.35, f, y - 0.05, 0.26, DARK_TIMBER);
    }
  };

  // Second low shoreline platform (between clubhouse ramp and shallow launch slip).
  const p2U0 = deckSide * 14.4;
  const p2U1 = deckSide * 8.4;
  addPlankedPlatform(p2F0, p2F1, p2U0, p2U1, PLATFORM_Y, 10);

  // Diagonal timber fillet joining the second platform smoothly into the launch slip.
  builder.quad(
    at(p2U0, PLATFORM_Y, p2F1), at(p2U1, PLATFORM_Y, p2F1),
    at(p2U1 * 0.72, PLATFORM_Y, p2F1 + 1.4), at(p2U0 * 0.9, PLATFORM_Y - 0.05, p2F1 + 1.4),
    BOARD_SILVER, up,
  );

  // Broad shallow launch slip interrupting the two platforms (sloping into water, wet grating + slats).
  const slipUTop = deckSide * 2.2;
  const slipUBot = deckSide * 12.6;
  const slipTopY = 0.52;
  const slipBotY = -0.24;
  builder.quad(
    at(slipUTop, slipTopY, slipF0), at(slipUTop, slipTopY, slipF1),
    at(slipUBot, slipBotY, slipF1), at(slipUBot, slipBotY, slipF0),
    GRATING_WET, up,
  );
  for (let i = 1; i < 12; i++) {
    const t = i / 12;
    const u = slipUTop + (slipUBot - slipUTop) * t;
    const y = slipTopY + (slipBotY - slipTopY) * t + 0.025;
    box(u, y, (slipF0 + slipF1) / 2, 0.14, 0.04, slipF1 - slipF0 - 0.2, i % 2 ? SLAT_DARK : BOARD_SILVER);
  }

  // Long low rigging platform running along the shoreline to the left of the slip.
  const p1U0 = deckSide * 10.2;
  const p1U1 = deckSide * 4.2;
  addPlankedPlatform(p1F0, p1F1, p1U0, p1U1, PLATFORM_Y + 0.02, 14);
  // Step-up join from the shoreline edge behind the long platform to the bank.
  box(p1U1 - deckSide * 1.1, PLATFORM_Y + 0.25, (p1F0 + p1F1) / 2, 2.2, 0.5, p1F1 - p1F0, DARK_TIMBER, GRATING);

  // Angled sloping launch section meeting the boatshed staging apron.
  const angleU0 = deckSide * 8.2;
  const angleU1 = deckSide * 2.6;
  const edge = (outer: boolean, t: number) =>
    at(outer ? angleU0 : angleU1, PLATFORM_Y + .02, angleF0)
      .lerp(at(outer ? -4.5 : .8, SHED_FLOOR, bend), t);
  for (let i = 0; i < 20; i++) {
    builder.quad(edge(true,i/20),edge(false,i/20),edge(false,(i+1)/20),edge(true,(i+1)/20),
      i % 2 ? GRATING : SLAT_DARK, up);
  }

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
  if (study) {
    for (let i = 0; i < 10; i++) {
      const y = SHED_FLOOR + 0.24 + i * 0.28;
      box(shedRiverU + deckSide * 0.02, y, shedFMid, 0.03, 0.03, shedLen, SHED_RIB);
      box(shedUMid, y, shedF0 - 0.02, shedDepth, 0.03, 0.03, SHED_RIB);
    }
  }
  // Large open end door facing the angled launch apron (f = shedF0).
  box(shedUMid, SHED_FLOOR + 1.35, shedF0 - 0.04, 3.6, 2.55, 0.1, WHITE);
  box(shedUMid, SHED_FLOOR + 1.3, shedF0 - 0.08, 3.3, 2.4, 0.08, 0x202528);
  // Smaller personnel door and dark rectangular windows along the river elevation.
  box(shedRiverU + deckSide * 0.04, SHED_FLOOR + 1.08, shedF0 + 2.1, 0.09, 2.08, 1.05, WHITE);
  box(shedRiverU + deckSide * 0.07, SHED_FLOOR + 1.08, shedF0 + 2.1, 0.07, 1.94, 0.9, 0x4b5154);
  for (const fOff of [4.8, 7.6, 10.6]) {
    box(shedRiverU + deckSide * 0.04, SHED_FLOOR + 1.82, shedF0 + fOff, 0.09, 1.08, 1.9, WHITE);
    box(shedRiverU + deckSide * 0.08, SHED_FLOOR + 1.82, shedF0 + fOff, 0.06, 0.9, 1.72, GLASS);
  }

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
  const shelf = (i: number, j: number) => {
    const u = -0.6 + 1.7 * i + j * 0.45;
    const f = frontFace + 6.2 + Math.sin(i * 2.3) * 0.45 - 0.52 * j;
    return at(-deckSide * u, -0.45 + 0.47 * i + 0.78 * j + 0.16 * Math.sin(i + j), f);
  };
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 3; j++) {
      const a = shelf(i, j), b = shelf(i + 1, j);
      const c = shelf(i + 1, j + 1), dPt = shelf(i, j + 1);
      builder.quad(a, b, c, dPt, [0x866649, 0xa5815b, 0xb99b74][j], frontNormal);
      if (j === 2) {
        builder.quad(c, dPt, at(-deckSide * (i * 1.7 + 0.75), dPt.y, frontFace + 2.12),
          at(-deckSide * (i * 1.7 + 2.45), c.y, frontFace + 2.12), SANDSTONE, up);
      }
    }
  }
  // Narrow sandstone/timber stairs climbing the bank behind the launch slip.
  const stairF = (slipF0 + slipF1) / 2;
  for (let s = 0; s < 10; s++) {
    box(slipUTop - deckSide * (0.8 + s * 0.55), 0.55 + s * 0.28, stairF, 0.52, 0.24, 1.35, SANDSTONE, BOARD_SILVER);
  }

  // ============================================================================
  // 6. STAGED DINGHIES & SKIFFS (8 boats: tapered white hulls, recessed
  //    cockpits, wheeled dollies, masts, booms, rudders, mixed training &
  //    dark skiff sails with projecting bowsprits)
  // ============================================================================
  type SailKind = "white" | "red" | "blue" | "green" | "striped" | "skiff";
  const addDinghy = (u: number, f: number, y: number, deltaYaw: number, sail: SailKind) => {
    const skiff = sail === "skiff";
    const len = skiff ? 3.55 : 2.45;
    const beam = skiff ? 1.36 : 1.12;
    const mastH = skiff ? 4.9 : 3.65;
    const cos = Math.cos(deltaYaw);
    const sin = Math.sin(deltaYaw);
    const pt = (lu: number, ly: number, lf: number) => at(u + lu * cos - lf * sin, y + ly, f + lu * sin + lf * cos);

    // Small wheeled dolly under the hull.
    rotBox(u, y + 0.14, f, len * 0.62, 0.06, 0.12, deltaYaw, STEEL);
    rotBox(u, y + 0.14, f, 0.08, 0.06, beam * 0.84, deltaYaw, STEEL);
    for (const side of [-1, 1]) {
      builder.cylinder(pt(0, 0.12, side * (beam * 0.46)), 0.12, 0.09, BLACK_RUB, 6);
    }

    // Tapered open white hull: aft square transom box + tapered bow wedge + recessed dark cockpit.
    const hullY = y + 0.34;
    rotBox(u - len * 0.12 * cos, hullY, f - len * 0.12 * sin, len * 0.58, 0.28, beam, deltaYaw, WHITE);
    // Tapered bow prism (open top).
    const bowTip = pt(len * 0.5, 0.46, 0);
    const bowKeel = pt(len * 0.42, 0.22, 0);
    const bowPTop = pt(len * 0.16, 0.48, -beam * 0.5);
    const bowSTop = pt(len * 0.16, 0.48, beam * 0.5);
    const bowPBot = pt(len * 0.16, 0.2, -beam * 0.42);
    const bowSBot = pt(len * 0.16, 0.2, beam * 0.42);
    builder.quad(bowPBot, bowKeel, bowTip, bowPTop, WHITE);
    builder.quad(bowKeel, bowSBot, bowSTop, bowTip, WHITE);
    builder.tri(bowPTop, bowTip, bowSTop, 0xdce0de, up);
    // Recessed cockpit floor & rudder blade on transom.
    rotBox(u - len * 0.1 * cos, hullY + 0.11, f - len * 0.1 * sin, len * 0.46, 0.08, beam * 0.68, deltaYaw, 0x3b4852);
    rotBox(u - len * 0.45 * cos, hullY + 0.02, f - len * 0.45 * sin, 0.24, 0.38, 0.04, deltaYaw, DARK_TIMBER);

    // Projecting bowsprit for 12ft skiffs.
    if (skiff) {
      rotBox(u + len * 0.68 * cos, y + 0.48, f + len * 0.68 * sin, 1.35, 0.05, 0.05, deltaYaw, BLACK_RUB);
    }

    // Thin mast & boom.
    const mastBase = pt(len * 0.24, 0.38, 0);
    builder.cylinder(mastBase, 0.028, mastH, STEEL, 5);
    rotBox(u - len * 0.06 * cos, y + 1.02, f - len * 0.06 * sin, len * 0.66, 0.045, 0.045, deltaYaw, STEEL);

    // Sail triangle/panel (with 3-band training stripes for "striped").
    const luffBot = pt(len * 0.22, 1.05, 0);
    const luffTop = pt(len * 0.22, 0.38 + mastH, 0);
    const clew = pt(-len * 0.36, 1.05, 0.14);
    const head = pt(len * 0.1, 0.38 + mastH - 0.18, 0.04);
    if (sail === "striped") {
      const band = (t0: number, t1: number, col: number) => {
        const a = luffBot.clone().lerp(luffTop, t0);
        const b = clew.clone().lerp(head, t0);
        const c = clew.clone().lerp(head, t1);
        const dP = luffBot.clone().lerp(luffTop, t1);
        builder.quad(a, b, c, dP, col);
      };
      band(0.0, 0.34, 0x245aa6);
      band(0.34, 0.67, 0xf2c929);
      band(0.67, 1.0, 0xc8372d);
    } else {
      const sailColour: Record<Exclude<SailKind, "striped">, number> = {
        white: 0xf4f4ee,
        red: 0xc8372d,
        blue: 0x265c99,
        green: 0x2d7a4f,
        skiff: 0x262c34,
      };
      builder.quad(luffBot, clew, head, luffTop, sailColour[sail]);
    }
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
  const addRib = (u: number, f: number, deltaYaw: number, tubeColour: number, withConsole: boolean) => {
    const len = withConsole ? 4.8 : 3.9;
    const beam = withConsole ? 2.05 : 1.75;
    const tubeR = withConsole ? 0.34 : 0.28;
    const cos = Math.cos(deltaYaw);
    const sin = Math.sin(deltaYaw);
    const pt = (lu: number, ly: number, lf: number) => at(u + lu * cos - lf * sin, ly, f + lu * sin + lf * cos);

    // Pale rigid bottom & cockpit floor.
    rotBox(u, 0.08, f, len * 0.78, 0.26, beam - tubeR * 1.4, deltaYaw, 0xd8dad6);
    // Rounded inflatable side tubes + tapered bow collar + black rubbing strips.
    for (const side of [-1, 1]) {
      const sf = side * (beam / 2 - tubeR * 0.55);
      rotBox(u - len * 0.06 * cos - sf * sin, 0.24, f - len * 0.06 * sin + sf * cos, len * 0.76, tubeR * 1.55, tubeR * 1.55, deltaYaw, tubeColour);
      const rubF = side * (beam / 2 + 0.02);
      rotBox(u - len * 0.06 * cos - rubF * sin, 0.24, f - len * 0.06 * sin + rubF * cos, len * 0.74, 0.09, 0.07, deltaYaw, BLACK_RUB);
    }
    // Bow inflatable nose & rubbing strip.
    rotBox(u + len * 0.38 * cos, 0.26, f + len * 0.38 * sin, tubeR * 1.9, tubeR * 1.55, beam * 0.74, deltaYaw, tubeColour);
    rotBox(u + len * 0.45 * cos, 0.26, f + len * 0.45 * sin, 0.09, 0.09, beam * 0.62, deltaYaw, BLACK_RUB);

    // Exposed outboard motor at the transom.
    rotBox(u - len * 0.48 * cos, 0.46, f - len * 0.48 * sin, 0.42, 0.52, 0.32, deltaYaw, 0x25282c);
    rotBox(u - len * 0.49 * cos, 0.08, f - len * 0.49 * sin, 0.16, 0.45, 0.14, deltaYaw, 0x383d42);

    // Tow line & orange/yellow buoy float on the bow/stern.
    builder.cylinder(pt(len * 0.22, 0.26, beam * 0.2), 0.11, 0.14, 0xff8c1a, 6);
    builder.cylinder(pt(-len * 0.28, 0.24, -beam * 0.22), 0.09, 0.12, SAFETY_YELLOW, 6);

    if (withConsole) {
      // White centre console, tinted windscreen and stainless grab rails.
      rotBox(u + 0.25 * cos, 0.62, f + 0.25 * sin, 0.72, 0.84, 0.66, deltaYaw, WHITE);
      rotBox(u + 0.42 * cos, 1.14, f + 0.42 * sin, 0.12, 0.36, 0.62, deltaYaw, GLASS_TINT);
      for (const side of [-1, 1]) {
        builder.cylinder(pt(0.32, 0.96, side * 0.34), 0.022, 0.44, STEEL, 5);
      }
      rotBox(u + 0.32 * cos, 1.4, f + 0.32 * sin, 0.04, 0.04, 0.7, deltaYaw, STEEL);
    }
  };

  // Larger console RIB (navy) moored off the second shoreline platform.
  addRib(p2U0 + deckSide * 1.8, p2F0 + 3.6, 1.54, 0x1b3252, true);
  // Bright blue compact RIB moored off the long rigging platform.
  addRib(p1U0 + deckSide * 1.7, p1F0 + 4.4, 1.52, 0x1d68b8, false);
  // Red compact RIB moored off the outer edge near the boatshed staging apron.
  addRib(apronU0 + deckSide * 2.1, shedF0 + 6.0, 1.6, 0xb82e2a, false);

  // Occasional white cabin launch moored off the outer end of the clubhouse deck.
  const launchU = deckEnd + deckSide * 2.6;
  const launchF = deckF - 1.2;
  rotBox(launchU, 0.32, launchF, 2.3, 0.78, 6.4, 0.05, WHITE);
  rotBox(launchU, 0.56, launchF, 2.34, 0.12, 6.35, 0.05, 0x1c3152);
  rotBox(launchU, 1.05, launchF + 0.85, 1.88, 0.86, 3.1, 0.05, WHITE, CREAM);
  rotBox(launchU, 1.12, launchF + 1.1, 1.94, 0.42, 2.4, 0.05, GLASS_TINT);

  // ============================================================================
  // North Shore Rowing Club across the intervening beach. Approximate
  // footprint from the river view, with twin tiled bays and a T landing.
  const rowing = apronF1 + 32;
  for (const f of [rowing - 5, rowing + 5]) {
    box(4, 3, f, 14, 4, 9.9, SHED_GREY);
    box(-3.04, 2.66, f, .12, 3.1, 7.8, ROLLER_BROWN);
    for (const sign of [-1,1]) {
      const eave = f + sign * 5.2;
      builder.quad(at(-3.55,5,eave),at(11.4,5,eave),at(11.4,7.1,f),at(-3.55,7.1,f),TILE,up);
    }
    builder.tri(at(-3,5,f-5),at(-3,5,f+5),at(-3,7.1,f),SHED_GREY);
  }
  box(-3,1,rowing,16,.32,22,DARK_TIMBER,DECK);
  box(-7,3,rowing-6,7,3.8,8,PALE_WEATHERBOARD);
  box(-10.55,3.45,rowing-6,.14,1.85,7.7,GLASS_TINT);
  box(-7,5,rowing-6,8,.28,9,ROOF);
  for (let i=-3;i<=3;i++) box(-10.65,3.45,rowing-6+i,.12,2,.08,WHITE);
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
}

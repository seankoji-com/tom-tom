// Sabot hull and fittings: static geometry, merged into as few meshes as possible.
// The hull is lofted from section curves; everything is in the boat's local frame.
import {
  BoxGeometry, BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry, Float32BufferAttribute, Matrix4,
  Quaternion, SphereGeometry, TorusGeometry, TubeGeometry, Vector3,
} from "three";
import type { ClubRig } from "../../sim/fleet";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  BOARD_Z, BOOM_LEN, BOOM_RADIUS, BOOM_Y, BOW_Z, LOA, MAST_FOOT,
  MAST_TOP, MAST_Z, RUDDER_Z, SAIL, TILLER_LEN, TILLER_Y,
} from "./dims";
import { ATLAS, type UvRect } from "./textures";

// ── Hull lines ───────────────────────────────────────────────────────────────
// t runs 0 at the bow board to 1 at the transom.

/** Half-beam at the gunwale. */
export const beam = (t: number) =>
  t < 0.55 ? 0.3 + 0.3 * Math.sin((Math.PI / 2) * (t / 0.55)) : 0.6 - 0.08 * ((t - 0.55) / 0.45) ** 2;
/** Height of the gunwale. */
export const sheer = (t: number) =>
  t < 0.6 ? 0.3 + 0.085 * (1 - t / 0.6) ** 2 : 0.3 + 0.012 * ((t - 0.6) / 0.4) ** 2;
/** Height of the keel line: rockered, so the pram bow lifts clear of the water. */
export const keel = (t: number) =>
  t < 0.5 ? -0.1 + 0.21 * (1 - t / 0.5) ** 2.2 : -0.1 + 0.055 * ((t - 0.5) / 0.5) ** 2;
const chine = (t: number) => beam(t) * (0.8 - 0.05 * (1 - t));
const SHELL = 0.014;

/** Half section from the keel (index 0) out to the chine (3) and up to the gunwale (5). */
export function section(t: number, inset = 0): [number, number][] {
  const B = beam(t) - inset;
  const S = sheer(t);
  const K = keel(t) + inset;
  const C = chine(t) - inset;
  const cy = K + 0.05;
  return [
    [0, K],
    [0.45 * C, K + 0.007],
    [0.85 * C, K + 0.026],
    [C, cy],
    [(C + B) / 2 + 0.006, (cy + S) / 2],
    [B, S],
  ];
}

/** Fore-and-aft position, including the raked bow board and transom. */
export function zAt(t: number, y: number) {
  const K = keel(t);
  const up = Math.min(1, Math.max(0, (y - K) / (sheer(t) - K)));
  const bow = 0.16 * (1 - up) * Math.max(0, 1 - t / 0.3) ** 2;
  const stern = -0.03 * (1 - up) * Math.max(0, (t - 0.8) / 0.2) ** 2;
  return BOW_Z + LOA * t + bow + stern;
}

export const stationAt = (z: number) => (z - BOW_Z) / LOA;
/** Cockpit floor height at a fore-and-aft position. */
export const floorAt = (z: number) => keel(stationAt(z)) + SHELL + 0.004;

function halfWidthAt(points: [number, number][], y: number) {
  for (let i = 1; i < points.length; i++) {
    if (y <= points[i][1]) {
      const [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      return x0 + ((x1 - x0) * (y - y0)) / Math.max(1e-6, y1 - y0);
    }
  }
  return points[points.length - 1][0];
}

// ── Geometry helpers ─────────────────────────────────────────────────────────

/** Indexed grid surface; fn returns [x, y, z, u, v] for each vertex. */
function grid(rows: number, cols: number, fn: (r: number, c: number) => number[]) {
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = fn(r, c);
      position.push(p[0], p[1], p[2]);
      uv.push(p[3] ?? 0, p[4] ?? 0);
    }
  }
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      index.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

const at = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z);

/** Collects coloured parts that share one material, then merges them into one geometry. */
export class Bucket {
  private parts: BufferGeometry[] = [];

  add(source: BufferGeometry, colour: number | string | Color, matrix?: Matrix4, region: UvRect = ATLAS.white) {
    const geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();
    if (matrix) geometry.applyMatrix4(matrix);
    const count = geometry.getAttribute("position").count;
    const uv = geometry.getAttribute("uv");
    for (let i = 0; i < count; i++) {
      const u = Math.min(1, Math.max(0, uv.getX(i)));
      const v = Math.min(1, Math.max(0, uv.getY(i)));
      uv.setXY(i, region.u0 + u * (region.u1 - region.u0), region.v0 + v * (region.v1 - region.v0));
    }
    const c = new Color(colour);
    const colours = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colours.set([c.r, c.g, c.b], i * 3);
    geometry.setAttribute("color", new Float32BufferAttribute(colours, 3));
    for (const name of Object.keys(geometry.attributes)) {
      if (!["position", "normal", "uv", "color"].includes(name)) geometry.deleteAttribute(name);
    }
    this.parts.push(geometry);
    return this;
  }

  build() {
    const merged = mergeGeometries(this.parts, false)!;
    for (const part of this.parts) part.dispose();
    this.parts = [];
    return merged;
  }
}

export const tube = (points: [number, number, number][], radius: number, segments = 24, radial = 5) =>
  new TubeGeometry(
    new CatmullRomCurve3(points.map((p) => new Vector3(...p))),
    segments, radius, radial, false,
  );

/** Cylinder running from a to b. */
export function rod(a: [number, number, number], b: [number, number, number], radius: number, sides = 8, radiusB = radius) {
  const from = new Vector3(...a);
  const to = new Vector3(...b);
  const length = from.distanceTo(to);
  const geometry = new CylinderGeometry(radiusB, radius, length, sides);
  const turn = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), to.clone().sub(from).normalize());
  const matrix = new Matrix4().makeRotationFromQuaternion(turn);
  matrix.setPosition(from.add(to).multiplyScalar(0.5));
  return geometry.applyMatrix4(matrix);
}

// ── Colours ──────────────────────────────────────────────────────────────────
// Whites are kept below full brightness so sunlit paint does not blow out under the tone mapping.
export const GRP = 0xe6e5e0;
const GRP_INSIDE = 0xd6d5cf;
const TIMBER = 0xffffff; // timber takes its colour from the grain texture
const YELLOW = 0xf2c81e;
const ALLOY = 0xc3c7cc;
const DARK = 0x2a2c30;

export interface HullParts {
  /** Shell, decks, timberwork: drawn with the livery atlas. */
  painted: BufferGeometry;
  /** Sponge, bow line and other soft, matt parts. */
  soft: BufferGeometry;
  /** Mast and metal fittings. */
  metal: BufferGeometry;
}

/** Where the foredeck ends at its bulkhead: forward of this the boat is decked over. */
export const BULKHEAD_Z = -0.68;
const DECK_T = stationAt(BULKHEAD_Z);
const TANK_T = stationAt(0.84);
export const THWART_Z = -0.14;

// ── Solid parts in the cockpit ───────────────────────────────────────────────
// The thwart, the centreboard case and the head of the centreboard, as the boxes they are built from.
// A sailor forward of the thwart (the crew of a two-up boat) is posed clear of them (./sailor.ts), and a
// test checks the skinned model against them.

/** An axis-aligned box in the boat's frame: centre and full size. */
export interface Solid {
  name: string;
  centre: [number, number, number];
  size: [number, number, number];
}
/** Height of the middle of the thwart's plank. */
const THWART_Y = sheer(stationAt(THWART_Z)) - 0.1;
const CASE_FLOOR = floorAt(BOARD_Z);
/** Top of the lowered centreboard: its timber head stands this far above the waterline. */
const BOARD_TOP = sheer(stationAt(BOARD_Z)) - 0.085;
const THWART: Solid = { name: "thwart", centre: [0, THWART_Y, THWART_Z], size: [0, 0.024, 0.17] };
const CASE: Solid = { name: "centreboard case", centre: [0, (THWART_Y + CASE_FLOOR) / 2, BOARD_Z], size: [0.058, THWART_Y - CASE_FLOOR, 0.36] };
const CASE_CAP: Solid = { name: "centreboard case capping", centre: [0, THWART_Y + 0.004, BOARD_Z], size: [0.075, 0.018, 0.38] };
const CASE_SLOT: Solid = { name: "centreboard slot", centre: [0, THWART_Y + 0.014, BOARD_Z], size: [0.024, 0.004, 0.29] };
const BOARD_HEAD: Solid = { name: "centreboard head", centre: [0, BOARD_TOP + 0.012, BOARD_Z], size: [0.05, 0.03, 0.3] };
THWART.size[0] = 2 * halfWidthAt(section(stationAt(THWART_Z), SHELL), THWART_Y);
/** The solid parts standing in the cockpit, with the centreboard down. */
export const COCKPIT_SOLIDS: readonly Solid[] = [THWART, CASE, CASE_CAP, CASE_SLOT, BOARD_HEAD];
/** Top of the thwart, and of the centreboard case with the lowered board's head standing out of it. */
export const THWART_TOP = THWART_Y + THWART.size[1] / 2;
export const CASE_TOP = BOARD_HEAD.centre[1] + BOARD_HEAD.size[1] / 2;
/** Half the width of the case at its capping, and the fore-and-aft span of case and thwart together. */
export const CASE_HALF_WIDTH = CASE_CAP.size[0] / 2;
export const CASE_FRONT_Z = CASE_CAP.centre[2] - CASE_CAP.size[2] / 2;
export const THWART_AFT_Z = THWART_Z + THWART.size[2] / 2;
/** Top of the stern buoyancy tank: the seat across the back of the boat. */
const TANK_TOP = sheer(TANK_T) - 0.11;

/**
 * Where a boat's mainsheet blocks are. There are four: two hang under the boom and two stand on the boat, either
 * side of the centreline. The sheet is tied to the after boom block, comes down under the plain boat block, goes
 * back up over the forward boom block, down again through the ratchet block on its swivel, and out of that to
 * the sailor's hand.
 */
export interface SheetLayout {
  /** The boom blocks' distances from the mast, forward one first, and how far under the boom's axis they hang. */
  boom: readonly [number, number];
  drop: number;
  /** Height of what the boat blocks stand on, and the centres of the plain block and the ratchet block. */
  deckY: number;
  block: readonly [number, number, number];
  ratchet: readonly [number, number, number];
}
const sheetLayout = (boom: readonly [number, number], drop: number, deckY: number, z: number): SheetLayout => ({
  boom, drop, deckY, block: [0.05, deckY + 0.03, z], ratchet: [-0.035, deckY + 0.055, z],
});
/**
 * Centre mainsheet, as the club Sabots are rigged: the boom blocks hang on short strops from the middle of the
 * boom, over the thwart, and the boat blocks stand on the thwart by its after edge.
 */
export const CENTRE_SHEET = sheetLayout([0.72, 0.86], 0.15, THWART_TOP, THWART_AFT_Z - 0.04);
/**
 * The two-up boat sheets from the stern instead: its crew sits just aft of the thwart, right under where the
 * centre mainsheet's blocks hang, and its helm sits aft of the crew. Its boom blocks are near the end of the boom,
 * clear of both heads, and its boat blocks stand on the stern tank.
 */
export const STERN_SHEET = sheetLayout([1.7, 1.86], 0.07, TANK_TOP, 0.95);
/** Top of the foredeck on the centreline, where it is highest. */
export const foredeckTop = (z: number) => sheer(stationAt(z)) + 0.008;
/** Radius of the mast where it stands on the foredeck, its collar included. */
export const MAST_RADIUS = 0.046;

const solidBox = (solid: Solid) => new BoxGeometry(...solid.size);
const solidAt = (solid: Solid) => at(...solid.centre);

export function buildHull(hullColour: Color, stations: number, sheet: SheetLayout = CENTRE_SHEET, rig?: ClubRig, timber = !rig): HullParts {
  const painted = new Bucket();
  const soft = new Bucket();
  const metal = new Bucket();

  // Outer topsides carry the livery; one strip per side with its own lettering layout.
  for (const side of [1, -1]) {
    painted.add(
      grid(stations + 1, 3, (r, c) => {
        const t = r / stations;
        const [x, y] = section(t)[3 + c];
        return [side * x, y, zAt(t, y), side > 0 ? 1 - t : t, c / 2];
      }),
      hullColour, undefined, side > 0 ? ATLAS.starboard : ATLAS.port,
    );
  }
  // Bottom, chine to chine.
  const across = [3, 2, 1, 0, 1, 2, 3];
  painted.add(
    grid(stations + 1, 7, (r, c) => {
      const t = r / stations;
      const [x, y] = section(t)[across[c]];
      return [(c < 3 ? -1 : 1) * x, y, zAt(t, y)];
    }),
    hullColour,
  );
  // Bow board and transom close the ends.
  for (const t of [0, 1]) {
    painted.add(
      grid(6, 2, (r, c) => {
        const [x, y] = section(t)[r];
        return [(c ? 1 : -1) * x, y, zAt(t, y)];
      }),
      hullColour,
    );
  }

  // Cockpit: the inside of the shell between the foredeck bulkhead and the stern tank.
  const inner = [5, 4, 3, 2, 1, 0, 1, 2, 3, 4, 5];
  const cockpit = Math.max(6, Math.round(stations * 0.6));
  painted.add(
    grid(cockpit + 1, 11, (r, c) => {
      const t = DECK_T + ((TANK_T - DECK_T) * r) / cockpit;
      const [x, y] = section(t, SHELL)[inner[c]];
      return [(c < 5 ? -1 : 1) * x, y, zAt(t, y)];
    }),
    rig?.cockpit ?? GRP_INSIDE,
  );
  // Foredeck with a little camber, and its bulkhead.
  const deck = Math.max(4, Math.round(stations * 0.25));
  painted.add(
    grid(deck + 1, 3, (r, c) => {
      const t = (DECK_T * r) / deck;
      const y = sheer(t) - 0.006 + (c === 1 ? 0.014 : 0);
      return [(c - 1) * (beam(t) - SHELL), y, zAt(t, sheer(t))];
    }),
    GRP,
  );
  const face = (t: number, top: number, colour: number) => {
    const points = section(t, SHELL);
    const rows: [number, number][] = points.filter(([, y]) => y < top);
    rows.push([halfWidthAt(points, top), top]);
    painted.add(
      grid(rows.length, 2, (r, c) => [(c ? 1 : -1) * rows[r][0], rows[r][1], zAt(t, rows[r][1])]),
      colour,
    );
  };
  face(DECK_T, sheer(DECK_T) - 0.006, GRP_INSIDE);
  // Stern buoyancy tank: the seat across the back of the boat.
  const tankTop = TANK_TOP;
  face(TANK_T, tankTop, GRP);
  painted.add(
    grid(5, 3, (r, c) => {
      const t = TANK_T + ((1 - TANK_T) * r) / 4;
      return [(c - 1) * halfWidthAt(section(t, SHELL), tankTop), tankTop, zAt(t, tankTop)];
    }),
    GRP,
  );
  // Inspection port on the tank face.
  painted.add(
    new CylinderGeometry(0.055, 0.055, 0.012, 20).rotateX(Math.PI / 2),
    0xfafafa, at(0.2, tankTop - 0.1, zAt(TANK_T, tankTop - 0.1) - 0.004),
  );
  painted.add(new TorusGeometry(0.055, 0.008, 6, 20), 0xd9d9d6, at(0.2, tankTop - 0.1, zAt(TANK_T, tankTop - 0.1) - 0.008));

  // White moulded gunwales on the photographed boats. Tom Tom has timber strips.
  const railColour = timber ? TIMBER : GRP;
  const railMap = timber ? ATLAS.timber : ATLAS.white;
  const rail = [[-0.02, 0.01], [0.017, 0.01], [0.017, -0.028], [-0.02, -0.028], [-0.02, 0.01]];
  for (const side of [1, -1]) {
    painted.add(
      grid(stations + 1, 5, (r, c) => {
        const t = r / stations;
        const S = sheer(t);
        return [side * (beam(t) + rail[c][0]), S + rail[c][1], zAt(t, S), t * 6, c / 4];
      }),
      railColour, undefined, railMap,
    );
  }
  painted.add(new BoxGeometry(beam(0) * 2 + 0.03, 0.038, 0.034), railColour, at(0, sheer(0) - 0.009, zAt(0, sheer(0)) - 0.004), railMap);
  painted.add(new BoxGeometry(beam(1) * 2 + 0.03, 0.038, 0.034), railColour, at(0, sheer(1) - 0.009, zAt(1, sheer(1)) + 0.004), railMap);

  // Timber thwart and the centreboard case in front of it.
  painted.add(solidBox(THWART), railColour, solidAt(THWART), railMap);
  painted.add(solidBox(CASE), GRP, solidAt(CASE));
  painted.add(solidBox(CASE_CAP), railColour, solidAt(CASE_CAP), railMap);
  painted.add(solidBox(CASE_SLOT), 0x1c1c1c, solidAt(CASE_SLOT));

  // Mast, its deck collar and the gooseneck.
  metal.add(new CylinderGeometry(0.022, 0.026, MAST_TOP - MAST_FOOT, 12), ALLOY, at(0, (MAST_TOP + MAST_FOOT) / 2, MAST_Z));
  metal.add(new CylinderGeometry(0.02, 0.022, 0.03, 12), DARK, at(0, MAST_TOP + 0.01, MAST_Z));
  metal.add(new CylinderGeometry(0.04, 0.046, 0.03, 12), DARK, at(0, sheer(stationAt(MAST_Z)) + 0.02, MAST_Z));
  metal.add(new CylinderGeometry(0.03, 0.03, 0.05, 10), DARK, at(0, BOOM_Y, MAST_Z));
  // Rudder gudgeons.
  for (const y of [0.05, 0.24]) metal.add(new BoxGeometry(0.03, 0.02, 0.05), ALLOY, at(0, y, RUDDER_Z - 0.02));
  // The mainsheet's boat blocks: a plain block on a deck eye, and the black ratchet block on its swivel.
  // Both sheaves turn about the athwartships axis, the sheet running fore and aft over them.
  {
    const [x, y, z] = sheet.block;
    metal.add(new CylinderGeometry(0.013, 0.015, 0.006, 10), ALLOY, at(x, sheet.deckY + 0.003, z));
    metal.add(new BoxGeometry(0.014, 0.05, 0.03), ALLOY, at(x, y - 0.002, z));
    metal.add(new CylinderGeometry(0.019, 0.019, 0.018, 12).rotateZ(Math.PI / 2), DARK, at(x, y + 0.004, z));
  }
  {
    const [x, y, z] = sheet.ratchet;
    metal.add(new CylinderGeometry(0.018, 0.022, 0.024, 12), DARK, at(x, sheet.deckY + 0.012, z));
    metal.add(new BoxGeometry(0.02, 0.058, 0.046), 0x17181b, at(x, y - 0.004, z));
    metal.add(new CylinderGeometry(0.025, 0.025, 0.024, 14).rotateZ(Math.PI / 2), 0x3a3d43, at(x, y + 0.004, z));
  }

  // Yellow sponge on the foredeck and the yellow bow line draped along the port bow.
  const deckY = (z: number) => sheer(stationAt(z)) + 0.008;
  soft.add(
    new BoxGeometry(0.17, 0.075, 0.12, 2, 2, 2), 0xf4d23a,
    at(-0.13, deckY(-1.03) + 0.036, -1.03).multiply(new Matrix4().makeRotationY(0.4)),
  );
  const outside = (z: number, drop: number): [number, number, number] => {
    const t = stationAt(z);
    return [-(beam(t) + 0.03), sheer(t) - drop, z];
  };
  soft.add(
    tube(
      [
        [0, sheer(0) + 0.02, BOW_Z - 0.01],
        [-0.16, sheer(0) + 0.012, BOW_Z + 0.005],
        outside(-1.12, 0.045),
        outside(-0.94, 0.065),
        outside(-0.74, 0.045),
        [-(beam(stationAt(-0.6)) + 0.004), sheer(stationAt(-0.6)) + 0.022, -0.6],
        [-0.43, 0.2, -0.57],
        [-0.36, floorAt(-0.52) + 0.02, -0.52],
        [-0.24, floorAt(-0.5) + 0.012, -0.44],
        [-0.3, floorAt(-0.4) + 0.012, -0.34],
      ],
      0.008, 48, 6,
    ),
    YELLOW,
  );
  // A coil of the same line stowed by the mast.
  soft.add(new TorusGeometry(0.07, 0.009, 6, 20).rotateX(Math.PI / 2), YELLOW, at(0.14, deckY(-0.82) + 0.006, -0.82));
  soft.add(new TorusGeometry(0.058, 0.009, 6, 20).rotateX(Math.PI / 2), YELLOW, at(0.146, deckY(-0.82) + 0.02, -0.815));
  // Hiking strap: webbing along the centreline from under the thwart to the stern tank, clear of the floor
  // so the sailor's feet hook under it.
  const strapFrom = new Vector3(0, floorAt(THWART_Z + 0.1) + 0.115, THWART_Z + 0.1);
  const strapTo = new Vector3(0, floorAt(0.8) + 0.07, 0.8);
  const strapRun = strapTo.clone().sub(strapFrom);
  soft.add(
    new BoxGeometry(0.042, 0.005, strapRun.length()), 0x1d2026,
    new Matrix4().makeRotationX(-Math.atan2(strapRun.y, strapRun.z)).setPosition(strapFrom.add(strapTo).multiplyScalar(0.5)),
  );
  // Mainsheet tail lying in the bottom of the boat.
  soft.add(new TorusGeometry(0.075, 0.009, 6, 18).rotateX(Math.PI / 2), 0xe9eaec, at(SHEET_TAIL[0], SHEET_TAIL[1], SHEET_TAIL[2]));

  return { painted: painted.build(), soft: soft.build(), metal: metal.build() };
}

/**
 * A lid over the open top of the hull. Drawn depth-only after the boat and before the water,
 * it stops the sea surface showing inside the cockpit, whose floor is below the waterline.
 */
export function buildWaterMask(stations: number) {
  return grid(stations + 1, 2, (r, c) => {
    const t = r / stations;
    const S = sheer(t);
    return [(c ? -1 : 1) * (beam(t) - 0.02), S - 0.004, zAt(t, S)];
  });
}

/** Where the loose end of the mainsheet rests on the cockpit floor. */
export const SHEET_TAIL: [number, number, number] = [0.04, floorAt(0.56) + 0.012, 0.56];

/** Rudder blade, stock and tiller, built around the pintle axis at the origin. */
export function buildRudder(timber = true) {
  const painted = new Bucket();
  // Stock (timber cheeks) and the blade below it.
  painted.add(new BoxGeometry(0.028, 0.46, 0.095), timber ? TIMBER : GRP, at(0, 0.21, 0.06), timber ? ATLAS.timber : ATLAS.white);
  const blade = grid(7, 5, (r, c) => {
    const down = r / 6;
    const y = 0.02 - 0.6 * down;
    const chord = 0.2 - 0.05 * down ** 2;
    const lead = 0.02 + 0.07 * down;
    const s = c / 4;
    const thick = 0.011 * Math.sin(Math.PI * Math.min(1, s * 1.15)) + 0.002;
    return [thick, y, lead + chord * s, s, down];
  });
  painted.add(blade.clone().applyMatrix4(new Matrix4().makeScale(-1, 1, 1)), timber ? TIMBER : GRP, undefined, timber ? ATLAS.timber : ATLAS.white);
  painted.add(blade, timber ? TIMBER : GRP, undefined, timber ? ATLAS.timber : ATLAS.white);
  // Tiller: runs forward over the transom from the head of the stock.
  painted.add(
    rod([0, TILLER_Y - 0.02, 0.06], [0, TILLER_Y, -TILLER_LEN], 0.019, 8, 0.014),
    timber ? TIMBER : ALLOY, undefined, timber ? ATLAS.timber : ATLAS.white,
  );
  return painted.build();
}

/** Centreboard, with its top at the lowered position; lifted by moving the mesh up. */
export function buildCentreboard(timber = true) {
  const painted = new Bucket();
  const top = BOARD_TOP;
  const bottom = -0.68;
  const blade = grid(7, 5, (r, c) => {
    const down = r / 6;
    const y = top + (bottom - top) * down;
    const chord = 0.27 - 0.05 * down ** 3;
    const s = c / 4;
    const thick = 0.009 * Math.sin(Math.PI * Math.min(1, s * 1.1)) + 0.002;
    return [thick, y, BOARD_Z - 0.135 + chord * s, down * 3, s];
  });
  painted.add(blade.clone().applyMatrix4(new Matrix4().makeScale(-1, 1, 1)), timber ? TIMBER : GRP, undefined, timber ? ATLAS.timber : ATLAS.white);
  painted.add(blade, timber ? TIMBER : GRP, undefined, timber ? ATLAS.timber : ATLAS.white);
  painted.add(solidBox(BOARD_HEAD), timber ? TIMBER : GRP, solidAt(BOARD_HEAD), timber ? ATLAS.timber : ATLAS.white);
  return painted.build();
}

export interface BoomParts {
  metal: BufferGeometry;
  soft: BufferGeometry;
}

/**
 * Boom with the groove its sail's foot runs in, the mainsheet's two boom blocks, the mast sleeve, the vang and
 * the outhaul; in the boom pivot's frame.
 * @param sleeve colour of the sail's sleeve round the mast: the sail's own cloth
 */
export function buildBoom(sleeve: string | number = 0xf3f4f5, sheet: SheetLayout = CENTRE_SHEET): BoomParts {
  const metal = new Bucket();
  const soft = new Bucket();
  const spar = BOOM_LEN - 0.03;
  metal.add(new CylinderGeometry(BOOM_RADIUS, BOOM_RADIUS, spar, 10).rotateX(Math.PI / 2), DARK, at(0, 0, 0.03 + spar / 2));
  metal.add(new SphereGeometry(0.024, 8, 6), 0x15161a, at(0, 0, BOOM_LEN));
  // The groove along the top of the boom that takes the bolt rope in the sail's foot: the cloth leaves the
  // boom straight out of it, with no gap underneath for the wind to slip through.
  metal.add(new BoxGeometry(0.01, 0.005, spar - 0.02), 0x0d0e10, at(0, BOOM_RADIUS - 0.0015, 0.03 + spar / 2));
  // The mainsheet's boom blocks, each hanging on a short strop, their sheaves square to the boom: the parts of
  // the sheet run down from them to the boat blocks either side of the centreline.
  const drop = sheet.drop;
  for (const along of sheet.boom) {
    soft.add(rod([0, -BOOM_RADIUS, along], [0, -drop + 0.02, along], 0.0035, 5), 0x2b2f36);
    metal.add(new BoxGeometry(0.03, 0.046, 0.012), ALLOY, at(0, -drop + 0.004, along));
    metal.add(new CylinderGeometry(0.018, 0.018, 0.016, 12).rotateX(Math.PI / 2), 0x17181b, at(0, -drop, along));
  }
  // Sleeve: the sail's luff wraps the mast.
  soft.add(
    new CylinderGeometry(0.031, 0.034, SAIL.luff, 10, 1, true), sleeve,
    at(0, SAIL.tackY + SAIL.luff / 2, 0),
  );
  // The vang and the outhaul.
  soft.add(rod([0, -0.02, 0.42], [0, -0.42, 0.035], 0.005, 5), 0x2b2f36);
  soft.add(rod([0, 0.025, BOOM_LEN - 0.02], [0, SAIL.tackY + 0.02, SAIL.z0 + SAIL.foot], 0.005, 5), 0x2b2f36);
  return { metal: metal.build(), soft: soft.build() };
}

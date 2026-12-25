// Sabot hull and fittings: static geometry, merged into as few meshes as possible.
// The hull is lofted from section curves; everything is in the boat's local frame.
import {
  BoxGeometry, BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry, ExtrudeGeometry, Shape, Float32BufferAttribute, Matrix4,
  Quaternion, SphereGeometry, TorusGeometry, TubeGeometry, Vector3,
} from "three";
import type { ClubRig } from "../../sim/fleet";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  BOARD_Z, BOOM_LEN, BOOM_RADIUS, BOOM_Y, BOW_Z, EXTENSION_LEN, LOA, MAST_FOOT,
  MAST_TOP, MAST_Z, RUDDER_Z, SAIL, TILLER_LEN, TILLER_Y, lerp, smoothstep,
} from "./dims";
import { buildStrap } from "./strap";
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

  /** Vertices collected so far: where the next part will start in the merged geometry. */
  get vertices() {
    return this.parts.reduce((sum, part) => sum + part.getAttribute("position").count, 0);
  }

  get empty() {
    return this.parts.length === 0;
  }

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
  /** Where the hiking strap's vertices lie in `soft`, so ./strap.ts can lay it over the sailors' boots. */
  strap: { start: number; count: number };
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
/** The hiking strap's two fixings: under the thwart and by the stern tank, clear of the floor. */
export const STRAP_ENDS = [
  new Vector3(0, floorAt(THWART_Z + 0.1) + 0.115, THWART_Z + 0.1),
  new Vector3(0, floorAt(0.8) + 0.1, 0.8),
] as const;
/** Top of the foredeck on the centreline, where it is highest. */
export const foredeckTop = (z: number) => sheer(stationAt(z)) + 0.008;
/** Radius of the mast where it stands on the foredeck, its collar included. */
export const MAST_RADIUS = 0.046;

const solidBox = (solid: Solid) => new BoxGeometry(...solid.size);
const solidAt = (solid: Solid) => at(...solid.centre);

// Preserve the hard chine of the pram. The topside bows out slightly between
// chine and rail, with less fullness at the narrow bow board.
function topside(t: number, v: number): [number, number] {
  const low = keel(t) + .05;
  const fullness = (.009 + .011 * Math.sin(Math.PI * t)) * 4 * v * (1 - v);
  return [chine(t) + (beam(t) - chine(t)) * v + fullness, low + (sheer(t) - low) * v];
}

export function buildHull(hullColour: Color, stations: number, sheet: SheetLayout = CENTRE_SHEET, rig?: ClubRig, timber = !rig, study = false, curved = study): HullParts {
  const painted = new Bucket();
  const soft = new Bucket();
  const metal = new Bucket();

  // Outer topsides carry the livery; one strip per side with its own lettering layout.
  const strips = curved ? (stations > 20 ? 10 : 5) : 2;
  for (const side of [1, -1]) {
    painted.add(
      grid(stations + 1, strips + 1, (r, c) => {
        const t = r / stations;
        const v = c / strips;
        const [x, y] = curved ? topside(t, v) : section(t)[3 + c];
        return [side * x, y, zAt(t, y), side > 0 ? 1 - t : t, v];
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
      grid(4 + strips, 2, (r, c) => {
        const [x, y] = curved && r >= 3 ? topside(t, (r - 3) / strips) : section(t)[r];
        const across = (c ? 1 : -1) * x;
        if (!study || t === 0) return [across, y, zAt(t, y)];
        return [across, y, zAt(t, y), .5 + across / (2 * beam(t)), (y - keel(t)) / (sheer(t) - keel(t))];
      }),
      hullColour, undefined, study && t === 1 ? ATLAS.stern : ATLAS.white,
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
  if (curved) {
    // Line the exposed sides above the buoyancy tank. Otherwise the
    // double-sided exterior paint is visible from inside the cockpit.
    for (const side of [-1, 1]) {
      painted.add(grid(9, 3, (r, c) => {
        const t = TANK_T + (1 - TANK_T) * r / 8;
        const y = tankTop + (sheer(t) - tankTop) * c / 2;
        return [side * halfWidthAt(section(t, SHELL), y), y, zAt(t, y)];
      }), GRP_INSIDE);
    }
    painted.add(grid(3, 2, (r, c) => {
      const y = tankTop + (sheer(1) - tankTop) * r / 2;
      return [(c ? 1 : -1) * halfWidthAt(section(1), y), y, zAt(1, y) - SHELL];
    }), GRP_INSIDE);
  }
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
  const railColour = timber && !study ? TIMBER : GRP;
  const railMap = timber && !study ? ATLAS.timber : ATLAS.white;
  const rail = curved ? [
    [-.02, -.018], [-.02, .003], [-.016, .009], [-.009, .011], [.01, .011],
    [.017, .008], [.021, .001], [.021, -.013], [.018, -.02], [.012, -.024], [-.02, -.024], [-.02, -.018],
  ] : [[-0.02, 0.01], [0.017, 0.01], [0.017, -0.028], [-0.02, -0.028], [-0.02, 0.01]];
  for (const side of [1, -1]) {
    painted.add(
      grid(stations + 1, rail.length, (r, c) => {
        const t = r / stations;
        const S = sheer(t);
        return [side * (beam(t) + rail[c][0]), S + rail[c][1], zAt(t, S), t * 6, c / (rail.length - 1)];
      }),
      railColour, undefined, railMap,
    );
  }
  // The rubbing strip: a grey rubber bead along the outer face of each gunwale, which gives the sheer a crisp line.
  for (const side of [1, -1]) {
    painted.add(
      grid(stations + 1, 4, (r, c) => {
        const t = r / stations;
        const [x, y] = [[.02, -.003], [.027, -.006], [.027, -.013], [.019, -.017]][c];
        return [side * (beam(t) + x), sheer(t) + y, zAt(t, sheer(t))];
      }),
      0x4b5058,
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
  if (study) {
    // Countersunk fasteners around the rubbing strip and two transom lifting eyes.
    for (const side of [-1, 1]) {
      for (let k = 0; k <= 10; k++) {
        const t = .035 + .093 * k;
        metal.add(new CylinderGeometry(.005,.005,.003,8), ALLOY,
          at(side * beam(t), sheer(t) + .011, zAt(t, sheer(t))));
      }
      const x = side * .39;
      metal.add(new TorusGeometry(.023,.004,6,14), ALLOY, at(x,sheer(1)+.014,zAt(1,sheer(1))));
      metal.add(new BoxGeometry(.068,.006,.038), DARK, at(x,sheer(1)+.012,zAt(1,sheer(1))));
    }
    // Drain plug below the port side of the stern tank.
    painted.add(new CylinderGeometry(.025,.026,.017,14).rotateX(Math.PI/2), 0x22292f,
      at(-.18,.088,zAt(1,.088)));
    metal.add(new TorusGeometry(.026,.0035,6,16), ALLOY, at(-.18,.088,zAt(1,.088)+.009));
  }
  // Rudder gudgeons.
  for (const y of HINGES) {
    const depth = timber ? RUDDER_Z - zAt(1,y) + .016 : .05;
    metal.add(new BoxGeometry(.03,.02,depth), ALLOY, at(0,y,RUDDER_Z + .005 - depth/2));
  }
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
  const strapStart = soft.vertices;
  soft.add(buildStrap(STRAP_ENDS), 0x1d2026);
  const strap = { start: strapStart, count: soft.vertices - strapStart };
  // The sheet's slack end, coiled down on the floor: aft of the thwart and clear of the sailor's feet.
  soft.add(buildCoil(stations > 20 ? 150 : 56), 0xe9eaec, at(...(sheet === STERN_SHEET ? STERN_TAIL : SHEET_TAIL)));

  return { painted: painted.build(), soft: soft.build(), metal: metal.build(), strap };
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

/**
 * Where the loose end of the mainsheet rests on the cockpit floor, on the centreline so neither tack's feet are in
 * it: against the after edge of the thwart, forward of the feet, or in the two-up boat aft of them by the tank.
 */
export const SHEET_TAIL: [number, number, number] = [0, floorAt(0.005) + 0.008, 0.005];
export const STERN_TAIL: [number, number, number] = [0, floorAt(0.755) + 0.012, 0.755];
/** Half the coil's width and its length fore and aft, at most: what the feet are kept off. */
export const COIL_REACH: [number, number] = [0.082, 0.072];

/** The sheet's slack end coiled down by hand: a few uneven turns lying on each other, and the end run out. */
function buildCoil(segments: number) {
  const points: Vector3[] = [];
  const turns = 4.3;
  for (let i = 0; i <= 92; i++) {
    const a = (i / 92) * turns * Math.PI * 2;
    const turn = a / (Math.PI * 2);
    const radius = .052 + .008 * Math.sin(turn * 2.3 + 1) + .004 * Math.sin(a * 2 + turn);
    points.push(new Vector3(
      Math.cos(a) * radius * 1.12 + .008 * Math.sin(turn * 2.9),
      .0035 + .0038 * turn + .0035 * Math.sin(a * 3 + turn * 4),
      Math.sin(a) * radius + .007 * Math.cos(turn * 3.7),
    ));
  }
  // The end run out to one side, along the thwart.
  points.push(new Vector3(-.075, .01, .03), new Vector3(-.12, .006, -.005));
  const geometry = new TubeGeometry(new CatmullRomCurve3(points), segments, .0066, segments > 100 ? 5 : 3, false);
  // The braid repeats along the rope as it does on the moving parts.
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i) * 100);
  return geometry;
}

// Tom Tom's varnished steering gear. Profiles are drawn in side elevation
// (aft, up), then extruded across the boat. The hinge stays on the Z origin.
function hardwood(profile: number[][], width: number, along: boolean) {
  const shape = new Shape();
  profile.forEach(([z, y], i) => i ? shape.lineTo(z, y) : shape.moveTo(z, y));
  shape.closePath();
  const part = new ExtrudeGeometry(shape, {
    depth: width - .004, bevelThickness: .002, bevelSize: .002, bevelSegments: 2,
  }).translate(0, 0, -.5 * (width - .004)).rotateY(-Math.PI / 2);
  const { position, uv } = part.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    // Long grain down the cheeks, fore-and-aft on the handle.
    uv.setXY(i, along ? (z + .89) / 1.24 : (y + .12) * 1.6,
      along ? .45 + (y - .375 + x) * 4 : .08 + z * 2.65);
  }
  return part;
}

const HINGES = [.05, .24];

function steeringHead(paint: Bucket, hardware: Bucket) {
  const honey = new Color(1.23, 1.13, 1.02);
  const edge = 0xc39474;
  const end = -TILLER_LEN - .125;
  paint.add(hardwood([[.021,.355],[.021,-.095],[.045,-.125],[.128,-.12],
    [.175,.334],[.175,.355]], .047, false), honey, undefined, ATLAS.timber);
  // The squared tiller caps the rudder head and projects beyond the universal joint.
  paint.add(hardwood([[.18,.354],[.18,.397],[end+.012,.389],[end,.382],
    [end,.361],[end+.009,.354]], .042, true), honey, undefined, ATLAS.timber);
  for (const side of [-1, 1]) {
    paint.add(hardwood([[.11,-.118],[.128,-.118],[.175,.351],[.157,.351]], .008, false),
      edge, at(side*.026,0,0), ATLAS.timber);
    for (const y of HINGES) {
      const x = side * .025;
      hardware.add(new BoxGeometry(.004,.022,.084), 0xc6b69a, at(x,y+.022,.042));
      for (const z of [.035,.075]) {
        hardware.add(new CylinderGeometry(.006,.006,.004,12).rotateZ(Math.PI/2),
          0xe4d5af, at(side*.028,y+.022,z));
        hardware.add(new BoxGeometry(.001,.0016,.008), DARK, at(side*.0302,y+.022,z));
      }
    }
  }
  for (const y of HINGES) {
    hardware.add(new BoxGeometry(.05,.022,.006), ALLOY, at(0,y+.022,0));
    hardware.add(new CylinderGeometry(.007,.007,.064,12), ALLOY, at(0,y+.006,0));
  }
  paint.add(new BoxGeometry(.03,.011,.066), 0x191919, at(0,.395,-TILLER_LEN));
  paint.add(rod([0,.399,-TILLER_LEN], [0,TILLER_Y,-TILLER_LEN], .009), DARK);
  paint.add(new SphereGeometry(.012,12,8), DARK, at(0,TILLER_Y,-TILLER_LEN));
  for (const z of [-TILLER_LEN-.023,-TILLER_LEN+.023,.034]) {
    hardware.add(new CylinderGeometry(.004,.004,.003,8), ALLOY, at(0,z>0 ? .397 : .401,z));
  }
}

/** Local +Y runs from the pivot to the hand. All bands follow the existing reach animation. */
export function buildExtension() {
  const parts = new Bucket();
  const band = (start: number, end: number, radius: number, colour: number) =>
    parts.add(new CylinderGeometry(radius,radius,end-start,12),colour,at(0,(end+start)/2,0));
  band(0,.058,.009,0x29282b);
  band(.058,.19,.0095,0xb4b6b8);
  band(.19,.32,.009,0x343843);
  band(.32,EXTENSION_LEN-.022,.014,0x141417);
  band(EXTENSION_LEN-.022,EXTENSION_LEN,.016,0x212124);
  // Red oval on the worn silver sleeve, repeated around the shaft.
  for (const angle of [0,Math.PI]) {
    parts.add(new SphereGeometry(1,10,6).scale(.006,.018,.002).translate(0,.091,.009).rotateY(angle),0xd01227);
  }
  return parts.build();
}

/** Rudder blade, stock and tiller, built around the pintle axis at the origin. */
export function buildRudder(timber = true) {
  const painted = new Bucket();
  const hardware = new Bucket();
  const colour = timber ? TIMBER : GRP, map = timber ? ATLAS.timber : ATLAS.white;
  if (timber) steeringHead(painted, hardware);
  else painted.add(new BoxGeometry(.028,.46,.095), colour, at(0,.21,.06), map);
  const blade = grid(21, 7, (r, c) => {
    const down = r / 20;
    const y = 0.02 - 0.6 * down;
    const lead = 0.02 + 0.07 * down;
    // At the head the blade's trailing edge follows the stock's; it widens only below the water.
    const head = timber ? .126 + (y + .12) * .1035 : .106;
    const wide = lead + (timber ? .17 : .2) - .03 * down ** 2;
    const full = lerp(head, wide, smoothstep(.1, .24, -y)) - lead;
    // The tip is rounded off, more on the trailing side, as a lifting blade's is.
    const tip = Math.sqrt(Math.max(0, 1 - Math.max(0, (down - .84) / .16) ** 2));
    const chord = full * (.3 + .7 * tip);
    const s = c / 6;
    // A foil: blunt at the leading edge, thickest a third back, fine at the trailing edge.
    const thick = .0125 * 2.6 * Math.sqrt(s) * (1 - s) * (.55 + .45 * tip) + .0016;
    return [thick, y, lead + full * (1 - tip) * .22 + chord * s, s, down];
  });
  painted.add(blade.clone().applyMatrix4(new Matrix4().makeScale(-1, 1, 1)), colour, undefined, map);
  painted.add(blade, colour, undefined, map);
  // Tiller: runs forward over the transom from the head of the stock.
  if (!timber) painted.add(
    rod([0, TILLER_Y - 0.02, 0.06], [0, TILLER_Y, -TILLER_LEN], 0.019, 8, 0.014),
    ALLOY, undefined, map,
  );
  const built = painted.build();
  soak(built);
  return { painted: built, hardware: timber ? hardware.build() : null };
}

/** Darkens the rudder where it stands in the water and just above, where the wash keeps the wood or gelcoat wet. */
function soak(geometry: BufferGeometry) {
  const position = geometry.getAttribute("position");
  const colour = geometry.getAttribute("color");
  for (let i = 0; i < position.count; i++) {
    const wet = 1 - smoothstep(.03, .11, position.getY(i));
    colour.setXYZ(i, colour.getX(i) * (1 - .5 * wet), colour.getY(i) * (1 - .52 * wet), colour.getZ(i) * (1 - .5 * wet));
  }
}

/** Centreboard, with its top at the lowered position; lifted by moving the mesh up. */
export function buildCentreboard(timber = true) {
  const painted = new Bucket();
  const colour = timber ? TIMBER : GRP, map = timber ? ATLAS.timber : ATLAS.white;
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
  painted.add(blade.clone().applyMatrix4(new Matrix4().makeScale(-1, 1, 1)), colour, undefined, map);
  painted.add(blade, colour, undefined, map);
  painted.add(solidBox(BOARD_HEAD), colour, solidAt(BOARD_HEAD), map);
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
export function buildBoom(sleeve: string | number = 0xf3f4f5, sheet: SheetLayout = CENTRE_SHEET, study = false): BoomParts {
  const metal = new Bucket();
  const soft = new Bucket();
  const spar = BOOM_LEN - 0.03;
  metal.add(new CylinderGeometry(BOOM_RADIUS, BOOM_RADIUS, spar, 10).rotateX(Math.PI / 2), study ? ALLOY : DARK, at(0, 0, 0.03 + spar / 2));
  if (study) {
    for (const z of [.06, .42, ...sheet.boom, spar - .04]) {
      metal.add(new CylinderGeometry(.024,.024,.023,12).rotateX(Math.PI/2), DARK, at(0,0,z));
    }
    for (let i = 0; i < 5; i++) {
      soft.add(new TorusGeometry(.035,.005,6,16).rotateX(Math.PI/2), YELLOW, at(0,.031+i*.009,0));
    }
    soft.add(tube([[.027,.06,0],[.051,.03,.02],[.046,-.075,.03],[.022,-.18,.012]],.0045,12,5), YELLOW);
  }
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

// Shared dimensions for the Sabot model, in metres, in the boat's local frame
// (bow −Z, starboard +X, up +Y, waterline y = 0). See ../frame.ts.
// Australian Sabot: LOA 2.44 m, beam about 1.2 m, pram bow.

export const LOA = 2.44;
export const BOW_Z = -LOA / 2;

export const MAST_Z = -0.86;
export const MAST_FOOT = -0.05;
export const MAST_TOP = 3.98;

/** Gooseneck height; the boom pivot sits here on the mast axis. */
export const BOOM_Y = 0.66;
export const BOOM_LEN = 1.95;
/** Radius of the boom section. */
export const BOOM_RADIUS = 0.021;
/**
 * Where a mainsheet boom block is in the boat's frame with the boom at `boom` radians: `along` metres from the
 * mast, hanging `drop` metres under the boom's axis. The layouts are in ./hull.ts (SheetLayout).
 */
export const boomBlockAt = <T extends { set(x: number, y: number, z: number): T }>(boom: number, along: number, drop: number, out: T) =>
  out.set(Math.sin(boom) * along, BOOM_Y - drop, MAST_Z + Math.cos(boom) * along);

/** Sail planform, measured in the boom pivot's frame. */
export const SAIL = {
  /** The foot's bolt rope runs in the groove along the top of the boom, so the cloth starts at the boom. */
  tackY: 0.016,
  luff: 3.0,
  foot: 1.86,
  head: 0.13,
  roach: 0.09,
  /** Luff starts just inside the mast sleeve. */
  z0: 0.028,
  /** Area the sail texture covers: distance from the luff × height above the tack. */
  texW: 1.95,
  texH: 3.1,
} as const;

/** Chord length at height fraction v (0 = foot, 1 = head). */
export const sailChord = (v: number) => SAIL.foot * (1 - v) + SAIL.head * v + SAIL.roach * Math.sin(Math.PI * v);

export const RUDDER_Z = 1.25;
export const RUDDER_MAX = (35 * Math.PI) / 180;
export const TILLER_LEN = 0.72;
export const TILLER_Y = 0.43;
export const EXTENSION_LEN = 0.7;
/** How much of the tiller extension shows past the steering hand. */
export const EXTENSION_GRIP = 0.05;
/** Length the telescopic extension is drawn at when the steering hand is `reach` from its hinge on the tiller. */
export const extensionDrawn = (reach: number) => Math.min(EXTENSION_LEN, Math.max(0.12, reach + EXTENSION_GRIP));

export const BOARD_Z = -0.37;
/** How far the centreboard lifts when fully raised. */
export const BOARD_TRAVEL = 0.45;

export const SEAT_Z = 0.42;

export const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Frame-rate independent exponential approach. */
export const ease = (value: number, target: number, rate: number, dt: number) =>
  value + (target - value) * (1 - Math.exp(-rate * dt));

/** Small deterministic PRNG so generated textures are identical on every load. */
export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

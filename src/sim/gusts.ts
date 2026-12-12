// Gusts and lulls: soft patches of stronger and weaker breeze that drift slowly down the river.
// Pure: a function of position, race tick and seed only, so replays and ghosts re-sail the same breeze.
// The water shader draws the same patches from the same numbers (patchState below; src/render/water.ts).
import { unit, type Point } from "./math";

/** How many patches one tile holds. The shader's uniform arrays have this many entries. */
export const GUST_PATCHES = 12;
/** The patches repeat on a square this many metres across, so the field covers the whole river. */
export const GUST_TILE = 170;
/** The strongest gust adds this share of the breeze, the deepest lull takes it away. */
export const GUST_RANGE = 0.3;
/** Patches drift downwind at this many metres per second for each knot of breeze. */
const DRIFT_PER_KNOT = 0.08;

export interface GustPatch {
  /** Centre in the tile at time 0, sim metres. */
  x: number;
  z: number;
  /** Gaussian radius in metres: the breeze change falls to 1/e this far from the centre. */
  radius: number;
  /** +1 for a gust, −1 for a lull, scaled by how strong this one is. */
  strength: number;
  /** Each patch slowly fills and fades: angular rate (rad/s) and phase. */
  rate: number;
  phase: number;
}

export interface GustField {
  seed: number;
  patches: readonly GustPatch[];
  /** Drift in metres per second, downwind. */
  drift: Point;
}

/** Small seeded generator (mulberry32): the same seed gives the same patches on every machine. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The patches for one race's breeze. */
export function gustField(seed: number, wind: { speed: number; from: number }): GustField {
  const next = random(seed * 2654435761);
  const patches: GustPatch[] = [];
  for (let i = 0; i < GUST_PATCHES; i++) {
    patches.push({
      x: next() * GUST_TILE,
      z: next() * GUST_TILE,
      radius: 11 + next() * 12,
      // Alternate gusts and lulls so neither takes over the river.
      strength: (i % 2 === 0 ? 1 : -1) * (0.6 + 0.4 * next()),
      rate: 0.02 + next() * 0.03,
      phase: next() * Math.PI * 2,
    });
  }
  const toward = unit(wind.from + 180);
  const speed = wind.speed * DRIFT_PER_KNOT;
  return { seed, patches, drift: { x: toward.x * speed, z: toward.z * speed } };
}

/** Each patch at a moment: its centre (sim metres, in the tile) and present strength. */
export interface PatchState { x: number; z: number; inverseRadiusSquared: number; amplitude: number }

const wrapTile = (value: number) => value - GUST_TILE * Math.floor(value / GUST_TILE);

/** Where each patch is and how strong, `seconds` into the race (race tick × TICK). */
export function patchState(field: GustField, seconds: number, out: PatchState[] = []): PatchState[] {
  const { patches, drift } = field;
  for (let i = 0; i < patches.length; i++) {
    const patch = patches[i];
    const state = out[i] ?? (out[i] = { x: 0, z: 0, inverseRadiusSquared: 0, amplitude: 0 });
    state.x = wrapTile(patch.x + drift.x * seconds);
    state.z = wrapTile(patch.z + drift.z * seconds);
    state.inverseRadiusSquared = 1 / (patch.radius * patch.radius);
    state.amplitude = patch.strength * (0.7 + 0.3 * Math.sin(patch.rate * seconds + patch.phase));
  }
  out.length = patches.length;
  return out;
}

/** The breeze change at a point from patch states, before scaling: about −1 in a lull to 1 in a gust. */
export function patchSum(states: readonly PatchState[], x: number, z: number) {
  let sum = 0;
  for (const s of states) {
    // The nearest copy of the patch on the repeating tile.
    let dx = x - s.x, dz = z - s.z;
    dx -= GUST_TILE * Math.floor(dx / GUST_TILE + 0.5);
    dz -= GUST_TILE * Math.floor(dz / GUST_TILE + 0.5);
    sum += s.amplitude * Math.exp(-(dx * dx + dz * dz) * s.inverseRadiusSquared);
  }
  return Math.max(-1, Math.min(1, sum));
}

// Every sailor in a tick asks at the same time, so the patch states are worked out once per field and time.
const scratch: PatchState[] = [];
let scratchField: GustField | null = null;
let scratchSeconds = NaN;
/**
 * How much of the race breeze reaches a point: 1 + GUST_RANGE × patchSum, so between 0.7 and 1.3.
 * `seconds` is the race tick × TICK.
 */
export function gustFactor(field: GustField | null, x: number, z: number, seconds: number) {
  if (!field) return 1;
  if (field !== scratchField || seconds !== scratchSeconds) {
    patchState(field, seconds, scratch);
    scratchField = field;
    scratchSeconds = seconds;
  }
  return 1 + GUST_RANGE * patchSum(scratch, x, z);
}

/** The GLSL twin of patchSum, for the water and the wind arrows. Uniforms are filled from patchState. */
export const gustGlsl = /* glsl */ `
  uniform vec4 gustPatches[${GUST_PATCHES}];
  uniform float gustRange;
  // Breeze change at a sim-space point (x east, z north): −1 in the deepest lull, 1 in the strongest gust.
  float gustSum(vec2 p) {
    float sum = 0.0;
    for (int i = 0; i < ${GUST_PATCHES}; ++i) {
      vec4 s = gustPatches[i];
      vec2 d = p - s.xy;
      d -= ${GUST_TILE}.0 * floor(d / ${GUST_TILE}.0 + 0.5);
      sum += s.w * exp(-dot(d, d) * s.z);
    }
    return clamp(sum, -1.0, 1.0);
  }
`;

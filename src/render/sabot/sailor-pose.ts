// Which pose the sailor takes for a given sailing state. Pure numbers: no Three.js, no state.
// The rig (./sailor-rig.ts) turns these into joint targets and solves the limbs.
//
// Boat frame: bow −Z, starboard +X, up +Y, waterline y = 0 (see ../frame.ts).
import type { Boat } from "../../sim/boat";
import { bearingTo, difference, radians } from "../../sim/math";
import { lerp, smoothstep } from "./dims";

/** Turn towards the offending boat, shake the head twice, then ease back to sailing. */
export function glare(boat: Boat, tick: number) {
  const hit = boat.impact;
  if (!hit?.glareAt || boat.recover > 0) return;
  const age = tick - hit.tick;
  if (age < 0 || age >= 108) return;
  const bearing = radians(difference(bearingTo(boat.x, boat.z, hit.glareAt), boat.heading));
  const weight = smoothstep(0, 14, age) * (1 - smoothstep(80, 108, age));
  const shake = age > 18 && age < 66 ? Math.sin((age - 18) * Math.PI / 12) * 0.22 : 0;
  return { bearing, weight, shake };
}

/** Default `weight` the sim holds when no key is pressed: seated on the windward side. */
export const SEATED_WEIGHT = 0.42;
/** Seconds a capsize takes to right, from the sim (src/sim/boat.ts sets recover to this). */
export const RECOVER_SECONDS = 1.85;
/** How far forward of vertical the back folds to pass under the boom, radians. */
export const DUCK_PITCH = 1.32;

/** Measures of the cockpit at the sailor's station. */
export interface Cockpit {
  /** Cockpit floor height where the sailor sits. */
  floorY: number;
  /** Gunwale height there. */
  sheerY: number;
  /** Half the beam at the gunwale there. */
  halfBeam: number;
  /** Fore-and-aft seat position with the weight centred. */
  seatZ: number;
  /** Underside of the boom and its blocks. */
  boomUnderY: number;
  mastZ: number;
  boomLen: number;
  /**
   * How this seat gets across the boat, where it differs from a helm sailing alone (the defaults).
   * `ahead`: how far forward of the seat the sailor crosses, metres (0.2: clear of the tiller's swing).
   * `hip`: height of the hips above the floor while crossing. `pitch`: how far the back folds forward, radians.
   * `duckAhead`: how far forward the hips come when ducking where they sit. `sink`: how far the hips can drop
   * below that height when the boom needs the head lower still, and `tuck` how much further the back can fold, radians.
   */
  crossing?: { ahead: number; hip: number; pitch: number; duckAhead: number; sink: number; tuck: number };
  /**
   * Furthest forward the ankles go, for a sailor who sits close behind the thwart (the crew of a two-up boat):
   * the feet stay on the cockpit floor aft of it. Absent for a helm, whose feet have the open floor ahead.
   */
  footForward?: number;
  /** Fore-and-aft place of the hips in the water after a capsize, and of the hands holding on to the thwart. */
  swimZ?: number;
  holdZ?: number;
  /** Which half of the thwart the hands hold in the water: 1 the higher (as a helm), −1 the lower. */
  holdSide?: number;
  /**
   * Seconds this sailor is behind the sim's weight in moving about the boat. The helm of a two-up boat lets
   * the crew cross first: the two cross the same cockpit floor, and would be in each other's place together.
   */
  follows?: number;
  /** Height of the hip joint above the gunwale sitting on it, where this seat's thighs lie differently over the rail. */
  hipAboveSeat?: number;
}

/** How a helm sailing alone crosses the boat. */
export const HELM_CROSSING = { ahead: 0.2, hip: 0.19, pitch: DUCK_PITCH, duckAhead: 0.08, sink: 0.04, tuck: 2 } as const;

export interface SeatInput {
  /** Athwartships weight, −1 port … 1 starboard. */
  weight: number;
  /** Fore-and-aft weight, −1 aft … 1 forward. */
  fore: number;
  /** Side to treat a dead-centre weight as: −1 port, 1 starboard. */
  windward: number;
}

export interface SeatPose {
  /** −1 on the port side, 1 on the starboard side. */
  side: number;
  /** 0 crossing the middle of the boat … 1 seated on the side. */
  seat: number;
  /** 0 sitting in … 1 hiking right out. */
  hike: number;
  /** Hip joint position. */
  x: number;
  y: number;
  z: number;
  /** Angle of the chest from dead ahead toward inboard, radians: 0 faces the bow. */
  facing: number;
  /** Lean of the back outboard, radians. */
  leanOut: number;
  /** Lean of the back toward where the chest faces, radians. */
  leanForward: number;
}

/**
 * Height of the hip joint above the gunwale, sitting on it: low enough that the seat of the shorts rests on the
 * rail (tests/sailor-seat.test.ts). Hiking, the thighs tip down over the rail, so the hips ride a little higher.
 */
export const HIP_ABOVE_SEAT = 0.073;
const HIP_ABOVE_SEAT_HIKING = 0.1;
const SEAT_FACING = 0.96; // 55° from the bow: side-on, angled a little forward
const HIKE_FACING = 1.2;

/**
 * Where the hips go and how the back leans, from the athwartships and fore-and-aft weight alone.
 * @param into filled in and returned when given, so a caller posing every tick keeps one and makes no new one
 */
export function seatPose(input: SeatInput, cockpit: Cockpit, into?: SeatPose): SeatPose {
  const out = Math.min(1, Math.abs(input.weight));
  const side = Math.abs(input.weight) < 1e-4 ? Math.sign(input.windward) || 1 : Math.sign(input.weight);
  const seat = smoothstep(0.1, SEATED_WEIGHT - 0.04, out);
  const hike = smoothstep(SEATED_WEIGHT + 0.08, 0.95, out);
  const seatX = cockpit.halfBeam - 0.075;
  const hikeX = cockpit.halfBeam + 0.005;
  const slide = Math.min(1, out / SEATED_WEIGHT);
  // Up onto the gunwale only at the end of the slide across.
  const up = smoothstep(0.16, SEATED_WEIGHT - 0.02, out);
  const crossing = cockpit.crossing ?? HELM_CROSSING;
  const pose = into ?? ({} as SeatPose);
  pose.side = side;
  pose.seat = seat;
  pose.hike = hike;
  pose.x = side * lerp(seatX * slide, hikeX, hike);
  pose.y = lerp(cockpit.floorY + crossing.hip, cockpit.sheerY + lerp(cockpit.hipAboveSeat ?? HIP_ABOVE_SEAT, HIP_ABOVE_SEAT_HIKING, hike), up);
  // In the middle the helm is forward of the tiller's end, so it can swing behind.
  pose.z = cockpit.seatZ - input.fore * 0.24 - crossing.ahead * (1 - seat);
  pose.facing = lerp(0, lerp(SEAT_FACING, HIKE_FACING, hike), seat);
  pose.leanOut = 0.68 * hike;
  pose.leanForward = lerp(crossing.pitch, lerp(0.2, 0.06, hike), seat);
  return pose;
}

/**
 * How urgently the head must get below the boom: 0 clear, 1 the boom is at the head.
 * @param x head position athwartships
 * @param z head position fore-and-aft
 * @param top height of the top of the head if the sailor did not duck
 * @param boom boom angle, radians, positive to starboard
 */
export function boomThreat(x: number, z: number, top: number, boom: number, cockpit: Cockpit) {
  if (top < cockpit.boomUnderY - 0.02) return 0;
  return 1 - smoothstep(0.24, 0.46, boomDistance(x, z, boom, cockpit));
}

/** Distance from a point to the boom, seen from above. The boom runs aft from the mast. */
export function boomDistance(x: number, z: number, boom: number, cockpit: Cockpit) {
  const sin = Math.sin(boom);
  const cos = Math.cos(boom);
  const dz = z - cockpit.mastZ;
  const alongBoom = Math.min(cockpit.boomLen + 0.05, Math.max(0, x * sin + dz * cos));
  return Math.hypot(x - sin * alongBoom, dz - cos * alongBoom);
}

/**
 * How high the top of the head may be with the boom `distance` away, seen from above. Clear of the boom there
 * is no limit worth the name; as the boom closes in, the ceiling comes down to just under the boom, and is
 * there before the boom is over the head. Coming down over a distance, not at one, is what lets a late duck
 * be a quick movement instead of a jump.
 */
export function headCeiling(distance: number, cockpit: Cockpit) {
  return cockpit.boomUnderY - 0.035 + 0.6 * smoothstep(0.3, 0.7, distance);
}

/**
 * The boom's threat now and a moment ahead at its current rate of swing, so the duck starts early.
 * @param toward the angle the boom is swinging to and stops at, when known: it is not looked for beyond it,
 *   where a sailor sitting outboard of the boom's new place would duck for a boom that never arrives
 */
export function boomThreatAhead(x: number, z: number, top: number, boom: number, boomRate: number, cockpit: Cockpit, toward?: number) {
  let threat = boomThreat(x, z, top, boom, cockpit);
  const low = toward === undefined ? -Infinity : Math.min(boom, toward);
  const high = toward === undefined ? Infinity : Math.max(boom, toward);
  for (const ahead of [0.15, 0.3, 0.45]) {
    threat = Math.max(threat, boomThreat(x, z, top, Math.min(high, Math.max(low, boom + boomRate * ahead)), cockpit));
  }
  return threat;
}

/** The greatest threat anywhere along the boom's swing from one angle to another. */
export function boomSweepThreat(x: number, z: number, top: number, from: number, to: number, cockpit: Cockpit) {
  let threat = 0;
  for (let i = 0; i <= 6; i++) threat = Math.max(threat, boomThreat(x, z, top, lerp(from, to, i / 6), cockpit));
  return threat;
}

/**
 * Which side the boom is about to lie on: 1 starboard, −1 port. Normally to leeward. When the bow is nearly
 * head to wind and still turning through it, or the stern is nearly through the wind in a gybe, the answer is
 * already the new side, so the sailor ducks before the boom starts across.
 * @param apparent wind direction relative to the bow, degrees, −180 … 180 (positive: wind on the starboard side)
 * @param steer rudder command, −1 port … 1 starboard
 */
export function boomSideSoon(apparent: number, steer: number) {
  const leeward = apparent < 0 ? 1 : -1;
  const offWind = Math.abs(apparent);
  const luffing = Math.sign(apparent) * steer; // positive: the bow is turning toward the wind
  const tacking = offWind < 14 && luffing > 0.2;
  const gybing = offWind > 166 && luffing < -0.2;
  return tacking || gybing ? -leeward : leeward;
}

/**
 * Which hand steers. On the port side the right hand is the aft one; on starboard the left.
 * The hands keep their jobs while crossing and change over only once seated on the new side,
 * so the tiller extension passes behind the sailor's back through a tack.
 * @param rightSteers the current answer
 * @param x hip position athwartships
 */
export function rightHandSteers(rightSteers: boolean, x: number) {
  if (x < -0.22) return true;
  if (x > 0.22) return false;
  return rightSteers;
}

/** Progress of a capsize, 0 at the moment she goes over … 1 righted. */
export const capsizeProgress = (recover: number) => (recover > 0 ? Math.min(1, Math.max(0, 1 - recover / RECOVER_SECONDS)) : 1);

/** How far the sailor is out of the boat and in the water: 0 aboard … 1 afloat alongside. */
export function inWater(recover: number) {
  if (recover <= 0) return 0;
  const progress = capsizeProgress(recover);
  // Back in the cockpit while she is still well over, before the boom and sail swing up across it.
  return smoothstep(0.03, 0.3, progress) * (1 - smoothstep(0.5, 0.74, progress));
}

/**
 * The boat's roll while capsizing and righting, in game degrees (positive to starboard). The sim holds the
 * heel just past the spill angle; the model lays her right over and brings her back up.
 */
export function capsizeRoll(heel: number, recover: number) {
  const progress = capsizeProgress(recover);
  const start = Math.abs(heel);
  const total = progress < 0.3
    ? lerp(start, 86, smoothstep(0, 0.3, progress))
    : lerp(86, 0, smoothstep(0.45, 1, progress));
  return Math.sign(heel || 1) * total;
}

/** Where the sailor looks while sailing: the telltales, the next mark, then the leech and ahead. */
export type Glance = "telltales" | "mark" | "ahead";
export function glance(time: number): Glance {
  const t = ((time % 9) + 9) % 9;
  return t < 3.6 ? "telltales" : t < 6.4 ? "mark" : "ahead";
}

/**
 * Two times in three, a sailor due to look ahead has a look around instead: at the bank, another boat, whatever is
 * out there. How far round from where the chest faces, radians, and how far up or down; null when not looking about.
 */
export function lookAround(time: number): { turn: number; lift: number } | null {
  if (glance(time) !== "ahead") return null;
  const cycle = Math.floor(time / 9);
  const roll = (seed: number) => {
    const s = Math.sin(cycle * 12.9898 + seed) * 43758.5453;
    return s - Math.floor(s);
  };
  if (roll(1.7) > 0.67) return null;
  return { turn: (roll(4.1) < 0.5 ? -1 : 1) * (0.55 + 0.6 * roll(7.3)), lift: 0.16 * roll(9.9) - 0.06 };
}

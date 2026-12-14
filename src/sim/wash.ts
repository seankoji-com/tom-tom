import { courseMark, markPoint, offAxis, type Boat } from "./boat";
import { bearingTo, clamp, degrees, difference, radians, unit, type Point } from "./math";
import type { RaceState } from "./race";

export const SLOPE = 0.36;
export const SPACING = 2.6;
export const CRESTS = 3;
export const TRAIL = 55;
export const CLEAN_ANGLE = 15;
const wingAngle = 90 - degrees(Math.atan(SLOPE));

/** Keep legacy races unset and preserve every valid random draw exactly. */
export function normaliseTrafficRoll(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const fraction = value - Math.floor(value);
  return fraction === 1 ? 0 : fraction;
}

export interface Pass extends Point {
  kind: "Speedboat" | "Cruiser" | "RiverCat";
  leg: number;
  heading: number;
  speed: number;
  age: number;
  stern: number;
  seen: boolean;
  clean: boolean;
}

const traffic = {
  Speedboat: { speed: 9, angle: 90, stern: 3.5, ahead: 26 },
  Cruiser: { speed: 6.5, angle: -125, stern: 4.5, ahead: 26 },
  RiverCat: { speed: 8, angle: -90, stern: 9.5, ahead: 29 },
};

function crossing(boat: Boat, clearance: number): Pass {
  const kind = boat.leg === 1 ? "RiverCat" : boat.leg === 2 ? "Cruiser" : "Speedboat";
  const { speed, angle, stern, ahead: base } = traffic[kind];
  const ahead = base + clearance;
  const course = bearingTo(boat.x, boat.z, markPoint(courseMark(boat)));
  const heading = course + angle;
  const forward = unit(course), track = unit(heading);
  // Cross well ahead of the pack. Start the pass on leg entry, so a learner
  // who takes a minute to get through the gate still gets to see it.
  return {
    x: boat.x + forward.x * ahead - track.x * speed * 5,
    z: boat.z + forward.z * ahead - track.z * speed * 5,
    kind, leg: boat.leg, heading, speed, stern, age: 0, seen: false, clean: false,
  };
}

/** Signed turn needed to face the nearest arm of the V head-on. */
export function washTurn(pass: Pass, boat: Pick<Boat, "x" | "z" | "heading">) {
  const f = unit(pass.heading);
  const across = (boat.x - pass.x) * f.z - (boat.z - pass.z) * f.x;
  return difference(pass.heading + Math.sign(across) * wingAngle + 180, boat.heading);
}

/** In the motorboat's frame the crests are straight lines spreading out from its stern. */
export function washAt(pass: Pass, boat: Pick<Boat, "x" | "z" | "heading">) {
  const f = unit(pass.heading);
  const x = boat.x - pass.x, z = boat.z - pass.z;
  const back = -(x * f.x + z * f.z) - pass.stern;
  if (back < 0 || back > TRAIL) return null;
  const across = x * f.z - z * f.x;
  const inset = SLOPE * back - Math.abs(across);
  const crest = Math.round(inset / SPACING);
  if (crest < 0 || crest >= CRESTS) return null;
  const offset = inset - crest * SPACING;
  const strength = clamp((TRAIL - back) / 15, 0, 1) * clamp(1 - Math.abs(offset) / 1.2, 0, 1);
  if (!strength) return null;
  // Normal to the white line. Meeting the wave bow first gives pitch,
  // riding along its face gives roll and costs much more speed.
  const normal = pass.heading + Math.sign(across) * wingAngle;
  const angle = radians(normal - boat.heading);
  return { strength, offset, beam: Math.sin(angle), bow: -Math.cos(angle) };
}

export function stepTraffic(state: RaceState, dt: number) {
  const { boat } = state;
  if (!offAxis(boat.course) || state.countdown > 0) return;
  const scheduled = boat.leg % 2 === 0 || (boat.leg === 1 && state.riverCat);
  if (boat.phase === 1 && scheduled && boat.leg !== state.lastPass && !boat.finished) {
    // Old recordings retain their original crossings. New races vary each leg reproducibly.
    const roll = state.trafficRoll === undefined ? undefined : (state.trafficRoll + boat.leg * .618034) % 1;
    if (roll === undefined || boat.leg === 1 || roll < .75) {
      state.pass = crossing(boat, roll === undefined ? 0 : 4 + roll * 4);
    }
    state.lastPass = boat.leg;
  }
  const pass = state.pass;
  if (!pass) return;
  pass.age += dt;
  const f = unit(pass.heading);
  pass.x += f.x * pass.speed * dt;
  pass.z += f.z * pass.speed * dt;
  for (const b of [boat, ...state.rivals]) {
    b.trimPitch = 0;
    if (b.finished || b.recover > 0) continue;
    const hit = washAt(pass, b);
    if (!hit) continue;
    const { strength, offset, beam, bow } = hit;
    const pulse = Math.sin(offset * Math.PI / 1.2);
    b.trimPitch = 10 * bow * strength * pulse;
    b.heel += 100 * beam * pulse * strength * dt;
    b.speed -= Math.max(0, b.speed - 0.16) * strength * (0.07 + 0.83 * beam ** 2) * dt;
    if (b === boat && strength > 0.5 && !pass.seen) {
      pass.seen = true;
      pass.clean = bow >= Math.cos(radians(CLEAN_ANGLE));
      // A slow crossing can hit the last crest just as the powerboat leaves.
      state.washFeedback = { clean: pass.clean, until: boat.time + 3.5 };
      if (pass.clean) state.cleanCrossings++;
    }
  }
  if (pass.age > 5 + 76 / pass.speed) {
    state.pass = null;
    for (const b of [boat, ...state.rivals]) b.trimPitch = 0;
  }
}

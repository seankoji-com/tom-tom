import { courseMark, lineCentre, markPoint, offAxis, type Boat } from "./boat";
import { bearingTo, clamp, degrees, difference, distance, radians, unit, type Point } from "./math";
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

/** Deterministic [0, 1) draw from a race's trafficRoll, leg and channel. */
function trafficDraw(seed: number, leg: number, channel: number): number {
  const h = Math.imul(
    Math.floor(seed * 0x1000000) ^ Math.imul(leg + 1, 0x9e3779b1) ^ Math.imul(channel + 1, 0x85ebca6b),
    0x45d9f3b,
  );
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000;
}

/** Progress along the current leg from its start (0) to its mark (1). */
function legFraction(boat: Boat) {
  const { marks } = boat.course;
  const from = boat.leg === 0 ? lineCentre() : markPoint(marks[(boat.leg - 1) % marks.length]);
  const to = markPoint(courseMark(boat));
  const dx = to.x - from.x, dz = to.z - from.z;
  const len2 = Math.max(1, dx * dx + dz * dz);
  return clamp(((boat.x - from.x) * dx + (boat.z - from.z) * dz) / len2, 0, 1);
}

function crossing(
  boat: Boat,
  options?: { kind: Pass["kind"]; course?: number; ahead: number; angle: number; speed: number },
): Pass {
  const kind = options?.kind ?? (boat.leg === 1 ? "RiverCat" : boat.leg === 2 ? "Cruiser" : "Speedboat");
  const base = traffic[kind];
  const speed = options?.speed ?? base.speed;
  const angle = options?.angle ?? base.angle;
  const ahead = options?.ahead ?? base.ahead;
  const course = options?.course ?? bearingTo(boat.x, boat.z, markPoint(courseMark(boat)));
  const heading = course + angle;
  const forward = unit(course), track = unit(heading);
  return {
    x: boat.x + forward.x * ahead - track.x * speed * 5,
    z: boat.z + forward.z * ahead - track.z * speed * 5,
    kind, leg: boat.leg, heading, speed, stern: base.stern, age: 0, seen: false, clean: false,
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
  if (state.freeSail && !state.pass && state.tick % (35 * 60) === 60 * 4) {
    const kind = (["Speedboat", "RiverCat", "Cruiser"] as const)[Math.floor(state.tick / (35 * 60)) % 3];
    state.pass = crossing(boat, { ...traffic[kind], kind, course: boat.heading, ahead: Math.max(11, boat.speed * 8) });
  }
  if (!state.freeSail && boat.phase === 1 && boat.leg !== state.lastPass && !boat.finished) {
    if (state.trafficRoll === undefined) {
      // Old recordings retain their original crossings.
      const scheduled = boat.leg % 2 === 0 || (boat.leg === 1 && state.riverCat);
      if (scheduled) {
        state.pass = crossing(boat);
        state.lastPass = boat.leg;
      }
    } else if (!state.pass) {
      // New races vary which legs, where along the leg, which side, angle, distance and speed.
      const roll = state.trafficRoll;
      const ferry = boat.leg === 1 && state.riverCat;
      const scheduled = boat.leg === 0 || ferry || trafficDraw(roll, boat.leg, 0) < 0.65;
      if (!scheduled) {
        state.lastPass = boat.leg;
      } else {
        const triggerAt = ferry ? 0 : trafficDraw(roll, boat.leg, 1) * (boat.leg === 0 ? 0.35 : 0.45);
        if (legFraction(boat) >= triggerAt) {
          const distToMark = distance(boat.x, boat.z, markPoint(courseMark(boat)));
          if (!ferry && distToMark < 22) {
            state.lastPass = boat.leg;
          } else {
            const kind: Pass["kind"] = ferry ? "RiverCat"
              : boat.leg === 0 ? "Speedboat"
              : trafficDraw(roll, boat.leg, 2) < 0.65 ? "Speedboat" : "Cruiser";
            const side = ferry ? -1 : trafficDraw(roll, boat.leg, 3) < 0.5 ? 1 : -1;
            const angle = ferry ? -90
              : kind === "Speedboat" ? side * (56 + trafficDraw(roll, boat.leg, 4) * 24)
              : side * (138 + trafficDraw(roll, boat.leg, 4) * 16);
            const rawAhead = ferry ? 29 + trafficDraw(roll, boat.leg, 5) * 6 : 22 + trafficDraw(roll, boat.leg, 5) * 14;
            const ahead = ferry ? rawAhead : Math.min(rawAhead, Math.max(20, distToMark - 6));
            const speed = ferry ? 8
              : kind === "Speedboat" ? 8 + trafficDraw(roll, boat.leg, 6) * 2.5
              : 5.8 + trafficDraw(roll, boat.leg, 6) * 1.6;
            state.pass = crossing(boat, { kind, ahead, angle, speed });
            state.lastPass = boat.leg;
          }
        }
      }
    }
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

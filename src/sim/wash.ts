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

/** Each powerboat's default crossing, and its hull: `stern` is half its length, `beam` half its width (src/render/traffic.ts). */
const traffic = {
  Speedboat: { speed: 9, angle: 90, stern: 3.5, ahead: 26, beam: 1.1 },
  Cruiser: { speed: 6.5, angle: -125, stern: 4.5, ahead: 26, beam: 1.45 },
  RiverCat: { speed: 8, angle: -90, stern: 9.5, ahead: 29, beam: 2.9 },
};

/** Half the width of a powerboat's hull, metres. */
export const passBeam = (pass: Pick<Pass, "kind">) => traffic[pass.kind].beam;

/** Seconds a wrecked Sabot is shown flying apart before her race is over. */
export const WRECK_SECONDS = 4.5;
export const RESCUE_SECONDS = 11;
export const wreckDuration = (boat: Pick<Boat, "wreck">) =>
  boat.wreck?.kind === "RiverCat" ? RESCUE_SECONDS : WRECK_SECONDS;

/** Seconds after a wreck that a thrown sailor lands in the water: the helm is thrown up at 8.5 m/s, the crew at 10. */
export const splashdown = (crew: boolean) => 2 * (crew ? 10 : 8.5) / 9.8;

/**
 * A sailor thrown clear by a speedboat or cruiser swims back to the upturned hull and climbs onto it, there to sit
 * until rescued. `swim` (how far) and `climb` each run 0 to 1; `stroke` is how hard she is swimming, 0 while she
 * treads water at either end. The helm is up within the wreck's 4.5 seconds, the crew just after.
 */
export function climbing(age: number, crew: boolean) {
  const t = age - splashdown(crew);
  const along = clamp((t - 0.3) / 1.5, 0, 1);
  const up = clamp((t - 1.8) / 0.9, 0, 1);
  return {
    swim: along * along * (3 - 2 * along),
    climb: up * up * (3 - 2 * up),
    stroke: Math.min(1, 2.2 * Math.sin(Math.PI * along)),
  };
}

export function boarding(age: number, crew: boolean) {
  const t = clamp((age - (crew ? 6.3 : 5.5)) / 1.6, 0, 1);
  return t * t * (3 - 2 * t);
}
/** How hard a powerboat throws a Sabot it runs down, metres per second, and how fast that dies away (per second). */
const THROW_SPEED = 5.5;
const THROW_DECAY = 1.4;

/** One planned crossing on a course that brings out every powerboat: on which leg, how far along it, and what. */
export interface PlannedPass { leg: number; at: number; kind: Pass["kind"] }

/**
 * The crossings for a course with `allTraffic` (the full river course): a speedboat off the start, a cruiser
 * after the reach mark, then one crossing on each leg of the upriver loop, the RiverCat ferry among them, so
 * every kind of powerboat comes past. Where along each leg is drawn from the race's trafficRoll.
 */
export function trafficPlan(roll: number): PlannedPass[] {
  const at = (leg: number, channel: number, from: number, span: number) => from + trafficDraw(roll, leg, channel + 10) * span;
  const swap = trafficDraw(roll, 5, 20) < 0.5;
  return [
    { leg: 0, at: at(0, 0, 0.1, 0.25), kind: "Speedboat" },
    { leg: 2, at: at(2, 0, 0.1, 0.3), kind: "Cruiser" },
    { leg: 3, at: at(3, 0, 0.2, 0.35), kind: "RiverCat" },
    { leg: 4, at: at(4, 0, 0.2, 0.35), kind: "Speedboat" },
    { leg: 5, at: at(5, 0, 0.2, 0.35), kind: swap ? "Cruiser" : "Speedboat" },
    { leg: 6, at: at(6, 0, 0.2, 0.35), kind: swap ? "Speedboat" : "RiverCat" },
  ];
}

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

/** A randomised crossing of one kind, as new races draw them: which side, angle, distance and speed. */
function drawnCrossing(boat: Boat, kind: Pass["kind"], roll: number, key: number, distToMark: number): Pass {
  const ferry = kind === "RiverCat";
  const side = ferry ? -1 : trafficDraw(roll, key, 3) < 0.5 ? 1 : -1;
  const angle = ferry ? -90
    : kind === "Speedboat" ? side * (56 + trafficDraw(roll, key, 4) * 24)
    : side * (138 + trafficDraw(roll, key, 4) * 16);
  const rawAhead = ferry ? 29 + trafficDraw(roll, key, 5) * 6 : 22 + trafficDraw(roll, key, 5) * 14;
  const ahead = ferry ? rawAhead : Math.min(rawAhead, Math.max(20, distToMark - 6));
  const speed = ferry ? 8
    : kind === "Speedboat" ? 8 + trafficDraw(roll, key, 6) * 2.5
    : 5.8 + trafficDraw(roll, key, 6) * 1.6;
  return crossing(boat, { kind, ahead, angle, speed });
}

/**
 * Where a point is in a powerboat's frame: `along` toward its bow from the middle of the hull, `across` to its
 * starboard side.
 */
function passFrame(pass: Pass, x: number, z: number) {
  const f = unit(pass.heading);
  const dx = x - pass.x, dz = z - pass.z;
  return { along: dx * f.x + dz * f.z, across: dx * f.z - dz * f.x };
}

/** Half a Sabot's length, and the half-beam a powerboat's hull is widened by to meet her topsides. */
const SABOT_HALF = 1.1;
const SABOT_BEAM = 0.5;

/** Seconds of her run ahead of the bow that a powerboat's skipper watches for Sabots, and never less than 12 m. */
export const LOOKOUT_SECONDS = 4;

/**
 * True when a Sabot is in a powerboat's path ahead of her bow: close enough, and near enough her track, that the
 * skipper sounds the horn. A Sabot abeam or astern is no concern of hers.
 */
export function inPathAhead(pass: Pass, boat: Point) {
  const { stern, beam } = traffic[pass.kind];
  const { along, across } = passFrame(pass, boat.x, boat.z);
  const ahead = along - stern;
  return ahead > 0 && ahead < Math.max(12, pass.speed * LOOKOUT_SECONDS) && Math.abs(across) < beam + 3;
}

/** True when any part of the Sabot's hull is inside the powerboat's. */
export function runDown(pass: Pass, boat: Pick<Boat, "x" | "z" | "heading">) {
  const { stern, beam } = traffic[pass.kind];
  const bow = unit(boat.heading);
  for (const along of [-SABOT_HALF, 0, SABOT_HALF]) {
    const at = passFrame(pass, boat.x + bow.x * along, boat.z + bow.z * along);
    // The hull narrows to a point at the stem: half its beam at the bow.
    const width = beam * (at.along > stern * 0.5 ? 1 - 0.5 * (at.along - stern * 0.5) / (stern * 0.5) : 1);
    if (Math.abs(at.along) <= stern + SABOT_BEAM * 0.6 && Math.abs(at.across) <= width + SABOT_BEAM) return true;
  }
  return false;
}

/**
 * The Sabot is run down: thrown along the powerboat's course and away from its side, spinning, and out of the race.
 */
function wreck(state: RaceState, b: RaceState["boat"], pass: Pass) {
  const f = unit(pass.heading);
  const { across } = passFrame(pass, b.x, b.z);
  const out = Math.sign(across) || 1;
  // Thrown mostly the way the powerboat is going, and off to the side it hit her on.
  const push = { x: f.x * 0.8 + f.z * out * 0.6, z: f.z * 0.8 - f.x * out * 0.6 };
  const length = Math.hypot(push.x, push.z);
  b.wreck = { tick: state.tick, kind: pass.kind, push: { x: push.x / length, z: push.z / length }, spin: out * 220 };
  b.finished = true;
  b.finishTime = null;
  b.recover = 0;
  b.speed = 0;
  b.steer = 0;
  b.trimPitch = 0;
  if (b !== state.boat) {
    state.log.push({ tick: state.tick, text: `${b.entry?.name ?? b.entry?.number ?? "Sabot"} wrecked by ${pass.kind}.`,
      signal: "wreck", gybeBoat: state.rivals.indexOf(b) + 1 });
    return;
  }
  const text = `CRASH! ${pass.kind === "RiverCat" ? "The RiverCat" : "A " + pass.kind.toLowerCase()} ran you down. Your Sabot is wrecked. Race over!`;
  state.log.push({ tick: state.tick, text, signal: "wreck", gybeBoat: 0 });
  state.announcement = text;
  state.announcementTime = WRECK_SECONDS + 1;
  state.held.clear();
}

/** Moves a wrecked boat where she was thrown, slowing and spinning, for one step. */
export function driftWreck(b: Boat, tick: number, dt: number) {
  const w = b.wreck!;
  const age = (tick - w.tick) * dt;
  const fade = Math.exp(-THROW_DECAY * age);
  const speed = THROW_SPEED * fade;
  b.x += w.push.x * speed * dt;
  b.z += w.push.z * speed * dt;
  b.heading = (b.heading + w.spin * fade * dt + 360) % 360;
}

/**
 * How far a wrecked boat has been thrown `age` seconds after the hit, and how far round she has spun, in degrees
 * for a `spin` rate: the sum of driftWreck's steps, for drawing where she was struck.
 */
export const thrownDistance = (age: number) => THROW_SPEED * (1 - Math.exp(-THROW_DECAY * age)) / THROW_DECAY;
export const spunAngle = (age: number, spin: number) => spin * (1 - Math.exp(-THROW_DECAY * age)) / THROW_DECAY;

/** Seconds since a boat was wrecked, or null if she has not been. */
export function wreckAge(state: Pick<RaceState, "tick">, b: Pick<Boat, "wreck">) {
  return b.wreck ? (state.tick - b.wreck.tick) / 60 : null;
}

export function stepTraffic(state: RaceState, dt: number) {
  const { boat } = state;
  if (!offAxis(boat.course) || state.countdown > 0) return;
  if (state.freeSail && !state.pass && state.tick % (35 * 60) === 60 * 4) {
    const kind = (["Speedboat", "RiverCat", "Cruiser"] as const)[Math.floor(state.tick / (35 * 60)) % 3];
    state.pass = crossing(boat, { ...traffic[kind], kind, course: boat.heading, ahead: Math.max(11, boat.speed * 8) });
  }
  const plan = state.trafficPlan;
  if (plan && !state.freeSail && state.trafficRoll !== undefined && boat.phase === 1 && !boat.finished) {
    // Skip a crossing whose leg has already been sailed; wait for one still to come.
    while (plan.length && plan[0].leg < boat.leg) plan.shift();
    const next = plan[0];
    if (next && !state.pass && next.leg === boat.leg && legFraction(boat) >= next.at) {
      plan.shift();
      const distToMark = distance(boat.x, boat.z, markPoint(courseMark(boat)));
      if (next.kind === "RiverCat" || distToMark >= 22) {
        state.pass = drawnCrossing(boat, next.kind, state.trafficRoll, boat.leg * 4 + plan.length, distToMark);
        state.lastPass = boat.leg;
      }
    }
  } else if (!state.freeSail && boat.phase === 1 && boat.leg !== state.lastPass && !boat.finished) {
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
            state.pass = drawnCrossing(boat, kind, roll, boat.leg, distToMark);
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
    if (state.wrecks && (b === boat || (state.physics ?? 0) >= 2) && !b.finished && runDown(pass, b)) wreck(state, b, pass);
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

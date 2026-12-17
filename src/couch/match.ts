// Couch races: one or two players on the real river course with the game's own Sabot physics (updateBoat),
// rounding and finish rules (checkRaceProgress), hull and buoy contact, wind shadow and gust patches.
// Pure: no DOM. Stepped at the sim's fixed TICK by src/couch/index.ts.
import {
  coursePoint, coursePosition, finishPin, lapCourse, makeBoat, markPoint, raceProgress, SPRINT, startLine, steadyWind, updateBoat, waitingHeading,
  waitingPosition, type Boat, type BoatInput, type Course, type Wind,
} from "../sim/boat";
import type { FleetBoat } from "../sim/fleet";
import { gustFactor, gustField, type GustField } from "../sim/gusts";
import { checkBuoy, hullImpact } from "../sim/impact";
import { difference, wrap } from "../sim/math";
import { capsuleContact, lineSides, separate } from "../sim/rules";
import { windShadowAt } from "../sim/wind-shadow";
import { TICK, TICK_RATE } from "../sim/race";

export { TICK, TICK_RATE };

export type CourseId = "sprint" | "lap" | "laps2";
export interface CourseChoice { label: string; detail: string; course: Course; limit: number }
export const COURSES: Record<CourseId, CourseChoice> = {
  sprint: { label: "Sprint triangle", detail: "3 marks, about 2 minutes", course: SPRINT, limit: 420 },
  lap: { label: "River lap", detail: "4 marks, about 3 minutes", course: { ...lapCourse(1), fullCircuit: true }, limit: 600 },
  laps2: { label: "Two river laps", detail: "8 roundings, about 6 minutes", course: { ...lapCourse(2), fullCircuit: true }, limit: 900 },
};
export const COURSE_IDS = Object.keys(COURSES) as CourseId[];

export const COUNTDOWN = 10;
/** Once one boat finishes, the other has this long before she is marked did-not-finish. */
export const FINISH_WINDOW = 90;
/** Start lanes behind the line, as waitingPosition counts them. */
const LANES = [-2.4, 1.6];

export interface Racer {
  boat: Boat;
  fleet: FleetBoat;
  /** Over the line at the gun: she sails on but cannot start until she is back behind it. */
  recalled: boolean;
  shadow: number;
  message: string;
  messageUntil: number;
  /** The race tick she last touched the other boat, for the bump flash. */
  bumpTick: number;
}

export type RaceStatus = "countdown" | "racing" | "finished";

export interface CouchRace {
  courseId: CourseId;
  course: Course;
  wind: Wind;
  gusts: GustField | null;
  /** Fixed steps since the race was made; the gun goes at COUNTDOWN × TICK_RATE. */
  tick: number;
  status: RaceStatus;
  racers: Racer[];
  buoys: { x: number; z: number; radius: number }[];
  contacting: boolean;
  firstFinishTick: number | null;
}

export interface RaceSetup {
  courseId: CourseId;
  fleets: readonly FleetBoat[];
  gusts?: boolean;
  /** Gust pattern seed: a rematch can sail a fresh breeze. */
  seed?: number;
}

export function createCouchRace({ courseId, fleets, gusts = true, seed = 7 }: RaceSetup): CouchRace {
  const { course } = COURSES[courseId];
  const wind: Wind = { ...steadyWind };
  const racers = fleets.map((fleet, i): Racer => {
    const lane = fleets.length === 1 ? -0.4 : LANES[i] ?? 0;
    const boat = makeBoat(null, course);
    boat.carrySpeed = true;
    Object.assign(boat, waitingPosition(lane), {
      lane, heading: waitingHeading, speed: 0.35, weight: 0.42, tack: "starboard", boom: -boat.boom,
      trimState: "into wind", sheetLoad: 0, drive: 0, playerName: fleet.name,
    });
    return { boat, fleet, recalled: false, shadow: 0, message: "", messageUntil: 0, bumpTick: -999 };
  });
  return {
    courseId, course, wind, gusts: gusts ? gustField(seed, wind) : null, tick: 0, status: "countdown", racers,
    buoys: [
      ...[-1, 1].map((side) => ({ ...coursePoint(startLine.along, side * startLine.halfWidth), radius: 0.315 })),
      ...course.marks.map((mark) => ({ ...markPoint(mark), radius: 0.475 })),
      ...[finishPin(course)].filter((pin) => pin !== null).map((pin) => ({ ...pin, radius: 0.315 })),
    ],
    contacting: false,
    firstFinishTick: null,
  };
}

const GUN = COUNTDOWN * TICK_RATE;
/** Seconds to the gun, or 0 once it has gone. */
export const countdownLeft = (race: CouchRace) => Math.max(0, GUN - race.tick) / TICK_RATE;
/** Seconds since the gun (negative before it). */
export const raceClock = (race: CouchRace) => (race.tick - GUN) / TICK_RATE;

function say(race: CouchRace, racer: Racer, text: string, seconds = 2.6) {
  racer.message = text;
  racer.messageUntil = race.tick + seconds * TICK_RATE;
}

/** One fixed step. `inputs[i]` steers racer i. */
export function stepCouchRace(race: CouchRace, inputs: readonly BoatInput[], dt = TICK) {
  if (race.status === "finished") return;
  race.tick += 1;
  const { racers } = race;
  const counting = race.tick <= GUN;
  for (const racer of racers) {
    racer.shadow = 0;
    if (racer.boat.finished || racer.boat.recover > 0) continue;
    for (const other of racers) {
      if (other === racer || other.boat.finished || other.boat.recover > 0) continue;
      racer.shadow = Math.max(racer.shadow, windShadowAt(racer.boat, other.boat, race.wind.from));
    }
  }
  racers.forEach((racer, i) => {
    const { boat } = racer;
    const input = { ...(inputs[i] ?? { turn: 0, lean: 0 }) };
    const gust = gustFactor(race.gusts, boat.x, boat.z, race.tick * TICK);
    const local = gust * (1 - 0.55 * racer.shadow);
    const wind = local !== 1 ? { ...race.wind, speed: race.wind.speed * local } : race.wind;
    if (counting && Math.abs(difference(boat.heading, wind.from)) < 40) input.neutral = true;
    if (racer.recalled && lineSides(boat).mostForward <= 0) {
      racer.recalled = false;
      say(race, racer, "Clear! Now cross the line to start.");
    }
    const wasRecovering = boat.recover > 0;
    const before = coursePosition(boat);
    const event = updateBoat(boat, input, dt, wind, !counting && !racer.recalled);
    if (event) say(race, racer, event, event.includes("capsized") ? 1.9 : 2.6);
    finishOutward(race, racer, before, dt);
    if (!boat.finished && !wasRecovering && boat.recover <= 0) {
      // As in the race (stepSailor): the shadow takes drive, a gust or lull adds or takes some.
      if (racer.shadow) boat.speed -= Math.max(0, boat.speed - 0.16) * racer.shadow * 0.48 * dt;
      if (gust !== 1) boat.speed += Math.max(0, boat.speed - 0.16) * (gust - 1) * 0.6 * dt;
    }
  });
  contacts(race);
  if (race.tick === GUN) gun(race);
  if (race.tick > GUN) race.status = "racing";
  const finished = racers.filter((racer) => racer.boat.finished);
  if (finished.length && race.firstFinishTick === null) race.firstFinishTick = race.tick;
  const elapsed = raceClock(race);
  if (finished.length === racers.length || elapsed >= COURSES[race.courseId].limit ||
      (race.firstFinishTick !== null && (race.tick - race.firstFinishTick) / TICK_RATE >= FINISH_WINDOW)) {
    race.status = "finished";
  }
}

/**
 * A full river lap ends at the wing mark, on the start side of the line, so boats come home through the line the
 * way they started. The race only scores a finish sailed back in from the course side; the couch takes either.
 */
function finishOutward(race: CouchRace, racer: Racer, before: { along: number; across: number }, dt: number) {
  const { boat } = racer;
  // A course with a finish line of its own finishes only through that, in checkRaceProgress.
  if (boat.finished || boat.phase !== 2 || boat.recover > 0 || boat.course.finish) return;
  const after = coursePosition(boat);
  if (!(before.along < startLine.along && after.along >= startLine.along)) return;
  const fraction = (startLine.along - before.along) / (after.along - before.along);
  if (Math.abs(before.across + (after.across - before.across) * fraction) > startLine.halfWidth) return;
  boat.finished = true;
  boat.finishTime = boat.time - dt * (1 - fraction);
  say(race, racer, "Finished!");
}

function gun(race: CouchRace) {
  race.status = "racing";
  for (const racer of race.racers) {
    const { boat } = racer;
    for (const point of boat.wake) point.time -= boat.time;
    boat.time = 0;
    racer.recalled = lineSides(boat).mostForward > 0;
    say(race, racer, racer.recalled ? "Over early! Sail back behind the line, then start." : "Go! Cross between the line marks.",
      racer.recalled ? 4 : 2.4);
  }
}

function contacts(race: CouchRace) {
  for (const racer of race.racers) {
    race.buoys.forEach((buoy, i) => checkBuoy(racer.boat, buoy, buoy.radius, i, race.tick, i < 2 || i >= 2 + race.course.marks.length));
  }
  if (race.racers.length < 2) return;
  const [a, b] = race.racers;
  if (a.boat.finished || b.boat.finished) {
    race.contacting = false;
    return;
  }
  const contact = capsuleContact(a.boat, b.boat);
  if (!contact) {
    if (Math.hypot(a.boat.x - b.boat.x, a.boat.z - b.boat.z) > 2.55) race.contacting = false;
    return;
  }
  if (!race.contacting) {
    hullImpact(a.boat, b.boat, contact.normal, race.tick, false);
    a.bumpTick = b.bumpTick = race.tick;
    race.contacting = true;
  }
  separate(a.boat, b.boat, contact);
}

/** Racer indices in race order: finishers by time, then the rest by how far round the course they are. */
export function standings(race: CouchRace): number[] {
  const order = race.racers.map((_, i) => i);
  const key = (i: number) => {
    const { boat } = race.racers[i];
    return boat.finished ? 1e6 - (boat.finishTime ?? 0) : raceProgress(boat);
  };
  return order.sort((a, b) => key(b) - key(a) || a - b);
}

export interface RaceResult {
  /** Racer indices, winner first. */
  order: number[];
  /** Finish time in seconds after the gun, or null for did-not-finish. */
  times: (number | null)[];
  /** Index of the winner, or null when nobody finished or two finished together. */
  winner: number | null;
}

export function raceResult(race: CouchRace): RaceResult {
  const times = race.racers.map((racer) => racer.boat.finished ? racer.boat.finishTime : null);
  const order = standings(race);
  const finished = times.filter((time): time is number => time !== null);
  const best = finished.length ? Math.min(...finished) : null;
  const winners = best === null ? [] : times.flatMap((time, i) => time !== null && Math.abs(time - best) < 1e-6 ? [i] : []);
  return { order, times, winner: winners.length === 1 ? winners[0] : null };
}

/** Best of N between the players: a quick race is best of one. */
export interface Series { bestOf: number; wins: number[]; results: RaceResult[] }
export const createSeries = (bestOf: number, players = 2): Series => ({ bestOf, wins: Array(players).fill(0), results: [] });
export function recordSeries(series: Series, result: RaceResult): Series {
  const wins = series.wins.slice();
  if (result.winner !== null) wins[result.winner] += 1;
  return { ...series, wins, results: [...series.results, result] };
}
/** The series winner, once someone has won more than half the races. */
export function seriesWinner(series: Series): number | null {
  const needed = Math.floor(series.bestOf / 2) + 1;
  const index = series.wins.findIndex((wins) => wins >= needed);
  return index < 0 ? null : index;
}
/**
 * Whether the series is settled: someone has won it, or every race has been sailed. Drawn races do not count
 * towards best of three, so a run of dead heats still ends after bestOf + 2 races.
 */
export const seriesOver = (series: Series) => seriesWinner(series) !== null || series.results.length >= series.bestOf + 2;

// Ghosts: a time-trial run kept as a few frames a second, re-sailed beside the next player.

export const GHOST_STRIDE = 6;
const FIELDS = 5;
export interface Ghost {
  courseId: CourseId;
  name: string;
  sail: string;
  colour: string;
  /** Finish time, seconds after the gun. */
  time: number;
  /** x, z, heading, heel, boom for every GHOST_STRIDE-th race tick, from tick 0. */
  frames: number[];
}

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/** Call once per step after stepCouchRace. */
export function recordGhost(frames: number[], race: CouchRace, racer = 0) {
  if (race.tick % GHOST_STRIDE !== 0) return;
  const { boat } = race.racers[racer];
  frames.push(round(boat.x, 2), round(boat.z, 2), round(boat.heading, 1), round(boat.heel, 1), round(boat.boom, 3));
}

export interface GhostPose { x: number; z: number; heading: number; heel: number; boom: number }

export function sampleGhost(ghost: Pick<Ghost, "frames">, tick: number): GhostPose | null {
  const count = Math.floor(ghost.frames.length / FIELDS);
  if (!count) return null;
  const at = Math.max(0, tick / GHOST_STRIDE - 1);
  const i = Math.min(count - 1, Math.floor(at));
  const j = Math.min(count - 1, i + 1);
  const t = Math.min(1, at - i);
  const f = ghost.frames;
  const lerp = (field: number) => f[i * FIELDS + field] + (f[j * FIELDS + field] - f[i * FIELDS + field]) * t;
  const h0 = f[i * FIELDS + 2], h1 = f[j * FIELDS + 2];
  return { x: lerp(0), z: lerp(1), heading: wrap(h0 + difference(h1, h0) * t), heel: lerp(3), boom: lerp(4) };
}

/** A ghost from storage, or null if it is not a well-formed one for this course. */
export function decodeGhost(text: string | null, courseId: CourseId): Ghost | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as Partial<Ghost>;
    if (value.courseId !== courseId || typeof value.time !== "number" || !Number.isFinite(value.time) || value.time <= 0) return null;
    if (!Array.isArray(value.frames) || value.frames.length % FIELDS !== 0 || value.frames.length > 400_000 ||
        !value.frames.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
    return {
      courseId, time: value.time, frames: value.frames,
      name: String(value.name ?? "Best").slice(0, 40), sail: String(value.sail ?? "").slice(0, 8),
      colour: /^#[0-9a-f]{6}$/i.test(String(value.colour)) ? String(value.colour) : "#ffffff",
    };
  } catch {
    return null;
  }
}

/** The sprint's records moved to a new key when it got its own finish line: times on the old line do not compare. */
export const ghostKey = (courseId: CourseId) => `tomtom.couch.best.${courseId}${courseId === "sprint" ? ".v2" : ""}`;

export interface GhostStore { getItem(key: string): string | null; setItem(key: string, value: string): void }

export function loadBest(store: GhostStore | null, courseId: CourseId): Ghost | null {
  try {
    return decodeGhost(store?.getItem(ghostKey(courseId)) ?? null, courseId);
  } catch {
    return null;
  }
}

/** Keeps the ghost if it beats the stored best. Returns true when it became the new best. */
export function saveIfBest(store: GhostStore | null, ghost: Ghost): boolean {
  const best = loadBest(store, ghost.courseId);
  if (best && best.time <= ghost.time) return false;
  try {
    store?.setItem(ghostKey(ghost.courseId), JSON.stringify(ghost));
    return !!store;
  } catch {
    return false;
  }
}

/** m/s → knots, for the speed readout. */
export const knots = (speed: number) => speed * 1.94384;

export function formatTime(seconds: number | null) {
  if (seconds === null) return "DNF";
  const whole = Math.max(0, seconds);
  const minutes = Math.floor(whole / 60);
  const rest = whole - minutes * 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`;
}

export const ordinal = (place: number) => place === 1 ? "1st" : place === 2 ? "2nd" : place === 3 ? "3rd" : `${place}th`;

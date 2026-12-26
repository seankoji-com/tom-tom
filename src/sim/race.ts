// Race loop: countdown, player + rivals, announcements, placings.
// Ported from the prototype's sailingStep/startRace/racePlace (lines 1107-1306).
// Pure: no DOM, no Three.js. Stepped at a fixed rate by src/sim/loop.ts.
import {
  bestSeat, sheetForWind, checkRaceProgress, resetToCourse, coursePoint, finishPin, followMark, coursePosition, FORE_SPOT, lapCourse, markPoint, makeBoat, PROTOTYPE_COURSE, raceProgress, raceSeats, rivalEntries, sailOn, startLine, steadyWind,
  updateBoat, waitingHeading, waitingPosition, type Boat, type BoatInput, type Course, type RivalEntry, type Seats, type Wind,
} from "./boat";
import { fleetBoat, pickRivals, RIVALS, TOM_TOM, type FleetBoat } from "./fleet";
import type { Target } from "../challenges/course";
import { Highlights } from "./highlights";
import { classifyGybe, crashGybe, gybeRuleFor, lurch, LURCH, onRun, settleGybeRoll, settleLurch, type GybeSignal } from "./gybe";
import { KEY_KICK, latchCourse, setStartPose } from "./helm";
import { checkBuoy, hullImpact, rowerImpact, wreckImpact } from "./impact";
import { rowerContact, ROWING_LANES, rowingPose, rowingVelocity } from "./rowers";
import { difference, unit } from "./math";
import { fleetInput } from "./pilot";
import {
  advancePenalty, between, capsuleContact, dot, giveWay, inMarkZone, isTacking, lineSides,
  markRoom, needsPenaltyMarkClearance, PENALTY_CLEARANCE, ruleWords, separate, velocity, type MarkRoomLatch, type Penalty,
  type Rule,
} from "./rules";
import { createSeries, nextSeries, recordRace, seriesWind, SERIES_WINDS, type SeriesState } from "./series";
import { driftWreck, normaliseTrafficRoll, stepTraffic, trafficPlan, wreckDuration, type Pass, type PlannedPass } from "./wash";
import { windShadowAt } from "./wind-shadow";
import { gustFactor, gustField, KEEN, puff, type GustField } from "./gusts";

export const TICK_RATE = 60;
export const TICK = 1 / TICK_RATE;
export const COUNTDOWN_SECONDS = 15;
/** A club race is called off this long after the start, and ends this long after Tom Tom finishes. */
export const RACE_LIMIT = 900;
const FINISH_WINDOW = 150;
/**
 * Laps of the river course (four marks). Two laps take the autopilot about 350 s in a learn race and 360 to 430 s
 * in a club race; three laps took a club race about 600 s, with rivals still out when the race closed.
 */
export const LEARN_LAPS = 2;
export const CLUB_LAPS = 2;

/** Keys the sim understands. WASD = body weight, arrows = helm and mainsheet, c = centre rudder. */
/** Q/E turn the wind and Z/X change its strength, in the wind lab only; races ignore them. */
/** Simulation version of a race; see RaceOptions.physics. */
export type Physics = 2 | 3 | 4 | 5 | 6 | 7;
/** The version live races are sailed at. */
export const LIVE_PHYSICS: Physics = 7;
export type Key = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "w" | "a" | "s" | "d" | "c" | "q" | "e" | "z" | "x";
export const KEYS: readonly Key[] = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "w", "a", "s", "d", "c", "q", "e", "z", "x"];

export type InputEvent =
  /** `analogue`: from a stick or the touch tiller, which ask for a rudder angle (see applyEvent). */
  | { tick: number; type: "down"; key: Key; analogue?: boolean }
  | { tick: number; type: "up"; key: Key; analogue?: boolean }
  | { tick: number; type: "board" }
  | { tick: number; type: "assist"; assistance: Assistance };

export type Mode = "sailing" | "finished";
export type StartMode = "learn" | "club";
export type StartSignal = "warning" | "preparatory" | "one-minute" | "start" | "recall";
export interface RaceEvent {
  tick: number;
  text: string;
  signal?: StartSignal | GybeSignal | "wreck" | "rower-hit" | "tack" | "mark";
  /** Fleet index for a gybe, wreck or rower-collision signal. */
  gybeBoat?: number;
  /** Rowing lane index (0 or 1) for a rower-collision signal. */
  rower?: number;
  protest?: { boat: number; rule: Rule };
}
export type Assistance = "fun" | "club" | "expert";
export interface RaceOptions {
  /** Absent for historical recordings, whose helm and wind response must stay unchanged. */
  assistance?: Assistance;
  freeWind?: number;
  /** Older ghosts sailed through marks. Replay their original path from the stored controls. */
  buoyContacts?: boolean;
  /** One random draw per race. Older recordings omit it to keep their original crossings. */
  trafficRoll?: number;
  /** Decided once at launch, so replays and ghosts meet the same ferry. */
  riverCat?: boolean;
  player?: string;
  startMode?: StartMode;
  series?: SeriesState;
  /** The course to sail; by default laps of the river course (LEARN_LAPS or CLUB_LAPS). */
  course?: Course;
  /** Override the difficulty’s weather for scripted races and physics tests. */
  gusts?: boolean;
  /**
   * A learn race sails on after the sailor finishes until the rest of the fleet is home (or the finish window
   * closes), so every boat has a time for the time sheet. Without it, as in older recordings, it ends at her finish.
   */
  runOut?: boolean;
  /**
   * A powerboat that runs the sailor down wrecks her. Older recordings and ghosts were sailed before wrecks and
   * replay unchanged without it.
   */
  wrecks?: boolean;
  /**
   * Version 2 adds momentum through a tack and powerboat collisions for the fleet. Version 3 also makes a wrecked
   * hull solid and has the fleet steer round it. Version 4 makes a crash gybe only one the sailor could have
   * prevented, and a short knock (src/sim/gybe.ts GybeRule). Version 5 makes the rowing quads solid so colliding
   * with them knocks the Sabot back and makes the crew shout. Version 6 starts every boat already sailing toward
   * the line (src/sim/helm.ts), gives the helm a progressive feel and more bite when slow, keeps a little more room
   * between hulls, and makes a crash gybe lurch. Version 7 puts every race above Easy in the lee of the sails upwind
   * (castsShadows), gives the breeze on Hard its puffs (src/sim/gusts.ts puff) and lets the sailor bear away more
   * readily. Recordings replay at the version they were sailed.
   */
  physics?: Physics;
}
export interface SailorRules { recalled: boolean; tacking: boolean; penalty: Penalty | null }
type BoatFrame = Pick<Boat, "x" | "z" | "heading" | "speed" | "leeway" | "from" | "tack" | "phase" | "recover" | "finished">;
export interface RaceBoat extends Boat {
  /** Shadow from the strongest upwind sail, 0 (clear) to 1. See castsShadows. */
  windShadow: number;
  shadowedBy: number | null;
  gybeRoll: number;
  boomSide: number;
}
interface Encounter extends MarkRoomLatch {
  a: number;
  b: number;
  contacting: boolean;
  approach?: { boats: [BoatFrame, BoatFrame]; tick: number };
}

export interface RaceState {
  assistance?: Assistance;
  freeSail?: boolean;
  physics?: Physics;
  /** See RaceOptions.runOut and RaceOptions.wrecks. */
  runOut?: boolean;
  wrecks?: boolean;
  highlights?: Highlights;
  outing?: { visited: number[]; peak: number; gust: boolean; index: number; course: { targets: Target[] } };
  mode: Mode;
  startMode: StartMode;
  flags: { class: boolean; preparatory: boolean; recall: boolean };
  wind: Wind;
  trafficRoll?: number;
  riverCat: boolean;
  pass: Pass | null;
  /** Crossings still to come on a course that brings out every powerboat (Course.allTraffic). */
  trafficPlan?: PlannedPass[];
  lastPass: number;
  cleanCrossings: number;
  washFeedback: { clean: boolean; until: number } | null;
  /** Patches of stronger and weaker breeze, or null for a steady breeze everywhere (lessons, ladder runs). */
  gusts: GustField | null;
  gustOverride?: boolean;
  series: SeriesState | null;
  raceNumber: number;
  /** Number of fixed steps taken since the race was created. Tick 0 is the first countdown step. */
  tick: number;
  countdown: number;
  /** First legal hull crossing, in seconds after the start horn. */
  startTime: number | null;
  boat: RaceBoat;
  rivals: RaceBoat[];
  /** Indexed by fleet position: Tom Tom, then rivals in entry order. */
  sailors: SailorRules[];
  encounters: Encounter[];
  buoys: { x: number; z: number; radius: number }[];
  held: Set<Key>;
  announcement: string;
  announcementTime: number;
  /** Every announcement with the tick it was made on; used by replays and tests. */
  log: RaceEvent[];
}

/** Rivals in a club race. Six Sabots fit the 15 m start line. */
export const CLUB_RIVALS = 5;
/** Start lanes for club rivals: the prototype's three, then two more clear of Tom Tom's lane (−1.7). */
const CLUB_LANES = [-5.8, 2.7, 4.8, -3.9, 0.6];
/**
 * Where the whole club fleet waits for a start: three rows behind the line, each a queue across the course with
 * boats about 2.8 m apart, the second and third rows set between the gaps of the one in front. The front row
 * leaves room for the sailor's own lane (−1.7). Every lane is inside the 15 m line.
 */
const FLEET_SLOTS: readonly { lane: number; row: number }[] = [
  ...[-6.2, -3.9, 0.6, 2.8, 5, 7.2].map((lane) => ({ lane, row: 0 })),
  ...[-7, -5, -2.8, -0.6, 1.6, 3.8, 6].map((lane) => ({ lane, row: 1 })),
  ...[-6, -3.9, -1.7, 0.5, 2.7, 4.9, 7].map((lane) => ({ lane, row: 2 })),
];
/** Seeds for choosing which club boats race; fixed so recorded races replay against the same boats. */
const LEARN_SEED = 1;
const CLUB_SEED = 100;
/** Seed for the learn race's gust and lull patches. */
const LEARN_GUST_SEED = 3;

function asEntry(fleet: FleetBoat, lane: number, pace: number): RivalEntry {
  return { number: fleet.sail, colour: fleet.livery.sail, lane, pace, name: fleet.name, fleet };
}

/**
 * The rivals for a race, drawn from the real club fleet. Learn races keep the prototype's three
 * lanes and paces (so they match the 2D prototype), just with real boats in them. Club races
 * draw five boats at their own pace; the same five sail every race of a series, because series
 * results are indexed by fleet position, and the next series brings a new line-up.
 */
export function raceEntries(startMode: StartMode, seriesSeed = 1, player = TOM_TOM, legacy = false, fullFleet = false): RivalEntry[] {
  if (startMode === "learn" && fullFleet) {
    return pickRivals(LEARN_SEED, RIVALS.length, player).map((fleet, i) => {
      const { lane, row } = FLEET_SLOTS[i];
      return { ...asEntry(fleet, lane, fleet.pace), row };
    });
  }
  if (startMode === "learn") {
    return pickRivals(LEARN_SEED, rivalEntries.length, player).map((fleet, i) =>
      asEntry(fleet, rivalEntries[i].lane, rivalEntries[i].pace));
  }
  return pickRivals(CLUB_SEED + seriesSeed, CLUB_RIVALS, player, legacy).map((fleet, i) => asEntry(fleet, CLUB_LANES[i], fleet.pace));
}

/** Display name for a boat in the fleet: its club name, else its sail number, else Tom Tom. */
export const boatName = (boat: Boat) => boat.entry?.name ?? boat.entry?.number ?? boat.playerName ?? TOM_TOM.name;

function raceGusts(level: Assistance | undefined, course: Course, override: boolean | undefined,
  series: SeriesState | null, raceNumber: number, wind: Wind) {
  // Historical recordings have no difficulty and retain their original patch field.
  const enabled = override ?? (course !== PROTOTYPE_COURSE && (!level || level === "expert"));
  const seed = series ? (series.seed ?? 1) * 10 + raceNumber : LEARN_GUST_SEED;
  return enabled ? gustField(seed, wind) : null;
}

export function createRace({ assistance, freeWind, player, startMode = "learn", series: saved, course: given, buoyContacts = true, gusts, trafficRoll, riverCat = false, runOut, wrecks, physics }: RaceOptions = {}): RaceState {
  const club = startMode === "club";
  const course = given ?? lapCourse(club ? CLUB_LAPS : LEARN_LAPS);
  const activeSeries = !saved ? createSeries()
    : saved.results.length < SERIES_WINDS.length ? saved : nextSeries(saved);
  const series = club ? activeSeries : null;
  const breeze = series ? seriesWind(series) : steadyWind;
  const wind = assistance ? { ...breeze, speed: freeWind ?? breeze.speed, responsive: true } : breeze;
  const raceNumber = series ? series.results.length + 1 : 1;
  const selected = fleetBoat(player);
  const entries = freeWind ? [null] : [null, ...raceEntries(startMode, series?.seed, selected, series?.fleetVersion === 1, course.fullFleet)];
  const boats: RaceBoat[] = entries.map((entry) => makeBoat(entry, course)).map(boat => ({
    ...boat, carrySpeed: (physics ?? 0) >= 2, wind: wind.speed, from: wind.from, windShadow: 0, shadowedBy: null,
    gybeRoll: 0, boomSide: Math.sign(boat.boom),
  }));
  if (course !== PROTOTYPE_COURSE) {
    for (const boat of boats) Object.assign(boat, waitingPosition(boat.lane, boat.entry?.row), {
      heading: waitingHeading, speed: .35, weight: .42, tack: "starboard", boom: -boat.boom,
      boomSide: -1, trimState: "into wind", sheetLoad: 0, drive: 0,
    });
  }
  if ((physics ?? 0) >= 6) {
    for (const boat of boats) {
      // The new helm is the sailor's. Rivals keep theirs, so they round marks no faster and stay as beatable.
      if (!boat.entry) {
        boat.helm6 = true;
        if (physics! >= 7) boat.helm7 = true;
      }
      if (course === PROTOTYPE_COURSE || freeWind) continue;
      setStartPose(boat, wind.from, boat.lane, boat.entry?.row);
      boat.boomSide = Math.sign(boat.boom);
    }
  }
  boats[0].playerName = selected.name;
  if (freeWind) Object.assign(boats[0], { heading: wind.from + 90, phase: 1, tack: "port", speed: 1.4, sheet: sheetForWind(90) });
  const roll = normaliseTrafficRoll(trafficRoll);
  const encounters: Encounter[] = [];
  for (let a = 0; a < boats.length; a++) {
    for (let b = a + 1; b < boats.length; b++) encounters.push({ a, b, contacting: false, inside: undefined });
  }
  return {
    mode: "sailing", assistance, freeSail: !!freeWind, runOut, wrecks, physics,
    highlights: assistance && !freeWind ? new Highlights() : undefined,
    outing: freeWind ? { visited: [], peak: 0, gust: false, index: 0, course: { targets: [
      { kind: "gate", name: "First gate", x: 17, z: -11, heading: 120, halfWidth: 4 },
      { kind: "gate", name: "Second gate", x: 33, z: -29, heading: 138, halfWidth: 4 },
      { kind: "gate", name: "Third gate", x: 53, z: -30, heading: 93, halfWidth: 4 },
      { kind: "cap", name: "Lost cap", x: 72, z: -14, heading: 50 },
    ] } } : undefined,
    trafficRoll: roll, riverCat, pass: null,
    trafficPlan: course.allTraffic && !freeWind && roll !== undefined ? trafficPlan(roll) : undefined, lastPass: -1, cleanCrossings: 0, washFeedback: null,
    startMode,
    flags: { class: club, preparatory: false, recall: false },
    wind,
    // Each club race of a series has its own patches; the learn race always has the same ones, so its ghost matches.
    gustOverride: gusts,
    gusts: raceGusts(assistance, course, gusts, series, raceNumber, wind),
    series,
    raceNumber,
    tick: 0,
    countdown: freeWind ? 0 : course === PROTOTYPE_COURSE ? 2.7 : COUNTDOWN_SECONDS,
    startTime: null,
    boat: boats[0],
    rivals: boats.slice(1),
    sailors: boats.map(() => ({ recalled: false, tacking: false, penalty: null })),
    encounters,
    buoys: !buoyContacts || course === PROTOTYPE_COURSE ? [] : [
      ...[-1, 1].map(side => ({ ...coursePoint(startLine.along, side * startLine.halfWidth), radius: 0.315 })),
      ...course.marks.map(mark => ({ ...markPoint(mark), radius: 0.475 })),
      ...[finishPin(course)].filter((pin) => pin !== null).map((pin) => ({ ...pin, radius: 0.315 })),
    ],
    held: new Set(),
    announcement: "",
    announcementTime: 0,
    log: [],
  };
}

/** Applies one input event. Call before stepping the tick the event belongs to. */
export function applyEvent(state: RaceState, event: InputEvent) {
  if (state.mode !== "sailing" || state.boat.finished) return;
  if (event.type === "assist") {
    state.assistance = event.assistance;
    state.wind = { ...state.wind, from: steadyWind.from };
    state.gusts = raceGusts(event.assistance, state.boat.course, state.gustOverride, state.series, state.raceNumber, state.wind);
  } else if (event.type === "board") {
    if (!state.assistance) state.boat.boardRaised = !state.boat.boardRaised;
  } else if (event.type === "down") {
    const { boat } = state;
    if (event.key === "c") {
      if (boat.helm6) boat.centring = true;
      else boat.steer = 0;
    }
    if (boat.helm6 && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      boat.keyHelm = !event.analogue;
      // A key bites at once, so the smallest tap still moves the bow.
      if (boat.keyHelm && Math.abs(boat.steer) < KEY_KICK) boat.steer = event.key === "ArrowRight" ? KEY_KICK : -KEY_KICK;
      latchCourse(boat, event.key === "ArrowRight" ? 1 : -1,
        boat.keyHelm && !!state.assistance && state.assistance !== "expert");
    }
    state.held.add(event.key);
  } else {
    state.held.delete(event.key);
    // A stick reaches its requested angle by releasing a virtual steering key.
    // Its own return to neutral is recorded separately as a centre event.
    if (!event.analogue && state.assistance &&
        (event.key === "ArrowRight" || event.key === "ArrowLeft") &&
        !state.held.has("ArrowLeft") && !state.held.has("ArrowRight")) {
      if (state.boat.helm6) state.boat.centring = true;
      else state.boat.steer = 0;
    }
  }
}

const down = (state: RaceState, key: Key) => Number(state.held.has(key));

const foreScale = (state: RaceState) => state.boat.course === PROTOTYPE_COURSE ? 1 : FORE_SPOT;

/** The nine seats the weight keys reach in a race (see playerInput). */
export function playerSeats(state: RaceState): Seats {
  return raceSeats(state.boat, foreScale(state));
}

function playerInput(state: RaceState): BoatInput {
  const { boat, assistance, held } = state;
  const turn = down(state, "ArrowRight") - down(state, "ArrowLeft");
  const auto = assistance === "fun";
  const angle = Math.abs(difference(boat.from, boat.heading));
  const error = sheetForWind(angle) - boat.sheet;
  const seat = assistance ? bestSeat(boat, playerSeats(state)) : undefined;
  if (assistance && (angle > 125 || angle < 105)) boat.boardRaised = angle > 125;
  return {
    turn,
    // A zero lean keeps the race's assisted hike (windwardSide * 0.42); balance/hiking lessons sit amidships.
    lean: seat?.weight ?? (down(state, "d") - down(state, "a")),
    fore: seat?.fore ?? (down(state, "w") - down(state, "s")) * foreScale(state),
    sheet: auto ? (Math.abs(error) > .015 ? Math.sign(error) : 0)
      : down(state, "ArrowDown") - down(state, "ArrowUp"),
    center: held.has("c"),
  };
}

function boatFrame({ x, z, heading, speed, leeway, from, tack, phase, recover, finished, boom }: Boat) {
  return { x, z, heading, speed, leeway, from, tack, phase, recover, finished, boom };
}

/**
 * Whether a sail upwind takes the breeze from the boats behind it: always in a club race, and from physics 7 in any
 * other race above Easy.
 */
export const castsShadows = ({ startMode, physics, assistance, freeSail }: Pick<RaceState, "startMode" | "physics" | "assistance" | "freeSail">) =>
  startMode === "club" || (physics ?? 0) >= 7 && assistance !== "fun" && !freeSail;

function measureShadows(boats: RaceBoat[], from: number, on: boolean, club: boolean) {
  boats.forEach((boat, index) => {
    boat.windShadow = 0;
    boat.shadowedBy = null;
    // Outside club races a boat is left clear air until she has started: a learner's start is hard enough.
    if (!on || !club && boat.phase === 0 || boat.finished || boat.recover > 0) return;
    boats.forEach((other, source) => {
      if (index === source || other.finished || other.recover > 0) return;
      const strength = windShadowAt(boat, other, from);
      if (strength <= boat.windShadow) return;
      boat.windShadow = strength;
      boat.shadowedBy = source;
    });
  });
}

/** Steady gain above hull drift after updateBoat's approach and the two
 * local wind corrections below. Solve x = gain * (decay*x + 1-decay). */
export function localSpeedScale(gust: number, shadow: number) {
  const gain = (1 - shadow * 0.48 * TICK) * (1 + (gust - 1) * 0.6 * TICK);
  const decay = Math.exp(-1.18 * TICK);
  return gain * (1 - decay) / (1 - gain * decay);
}

function stepSailor(state: RaceState, boat: RaceBoat, index: number, before: ReturnType<typeof boatFrame>,
  input: BoatInput, dt: number, club: boolean) {
  const shadow = boat.windShadow;
  // The breeze where this boat is: a gust or lull patch, then the shadow of a sail upwind. A steady race wind
  // with no patch and no shadow is passed unchanged, so a steady race replays exactly as before.
  const patch = gustFactor(state.gusts, boat.x, boat.z, state.tick * TICK);
  const gust = state.gusts && (state.physics ?? 0) >= 7 ? (1 + KEEN * (patch - 1)) * puff(state.tick * TICK, boat.x, boat.z) : patch;
  const local = gust * (1 - 0.55 * shadow);
  const wind = local !== 1 ? { ...state.wind, speed: state.wind.speed * local } : state.wind;
  if (state.countdown > 0 && Math.abs(difference(boat.heading, wind.from)) < 40) input.neutral = true;
  if (boat.wreck) {
    driftWreck(boat, state.tick, dt);
    return "";
  }
  if (boat.finished) {
    sailOn(boat, dt);
    return "";
  }
  const track = !state.freeSail && !club && (boat.phase !== 0 || boat.course === PROTOTYPE_COURSE);
  const event = updateBoat(boat, input, dt, wind, track, state.freeSail);
  // From physics 4 a crash gybe is only one the sailor could have prevented (see GybeRule), and it is a short knock.
  const fair = (state.physics ?? 0) >= 4;
  const rule = gybeRuleFor(state.physics, state.assistance, index > 0);
  const gybe = !boat.finished && before.recover <= 0 && boat.recover <= 0 && !event.startsWith("Back")
    ? classifyGybe(before, boat, boat.boomSide, rule)
    : null;
  boat.boomSide = Math.sign(boat.boom) || boat.boomSide;
  if (boat.finished || boat.recover > 0 || before.recover > 0 || event.startsWith("Back")) {
    boat.gybeRoll = 0;
    return event;
  }
  // The prototype uses wind speed for sail loading and leeway. Add the lost drive here.
  if (!wind.responsive && shadow) boat.speed -= Math.max(0, boat.speed - 0.16) * shadow * 0.48 * dt;
  // Only legacy races need a separate drive correction for a patch:
  // about 18% faster in the strongest gust and 13% slower in the deepest lull once the speed settles.
  if (!wind.responsive && gust !== 1) boat.speed += Math.max(0, boat.speed - 0.16) * (gust - 1) * 0.6 * dt;
  // From physics 6 a crash gybe rolls her in a brief lurch that can be seen, and no harder.
  const lurching = (state.physics ?? 0) >= 6;
  if (gybe) {
    boat.gybeRoll = gybe === "crash-gybe" ? crashGybe(boat, before, dt, club && !fair) : 0;
    if (lurching && gybe === "crash-gybe") {
      boat.gybeRoll = Math.sign(boat.boom) * LURCH;
      lurch(boat);
    }
    // Advice the sailor can act on: how fast she turns never decides it, the sheet (and unassisted, her weight) does.
    announce(state, gybe === "gybe" ? "Gybe!" : state.assistance
      ? "Crash gybe! Sheet in before you gybe." : "Crash gybe! Sheet in and get your weight across as the boom comes over.",
      2.4, { signal: gybe, gybeBoat: index }, index === 0);
  } else if (boat.gybeRoll) {
    boat.gybeRoll = lurching ? settleLurch(boat, boat.gybeRoll, dt) : settleGybeRoll(boat, boat.gybeRoll, dt);
  }
  return event;
}

/**
 * Once the race is over, the boats that finished keep sailing away down the river behind the result card. Only
 * their picture moves: the race, its clock and its results stay as they closed.
 */
export function sailOnAfterRace(state: RaceState, dt = TICK) {
  if (state.mode !== "finished") return;
  for (const boat of [state.boat, ...state.rivals]) if (boat.finished && !boat.wreck) sailOn(boat, dt);
}

/** One fixed simulation step. */
export function stepRace(state: RaceState, dt = TICK) {
  state.tick += 1;
  if (state.mode !== "sailing") return;
  const club = state.startMode === "club";
  if (state.boat.course === PROTOTYPE_COURSE && state.countdown > 0) {
    state.countdown = Math.max(0, state.countdown - dt);
    if (state.countdown === 0) announce(state, "Go! Cross between the two line marks.", 2.4);
    return;
  }
  state.announcementTime -= dt;
  const { boat } = state;
  const boats = [boat, ...state.rivals];
  const before = boats.map(boatFrame);
  // A slow shift across the whole fleet, independent of the local gust patches.
  if (state.assistance === "expert" && state.gusts) {
    const seconds = state.tick * TICK;
    state.wind.from = steadyWind.from + 4 * Math.sin(seconds / 12) + 2 * Math.sin(seconds / 5);
  }
  measureShadows(boats, state.wind.from, castsShadows(state), club);
  const legBefore = boat.leg;
  const inputs = [playerInput(state), ...state.rivals.map((_, i) => fleetInput(state, i + 1, boats))];
  const events = boats.map((sailing, i) => stepSailor(state, sailing, i, before[i], inputs[i], dt, club));
  stepTraffic(state, dt);
  if ((state.physics ?? 0) >= 5) resolveRowers(state, boats);
  const event = events[0];
  if (!before[0].finished && before[0].tack !== boat.tack && !onRun(boat.heading, boat.from))
    announce(state, (boat.tack === "port" ? "Port" : "Starboard") + " tack.", 1.5, felt(state, "tack"));
  if (event) announce(state, event, event.includes(" capsized.") ? 1.9 : 2.4, boat.leg > legBefore ? felt(state, "mark") : undefined);
  if (state.outing) {
    const outing = state.outing;
    // Free sailing has no race to end: once the wreck has played out, the boatshed lends a new boat.
    if (boat.wreck && state.tick - boat.wreck.tick >= wreckDuration(boat) * TICK_RATE) {
      boat.wreck = undefined;
      boat.finished = false;
      resetToCourse(boat);
      announce(state, "A new boat from the boatshed! Keep well clear of the big boats.", 4);
    }
    outing.peak = Math.max(outing.peak, boat.speed);
    const target = outing.course.targets[outing.index];
    if (target && !boat.recover) {
      const axis = unit(target.heading);
      const forward = (boat.x - target.x) * axis.x + (boat.z - target.z) * axis.z;
      const old = (before[0].x - target.x) * axis.x + (before[0].z - target.z) * axis.z;
      const distance = Math.hypot(boat.x - target.x, boat.z - target.z);
      if (target.kind === "cap" ? distance < 2.5 : old <= 0 && forward > 0 && distance < target.halfWidth!) {
        outing.index++;
        announce(state, target.kind === "cap" ? "Found the skipper’s lost cap!" :
          outing.index === 3 ? "Slalom complete! Spot the lost cap near buoy 2." : "Gate " + outing.index + "! Aim for the next yellow pair.", 4);
      }
    }
    if (!outing.gust && boat.wind > state.wind.speed * 1.13 && boat.trimState === "drawing") {
      outing.gust = true;
      announce(state, "Nice! You caught a gust with the sail full.", 3);
    }
    for (const [index, mark] of boat.course.marks.entries()) {
      if (outing.visited.includes(index)) continue;
      const p = markPoint(mark);
      if (Math.hypot(p.x - boat.x, p.z - boat.z) < 5) {
        outing.visited.push(index);
        announce(state, outing.visited.length === boat.course.marks.length
          ? "All buoys found! Try riding a ferry wave." : "Found buoy " + (index + 1) + "!", 3);
      }
    }
    if (state.log.length > 64) state.log.splice(0, 32);
    return;
  }
  boats.forEach((sailing, i) => {
    const rules = state.sailors[i];
    const normal = !sailing.finished && sailing.recover <= 0 && before[i].recover <= 0 && events[i] !== "Back on the course.";
    rules.tacking = normal && isTacking(before[i].heading, sailing.heading, sailing.from, rules.tacking);
    if (!normal || !rules.penalty) return;
    if (!rules.penalty.cleared) {
      if (i > 0 && needsPenaltyMarkClearance(sailing)) return;
      rules.penalty.cleared = boats.every((other) => other === sailing || other.finished ||
        Math.hypot(other.x - sailing.x, other.z - sailing.z) >= PENALTY_CLEARANCE);
      if (!rules.penalty.cleared) return;
    }
    rules.penalty = advancePenalty(rules.penalty, difference(sailing.heading, before[i].heading));
    if (i === 0 && !rules.penalty) announce(state, "Turn complete. Back to racing!", 2.4);
  });
  // Learn scores the boat's own movement before checking for a capsize.
  // Contact can then push a hull across the line, even while it is being
  // righted. Check just this extra movement at the end of the same tick.
  const home = club ? [] : boats.filter(b => b.phase === 2 && !b.finished);
  const beforeContact = home.map(coursePosition);
  contacts(state, boats, before);
  if (state.countdown > 0) {
    stepStart(state, boats);
    return;
  }
  boats.forEach((sailing, i) => {
    const rules = state.sailors[i];
    if (rules.recalled && lineSides(sailing).mostForward <= 0) {
      rules.recalled = false;
      if (i === 0) announce(state, "You're back behind the line. Cross between the marks to start.", 3.5);
    }
    // Use the same leading edge for recalls and legal starts. A boat with
    // its bow on the line at the horn can earn a zero-second start.
    if (sailing.phase !== 0 || sailing.course === PROTOTYPE_COURSE || rules.recalled ||
        rules.penalty || sailing.recover || before[i].recover || events[i]) return;
    const from = lineSides(before[i]).mostForward, to = lineSides(sailing).mostForward;
    if (from > 0 || to <= 0) return;
    if (Math.abs(coursePosition(sailing).across) > startLine.halfWidth) {
      if (i === 0) announce(state, "You missed the line. Cross between the two line marks.", 3);
      return;
    }
    sailing.phase = 1;
    if (i === 0) {
      state.startTime = Math.max(0, boat.time - dt * to / (to - from));
      announce(state, "Started! Keep every orange mark to starboard.", 2.4);
    }
  });
  state.flags.recall = state.sailors.some(sailor => sailor.recalled);
  if (!club) {
    home.forEach((sailing, i) => {
      const leg = sailing.leg;
      const progress = checkRaceProgress(sailing, beforeContact[i], 0);
      if (sailing === boat && progress) announce(state, progress, 2.4, sailing.leg > leg ? felt(state, "mark") : undefined);
    });
    // Once the sailor is home the rest of the fleet sails on, so the time sheet has their times, until every boat
    // is in or the finish window closes. A wrecked boat is shown flying apart for a few seconds first.
    if (boat.finished && (!boat.wreck || state.tick - boat.wreck.tick >= wreckDuration(boat) * TICK_RATE)) {
      const home = boat.wreck ? (boat.wreck.tick - COUNTDOWN_SECONDS * TICK_RATE) * TICK : boat.finishTime ?? 0;
      const elapsed = (state.tick - COUNTDOWN_SECONDS * TICK_RATE) * TICK;
      if (!state.runOut || boats.every((sailing) => sailing.finished) || elapsed - home >= FINISH_WINDOW) finishRace(state, boats);
    }
    return;
  }
  const sailorLeg = boat.leg;
  boats.forEach((sailing, i) => {
    const rules = state.sailors[i];
    // Keep following her round the mark through the ticks that are not scored, so a penalty turn or a righting
    // cannot hide a half-turn of her track.
    if (rules.penalty || sailing.recover > 0 || before[i].recover > 0 || events[i]) followMark(sailing);
    if (before[i].phase === 0 || rules.recalled || rules.penalty || sailing.finished || sailing.recover > 0 || before[i].recover > 0 || events[i]) return;
    const progress = checkRaceProgress(sailing, coursePosition(before[i]), dt);
    if (i === 0 && progress) announce(state, progress, 2.4, sailing.leg > sailorLeg ? felt(state, "mark") : undefined);
    if (i === 0 && sailing.finished) state.held.clear();
  });
  state.highlights?.observe(state);
  const elapsed = (state.tick - COUNTDOWN_SECONDS * TICK_RATE) * TICK;
  // A wreck plays out before the race can close, even if she was the last boat out or the time limit comes.
  if (boat.wreck && state.tick - boat.wreck.tick < wreckDuration(boat) * TICK_RATE) return;
  if (boats.every((sailing) => sailing.finished) || elapsed >= RACE_LIMIT ||
      (boat.finishTime !== null && elapsed - boat.finishTime >= FINISH_WINDOW)) finishRace(state, boats);
}

function stepStart(state: RaceState, boats: Boat[]) {
  const club = state.startMode === "club";
  state.countdown = Math.max(0, COUNTDOWN_SECONDS * TICK_RATE - state.tick) * TICK;
  if (club && state.tick === 1) announce(state, "Sabot flag up. Sail behind the line and get ready.", 4, { signal: "warning", tick: 0 });
  if (club && state.countdown === 10) {
    state.flags.preparatory = true;
    announce(state, "P flag up. The preparatory signal.", 4, { signal: "preparatory" });
  }
  if (club && state.countdown === 5) {
    state.flags.preparatory = false;
    announce(state, "P flag down. Five seconds to go.", 1.5, { signal: "one-minute" });
  }
  if (state.countdown !== 0) return;
  state.flags.class = false;
  announce(state, "Go! Cross between the two line marks.", 2.4, { signal: "start" });
  boats.forEach((boat, i) => {
    for (const point of boat.wake) point.time -= boat.time;
    boat.time = 0;
    state.sailors[i].recalled = lineSides(boat).mostForward > 0;
  });
  state.flags.recall = state.sailors.some((sailor) => sailor.recalled);
  if (state.flags.recall) {
    const text = state.sailors[0].recalled
      ? "Over early! Sail all the way back behind the line, then start again."
      : "X flag up. A boat was over early and must come back.";
    announce(state, text, 4, { signal: "recall" });
  }
}

function contacts(state: RaceState, boats: Boat[], before: readonly BoatFrame[]) {
  for (const pair of state.encounters) {
    const a = boats[pair.a], b = boats[pair.b];
    const initialA = before[pair.a], initialB = before[pair.b];
    if (a.phase === 1 && b.phase === 1 && (inMarkZone(a) || inMarkZone(b))) {
      // Latch once per pair of legs: when either boat rounds and sails to another mark, decide again.
      if (pair.inside === undefined || pair.legs?.[0] !== a.leg || pair.legs?.[1] !== b.leg) {
        pair.inside = markRoom(a, b);
        pair.legs = [a.leg, b.leg];
      }
    } else {
      pair.inside = undefined;
      pair.legs = undefined;
    }
    const offset = between(a, b);
    const spacing = Math.hypot(offset.x, offset.z);
    if (spacing > 4.5) pair.approach = undefined;
    else if (!pair.approach || state.tick - pair.approach.tick > TICK_RATE * 3)
      pair.approach = { boats: [initialA, initialB], tick: state.tick };
    if (spacing > 2.55) pair.contacting = false;
  }
  for (const boat of boats) {
    // The small floating line pins (the start line's two, and a finish line's own after the marks) yield to the hull.
    // The moored turning marks deflect it.
    state.buoys.forEach((buoy, i) => checkBuoy(boat, buoy, buoy.radius, i, state.tick, i < 2 || i >= 2 + boat.course.marks.length));
    const reaction = boat.impact;
    if (reaction?.glareAt && state.tick - reaction.tick < 2 * TICK_RATE) {
      reaction.glareAt.x = state.boat.x;
      reaction.glareAt.z = state.boat.z;
    }
  }
  // Resolve chained pushes without charging a second foul once the hulls touch.
  for (let pass = 0; pass < 4; pass++) {
    let separated = false;
    for (const pair of state.encounters) {
      const a = boats[pair.a], b = boats[pair.b];
      // A wrecked hull is still in the way of a boat that is sailing; boats that have finished are not.
      if ((state.physics ?? 0) >= 3 && (a.wreck || b.wreck)) {
        const sailing = a.wreck ? b : a;
        if (sailing.finished) continue;
        const contact = capsuleContact(a, b);
        if (!contact) continue;
        const sign = sailing === a ? 1 : -1;
        const toWreck = { x: contact.normal.x * sign, z: contact.normal.z * sign };
        if (!pair.contacting) {
          wreckImpact(sailing, toWreck, state.tick);
          if (sailing === boats[0]) announce(state, "Bump! Steer around the wreck.", 2);
          pair.contacting = true;
        }
        sailing.x -= toWreck.x * (contact.depth + 0.0001);
        sailing.z -= toWreck.z * (contact.depth + 0.0001);
        separated = true;
        continue;
      }
      if (a.finished || b.finished) continue;
      const contact = capsuleContact(a, b);
      if (!contact) continue;
      if (!pair.contacting) {
        hullImpact(a, b, contact.normal, state.tick, pair.a === 0);
        foul(state, pair, before, boats);
      }
      separate(a, b, contact);
      separated = true;
    }
    if (!separated) break;
  }
  if ((state.physics ?? 0) >= 6) cushion(state, boats);
}

/** The room, each side, that physics 6 gently keeps between hulls, for the booms and sails that reach past them. */
const CUSHION = 0.3;

/**
 * Eases boats apart before their hulls meet, so rigs do not pass through each other in a crowded start or at a
 * mark. A boat that has finished is sailing on out of the race: she is stepped round, never pushed.
 */
function cushion(state: RaceState, boats: Boat[]) {
  for (const pair of state.encounters) {
    const a = boats[pair.a], b = boats[pair.b];
    if (a.wreck || b.wreck || a.recover > 0 || b.recover > 0 || a.finished && b.finished) continue;
    const contact = capsuleContact(a, b, CUSHION);
    if (!contact) continue;
    const push = contact.depth * Math.min(1, 4 * TICK) / (a.finished || b.finished ? 1 : 2);
    if (!a.finished) {
      a.x -= contact.normal.x * push;
      a.z -= contact.normal.z * push;
    }
    if (!b.finished) {
      b.x += contact.normal.x * push;
      b.z += contact.normal.z * push;
    }
  }
}

function foul(state: RaceState, pair: Encounter, before: readonly BoatFrame[], boats: Boat[]) {
  const a = boats[pair.a], b = boats[pair.b];
  const rulesA = state.sailors[pair.a], rulesB = state.sailors[pair.b];
  // Look just before contact so a stern hit can still be clear astern.
  const tacking = [rulesA.tacking, rulesB.tacking] as const;
  const initialA = { ...before[pair.a], tack: a.tack };
  const initialB = { ...before[pair.b], tack: b.tack };
  let ruling = giveWay(initialA, initialB, tacking, pair.inside);
  const rightOfWay = ruling.boat === 0 ? 1 : 0;
  if (ruling.rule !== 13 && ruling.rule !== 18 && changedIntoContact(pair, [a, b], rightOfWay, state.tick))
    ruling = giveWay(initialA, initialB, tacking, pair.inside, rightOfWay);
  const index = ruling.boat === 0 ? pair.a : pair.b;
  const sailor = state.sailors[index];
  const alreadyTurning = sailor.penalty !== null;
  pair.contacting = true;
  if (alreadyTurning) return;
  const club = state.startMode === "club";
  const enforced = club && state.assistance !== "fun";
  if (enforced) sailor.penalty = { direction: 0, degrees: 0, cleared: false };
  const name = boatName(boats[index]);
  const text = "Protest! " + ruleWords[ruling.rule] + " " + name + (enforced ? " owes a full turn." : " gets a warning.");
  announce(state, text, 4, { protest: { boat: index, rule: ruling.rule } }, pair.a === 0);
}

function changedIntoContact(pair: Encounter, boats: [Boat, Boat], rightOfWay: 0 | 1, tick: number) {
  if (!pair.approach) return false;
  const old = pair.approach.boats[rightOfWay];
  const now = boats[rightOfWay];
  const other = boats[rightOfWay === 0 ? 1 : 0];
  const seconds = (tick - pair.approach.tick + 1) * TICK;
  if (seconds > 3 || Math.abs(difference(now.heading, old.heading)) < 12) return false;
  const speed = velocity(old);
  const straight = { x: old.x + speed.x * seconds, z: old.z + speed.z * seconds, heading: old.heading };
  const shift = between(straight, now);
  if (dot(shift, between(straight, other)) <= 0 || Math.hypot(shift.x, shift.z) < 0.35) return false;
  return capsuleContact(straight, other) === null;
}

function resolveRowers(state: RaceState, boats: Boat[]) {
  const time = state.tick * TICK;
  const quads = ROWING_LANES.map((lane) => ({ pose: rowingPose(time, lane), velocity: rowingVelocity(time, lane) }));
  boats.forEach((boat, i) => {
    if (boat.finished || boat.wreck || boat.recover > 0) {
      boat.touchingRower = undefined;
      return;
    }
    let hitLane: number | undefined;
    for (let laneIndex = 0; laneIndex < quads.length; laneIndex++) {
      const quad = quads[laneIndex];
      const contact = rowerContact(boat, quad.pose);
      if (!contact) continue;
      hitLane = laneIndex;
      if (boat.touchingRower !== laneIndex) {
        rowerImpact(boat, quad.velocity, contact.normal, laneIndex, state.tick);
        announce(state, "Hey! Watch out for the rowers!", 2.5, { signal: "rower-hit", gybeBoat: i, rower: laneIndex }, i === 0);
      }
      boat.x -= contact.normal.x * (contact.depth + 0.001);
      boat.z -= contact.normal.z * (contact.depth + 0.001);
    }
    boat.touchingRower = hitLane;
  });
}

function finishRace(state: RaceState, boats: Boat[]) {
  state.mode = "finished";
  state.held.clear();
  if (state.series) state.series = recordRace(state.series, boats.map((boat) => boat.finishTime));
}

/** Marks a log entry the controller can feel, from physics 6: older recordings keep their logs as they were. */
const felt = (state: RaceState, signal: "tack" | "mark") => (state.physics ?? 0) >= 6 ? { signal } : undefined;

function announce(state: RaceState, text: string, seconds: number, details?: Partial<Omit<RaceEvent, "text">>, show = true) {
  if (show) {
    state.announcement = text;
    state.announcementTime = seconds;
  }
  state.log.push({ tick: state.tick, text, ...details });
}

export function racePlace(state: RaceState) {
  const { boat, rivals } = state;
  // Wrecked: out of the race, behind every boat still in it.
  if (boat.wreck) return 1 + rivals.filter((rival) => !rival.wreck).length;
  if (boat.finished)
    return 1 + rivals.filter((rival) => rival.finished && (rival.finishTime ?? Infinity) < (boat.finishTime ?? 0)).length;
  return 1 + rivals.filter((rival) => raceProgress(rival) > raceProgress(boat) + 0.001).length;
}

/** Runs a whole race headlessly from a tick-indexed input script. */
export function runScript(events: readonly InputEvent[], maxTicks = TICK_RATE * 600, options?: RaceOptions) {
  const state = createRace(options);
  const sorted = [...events].sort((a, b) => a.tick - b.tick);
  let next = 0;
  while (state.mode === "sailing" && state.tick < maxTicks) {
    while (next < sorted.length && sorted[next].tick <= state.tick) applyEvent(state, sorted[next++]);
    stepRace(state);
  }
  return state;
}

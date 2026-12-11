// Race loop: countdown, player + rivals, announcements, placings.
// Ported from the prototype's sailingStep/startRace/racePlace (lines 1107-1306).
// Pure: no DOM, no Three.js. Stepped at a fixed rate by src/sim/loop.ts.
import { makeBoat, raceProgress, rivalEntries, rivalInput, updateBoat, type Boat } from "./boat";

export const TICK_RATE = 60;
export const TICK = 1 / TICK_RATE;
export const COUNTDOWN_SECONDS = 2.7;

/** Keys the sim understands. WASD = body weight, arrows = helm and mainsheet, c = centre rudder. */
export type Key = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "w" | "a" | "s" | "d" | "c";
export const KEYS: readonly Key[] = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "w", "a", "s", "d", "c"];

export type InputEvent =
  | { tick: number; type: "down"; key: Key }
  | { tick: number; type: "up"; key: Key }
  | { tick: number; type: "board" };

export type Mode = "sailing" | "finished";

export interface RaceState {
  mode: Mode;
  /** Number of fixed steps taken since the race was created. Tick 0 is the first countdown step. */
  tick: number;
  countdown: number;
  boat: Boat;
  rivals: Boat[];
  held: Set<Key>;
  announcement: string;
  announcementTime: number;
  /** Every announcement with the tick it was made on; used by replays and tests. */
  log: { tick: number; text: string }[];
}

export function createRace(): RaceState {
  return {
    mode: "sailing",
    tick: 0,
    countdown: COUNTDOWN_SECONDS,
    boat: makeBoat(),
    rivals: rivalEntries.map(makeBoat),
    held: new Set(),
    announcement: "",
    announcementTime: 0,
    log: [],
  };
}

/** Applies one input event. Call before stepping the tick the event belongs to. */
export function applyEvent(state: RaceState, event: InputEvent) {
  if (state.mode !== "sailing") return;
  if (event.type === "board") {
    state.boat.boardRaised = !state.boat.boardRaised;
  } else if (event.type === "down") {
    if (event.key === "c") state.boat.steer = 0;
    state.held.add(event.key);
  } else {
    state.held.delete(event.key);
  }
}

const down = (state: RaceState, key: Key) => Number(state.held.has(key));

/** One fixed simulation step. */
export function stepRace(state: RaceState, dt = TICK) {
  state.tick += 1;
  if (state.mode !== "sailing") return;
  if (state.countdown > 0) {
    state.countdown = Math.max(0, state.countdown - dt);
    if (state.countdown === 0) announce(state, "Go! Cross between the two line marks.", 2.4);
    return;
  }
  const input = {
    turn: down(state, "ArrowRight") - down(state, "ArrowLeft"),
    lean: down(state, "d") - down(state, "a"),
    fore: down(state, "w") - down(state, "s"),
    sheet: down(state, "ArrowDown") - down(state, "ArrowUp"),
    center: state.held.has("c"),
  };
  state.announcementTime -= dt;
  const { boat } = state;
  const previousTack = boat.tack;
  const event = updateBoat(boat, input, dt);
  for (const rival of state.rivals) updateBoat(rival, rivalInput(rival), dt);
  if (previousTack !== boat.tack) announce(state, (boat.tack === "port" ? "Port" : "Starboard") + " tack.", 1.5);
  if (event) announce(state, event, event.startsWith("Tom Tom capsized") ? 1.9 : 2.4);
  if (boat.finished) {
    state.mode = "finished";
    state.held.clear();
  }
}

function announce(state: RaceState, text: string, seconds: number) {
  state.announcement = text;
  state.announcementTime = seconds;
  state.log.push({ tick: state.tick, text });
}

export function racePlace(state: RaceState) {
  const { boat, rivals } = state;
  if (boat.finished)
    return 1 + rivals.filter((rival) => rival.finished && (rival.finishTime ?? Infinity) < (boat.finishTime ?? 0)).length;
  return 1 + rivals.filter((rival) => raceProgress(rival) > raceProgress(boat) + 0.001).length;
}

/** Runs a whole race headlessly from a tick-indexed input script. */
export function runScript(events: readonly InputEvent[], maxTicks = TICK_RATE * 240) {
  const state = createRace();
  const sorted = [...events].sort((a, b) => a.tick - b.tick);
  let next = 0;
  while (state.mode === "sailing" && state.tick < maxTicks) {
    while (next < sorted.length && sorted[next].tick <= state.tick) applyEvent(state, sorted[next++]);
    stepRace(state);
  }
  return state;
}

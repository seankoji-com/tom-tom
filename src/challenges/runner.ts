import { liveryKey, type FleetBoat } from "../sim/fleet";
import { applyEvent, createRace, TICK, type InputEvent, type Key } from "../sim/race";
import { PROTOTYPE_COURSE, updateBoat, windwardSide, type BoatInput } from "../sim/boat";
import { checkBuoy } from "../sim/impact";
import { clamp, distance, type Point } from "../sim/math";
import { firstSail, lessonInput } from "./first";
import { points } from "./points";
import { brakes } from "./brakes";
import { irons } from "./irons";
import { tacks } from "./tacks";
import { hiking } from "./hiking";
import { rules } from "./rules";
import { offset, type Challenge, type LessonOptions, type LessonStep, type Outcome } from "./course";
import { tackLesson } from "./tack-lesson";
import { windLab } from "./wind-lab";
import { gybeLesson } from "./gybe-lesson";
import { balanceLessons } from "./balance";

/** Coached lessons, in the order the lessons menu lists them. They earn no ladder stars. */
export const lessons: Challenge[] = [tackLesson, windLab, gybeLesson, ...balanceLessons];

// A controlled-gybe course goes between tacks and hiking once M5c is available.
// Progress is keyed by stable course IDs so inserting it won't move anyone's stars.
const slots: (Challenge | null)[] = [points, brakes, irons, tacks, null, hiking, rules];
export const challenges = slots.filter((course): course is Challenge => course !== null);

/** Record releases on the paused tick, including a keydown queued just before opening the menu.
 * Going back to the race must produce the same helm position in its replay and ghost. */
export function releaseHelm(held: ReadonlySet<Key>, queued: readonly InputEvent[], tick: number): InputEvent[] {
  const keys = new Set(held);
  for (const e of queued) {
    if (e.type === "down") keys.add(e.key);
    if (e.type === "up") keys.delete(e.key);
  }
  return [...keys].map(key => ({ tick, type: "up", key }));
}

/** Seat positions across the boat for notched weight: hiked to port … hiked to starboard. */
export const SIDE_NOTCHES: readonly number[] = [-1, -0.42, 0, 0.42, 1];
/** Seat positions along the boat for notched weight: right aft … well forward. */
export const FORE_NOTCHES: readonly number[] = [-0.85, -0.35, 0, 0.35];

export class ChallengeRun {
  readonly state;
  readonly course;
  readonly rivals;
  readonly options: LessonOptions;
  index = 0;
  stars: number | null = null;
  line = "";
  lineUntil = 0;
  /** True while a guided checkpoint holds the boat until its control is used. */
  waiting = false;
  /** Coached lessons: which side the sailor sits (seat weight), or the seat notches (notched weight). */
  seat = 1;
  sideNotch = 2;
  foreNotch = 2;
  /** Answers to the lesson's prediction questions by step: 0 or 1, or null when skipped. */
  readonly predictions = new Map<number, 0 | 1 | null>();
  private events: InputEvent[] = [];
  private cursor = 0;
  private readonly scripted: boolean;

  constructor(readonly challenge: Challenge, script: readonly InputEvent[] = [], player?: FleetBoat,
    options: Partial<LessonOptions> = {}) {
    this.state = createRace({ player: player && liveryKey(player), course: PROTOTYPE_COURSE });
    this.scripted = script.length > 0;
    this.options = { side: challenge.coached?.mirror ? options.side ?? 1 : 1, guided: options.guided ?? true };
    const s = this.state;
    s.countdown = 0;
    // Lessons and challenges sail in a steady breeze: no gust or lull patches.
    s.gusts = null;
    s.wind = { ...s.wind, speed: challenge.wind ?? s.wind.speed };
    s.boat.wind = s.wind.speed;
    this.rivals = s.rivals.slice(0, challenge.rivals ?? 0);
    // Keep the audio mixer's fixed voice slots silent for boats off this course.
    for (const boat of s.rivals.slice(this.rivals.length)) boat.finished = true;
    this.course = challenge.build(s, this.options);
    this.seat = windwardSide(s.boat);
    this.sideNotch = SIDE_NOTCHES.indexOf(nearest(SIDE_NOTCHES, s.boat.weight));
    this.foreNotch = FORE_NOTCHES.indexOf(nearest(FORE_NOTCHES, s.boat.fore));
    this.events = [...script].sort((a, b) => a.tick - b.tick);
  }
  input(event: InputEvent) { if (!this.scripted && this.stars === null) this.events.push(event); }
  pause() {
    if (!this.scripted) this.events.push(...releaseHelm(this.state.held, this.events.slice(this.cursor), this.state.tick));
  }
  get lesson() { return this.challenge === firstSail; }
  /** A coached lesson (tack, gybe, wind, balance): untimed, with steps and no ladder stars. */
  get coached() { return this.course.steps !== undefined; }
  get stepInfo(): LessonStep | undefined { return this.course.steps?.[this.index]; }
  get target() { return this.course.targets[this.index]; }
  /** Where the guide points: the next target, or a lesson step's goal. */
  get goal(): Point | undefined { return this.course.goal ? this.course.goal(this.index) : this.target; }
  /** The prediction question the guided lesson is waiting on, if any. Scripted replays never ask. */
  get question() {
    const p = this.stepInfo?.predict;
    return p && this.options.guided && !this.scripted && this.stars === null && !this.predictions.has(this.index) ? p : undefined;
  }
  /** Answers (or, with null, skips) the current step's prediction. */
  predict(choice: 0 | 1 | null) { if (this.question) this.predictions.set(this.index, choice); }
  step() {
    if (this.stars !== null) return;
    const s = this.state, boat = s.boat;
    let centreTap = false;
    const pressed = new Set<Key>();
    const frozen = this.question !== undefined;
    while (this.cursor < this.events.length && this.events[this.cursor].tick <= s.tick) {
      const event = this.events[this.cursor++];
      applyEvent(s, event);
      if (event.type === "down") pressed.add(event.key);
      if (this.lesson && event.type === "down" && event.key === "c") centreTap = true;
    }
    const axis = (positive: Key, negative: Key) => Number(s.held.has(positive)) - Number(s.held.has(negative));
    // A zero lean requests the race's assisted hike. In the hiking game release means sit amidships.
    let input: BoatInput = { turn: axis("ArrowRight", "ArrowLeft"), lean: axis("d", "a") ||
      (this.challenge.manualWeight ? Number.EPSILON : 0), sheet: axis("ArrowDown", "ArrowUp"),
      fore: axis("w", "s"), center: centreTap || s.held.has("c") };
    if (this.lesson) {
      const guided = lessonInput(this.index, boat, input);
      if (this.cursor) { this.events.splice(0, this.cursor); this.cursor = 0; }
      if (!guided) return;
      input = guided;
    }
    if (this.coached) {
      if (frozen) { this.waiting = false; return; }
      input = this.weigh(input, pressed);
      const controls = { input, pressed, held: s.held };
      // A guided checkpoint holds the clock, so a recent line would never expire: the HUD shows the step's
      // instruction while it waits (see `waiting`).
      this.waiting = !!(this.options.guided && this.stepInfo?.wait?.(controls));
      if (this.waiting) return;
      if (this.course.drive) input = this.course.drive(this.index, controls, TICK);
    }
    const before = { x: boat.x, z: boat.z, heading: boat.heading };
    ++s.tick;
    const reset = updateBoat(boat, input, TICK, s.wind, false);
    const roam = this.course.roam;
    if (!reset && roam && distance(boat.x, boat.z, roam.at) > roam.radius) {
      boat.x = roam.at.x;
      boat.z = roam.at.z;
      boat.wake.length = 0;
    }
    if (!reset) {
      if (this.course.buoy) checkBuoy(boat, this.course.buoy, 0.73, -1, s.tick);
      this.course.buoys?.forEach((p, i) => checkBuoy(boat, p, 0.73, -2 - i, s.tick));
      this.course.targets.forEach((gate, i) => {
        if (i < this.index || gate.kind !== "gate") return;
        for (const sign of [-1, 1]) {
          const pin = offset(gate, gate.heading + 90, sign * gate.halfWidth!);
          checkBuoy(boat, pin, 0.46, 2 * i + Number(sign > 0), s.tick, true);
        }
      });
    }
    const edge: Outcome | undefined = reset ? { fail: "Let's launch again. Press R for another go." } :
      this.course.check(this.index, { before, input });
    if (edge?.relaunch) this.seat = windwardSide(boat);
    if (edge?.collect) {
      const answer = this.predictions.get(this.index), asked = this.course.steps?.[this.index]?.predict;
      this.index++;
      this.line = edge.collect + (asked && answer != null
        ? answer === asked.answer ? " You predicted that!" : " Not what you guessed? Now you've seen it." : "");
      this.lineUntil = s.tick + (this.coached ? 240 : 90);
    }
    if (edge?.stars) this.stars = edge.stars;
    else if (edge?.fail || s.tick >= this.challenge.seconds * 60) {
      this.stars = 0;
      this.line = edge?.fail ?? "Time's up! Try that run again.";
    }
    if (this.stars !== null) { s.mode = "finished"; s.held.clear(); }
  }
  /** Coached lessons read the weight keys as seat moves (see WeightControl). */
  private weigh(input: BoatInput, pressed: ReadonlySet<Key>): BoatInput {
    const control = this.challenge.coached?.weight, held = this.state.held;
    if (control === "seat") {
      if (pressed.has("a")) this.seat = -1;
      if (pressed.has("d")) this.seat = 1;
      const hiking = held.has(this.seat < 0 ? "a" : "d");
      return { ...input, lean: this.seat * (hiking ? 1 : 0.42) };
    }
    if (control === "notches") {
      const move = (notch: number, up: Key, down: Key, size: number) =>
        clamp(notch + Number(pressed.has(up)) - Number(pressed.has(down)), 0, size - 1);
      this.sideNotch = move(this.sideNotch, "d", "a", SIDE_NOTCHES.length);
      this.foreNotch = move(this.foreNotch, "w", "s", FORE_NOTCHES.length);
      // Exactly amidships still has to be asked for, or updateBoat would hike the sailor out.
      return { ...input, lean: SIDE_NOTCHES[this.sideNotch] || Number.EPSILON, fore: FORE_NOTCHES[this.foreNotch] };
    }
    return input;
  }
}

function nearest(values: readonly number[], value: number) {
  return values.reduce((best, v) => Math.abs(v - value) < Math.abs(best - value) ? v : best);
}

import { applyEvent, createRace, TICK, type InputEvent, type Key } from "../sim/race";
import { updateBoat, type BoatInput } from "../sim/boat";
import { points } from "./points";
import { brakes } from "./brakes";
import { irons } from "./irons";
import { tacks } from "./tacks";
import { hiking } from "./hiking";
import { rules } from "./rules";
import type { Challenge } from "./course";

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

export class ChallengeRun {
  readonly state = createRace();
  readonly course;
  readonly rivals;
  index = 0;
  stars: number | null = null;
  line = "";
  lineUntil = 0;
  private events: InputEvent[] = [];
  private cursor = 0;
  private readonly scripted: boolean;

  constructor(readonly challenge: Challenge, script: readonly InputEvent[] = []) {
    this.scripted = script.length > 0;
    const s = this.state;
    s.countdown = 0;
    s.wind = { ...s.wind, speed: challenge.wind ?? s.wind.speed };
    s.boat.wind = s.wind.speed;
    this.rivals = s.rivals.slice(0, challenge.rivals ?? 0);
    // Keep the audio mixer's fixed voice slots silent for boats off this course.
    for (const boat of s.rivals.slice(this.rivals.length)) boat.finished = true;
    this.course = challenge.build(s);
    this.events = [...script].sort((a, b) => a.tick - b.tick);
  }
  input(event: InputEvent) { if (!this.scripted && this.stars === null) this.events.push(event); }
  pause() {
    if (!this.scripted) this.events.push(...releaseHelm(this.state.held, this.events.slice(this.cursor), this.state.tick));
  }
  get target() { return this.course.targets[this.index]; }
  step() {
    if (this.stars !== null) return;
    const s = this.state, boat = s.boat;
    while (this.cursor < this.events.length && this.events[this.cursor].tick <= s.tick)
      applyEvent(s, this.events[this.cursor++]);
    const axis = (positive: Key, negative: Key) => Number(s.held.has(positive)) - Number(s.held.has(negative));
    // A zero lean requests the race's assisted hike. In the hiking game release means sit amidships.
    const input: BoatInput = { turn: axis("ArrowRight", "ArrowLeft"), lean: axis("d", "a") ||
      (this.challenge.manualWeight ? Number.EPSILON : 0), sheet: axis("ArrowDown", "ArrowUp"),
      fore: axis("w", "s"), center: s.held.has("c") };
    const before = { x: boat.x, z: boat.z, heading: boat.heading };
    ++s.tick;
    const reset = updateBoat(boat, input, TICK, s.wind, false);
    const edge = reset ? { fail: "Let's launch again. Press R for another go." } :
      this.course.check(this.index, { before, input });
    if (edge?.collect) {
      this.index++;
      this.line = edge.collect;
      this.lineUntil = s.tick + 90;
    }
    if (edge?.stars) this.stars = edge.stars;
    else if (edge?.fail || s.tick >= this.challenge.seconds * 60) {
      this.stars = 0;
      this.line = edge?.fail ?? "Time's up! Try that run again.";
    }
    if (this.stars !== null) { s.mode = "finished"; s.held.clear(); }
  }
}

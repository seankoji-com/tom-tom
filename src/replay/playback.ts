import { applyEvent, createRace, stepRace, type InputEvent, type RaceOptions, type RaceState } from "../sim/race";

/**
 * Something drawn from the race that carries on from one tick to the next, as the sailors' poses do. A
 * Playback shows it the race in order, so that at any tick it stands as it would had the race been sailed
 * there: the opening state first, then the state after every step.
 */
export interface Follower {
  see(state: RaceState): void;
  /**
   * Asked ahead of a jump, in place of being shown every tick on the way. If the follower kept how it stood
   * at some tick from `from` to `to`, it puts itself back as it stood at the latest such tick and returns that
   * tick, and is next shown the tick after it. Otherwise it returns undefined and is shown every tick.
   */
  resume?(from: number, to: number): number | undefined;
}

/**
 * Re-simulates a recorded race. Pass the same RaceOptions the live race used (start mode, series),
 * or a club race would be replayed as a learn race. Events at the same tick keep capture order.
 */
export class Playback {
  state;
  private next = 0;
  private readonly events: InputEvent[];
  constructor(events: readonly InputEvent[], private readonly options: RaceOptions = {}, private readonly follower?: Follower) {
    this.events = [...events].sort((a, b) => a.tick - b.tick);
    this.state = createRace(this.options);
    this.follower?.see(this.state);
  }
  step() {
    if (this.advance()) this.follower?.see(this.state);
  }
  /** One tick of the race, unseen by the follower. False when the race is over and nothing moved. */
  private advance() {
    if (this.state.mode !== "sailing") return false;
    while (this.next < this.events.length && this.events[this.next].tick <= this.state.tick)
      applyEvent(this.state, this.events[this.next++]);
    stepRace(this.state);
    return true;
  }
  seek(tick: number) {
    const back = tick < this.state.tick;
    // Going back, the race is sailed again from its opening; the follower picks up from where it can.
    const resumed = this.follower?.resume?.(back ? 1 : this.state.tick + 1, tick - 1);
    if (back) {
      this.state = createRace(this.options);
      this.next = 0;
      if (resumed === undefined) this.follower?.see(this.state);
    }
    while (this.state.tick < tick && this.state.mode === "sailing") {
      if (resumed !== undefined && this.state.tick < resumed) this.advance();
      else this.step();
    }
  }
}

// Keeps the sailors in the boat models posed for the race being shown, tick by tick.
//
// A sailor's pose carries on from the tick before (see ./sabot/sailor-rig.ts), so the models are posed once
// for every sim tick, in order, and never by rendered frame: what is drawn at a tick is then the same at any
// display rate. A replay has to land on that same pose wherever it is taken to. So while a race is sailed,
// how every sailor stood is kept at every MARK_TICKS-th tick, and a replay jumping about picks up from the
// nearest retained mark and poses the ticks from there, as live play did.
import type { Follower } from "../replay/playback";
import type { Boat } from "../sim/boat";
import type { RaceState } from "../sim/race";

/** What the track drives of a boat model (see BoatView in ./boat.ts). */
export interface Posable<Memory = unknown> {
  /** Poses the sailors for a sim tick, carrying on from the tick before. */
  step(boat: Boat, tick: number): void;
  /** Forgets the poses so far. */
  restart(): void;
  /** How the sailors stand, to be put back later. */
  remember(): Memory;
  /** Whether `recall` can put this back: it was remembered by the same sailors as are in the model now. */
  recalls(memory: Memory): boolean;
  recall(memory: Memory): void;
}

/** Ticks between the marks kept of a race (2 s). Thin these in very long races. */
export const MARK_TICKS = 120;

export class PoseTrack {
  /** The race last posed for by `sail`, and its tick. */
  private sailed: RaceState | null = null;
  private tick = -1;
  /** The race the marks are of, and how the models stood at each marked tick of it. */
  private marked: RaceState | null = null;
  private suspended?: { tick: number; memories: unknown[] };
  private interval = MARK_TICKS;
  private readonly marks = new Map<number, unknown[]>();

  /** @param models the boat models as they are now: the race's own boat first, then its rivals in order */
  constructor(private readonly models: () => readonly Posable[]) {}

  /**
   * Poses the models for the tick a race being sailed has reached. Call it after every sim step, and again
   * whenever another race may have come on: the same tick of the same race is posed once. The sailors of
   * another race than the last start afresh.
   * @param replayable the race can be replayed (see `replay`), so marks are kept of it
   */
  sail(state: RaceState, rivals: readonly Boat[] = state.rivals, replayable = false) {
    if (state === this.sailed && state.tick === this.tick) return;
    if (state !== this.sailed) {
      const models = this.models();
      if (!replayable && this.sailed && this.sailed === this.marked)
        this.suspended = { tick: this.tick, memories: models.map(model => model.remember()) };
      const saved = replayable && state === this.marked ? this.suspended : undefined;
      if (saved && saved.tick + 1 === state.tick && saved.memories.length === models.length &&
          saved.memories.every((pose, i) => models[i].recalls(pose))) {
        saved.memories.forEach((pose, i) => models[i].recall(pose));
      } else for (const model of models) model.restart();
      if (replayable) this.suspended = undefined;
    }
    this.sailed = state;
    this.tick = state.tick;
    if (replayable && state !== this.marked) {
      this.marks.clear();
      this.interval = MARK_TICKS;
      this.marked = state;
    }
    this.pose(state, rivals);
    if (replayable) this.mark(state.tick);
  }

  /**
   * For the Playback of the race last sailed as `replayable`: poses the models for every tick the replay
   * plays through, and after a jump from the mark before the tick jumped to.
   */
  readonly replay: Follower = {
    see: (state) => {
      this.sailed = null;
      this.pose(state, state.rivals);
      this.mark(state.tick);
    },
    resume: (from, to) => {
      const models = this.models();
      for (let tick = to - (to % this.interval); tick >= from && tick > 0; tick -= this.interval) {
        const mark = this.marks.get(tick);
        if (!mark || mark.length !== models.length || !mark.every((memory, i) => models[i].recalls(memory))) continue;
        mark.forEach((memory, i) => models[i].recall(memory));
        return tick;
      }
      return undefined;
    },
  };

  /** The models are not the ones they were: nothing kept of them is of use, and the next tick poses them afresh. */
  forget() {
    this.sailed = this.marked = null;
    this.suspended = undefined;
    this.marks.clear();
  }

  private pose(state: RaceState, rivals: readonly Boat[]) {
    const models = this.models();
    models[0]?.step(state.boat, state.tick);
    for (let i = 0; i < rivals.length && i + 1 < models.length; i++) models[i + 1].step(rivals[i], state.tick);
  }

  private mark(tick: number) {
    if (tick <= 0 || tick % this.interval) return;
    this.marks.set(tick, this.models().map(model => model.remember()));
    if (this.marks.size > 256) {
      this.interval *= 2;
      for (const key of this.marks.keys()) if (key % this.interval) this.marks.delete(key);
    }
  }
}

import { applyEvent, createRace, stepRace, type InputEvent, type RaceOptions } from "../sim/race";

/**
 * Re-simulates a recorded race. Pass the same RaceOptions the live race used (start mode, series),
 * or a club race would be replayed as a learn race. Events at the same tick keep capture order.
 */
export class Playback {
  state;
  private next = 0;
  private readonly events: InputEvent[];
  constructor(events: readonly InputEvent[], private readonly options: RaceOptions = {}) {
    this.events = [...events].sort((a, b) => a.tick - b.tick);
    this.state = createRace(this.options);
  }
  step() {
    if (this.state.mode !== "sailing") return;
    while (this.next < this.events.length && this.events[this.next].tick <= this.state.tick)
      applyEvent(this.state, this.events[this.next++]);
    stepRace(this.state);
  }
  seek(tick: number) {
    if (tick < this.state.tick) {
      this.state = createRace(this.options);
      this.next = 0;
    }
    while (this.state.tick < tick && this.state.mode === "sailing") this.step();
  }
}

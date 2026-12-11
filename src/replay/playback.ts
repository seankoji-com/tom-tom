import { applyEvent, createRace, stepRace, type InputEvent } from "../sim/race";

/** Events at the same tick retain capture order, including both edges of a quick key press. */
export class Playback {
  state = createRace();
  private next = 0;
  private readonly events: InputEvent[];
  constructor(events: readonly InputEvent[]) {
    this.events = [...events].sort((a, b) => a.tick - b.tick);
  }
  step() {
    if (this.state.mode !== "sailing") return;
    while (this.next < this.events.length && this.events[this.next].tick <= this.state.tick)
      applyEvent(this.state, this.events[this.next++]);
    stepRace(this.state);
  }
  seek(tick: number) {
    if (tick < this.state.tick) {
      this.state = createRace();
      this.next = 0;
    }
    while (this.state.tick < tick && this.state.mode === "sailing") this.step();
  }
}

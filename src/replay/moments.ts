import { difference } from "../sim/math";
import { TICK_RATE, type RaceState } from "../sim/race";

export interface Moment { tick: number; label: string; note: string }

/** Seconds after the gun before speed losses count as the sailor's. */
const SETTLE_S = 4;

function speedNote({ boat }: RaceState) {
  if (boat.recover > 0) return "Next time, hike out before the gunwale dips.";
  if (boat.trimState === "into wind") return "Bear away a little to fill the sail again.";
  if (boat.trimState === "flapping") return "The sail was luffing. Sheet in until it just fills.";
  if (boat.trimState === "tight") return "Ease the sheet and watch the telltales.";
  if (Math.abs(boat.heel) > 18) return "Move your weight to bring the boat flat.";
  if (Math.abs(boat.steer) > 0.3) return "Watch how far the rudder turns. Try a smaller turn next time.";
  if (Math.abs(difference(boat.from, boat.heading)) < 65)
    return "Your bow was close to the wind. Try bearing away a few degrees to build speed.";
  return "The sail was drawing. Compare your heading and trim one second earlier.";
}

/** Observe the live race once. Keep the largest loss over a rolling second, in knots. */
export class MomentLog {
  private events: Moment[] = [];
  private loss?: Moment;
  private speeds = new Float64Array(TICK_RATE);
  private samples = 0;
  private largestLoss = 0;
  private previousTack: RaceState["boat"]["tack"];
  private previousPhase: number;
  private recovering = false;
  /** Tick of the start gun, so moments can be shown on the race clock. */
  goTick = 0;
  constructor(initial: RaceState) {
    this.previousTack = initial.boat.tack;
    this.previousPhase = initial.boat.phase;
  }
  observe(state: RaceState) {
    const { boat, tick } = state;
    if (state.countdown > 0) return;
    if (this.goTick === 0) this.goTick = tick;
    if (this.previousPhase === 0 && boat.phase === 1) {
      this.events.push({ tick, label: "Start", note: `You crossed ${boat.time.toFixed(1)} s after the gun. Aim to reach the line at Go with speed.` });
    }
    if (this.previousPhase === 1 && boat.phase === 2) {
      this.events.push({ tick, label: "Mark rounding", note: "You kept the mark on your right. Watch where you straighten the rudder for the run home." });
    }
    if (boat.recover > 0 && !this.recovering)
      this.events.push({ tick, label: "Capsize", note: "Watch the heel build. Hike out or ease the sheet before the gunwale dips." });
    const last = state.log.at(-1);
    const reset = last?.tick === tick && last.text.startsWith("Back");
    if (this.previousTack !== boat.tack && !reset && !this.recovering) {
      const tack = Math.abs(difference(boat.from, boat.heading)) < 90;
      this.events.push({ tick, label: tack ? "Tack" : "Gybe", note: tack ?
        `Your bow crossed the wind onto ${boat.tack} tack. Centre the helm to build speed.` :
        `The wind crossed your stern onto ${boat.tack} tack. Move across as the boom comes over.` });
    }
    const i = this.samples % TICK_RATE;
    const drop = this.speeds[i] - boat.speed;
    // Ignore the first seconds after the gun: the boat is still settling from its starting speed,
    // and that drop is not something the sailor did.
    if (this.samples >= TICK_RATE && boat.time >= SETTLE_S && drop > this.largestLoss) {
      this.largestLoss = drop;
      this.loss = { tick, label: "Biggest speed loss", note: `Down ${(drop * 1.944).toFixed(1)} kn in one second. ${speedNote(state)}` };
    }
    this.speeds[i] = boat.speed;
    this.samples++;
    this.previousPhase = boat.phase;
    this.previousTack = boat.tack;
    this.recovering = boat.recover > 0;
  }
  list() {
    return (this.loss ? [...this.events, this.loss] : [...this.events]).sort((a, b) => a.tick - b.tick);
  }
}

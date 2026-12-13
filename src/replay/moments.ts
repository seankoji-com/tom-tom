import { capitalised, courseMark, lineCentre, markPoint } from "../sim/boat";
import { bearingTo, difference } from "../sim/math";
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
  private full = 0;
  private peak = 0;
  summary() {
    if (!this.samples) return "";
    const highlight = `Top speed ${(this.peak * 1.944).toFixed(1)} kn · Sail full ${Math.round(100 * this.full / this.samples)}%`;
    return highlight + "\n" + (this.loss?.note ?? "Try following your wake in the replay.");
  }
  private largestLoss = 0;
  private previousTack: RaceState["boat"]["tack"];
  private previousPhase: number;
  private previousLeg: number;
  private recovering = false;
  private lastWash = -1;
  /** Tick of the start gun, so moments can be shown on the race clock. */
  goTick = 0;
  constructor(initial: RaceState) {
    this.previousTack = initial.boat.tack;
    this.previousPhase = initial.boat.phase;
    this.previousLeg = initial.boat.leg;
  }
  observe(state: RaceState) {
    const { boat, tick } = state;
    if (state.countdown > 0) {
      this.previousTack = boat.tack;
      this.recovering = boat.recover > 0;
      return;
    }
    if (boat.finished) return;
    if (boat.recover <= 0 && boat.trimState === 'drawing') this.full++;
    this.peak = Math.max(this.peak, boat.speed);
    if (this.goTick === 0) this.goTick = tick;
    if (this.previousPhase === 0 && boat.phase === 1) {
      this.events.push({ tick, label: "Start", note: `You crossed ${(state.startTime ?? boat.time).toFixed(1)} s after the horn. Aim to reach the line at Go with speed.` });
    }
    if (boat.leg > this.previousLeg) {
      // The mark just rounded: the one before the boat's present one, or its last, once heading home.
      const { marks } = boat.course;
      const rounded = marks[(boat.leg - 1) % marks.length];
      const home = boat.phase === 2;
      const label = marks.length > 1 ? capitalised(rounded.name) : "Mark rounding";
      // The turn's own tack or gybe comes a moment later and is a moment of its own; this one is the rounding.
      const from = markPoint(rounded);
      const next = home ? lineCentre() : markPoint(courseMark(boat));
      const offWind = Math.abs(difference(bearingTo(from.x, from.z, next), boat.from));
      const note = offWind < 60
        ? "You kept the mark on your right. Turning up onto the beat brings a tack: keep your speed up as the bow comes through the wind."
        : offWind > 125
          ? `You kept the mark on your right. Turning onto the ${home ? "run home" : "run"} can bring a gybe: watch where you straighten the rudder.`
          : "You kept the mark on your right. Ease the sheet as you bear away onto the reach.";
      this.events.push({ tick, label, note });
    }
    if (state.pass?.seen && state.pass.leg !== this.lastWash) {
      this.lastWash = state.pass.leg;
      this.events.push({ tick, label: state.pass.kind + " wash", note: state.pass.clean
        ? "Bow first! You went over the waves without losing much speed."
        : "Watch the white lines. Turn across them to stop the waves rocking you sideways." });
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
    this.previousLeg = boat.leg;
    this.previousTack = boat.tack;
    this.recovering = boat.recover > 0;
  }
  list() {
    return (this.loss ? [...this.events, this.loss] : [...this.events]).sort((a, b) => a.tick - b.tick);
  }
}

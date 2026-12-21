import { capitalised, courseMark, finishLine, markPoint } from "../sim/boat";
import { bearingTo, difference } from "../sim/math";
import { TICK_RATE, type RaceState } from "../sim/race";
import { buoyContact } from "../sim/rules";

export interface Moment { tick: number; label: string; note: string }

/** Seconds after the gun before speed losses count as the sailor's. */
const SETTLE_S = 4;

function speedNote({ boat, assistance }: RaceState) {
  if (assistance === "fun") return "Watch your heading and try a smaller turn to keep your speed.";
  if (assistance && (boat.recover > 0 || Math.abs(boat.heel) > 18)) return "Ease the sheet as the boat tips.";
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

/**
 * A skill star on the finish card. Stars reward how the race was sailed, not where it finished, so a sailor who
 * comes last can still earn all three. `note` says what was done, or what to try for next time.
 */
export interface SkillStar { id: "start" | "trim" | "handling"; name: string; earned: boolean; note: string }
/** Cross the line within this many seconds of the horn for the start star. */
export const START_STAR_S = 3;
/** Share of the race sailed with a full sail for the trim star. */
export const TRIM_STAR = 0.75;
/**
 * Share of the race sailed flatter than FLAT_HEEL for the boat-handling star, which also needs no capsize and no
 * bumped buoy. A 9-knot learn race rarely heels past 20°, so there the star turns on staying dry and clear of the
 * buoys; the flat share starts to bite in the club series' stronger breeze.
 */
export const FLAT_STAR = 0.85;
const FLAT_HEEL = 20;

/** Observe the live race once. Keep the largest loss over a rolling second, in knots. */
export class MomentLog {
  private events: Moment[] = [];
  private loss?: Moment;
  private speeds = new Float64Array(TICK_RATE);
  private samples = 0;
  private full = 0;
  private flat = 0;
  private capsizes = 0;
  private bumps = 0;
  /** The buoy the hull was against on the last tick observed, so one strike counts once. */
  private touching?: number;
  private closed = false;
  /** True while the last tick observed was still counting down to the horn. */
  private waiting = false;
  private peak = 0;
  summary() {
    if (!this.samples) return "";
    const highlight = `Top speed ${(this.peak * 1.944).toFixed(1)} kn · Sail full ${Math.round(100 * this.full / this.samples)}%`;
    return highlight + "\n" + (this.loss?.note ?? "Try following your wake in the replay.");
  }
  /** Top speed in knots and the coach's one tip for next time; null before the start. */
  report() {
    if (!this.samples) return null;
    return { topSpeed: this.peak * 1.944, tip: this.loss?.note ?? "Try following your wake in the replay." };
  }
  /**
   * The three skill stars for the race so far: a timed start, a full sail, and a boat kept dry, flat and clear of
   * the buoys. Only a boat that finishes earns any, so sitting still with a full sail scores nothing.
   */
  stars(state: RaceState): SkillStar[] {
    const start = state.startTime, home = state.boat.finished && !state.boat.wreck;
    const share = (count: number) => this.samples ? count / this.samples : 0;
    const percent = (count: number) => Math.round(100 * share(count));
    // A near miss is rounded down, so the note never shows the target itself beside a star that was not earned.
    const short = (count: number) => this.samples ? Math.floor(100 * count / this.samples) : 0;
    const trim = share(this.full), flat = share(this.flat);
    const handled = this.capsizes === 0 && this.bumps === 0 && flat >= FLAT_STAR;
    const times = (count: number) => count === 1 ? "once" : count + " times";
    return [
      { id: "start", name: "Start", earned: home && start !== null && start <= START_STAR_S,
        note: start === null ? "Cross between the yellow buoys to start"
          : start <= START_STAR_S ? `Over the line ${start.toFixed(1)} s after the horn`
            : `${start.toFixed(1)} s after the horn. Aim for under ${START_STAR_S} s` },
      { id: "trim", name: "Sail trim", earned: home && trim >= TRIM_STAR,
        note: trim >= TRIM_STAR ? `Sail full for ${percent(this.full)}% of the race`
          : `Sail full ${short(this.full)}%. Keep both telltales streaming for ${TRIM_STAR * 100}%` },
      { id: "handling", name: "Boat handling", earned: home && handled,
        note: handled ? "Stayed dry, flat and clear of the buoys"
          : this.capsizes ? `Capsized ${times(this.capsizes)}. ${state.assistance === "fun" ? "Try gentler turns" : "Ease the sheet when she tips"}`
            : this.bumps ? `Bumped a buoy ${times(this.bumps)}. Leave more room as you turn`
              : `Flat ${short(this.flat)}% of the race. ${state.assistance ? "Try smoother turns" : "Hike out to hold her level"}` },
    ];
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
  /**
   * Counts a capsize as it begins and a buoy as the hull first meets it. The hull's own contact is read, not the
   * last knock, because a boat that touches a buoy and another hull on one tick keeps only the hull's knock.
   */
  private incidents({ boat }: RaceState) {
    if (boat.recover > 0 && !this.recovering) this.capsizes++;
    if (boat.touchingBuoy !== undefined && boat.touchingBuoy !== this.touching) this.bumps++;
    this.touching = boat.touchingBuoy;
  }
  observe(state: RaceState) {
    const { boat, tick } = state;
    if (state.countdown > 0) {
      // A buoy leant on while waiting for the horn is forgiven; only bumps while racing count.
      this.previousTack = boat.tack;
      this.recovering = boat.recover > 0;
      this.touching = boat.touchingBuoy;
      this.waiting = true;
      return;
    }
    if (this.waiting) {
      // The horn sounds at the end of the last waiting step, after the boats have moved: what happened in that
      // step happened before the start, and is forgiven like the rest of the wait.
      this.waiting = false;
      this.recovering = boat.recover > 0;
      this.touching = boat.touchingBuoy;
    }
    if (boat.finished) {
      if (!this.closed) {
        // A push can carry the boat over the line on the tick she capsizes or clips a pin: that tick still counts.
        this.incidents(state);
        // A boat that sails over the line is home before the sim looks at the buoys, so look at them here.
        if (boat.touchingBuoy === undefined && state.buoys.some(buoy => buoyContact(boat, buoy, buoy.radius).depth > 0))
          this.bumps++;
      }
      this.closed = true;
      return;
    }
    if (boat.recover <= 0 && boat.trimState === 'drawing') this.full++;
    if (boat.recover <= 0 && Math.abs(boat.heel) < FLAT_HEEL) this.flat++;
    this.incidents(state);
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
      const next = home ? finishLine(boat.course).centre : markPoint(courseMark(boat));
      const offWind = Math.abs(difference(bearingTo(from.x, from.z, next), boat.from));
      const note = offWind < 60
        ? "You kept the mark on your right. Turning up onto the beat brings a tack: keep your speed up as the bow comes through the wind."
        : offWind > 125
          ? `You kept the mark on your right. Turning onto the ${home ? "run home" : "run"} can bring a gybe: watch where you straighten the rudder.`
          : state.assistance === "fun" ? "You kept the mark on your right. Steer towards the next mark."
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
      this.events.push({ tick, label: "Capsize", note: state.assistance ? "Watch how far the boat tips as you turn." : "Watch the heel build. Hike out or ease the sheet before the gunwale dips." });
    // The boom can cross later than the stern. Rivals can also gybe on this tick.
    let reset = false;
    for (let j = state.log.length - 1; j >= 0 && state.log[j].tick === tick; j--) {
      const event = state.log[j];
      reset ||= event.text.startsWith("Back");
      if (event.gybeBoat !== 0) continue;
      if (event.signal === "crash-gybe")
        this.events.push({ tick, label: "Crash gybe", note: state.assistance ? "Sheet in before you gybe, so the boom can't slam across. Ease it out again on the new side." : "Sheet in before you turn. Move your weight across as the boom swings over, then ease the sheet." });
      else if (event.signal === "gybe")
        this.events.push({ tick, label: "Clean gybe", note: state.assistance ? "The boom crossed smoothly as you turned." : "You brought the sheet in and moved across with the boom. Ease the sheet on the new tack." });
    }
    if (this.previousTack !== boat.tack && !reset && !this.recovering && Math.abs(difference(boat.from, boat.heading)) < 90)
      this.events.push({ tick, label: "Tack", note: `Your bow crossed the wind onto ${boat.tack} tack. Centre the helm to build speed.` });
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

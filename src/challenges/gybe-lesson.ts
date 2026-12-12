import { classifyGybe } from "../sim/gybe";
import { bearingTo, difference, distance, unit } from "../sim/math";
import type { Key } from "../sim/race";
import { heading, launch, offset, origin, type Challenge, type LessonStep } from "./course";

/** The broad reach either side of the gybe, degrees off the wind. */
const BROAD = 140;
/** The gybe has to happen this close to the buoy (metres) to count as rounding it. */
const ROUNDING = 6;
/** The turn must start with the buoy within this many metres of level with the boat, along the reach. */
const ABEAM = 2.5;
/** At the gybe itself the boat may be at most this far past the buoy along the reach (metres). */
const PAST = 3.5;
/** How far round the buoy (degrees, seen from the buoy) the boat must go, with the buoy inside the turn. */
const SWEEP = 90;

/**
 * Issue #3: a solo gybe round a downwind buoy in steady light wind. Sheet in, turn the stern through the wind,
 * duck and move across as the boom crosses, then settle on the new broad reach and sail to the next mark.
 */
export const gybeLesson: Challenge = {
  id: "gybe-lesson", title: "Gybe round the buoy", skill: "Gybing", seconds: Infinity, wind: 7,
  brief: "Sail round the orange buoy downwind. Sheet in, turn your stern through the wind, " +
    "stay low as the boom swings across, then sail to the yellow mark.",
  medals: "No clock. The lesson waits for you at each step.",
  coached: { mirror: true, weight: "seat", done: "You gybed round the buoy!" },
  build(state, { side }) {
    const { boat } = state;
    const first = heading(side * BROAD), second = heading(-side * BROAD);
    const turn = offset(origin, first, 15);
    // The buoy sits on the inside of the turn, so the boat gybes round it.
    const buoy = offset(turn, first + side * 90, 2.5);
    const mark = offset(turn, second, 15);
    const along = unit(first);
    const awayKey: Key = side > 0 ? "ArrowRight" : "ArrowLeft";
    const arrow = side > 0 ? "→" : "←";
    const newSide: Key = side > 0 ? "d" : "a";
    const newTack = side > 0 ? "starboard" : "port";
    const across = newSide.toUpperCase();
    launch(boat, origin, first, 1.9);
    let sheeted = false, turned = false, crossed = false, gybed = false, lastBoom = boat.boom, lastHeading = boat.heading;
    // Rounding: how far the boat has travelled round the buoy, as seen from the buoy. Going round with the buoy
    // inside the turn moves this the same way as the turn (positive for side 1); passing it on the outside the
    // other way. Measured over every tick near the buoy, so one awkward frame next to it cannot decide it.
    let sweep = 0, lastBearing: number | null = null;
    // The turn has to start with the buoy level with the boat, not after sailing on past it.
    let turning = false;
    const offWind = () => Math.abs(difference(boat.heading, boat.from));
    const steps: LessonStep[] = [
      { name: "Broad reach", view: "close",
        line: `You're on a broad reach with the wind behind your shoulder. Sail on until the orange buoy is right ` +
          `beside you, on your ${side > 0 ? "right" : "left"}.` },
      { name: "Sheet in", key: "ArrowUp", view: "close",
        line: "Get ready to gybe. Hold ↑ to pull the sheet in, so the boom can't fly across." },
      { name: "Stern to the wind", key: awayKey, view: "overhead",
        line: `Hold ${arrow} to turn away from the wind. Watch your stern swing toward where the arrows on the water come from.`,
        wait: ({ input }) => !(turned ||= input.turn === side) },
      { name: "Stay low", key: newSide, view: "close",
        line: `The stern is crossing the wind! Stay low and tap ${across} to move across as the boom comes over.`,
        wait: ({ pressed }) => !(crossed ||= pressed.has(newSide)) },
      { name: "To the mark", view: "close",
        line: "Gybed! Steer for the yellow mark and ease the sheet until the sail is full." },
    ];
    steps[1].wait = ({ held }) => !(sheeted ||= held.has("ArrowUp"));
    return {
      targets: [], buoy, steps, overheadUp: "wind",
      // Aim beside the buoy, not at it: steering at the buoy and turning early leaves it outside the turn.
      // During the turn itself there is nothing to aim at.
      goal: i => i >= 4 ? mark : i <= 1 ? turn : undefined,
      buoys: [mark],
      hint(i) {
        if (i === 2 && boat.sheet > 0.6) return "Keep the sheet in until the boom has crossed.";
        return "";
      },
      check(i) {
        const before = { boom: lastBoom, heading: lastHeading };
        lastBoom = boat.boom;
        lastHeading = boat.heading;
        if (distance(boat.x, boat.z, mark) > 45) return { fail: "You've sailed a long way from the marks. Press R to try again." };
        if (distance(boat.x, boat.z, buoy) <= ROUNDING * 2) {
          const bearing = bearingTo(buoy.x, buoy.z, boat);
          if (lastBearing !== null) sweep += difference(bearing, lastBearing);
          lastBearing = bearing;
        } else lastBearing = null;
        const gybe = classifyGybe(before, boat);
        if (gybe === "crash-gybe") return { fail: boat.sheet > 0.55
          ? "Crash gybe! The sheet was out, so the boom slammed across. Sheet in first. Press R to try again."
          : "Crash gybe! You were still on the old side when the boom came over. Press R to try again." };
        // Abeam: no more than a metre and a half short of level with the buoy, along the reach.
        const ahead = (buoy.x - boat.x) * along.x + (buoy.z - boat.z) * along.z;
        if (i === 0 && ahead <= 1.5 && distance(boat.x, boat.z, buoy) <= 5.5)
          return { collect: "The buoy's beside you. Time to gybe round it!" };
        if (i === 1 && boat.sheet <= 0.5) return { collect: "Sheet's in. Now turn your stern toward the wind." };
        // A turn that settles back onto the reach doesn't count: the next one has to qualify again.
        if (turning && !gybed && side * difference(boat.heading, first) < 5) turning = false;
        // Steering on the approach doesn't count: the turn is the first big change of heading near the buoy.
        if (i >= 1 && !turning && !gybed && distance(boat.x, boat.z, buoy) <= ROUNDING * 2 &&
          side * difference(boat.heading, first) > 10) {
          turning = true;
          if (ahead < -ABEAM)
            return { fail: "You'd sailed on past the buoy before you turned. Start the turn as the buoy comes level " +
              "with you. Press R to try again." };
          if (distance(boat.x, boat.z, buoy) > ROUNDING)
            return { fail: "You turned too far from the buoy. Sail close past it, then turn. Press R to try again." };
          if (ahead > ABEAM)
            return { fail: "You turned before you reached the buoy, so it would end up outside your turn. Wait until " +
              "it's level with you. Press R to try again." };
        }
        if (gybe === "gybe" && !gybed) {
          // The gybe has to be the rounding: close to the buoy, not somewhere out on the reach.
          if (distance(boat.x, boat.z, buoy) > ROUNDING)
            return { fail: "You gybed, but away from the buoy. Gybe as you round it. Press R to try again." };
          // Whatever came before, the stern crosses the wind as the boat goes round, not after sailing on past.
          if (ahead < -PAST)
            return { fail: "You'd sailed on past the buoy before you gybed. Turn as the buoy comes level with you. " +
              "Press R to try again." };
          gybed = true;
        }
        if (side * sweep < -SWEEP)
          return { fail: "The buoy ended up on the outside of your turn. Sail round the outside of it, so it stays " +
            "on the inside as you gybe. Press R to try again." };
        if (i >= 1 && i <= 3 && !gybed && distance(boat.x, boat.z, buoy) > ROUNDING * 2)
          return { fail: "You sailed past the buoy without gybing round it. Press R to try again." };
        if (i === 2 && (offWind() >= 165 || gybed)) return { collect: "Your stern is pointing at the wind. Here comes the boom!" };
        if (i === 3 && gybed) return { collect: "Controlled gybe! The boom crossed and you stayed low." };
        if (i === 4 && boat.tack === newTack && distance(boat.x, boat.z, mark) <= 2.6) {
          if (side * sweep < SWEEP)
            return { fail: "You reached the mark, but you didn't go round the orange buoy. Press R to try again." };
          return { collect: "Mark reached!", stars: 1 };
        }
      },
    };
  },
};

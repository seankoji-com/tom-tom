import { classifyGybe } from "../sim/gybe";
import { difference, distance } from "../sim/math";
import type { Key } from "../sim/race";
import { heading, launch, offset, origin, type Challenge, type LessonStep } from "./course";

/** The broad reach either side of the gybe, degrees off the wind. */
const BROAD = 140;
/** The gybe has to happen this close to the buoy (metres) to count as rounding it. */
const ROUNDING = 6;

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
    const awayKey: Key = side > 0 ? "ArrowRight" : "ArrowLeft";
    const arrow = side > 0 ? "→" : "←";
    const newSide: Key = side > 0 ? "d" : "a";
    const newTack = side > 0 ? "starboard" : "port";
    const across = newSide.toUpperCase();
    launch(boat, origin, first, 1.9);
    let sheeted = false, turned = false, crossed = false, gybed = false, lastBoom = boat.boom, lastHeading = boat.heading;
    const offWind = () => Math.abs(difference(boat.heading, boat.from));
    const steps: LessonStep[] = [
      { name: "Broad reach", view: "close",
        line: "You're on a broad reach with the wind behind your shoulder. Sail toward the orange buoy." },
      { name: "Sheet in", key: "ArrowUp", view: "close",
        line: "Get ready to gybe. Hold ↑ to pull the sheet in, so the boom can't fly across." },
      { name: "Stern to the wind", key: awayKey, view: "overhead",
        line: `Hold ${arrow} to turn away from the wind. Watch your stern swing toward the wind arrow.`,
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
      goal: i => i >= 4 ? mark : buoy,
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
        const gybe = classifyGybe(before, boat);
        if (gybe === "crash-gybe") return { fail: boat.sheet > 0.55
          ? "Crash gybe! The sheet was out, so the boom slammed across. Sheet in first. Press R to try again."
          : "Crash gybe! You were still on the old side when the boom came over. Press R to try again." };
        if (i === 0 && distance(boat.x, boat.z, buoy) <= 5.5) return { collect: "Nearly at the buoy. Time to gybe!" };
        if (i === 1 && boat.sheet <= 0.5) return { collect: "Sheet's in. Now turn your stern toward the wind." };
        if (gybe === "gybe" && !gybed) {
          // The gybe has to be the rounding: close to the buoy, not somewhere out on the reach.
          if (distance(boat.x, boat.z, buoy) > ROUNDING)
            return { fail: "You gybed, but away from the buoy. Gybe as you round it. Press R to try again." };
          gybed = true;
        }
        if (i >= 1 && i <= 3 && !gybed && distance(boat.x, boat.z, buoy) > ROUNDING * 2)
          return { fail: "You sailed past the buoy without gybing round it. Press R to try again." };
        if (i === 2 && (offWind() >= 165 || gybed)) return { collect: "Your stern is pointing at the wind. Here comes the boom!" };
        if (i === 3 && gybed) return { collect: "Controlled gybe! The boom crossed and you stayed low." };
        if (i === 4 && boat.tack === newTack && distance(boat.x, boat.z, mark) <= 2.6)
          return { collect: "Mark reached!", stars: 1 };
      },
    };
  },
};

import { difference, distance, bearingTo } from "../sim/math";
import type { Key } from "../sim/race";
import { heading, launch, offset, origin, type Challenge, type LessonStep } from "./course";

/** Close-hauled for the lesson: far enough off the wind for the sail to drive well. */
const CLOSE = 58;
/**
 * Legs either side of the tack: the buoy is one tack away from the start. The first leg is the longer, so the
 * buoy sits about 19° off the wind rather than dead upwind of the start.
 */
const FIRST_LEG = 17;
const SECOND_LEG = 11;

/**
 * Issue #1: sail Tom Tom to an upwind buoy with one tack. First feel the sail luff and the boat slow with the
 * bow in the wind; then, from a fresh start, tack once at the layline, duck the boom, move across and sail on.
 */
export const tackLesson: Challenge = {
  id: "tack-lesson", title: "Tack to the buoy", skill: "Tacking", seconds: Infinity,
  brief: "Sail Tom Tom to the buoy upwind. You can't sail straight into the wind, so you'll tack once: " +
    "steer the bow through the wind, duck the boom and move across.",
  medals: "No clock. The lesson waits for you at each step.",
  coached: { mirror: true, weight: "seat", done: "You tacked to the buoy!" },
  build(state, { side }) {
    const { boat } = state;
    const first = heading(side * CLOSE), second = heading(-side * CLOSE);
    const buoy = offset(offset(origin, first, FIRST_LEG), second, SECOND_LEG);
    const towardWind: Key = side > 0 ? "ArrowLeft" : "ArrowRight";
    const arrow = side > 0 ? "←" : "→";
    const newSide: Key = side > 0 ? "d" : "a";
    const newTack = side > 0 ? "starboard" : "port";
    const across = newSide.toUpperCase();
    launch(boat, origin, first, 1.9);
    let luffTurned = false, tackTurned = false, crossed = false;
    let boomCrossTick = 0, moveTick = 0, lowSide = 0, throughBow = false;
    const offWind = () => Math.abs(difference(boat.heading, boat.from));
    const steps: LessonStep[] = [
      { name: "Into the wind", key: towardWind, view: "close",
        line: `Hold ${arrow} to point the bow straight into the wind. Watch the sail.`,
        wait: ({ input }) => !(luffTurned ||= input.turn === -side) },
      { name: "Close-hauled", view: "overhead",
        line: "The buoy is upwind, so you can't sail straight at it. Keep the sail full and sail on " +
          "until the buoy is level with your shoulder." },
      { name: "Ready about", key: towardWind, view: "overhead",
        line: `Ready about! Hold ${arrow} to steer the bow through the wind.`,
        wait: ({ input }) => !(tackTurned ||= input.turn === -side) },
      { name: "Duck and cross", key: newSide, view: "close",
        line: `The boom's coming over! Duck and tap ${across} to move across to the new high side.`,
        wait: ({ pressed }) => !(crossed ||= pressed.has(newSide)) },
      { name: "To the buoy", view: "close",
        line: "Steer for the buoy as she picks up speed. Centre the rudder when you're pointing at it." },
    ];
    return {
      targets: [], buoy, steps, overheadUp: "wind",
      // Hold the bow into the wind for the luff demonstration only. On the real tack
      // the sailor keeps control of the helm all the way through the wind.
      drive(i, { input }) {
        return i === 0 && offWind() < 2 ? { ...input, center: true } : input;
      },
      goal: i => i >= 1 ? buoy : undefined,
      hint(i) {
        if (i === 3 && lowSide > 45) return `You're on the low side! Tap ${across} to move across.`;
        if (i === 1 && boat.tack === newTack) return "That's a tack already. Tack back and sail on until the buoy is level with you.";
        if (i === 2 && Math.sign(difference(boat.heading, boat.from)) === side && offWind() > CLOSE + 15)
          return `Other way! Hold ${arrow} to turn toward the wind.`;
        return "";
      },
      check(i, { before }) {
        // A tack turns the bow through the wind; a gybe turns the stern through it, which doesn't count here.
        const was = difference(before.heading, boat.from), now = difference(boat.heading, boat.from);
        if ((i === 2 || i === 3) && Math.sign(was) === side && Math.sign(now) === -side) {
          if (Math.abs(now) > 90) return { fail: "That was a gybe: the stern went through the wind. A tack turns the bow through it. Press R to try again." };
          throughBow = true;
        }
        if (distance(boat.x, boat.z, buoy) > 45) return { fail: "You've sailed a long way from the buoy. Press R to try again." };
        if (i === 0 && offWind() < 20 && boat.speed < 1.0) {
          launch(boat, origin, first, 2);
          return { collect: "See the sail flap? With the bow in the wind there's no drive, so she slows. Let's try a tack.",
            relaunch: true };
        }
        if (i === 1 && boat.tack !== newTack && side * difference(bearingTo(boat.x, boat.z, buoy), boat.from) <= -(CLOSE - 3))
          return { collect: "The buoy's level with you. Ready about!" };
        if (i === 2 && offWind() < 14) return { collect: "Head to wind! The boom is about to cross." };
        if (i === 3) {
          if (!boomCrossTick && Math.sign(boat.boom) === -side) boomCrossTick = state.tick;
          if (!moveTick && boat.weight * side > 0) moveTick = state.tick;
          lowSide = boat.tack === newTack && boat.weight * side < 0 ? lowSide + 1 : 0;
          if (throughBow && boat.tack === newTack && boomCrossTick && boat.weight * side >= 0.2) {
            return { collect: moveTick <= boomCrossTick + 20
              ? "Ducked and across! Now steer for the buoy."
              : "Across, but late. Move as the boom swings, not after. Now steer for the buoy." };
          }
        }
        if (i === 4 && boat.tack === newTack && distance(boat.x, boat.z, buoy) <= 2.6)
          return { collect: "Buoy reached!", stars: 1 };
      },
    };
  },
};

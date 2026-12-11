import { difference } from "../sim/math";
import { crossed, gates, heading, launch, origin, type Challenge } from "./course";
export const tacks: Challenge = {
  id: "tacks", title: "Zigzag alley", skill: "Tack gates", seconds: 90,
  brief: "Thread four gates upwind. Turn your bow through the wind between gates and move across as the boom swings.",
  medals: "Four gates earn a star. Finish in 65 s for a second. Keep every tack under 15° heel for a bonus star.",
  build(state) {
    const { boat } = state;
    launch(boat, origin, heading(59));
    const targets = gates([[59, 7], [-59, 10], [59, 10], [-59, 10]]);
    let enteredFrom = 0, flat = true, allFlat = true, reachedTack = 0;
    return { targets, hint: i => i ? "Tack through the wind. Aim between the bright buoys." : "Sail between the first pair.",
      check(i, { before }) {
        const off = difference(boat.heading, boat.from), old = difference(before.heading, boat.from);
        if (i > 0 && Math.abs(off) < 50) {
          if (!enteredFrom) { enteredFrom = Math.sign(old); flat = true; }
          if (Math.abs(boat.heel) >= 15) flat = false;
        } else if (enteredFrom) {
          if (Math.sign(off) !== enteredFrom) {
            reachedTack = Math.sign(off);
            allFlat &&= flat;
          }
          enteredFrom = 0;
        }
        if (!crossed(before, boat, targets[i]) || (i > 0 && reachedTack !== Math.sign(off)) ||
            boat.tack !== (i % 2 ? "starboard" : "port")) return;
        reachedTack = 0;
        return { collect: i ? "Across and through!" : "First gate! Ready about?",
          stars: i === 3 ? 1 + Number(state.tick <= 65 * 60) + Number(allFlat) : undefined };
      },
    };
  },
};

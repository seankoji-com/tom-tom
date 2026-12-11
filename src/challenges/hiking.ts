import { difference } from "../sim/math";
import { crossed, gates, heading, launch, origin, type Challenge } from "./course";
import { windwardSide } from "../sim/boat";

export const hiking: Challenge = {
  id: "hiking", title: "Skim the river", skill: "Hiking", seconds: 30, wind: 11, manualWeight: true,
  brief: "Skim through three gates. Tap A to hike to port, release to move in. Keep the mast upright for 30 seconds!",
  medals: "Clear all gates and spend 12, 19 or 25 seconds hiking flat for one, two or three stars.",
  build(state) {
    const { boat } = state;
    launch(boat, origin, heading(90), 2.3);
    boat.weight = 0;
    const targets = gates([[90, 12], [90, 16], [90, 16]], 4);
    let flatTicks = 0;
    return { targets, hint: () => Math.floor(flatTicks / 60) + " s flat · Tap A to hike. Release to move in.",
      check(i, { before }) {
        const off = Math.abs(difference(boat.heading, boat.from));
        if (off >= 75 && off <= 105 && boat.weight * windwardSide(boat) >= 0.18 && Math.abs(boat.heel) < 12 &&
            boat.speed > 1.5 && boat.trimState === "drawing") flatTicks++;
        const hit = i < targets.length && crossed(before, boat, targets[i]);
        const collect = hit ? "Clean through! Keep her flat." : undefined;
        if (state.tick === 1800 && i + Number(hit) === targets.length && flatTicks >= 720)
          return { collect, stars: flatTicks >= 1500 ? 3 : flatTicks >= 1140 ? 2 : 1 };
        if (hit) return { collect };
      },
    };
  },
};

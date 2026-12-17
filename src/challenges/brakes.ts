import { distance } from "../sim/math";
import { gates, heading, launch, origin, timeStars, type Challenge } from "./course";

export const brakes: Challenge = {
  id: "brakes", title: "Bottle-top relay", skill: "Brakes", seconds: 90,
  brief: "Pick up three bottle tops. Turn into the breeze beside each float until your boat stops.",
  medals: "Three stops earn a star. Finish in 65 s for two or 48 s for three.",
  build(state) {
    const { boat } = state;
    launch(boat, origin, heading(70));
    const targets = gates([[70, 9], [72, 15], [72, 15]]);
    targets.forEach(t => { t.kind = "cap"; });
    return { targets, hint: () => "Aim two boat lengths downwind of the cap. Point into the wind, then centre the rudder.",
      check(i) {
        if (distance(boat.x, boat.z, targets[i]) <= 2 && boat.speed < 0.3 && boat.trimState === "into wind")
          return { collect: "Stopped! Bottle top aboard.", stars: i === 2 ? timeStars(state.tick, 65, 48) : undefined };
      },
    };
  },
};

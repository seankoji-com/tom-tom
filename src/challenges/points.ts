import { gybing } from "../coach/manoeuvre";
import { difference, distance } from "../sim/math";
import { pointOfSail } from "../windclock";
import { heading, launch, offset, origin, timeStars, type Challenge, type Target } from "./course";

// Chords along the outside of a turning buoy. Each chord bears farther away from the breeze.
const angles = [49, 67, 95, 130, 158, 177];
export const points: Challenge = {
  id: "points", title: "Tennis ball treasure", skill: "Points of sail", seconds: 90,
  brief: "Follow the yellow balls around the orange buoy. Ease the sheet as you turn downwind.",
  medals: "Six balls earn a star. Finish in 60 s for two or 42 s for three.",
  build(state) {
    const { boat } = state;
    launch(boat, origin, heading(angles[0]));
    let p = origin;
    const targets: Target[] = angles.map((off, i) => {
      p = offset(p, heading(off), i === 0 ? 5 : 8);
      return { ...p, heading: heading(off), kind: "ball", name: pointOfSail(off) };
    });
    const buoy = offset(targets[2], heading(185), 14);
    return { targets, buoy,
      hint: i => targets[i].name + " · " + (gybing(state) ? "Keep the sheet in until the boom is across" :
        boat.trimState === "tight" ? "Ease the sheet ↓ until the sail fills" :
        boat.trimState === "flapping" ? "Sheet in ↑ until it fills" :
        boat.trimState === "into wind" ? "Turn away from the wind until the sail fills" :
        pointOfSail(difference(boat.heading, boat.from)) !== targets[i].name ? "Match this course on the wind clock" :
        "Catch the bright ball with the sail full"),
      check(i) {
        const t = targets[i];
        if (distance(boat.x, boat.z, t) > 1.5 || boat.trimState !== "drawing" ||
            pointOfSail(difference(boat.heading, boat.from)) !== t.name) return;
        return { collect: t.name + "! Got it!", stars: i === 5 ? timeStars(state.tick, 60, 42) : undefined };
      },
    };
  },
};

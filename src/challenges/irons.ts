import { crossed, gates, heading, launch, origin, timeStars, type Challenge } from "./course";
export const irons: Challenge = {
  id: "irons", title: "Escape the doldrums", skill: "Out of irons", seconds: 20,
  brief: "The sail is flapping! Hold right helm to swing your bow out, then centre it and escape through the gate.",
  medals: "Escape in 20 s for one star, 16 s for two or 12 s for three.",
  build(state) {
    const { boat } = state;
    launch(boat, origin, heading(0), 0);
    boat.trimState = "into wind";
    boat.drive = boat.sheetLoad = 0;
    const targets = gates([[75, 9]]);
    return { targets, hint: () => boat.trimState === "into wind" ? "Hold → to bear away. Watch the sail fill!" : "Through the yellow gate!",
      check(_, { before }) {
        if (boat.speed > 1 && boat.trimState === "drawing" && crossed(before, boat, targets[0]))
          return { collect: "You're sailing again!", stars: timeStars(state.tick, 16, 12) };
      },
    };
  },
};

import type { Boat, BoatInput } from "../sim/boat";
import { difference } from "../sim/math";
import type { Challenge } from "./course";

export const lessonSteps = ["Steer", "Straighten", "Fill the sail"];
export function lessonPrompt(index: number, boat: Boat) {
  if (index === 0) return { key: "ArrowRight", line: "Hold → to steer right. Sailors call this starboard." };
  if (index === 1) return { key: "c", line: "Tap C to centre the rudder and stop turning." };
  if (boat.trimState === "flapping") return { key: "ArrowUp", line: "Too loose! Pull the sheet in a little with ↑." };
  if (boat.trimState === "drawing") return { key: "", line: "Let go! Both ribbons stream back when the sail is full." };
  return { key: "ArrowDown", line: "Hold ↓ to ease the sheet. Watch the drooping ribbon lift." };
}

// The coach holds the other controls. Freeze at each new instruction so children
// can find the next key without drifting past the lesson or running out of time.
export function lessonInput(index: number, boat: Boat, input: BoatInput): BoatInput | null {
  if (index === 0) return input.turn > 0 ? { turn: 1, lean: 0 } : null;
  if (index === 1) return input.center ? { turn: 0, lean: 0, center: true } : null;
  if (boat.trimState === "tight" && input.sheet !== 1) return null;
  if (boat.trimState === "flapping" && input.sheet !== -1) return null;
  return { turn: 0, lean: 0, sheet: boat.trimState === "drawing" ? 0 : input.sheet, center: true };
}

export const firstSail: Challenge = {
  id: "first", title: "First sail", skill: "First sail", seconds: Infinity,
  brief: "Hold right to turn to starboard.", medals: "",
  build({ boat }) {
    let full = 0;
    return {
      targets: [],
      hint: i => lessonPrompt(i, boat).line,
      check(i) {
        const angle = Math.abs(difference(boat.heading, boat.from));
        if (i === 0 && angle >= 84) return { collect: "Good turn! Centre the rudder." };
        if (i === 1 && boat.steer === 0) return { collect: "Straight ahead. Ease the sheet." };
        if (i !== 2) return;
        full = boat.trimState === "drawing" ? full + 1 : 0;
        if (full >= 120) return { collect: "You're sailing!", stars: 1 };
      },
    };
  },
};

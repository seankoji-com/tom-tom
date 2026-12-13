import { giveWay, capsuleContact, between, dot } from "../sim/rules";
import { hullImpact } from "../sim/impact";
import { unit } from "../sim/math";
import { crossed, heading, launch, offset, origin, timeStars, type Challenge, type Target } from "./course";
import { steerToHeading, updateBoat } from "../sim/boat";
import { boatName, TICK } from "../sim/race";

export const rules: Challenge = {
  id: "rules", title: "After you, skipper!", skill: "Port and starboard", rivals: 1, seconds: 60,
  brief: "A boat on starboard is coming! You're on port. Duck behind her stern, through the gate. Then try the next crossing.",
  medals: "Pass astern twice for one star. Do it in 36 s for two or 24 s for three.",
  build(state) {
    const boat = state.boat, rival = state.rivals[0];
    const playerCourse = heading(60), rivalCourse = heading(-60);
    const targets: Target[] = [origin, offset(origin, playerCourse, 22)].map((at, i) => ({
      ...at, kind: "gate", name: "Crossing " + (i + 1), heading: rivalCourse + 90, halfWidth: 4,
    }));
    function setPass(i: number) {
      const reach = i ? 10 : 8;
      launch(boat, offset(targets[i], playerCourse, -reach), playerCourse);
      launch(rival, offset(targets[i], rivalCourse, -reach * rival.entry!.pace), rivalCourse);
    }
    setPass(0);
    // The rival is a real club boat, so name it rather than describing a colour.
    const name = boatName(rival);
    return { targets, hint: i => "Crossing " + (i + 1) + " · " + name + " is on starboard. Cross behind her stern.",
      check(i, { before }) {
        updateBoat(rival, steerToHeading(rival, rivalCourse), TICK, state.wind, false);
        const ruling = giveWay(boat, rival, [false, false]);
        const contact = capsuleContact(boat, rival);
        if (contact) {
          hullImpact(boat, rival, contact.normal, state.tick, true);
          return { fail: "Boats touched! Ease the sheet earlier to give her room." };
        }
        if (!crossed(before, boat, targets[i])) return;
        const behind = dot(between(boat, rival), unit(rivalCourse));
        if (ruling.rule !== 10 || ruling.boat !== 0 || behind < 1.6)
          return { fail: "Try her stern! Let " + name + " cross in front." };
        if (i === 0) setPass(1);
        return { collect: i ? "Clear astern. Nice sailing!" : "One clear! Line up for the second pass.",
          stars: i === 1 ? timeStars(state.tick, 36, 24) : undefined };
      },
    };
  },
};

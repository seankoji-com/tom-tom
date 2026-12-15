import { SEATED_HIKE, sheetForWind, tackForWind, windwardSide } from "../sim/boat";
import { clamp, difference, wrap } from "../sim/math";
import { heading, launch, origin, type Challenge, type LessonStep } from "./course";

/** How fast the lab turns the wind (Q/E), changes its strength (Z/X) and turns the boat (← →). */
export const WIND_TURN_RATE = 35;
export const WIND_STRENGTH_RATE = 3;
export const HEADING_RATE = 25;
export const WIND_RANGE = [3, 15] as const;
const knots = (metresPerSecond: number) => (metresPerSecond * 1.944).toFixed(1);

/**
 * Issue #2: wind direction and wind strength as two separate controls. Each step unlocks one control, so
 * changing it visibly leaves the other alone. The sheet trims itself, so the boat answers only to the wind.
 */
export const windLab: Challenge = {
  id: "wind-lab", title: "Wind lab", skill: "Wind lab", seconds: Infinity,
  brief: "Take charge of the breeze! Turn the wind with Q and E and change its strength with Z and X. " +
    "Then hold the wind steady and turn the boat instead.",
  medals: "No clock. The sheet trims itself so you can watch the wind.",
  coached: { mirror: false, done: "You've run the wind lab!" },
  build(state) {
    const { boat } = state;
    state.wind = { ...state.wind, responsive: true };
    launch(boat, origin, heading(90), 1.8);
    let course = boat.heading, count = 0, lockedAt = -Infinity, startFrom = state.wind.from, startTack = boat.tack, startSpeed = boat.speed;
    let stepAt = -1, locked = "";
    const rel = () => difference(boat.from, boat.heading);
    const steps: LessonStep[] = [
      { name: "Wind on the bow", key: "q", view: "overhead",
        line: "The boat holds her heading. Turn the wind with Q or E until it blows straight at the bow. " +
          "The little arrows on the water show where it blows.",
        predict: { question: "If the wind blows straight at the bow, will the sail fill or flap?", options: ["Fill and pull", "Flap"], answer: 1 } },
      { name: "Wind from port", key: "q", view: "overhead",
        line: "Keep turning the wind with Q or E until it comes from the left: the port side." },
      { name: "Wind from starboard", key: "e", view: "overhead",
        line: "Now bring the wind round to the right: the starboard side. Watch the boom swap sides." },
      { name: "Wind from the stern", key: "e", view: "overhead",
        line: "Turn the wind until it blows from behind the boat, over the stern." },
      { name: "Stronger wind", key: "x", view: "close",
        line: "The wind's direction is locked. Hold X for a stronger breeze: the arrows on the water race along. Watch the boat speed.",
        predict: { question: "Same wind direction, but stronger. Will the boat go faster or slower?", options: ["Faster", "Slower"], answer: 0 } },
      { name: "Lighter wind", key: "z", view: "close",
        line: "Hold Z to make the breeze light. The wind number and the boat number are different things." },
      { name: "Turn the boat", key: "ArrowRight", view: "overhead",
        line: "Now the wind is locked. Steer the boat with ← → until the wind comes over the other side.",
        predict: { question: "If you turn the boat but the wind stays put, will the wind reach the other side of the boat?", options: ["Yes", "No"], answer: 0 } },
    ];
    return {
      targets: [], steps, overheadUp: "heading", roam: { at: origin, radius: 40 },
      // drive() keeps the sailor on the resting seat (lean 0) and leaves only W and S.
      seats: ({ fore }) => ({ side: [windwardSide(boat) * SEATED_HIKE], fore }),
      hint(i) {
        if (locked && state.tick - lockedAt < 120) return locked;
        if (i === 4 && Math.abs(rel()) < 45) return "Bow in the wind: turn the boat away first.";
        return "";
      },
      drive(step, { input, held: keys }, dt) {
        if (step !== stepAt) {
          stepAt = step;
          startFrom = state.wind.from; startTack = boat.tack; startSpeed = boat.speed;
        }
        const axis = (plus: "e" | "x" | "ArrowRight", minus: "q" | "z" | "ArrowLeft") => Number(keys.has(plus)) - Number(keys.has(minus));
        const turnWind = axis("e", "q"), strength = axis("x", "z"), steer = axis("ArrowRight", "ArrowLeft");
        // Each step unlocks one control. Pressing a locked one says which to use instead.
        const directionOpen = step <= 3, strengthOpen = step === 4 || step === 5, steerOpen = step >= 6;
        if (directionOpen) state.wind.from = wrap(state.wind.from + turnWind * WIND_TURN_RATE * dt);
        if (strengthOpen) state.wind.speed = clamp(state.wind.speed + strength * WIND_STRENGTH_RATE * dt, ...WIND_RANGE);
        if (steerOpen) course = wrap(course + steer * HEADING_RATE * dt);
        const blocked = (turnWind && !directionOpen) || (strength && !strengthOpen) || (steer && !steerOpen);
        if (blocked) {
          locked = directionOpen ? "The boat holds her heading here. Use Q and E to turn the wind."
            : strengthOpen ? "The wind's direction is locked here. Use Z and X to change its strength."
              : "The wind is locked here. Steer the boat with ← and →.";
          lockedAt = state.tick;
        }
        const trim = sheetForWind(Math.abs(difference(boat.heading, state.wind.from))) - boat.sheet;
        return { turn: 0, center: true, lean: 0, fore: input.fore, sheet: Math.abs(trim) > 0.02 ? Math.sign(trim) : 0 };
      },
      check(i) {
        // The lab's helm holds the heading exactly: no weather helm from the heel.
        boat.heading = course;
        boat.tack = tackForWind(boat.from, boat.heading, boat.tack);
        const r = rel();
        const hit = [Math.abs(r) <= 10, r <= -70 && r >= -110, r >= 70 && r <= 110, Math.abs(r) >= 165,
          state.wind.speed >= 13, state.wind.speed <= 5,
          boat.tack !== startTack && Math.abs(difference(state.wind.from, startFrom)) < 1][i];
        count = hit ? count + 1 : 0;
        if (count < (i >= 4 && i <= 5 ? 60 : 30)) return;
        count = 0;
        const wind = Math.round(state.wind.speed);
        return [
          { collect: "Wind on the bow: the sail flaps and gives no drive. The boat didn't turn, the wind did." },
          { collect: "Wind from port: the boom swings out to starboard and the sail fills." },
          { collect: "Wind from starboard: the boom crossed to port. Same boat heading, new side." },
          { collect: "Wind over the stern: the sail goes right out and the wind pushes you along." },
          { collect: `${wind} knots of wind: she's up from ${knots(startSpeed)} to ${knots(boat.speed)} knots. The wind didn't change direction.` },
          { collect: `Only ${wind} knots of wind, and she's down to ${knots(boat.speed)} knots. Wind speed and boat speed are different numbers.` },
          { collect: "Same wind, other side! Your heading decides which side the wind reaches.", stars: 1 },
        ][i];
      },
    };
  },
};

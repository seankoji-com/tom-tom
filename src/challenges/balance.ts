import { trimDrag } from "../sim/boat";
import type { Key } from "../sim/race";
import { heading, launch, origin, type Challenge, type LessonStep } from "./course";

const knots = (metresPerSecond: number) => (metresPerSecond * 1.944).toFixed(1);
/** Weight-shift lessons stay near the start: they are about the hull, not a destination. */
const roam = { at: origin, radius: 35 };
const coached = (done: string, mirror: boolean) => ({ mirror, weight: "notches" as const, done, group: "Balance the boat" });
const brief = "Each tap of W, A, S or D moves Tom Tom's sailor one seat. Watch the hull pictures and the drag number. " +
  "Press R to start the same conditions again.";

/** Issue #4, light air: the sailor's weight aft drags the transom; forward lifts it clear. */
export const lightAir: Challenge = {
  id: "balance-light", title: "Balance: light air", skill: "Light air", seconds: Infinity, wind: 4,
  brief: "A light breeze on a reach. " + brief, medals: "No clock. Try every seat you like.",
  coached: coached("You trimmed her for light air!", false),
  build(state) {
    const { boat } = state;
    state.wind = { ...state.wind, responsive: true };
    launch(boat, origin, heading(100), 1.4);
    let movedAft = false, movedForward = false, count = 0, aftSpeed = 0;
    const steps: LessonStep[] = [
      { name: "Sit aft", key: "s", view: "close",
        line: "Tap S twice to sit right at the back. Watch the stern sink and the drag go up.",
        wait: ({ pressed }) => !(movedAft ||= pressed.has("s")) },
      { name: "Move forward", key: "w", view: "close",
        line: "Now tap W until you're forward of the middle. The stern lifts clear of the water.",
        wait: ({ pressed }) => !(movedForward ||= pressed.has("w")) },
    ];
    return {
      targets: [], steps, roam, overheadUp: "heading",
      hint: () => "",
      check(i) {
        const hit = i === 0 ? boat.fore <= -0.75 : boat.fore >= 0.3 && boat.speed > aftSpeed + 0.08;
        count = hit ? count + 1 : 0;
        if (count < (i === 0 ? 120 : 180)) return;
        count = 0;
        if (i === 0) {
          aftSpeed = boat.speed;
          return { collect: `Right at the back the transom drags through the water. She's doing ${knots(aftSpeed)} knots.` };
        }
        return { collect: `Forward, the stern lifts clear: ${knots(boat.speed)} knots, up from ${knots(aftSpeed)}.`, stars: 1 };
      },
    };
  },
};

/** Issue #4, breezy upwind: weight to windward stands the boat up; weight to leeward lays her over. */
export const breezy: Challenge = {
  id: "balance-breeze", title: "Balance: breezy upwind", skill: "Breezy upwind", seconds: Infinity, wind: 13,
  brief: "A fresh breeze, sailing upwind. " + brief, medals: "No clock. Try every seat you like.",
  coached: coached("You kept her flat in the breeze!", true),
  build(state, { side }) {
    const { boat } = state;
    state.wind = { ...state.wind, responsive: true };
    launch(boat, origin, heading(side * 60), 2);
    boat.weight = 0;
    // On port tack (side 1) the wind comes over the port side: port is the high side.
    const up: Key = side > 0 ? "a" : "d", down: Key = side > 0 ? "d" : "a";
    const upName = up.toUpperCase(), downName = down.toUpperCase();
    let movedUp = false, count = 0;
    const flat = () => -side * boat.weight >= 0.35 && Math.abs(boat.heel) < 9;
    const steps: LessonStep[] = [
      { name: "Hike out", key: up, view: "close",
        line: `She's heeling! Tap ${upName} to move your weight up to the high side.`,
        wait: ({ pressed }) => { movedUp ||= pressed.has(up); return Math.abs(boat.heel) >= 14 && !movedUp; } },
      { name: "Low side", key: down, view: "close",
        line: `Now keep tapping ${downName}, one seat at a time, until you're on the low side. Watch what happens.` },
      { name: "Flat again", key: up, view: "close",
        line: `Keep tapping ${upName} until you're back up on the high side and she's flat.` },
    ];
    return {
      targets: [], steps, roam, overheadUp: "heading",
      hint(i) {
        if (i === 1 && Math.abs(boat.weight) < 0.2) return `You're in the middle of the boat. Keep tapping ${downName} to reach the low side.`;
        if (side * boat.heel < -9) return `Too far! She's heeling toward you now. Tap ${downName} to come in a little.`;
        return "";
      },
      check(i) {
        if (i === 1 && side * boat.heel >= 24)
          return { collect: "Way over! Too much heel spills the wind and slows her. A bit more and she'd tip you in." };
        count = (i === 0 || i === 2) && flat() ? count + 1 : 0;
        if (count < (i === 0 ? 90 : 60)) return;
        count = 0;
        if (i === 0) return { collect: "Flatter! Your weight on the high side holds her up, and she drives harder." };
        if (i === 2) return { collect: "Flat and fast. That's balance!", stars: 1 };
      },
    };
  },
};

/** Ticks between waves, when the first one reaches the stern, how long one warns and lifts the stern. */
export const WAVE = { period: 300, first: 240, warn: 90, lift: 60 } as const;
export type WaveRide = "buried" | "dipped" | "surfed";
/** How the boat meets a wave under its stern, from where the sailor sits. */
export const waveRide = (fore: number): WaveRide => fore > -0.2 ? "buried" : fore <= -0.3 ? "surfed" : "dipped";

/** Issue #4, a downwind wave: a short move aft keeps the bow up as the wave lifts the stern, then forward again. */
export const wave: Challenge = {
  id: "balance-wave", title: "Balance: downwind wave", skill: "Downwind wave", seconds: Infinity,
  brief: "Sailing downwind with waves rolling up behind. " + brief, medals: "No clock. A new wave comes every few seconds.",
  coached: coached("You rode the wave!", true),
  build(state, { side }) {
    const { boat } = state;
    state.wind = { ...state.wind, responsive: true };
    launch(boat, origin, heading(side * 165), 2);
    boat.fore = 0.35;
    let ride: WaveRide | null = null, lastRide: WaveRide | null = null, peak = 0, waveEnded = false;
    /** Where the current wave is: −1…0 while it rolls up, 0…1 while it lifts the stern, null between waves. */
    const phase = (): number | null => {
      const since = state.tick - WAVE.first + WAVE.warn;
      if (since < 0) return null;
      const t = since % WAVE.period;
      return t < WAVE.warn ? t / WAVE.warn - 1 : t < WAVE.warn + WAVE.lift ? (t - WAVE.warn) / WAVE.lift : null;
    };
    const steps: LessonStep[] = [
      { name: "Feel a wave", view: "close",
        line: "A wave is rolling up behind you. Stay where you are and watch the bow as it lifts your stern." },
      { name: "Shift aft", key: "s", view: "close",
        line: "Next wave: tap S twice to move aft just before it reaches you.",
        wait: ({ input }) => { const p = phase(); return p !== null && p < 0 && p > -0.5 && (input.fore ?? 0) > -0.3; } },
      { name: "Forward again", key: "w", view: "close",
        line: "The wave has passed. Tap W to move forward again so the stern doesn't drag." },
    ];
    return {
      targets: [], steps, roam, overheadUp: "heading",
      hint(i) {
        const p = phase();
        if (p !== null && p < 0 && i < 2) return "A wave is rolling up behind you!";
        if (i === 1 && lastRide && lastRide !== "surfed") return "Too far forward! Move aft before the next wave.";
        return "";
      },
      check(i) {
        const p = phase();
        waveEnded = false;
        if (p !== null && p >= 0) {
          const bump = Math.sin(Math.PI * p);
          // Where the sailor sits as the wave reaches its peak decides the ride.
          if (p < 0.34 || ride === null) ride = waveRide(boat.fore);
          boat.trimPitch = (ride === "buried" ? 9 : ride === "dipped" ? 4.5 : 1.5) * bump;
          if (ride === "surfed") boat.speed += 0.9 / 60 * bump;
          else boat.speed = Math.max(0.6, boat.speed - (ride === "buried" ? 2.2 : 0.8) / 60 * bump);
          peak = Math.max(peak, boat.speed);
        } else if (ride !== null) {
          boat.trimPitch = 0;
          lastRide = ride;
          ride = null;
          waveEnded = true;
        }
        if (i === 0 && waveEnded) {
          peak = 0;
          return { collect: lastRide === "buried" ? "The bow dug into the water and she slowed right down."
            : lastRide === "surfed" ? "You were already aft, so the bow stayed up!" : "The bow dipped and she slowed." };
        }
        if (i === 1 && waveEnded && lastRide === "surfed") {
          const top = peak;
          peak = 0;
          return { collect: `Bow up! The wave lifted the stern and she surfed at ${knots(top)} knots.` };
        }
        if (waveEnded) peak = 0;
        if (i === 2 && (p === null || p < 0) && boat.fore >= -0.05)
          return { collect: "Forward again, ready for the next one. Aft when a wave lifts you, forward when it's gone.", stars: 1 };
      },
    };
  },
};

export const balanceLessons = [lightAir, breezy, wave];
/** The drag the hull pictures show: the share of speed the sailor's fore-and-aft seat is costing. */
export const dragShare = (fore: number, speed: number) => 1 - trimDrag(fore, speed);

// The boat on the home screen: sailing slowly down the river past the club, in a breeze that comes and goes.
//
// Nobody steers her, so rather than run the race sim (which would reach a bank or be put back on the course) this
// carries a boat the sim has already settled on a reach along a straight stretch of clear water, one sim tick at a
// time. The helm, sheet, heel and weight move a little with the puffs, so her sailors have something to do.
import { trailWake, type Boat } from "./sim/boat";
import { unit } from "./sim/math";
import { TICK, type RaceState } from "./sim/race";

/** Metres per second: nearly 3 knots, an easy sail that still leaves a wake. */
export const CRUISE_SPEED = 1.4;
/** She sails from this far short of where she was settled to this far past it, metres. */
export const CRUISE_REACH = 145;
/** Seconds before the end of the stretch at which `ending` turns true, so the picture can be faded out. */
const FADE = 0.7;

export interface Cruise {
  /** Sails one tick. True when she has just been put back at the start of the stretch, which the picture must not show. */
  step(): boolean;
  /** She is about to be put back: fade the picture. */
  readonly ending: boolean;
}

export function createCruise(state: RaceState): Cruise {
  const boat: Boat = state.boat;
  const { heading, heel, weight, boom, sheet, x, z } = boat;
  const course = unit(heading);
  const windward = Math.sign(weight) || 1;
  let along = 0;
  boat.wake.length = 0;
  boat.speed = CRUISE_SPEED;
  return {
    get ending() {
      return along > CRUISE_REACH - FADE * CRUISE_SPEED;
    },
    step() {
      state.tick++;
      boat.time += TICK;
      const t = state.tick * TICK;
      // Puffs a few seconds long, never the same twice running. 0 a lull … 1 a puff.
      const puff = 0.5 + 0.3 * Math.sin(t * 0.61) + 0.2 * Math.sin(t * 0.97 + 1.3);
      // The sailor leans out a moment after the puff heels her.
      const felt = 0.5 + 0.3 * Math.sin(t * 0.61 - 0.45) + 0.2 * Math.sin(t * 0.97 + 0.6);
      boat.heel = heel * (0.65 + 0.6 * puff);
      boat.weight = windward * (Math.abs(weight) - 0.02 + 0.13 * felt);
      boat.heading = heading + 1.7 * Math.sin(t * 0.23) + 0.7 * Math.sin(t * 0.51 + 2);
      boat.steer = 0.1 * Math.cos(t * 0.23) + 0.07 * Math.sin(t * 0.83 + 0.4);
      // Now and then a quick pull on the sheet, let out again slowly.
      const pull = t % 11;
      const hauled = pull < 0.9 ? pull / 0.9 : Math.max(0, 1 - (pull - 0.9) / 7);
      boat.sheet = sheet - 0.05 * hauled;
      boat.boom = boom * (1 - 0.07 * hauled - 0.03 * puff);
      const going = unit(boat.heading);
      boat.x += going.x * CRUISE_SPEED * TICK;
      boat.z += going.z * CRUISE_SPEED * TICK;
      trailWake(boat, going, going, TICK);
      along = (boat.x - x) * course.x + (boat.z - z) * course.z;
      if (along < CRUISE_REACH) return false;
      const dx = x - course.x * CRUISE_REACH - boat.x;
      const dz = z - course.z * CRUISE_REACH - boat.z;
      boat.x += dx;
      boat.z += dz;
      for (const point of boat.wake) {
        point.x += dx;
        point.z += dz;
      }
      along = -CRUISE_REACH;
      return true;
    },
  };
}

import type { Boat } from "../sim/boat";

/** Wait for sustained speed, then keep the star through small dips. Use race
 * time so pausing and different render rates don't change the reward. */
export function createFastPace() {
  let current: Boat | undefined, since: number | undefined, fast = false;
  return (boat: Boat, enabled: boolean) => {
    const knots = boat.speed * 1.944;
    if (current !== boat || (since !== undefined && boat.time < since)) {
      current = boat;
      since = undefined;
      fast = false;
    }
    if (!enabled || boat.trimState !== "drawing" || knots < (fast ? 3.9 : 4.3)) {
      since = undefined;
      fast = false;
    } else {
      since ??= boat.time;
      fast = boat.time - since >= 0.7;
    }
    return fast;
  };
}

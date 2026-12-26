// The wooden tiller stays out of the helm's body and forearms through hard tacks and gybes, when it swings right over to
// the side the sailor is sitting down on.
import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { RUDDER_MAX, RUDDER_Z, TILLER_LEN, TILLER_Y } from "../src/render/sabot/dims";
import { SPRINT } from "../src/sim/boat";
import type { InputEvent, RaceOptions } from "../src/sim/race";
import { hold, sail } from "./helpers/sailor-harness";

/** The tiller past its hinge with the extension, and its middle under it (src/render/sabot/hull.ts). */
const PAST = 0.125, UNDER = 0.055, HALF = 0.02;
/** Joints a limb or the trunk runs between, and how thick it is there, metres. */
const PARTS = [
  ["left forearm", "forearm_l", "hand_l", 0.03], ["right forearm", "forearm_r", "hand_r", 0.03],
  ["left thigh", "thigh_l", "shin_l", 0.05], ["right thigh", "thigh_r", "shin_r", 0.05],
  ["trunk", "pelvis", "chest", 0.1],
] as const;

/** Nearest two segments come to each other. */
function apart(a: Vector3, b: Vector3, c: Vector3, d: Vector3) {
  let least = Infinity;
  const p = new Vector3(), q = new Vector3();
  const along = d.clone().sub(c), length = along.lengthSq();
  for (let i = 0; i <= 40; i++) {
    p.copy(a).lerp(b, i / 40);
    const t = Math.min(1, Math.max(0, q.copy(p).sub(c).dot(along) / length));
    least = Math.min(least, p.distanceTo(q.copy(c).addScaledVector(along, t)));
  }
  return least;
}

/** How deep the tiller goes into each part of the sailor at worst, centimetres (negative: how clear it stays), and when. */
function intoTheSailor(script: InputEvent[], ticks: number, race: RaceOptions, start = 100) {
  const worst: Record<string, { deep: number; at: string; bad: number }> = {};
  const hinge = new Vector3(0, TILLER_Y - UNDER, RUDDER_Z), end = new Vector3();
  sail({ race, script, ticks, from: start }, (seen) => {
    const helm = seen.boat.steer * RUDDER_MAX, long = TILLER_LEN + PAST;
    end.set(-Math.sin(helm) * long, hinge.y, RUDDER_Z - Math.cos(helm) * long);
    for (const [name, from, to, thick] of PARTS) {
      const deep = 100 * (thick + HALF - apart(seen.at(from), seen.at(to), hinge, end));
      const so = worst[name] ??= { deep: -Infinity, at: "", bad: 0 };
      if (deep > 0) so.bad++;
      if (deep <= so.deep) continue;
      so.deep = +deep.toFixed(1);
      so.at = `tick ${seen.tick}, steer ${seen.boat.steer.toFixed(2)}, hips x ${seen.rig.state.x.toFixed(2)}, seat ${seen.rig.state.seat.toFixed(2)}, right ${seen.rig.state.rightSteers.toFixed(2)}`;
    }
  });
  return worst;
}

const REACH: RaceOptions = { freeWind: 9, assistance: "club", physics: 7 };

describe("the tiller and the helm", () => {
  // From a beam reach on port tack: up through the wind and on, held hard over; and away through the gybe.
  it.each([
    ["a tack held hard over", hold("ArrowLeft", 120, 420), 520, REACH],
    ["a tack back again", [...hold("ArrowLeft", 120, 330), ...hold("ArrowRight", 480, 800)], 900, REACH],
    ["a gybe held hard over", hold("ArrowRight", 120, 520), 600, REACH],
    ["a tack from close-hauled, holding on until she stops", [...hold("ArrowLeft", 60, 120), ...hold("ArrowLeft", 2100, 2300)], 2400,
      { assistance: "expert", physics: 7, course: SPRINT, trafficRoll: 0.5 }, 2050],
  ] as [string, InputEvent[], number, RaceOptions, number?][])("%s", (name, script, ticks, race, start) => {
    const seen = intoTheSailor(script, ticks, race, start);
    if (process.env.TILLER) console.log(name, JSON.stringify(seen, null, 1));
    for (const [part, { deep, at }] of Object.entries(seen)) expect(deep, `${part}: ${at}`).toBeLessThan(0.5);
  });
});

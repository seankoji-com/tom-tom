// A sailor sitting on the side of the boat rests on the gunwale. With the hips set 10 cm above it the seat of the
// shorts hovered about 2.5 cm over the rail, which showed plainly from the landing screen's low camera.
import { describe, expect, it } from "vitest";
import { beam, sheer, stationAt } from "../src/render/sabot/hull";
import type { Seat } from "../src/render/sabot/sailor";
import { GO, leadJoint, sail, VERTICES, type SailOptions } from "./helpers/sailor-harness";

/** Rail strip across the gunwale, outboard of the inner edge, as src/render/sabot/hull.ts builds it. */
const RAIL_IN = -0.02;
const RAIL_OUT = 0.017;
const RAIL_TOP = 0.01;

/** Lowest point of the backside and thighs over the rail, measured from the rail's top, on each seated tick. */
function seatGaps(options: SailOptions) {
  const gaps: number[] = [];
  sail(options, (seen) => {
    if (seen.tick % 30 || seen.rig.state.seat < 0.99 || seen.rig.state.hike > 0.01) return;
    const skin = seen.skinned();
    const side = Math.sign(seen.rig.state.x) || 1;
    let gap = Infinity;
    for (let v = 0; v < VERTICES; v++) {
      const joint = leadJoint(v);
      if (joint !== "pelvis" && !joint.startsWith("thigh")) continue;
      const x = skin[v * 3] * side, y = skin[v * 3 + 1], z = skin[v * 3 + 2];
      const t = stationAt(z);
      if (x < beam(t) + RAIL_IN || x > beam(t) + RAIL_OUT) continue;
      gap = Math.min(gap, y - sheer(t) - RAIL_TOP);
    }
    gaps.push(gap);
  });
  return gaps;
}

describe("sitting on the gunwale", () => {
  it.each<[string, SailOptions]>([
    ["a single-hander's helm", { ticks: GO + 300, from: GO + 100 }],
    ...(["helm-two-up", "crew"] as Seat[]).map((seat): [string, SailOptions] =>
      [`the two-up boat's ${seat}`, { ticks: 300, from: 120, seat, race: { assistance: "fun", freeWind: 11 } }]),
  ])("rests %s on the rail, neither hovering over it nor sunk into it", (_, options) => {
    const gaps = seatGaps(options);
    expect(gaps.length).toBeGreaterThan(3);
    for (const gap of gaps) {
      expect(gap).toBeLessThan(0.008);
      expect(gap).toBeGreaterThan(-0.012);
    }
  });
});

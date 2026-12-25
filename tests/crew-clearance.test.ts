// The second child in the two-up boat (Just Cruisin) against the solid parts of the boat: the skinned
// model, posed on every tick of a club race, has no vertex inside the centreboard case, the thwart, the
// decked-over bow or the mast, keeps its head under the boom, and keeps out of the helm's way.
//
// Review finding: in club series 4 the crew's pelvis entered the centreboard case at tick 4438, and a
// centred pose put 287 skinned vertices inside the case. The crew then sat forward of the thwart, where the
// case fills the middle of the boat; it now sits close behind the thwart (src/render/sabot/sailor.ts).
// The crew-clearance-*.test.ts files next to this one sail the races; this one sweeps every seat.
import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { STERN_SHEET } from "../src/render/sabot/hull";
import { cockpitFor } from "../src/render/sabot/sailor";
import { SailorRig } from "../src/render/sabot/sailor-rig";
import { makeBoat } from "../src/sim/boat";
import { gearPoints, leadJoint, measures, skeleton, VERTICES, verticesInside } from "./helpers/sailor-harness";

describe("two-up crew clear of the boat", () => {
  /** Sweeps the crew's weight from one side right across to the other and back, and counts vertices inside solids. */
  function sweep(
    booms: number[], change: (i: number) => object,
    allowed?: (rig: SailorRig) => ((solid: string, vertex: number) => boolean) | undefined,
  ) {
    const tillerTip = new Vector3();
    const sheetBlock = new Vector3();
    let poses = 0;
    const most: Record<string, number> = {};
    let first = "";
    for (const fore of [-1, 0, 1]) {
      for (const boom of booms) {
        // A rig reads its joints' rest places from the skeleton it is given, so each gets a fresh one.
        const { root, skinned } = skeleton();
        const rig = new SailorRig(root, measures, cockpitFor("crew"), 0, true);
        for (let i = 0; i <= 480; i++) {
          const weight = Math.cos((i / 240) * Math.PI);
          const boat = { ...makeBoat(), weight, fore, boom, tack: weight > 0 ? "starboard" as const : "port" as const, ...change(i) };
          gearPoints(boat, tillerTip, sheetBlock, STERN_SHEET);
          rig.step(boat, i, tillerTip, sheetBlock);
          poses++;
          const inside = verticesInside(skinned(), allowed?.(rig));
          for (const [name, count] of Object.entries(inside)) {
            most[name] = Math.max(most[name] ?? 0, count);
            first ||= `${count} in the ${name} at weight ${weight.toFixed(2)}, fore ${fore}, boom ${boom}: hips x ${rig.state.x.toFixed(2)}, seat ${rig.state.seat.toFixed(2)}, duck ${rig.state.duck.toFixed(2)}, hike ${rig.state.hike.toFixed(2)}, swim ${rig.state.swim.toFixed(2)}`;
          }
        }
      }
    }
    return { poses, most, first };
  }
  const tally = ({ poses, most, first }: ReturnType<typeof sweep>) =>
    `${poses} poses of ${VERTICES} vertices; ${Object.keys(most).length ? `most inside: ${Object.entries(most).map(([name, count]) => `${count} in the ${name}`).join(", ")}; first ${first}` : "none inside a solid"}`;

  it("every seat the crew can take: sitting in, hiking, crossing and ducked, forward and aft", () => {
    // Rival helms never hike right out or move far fore and aft, so the race alone does not show these. With
    // the boom held on the wrong side for the wind, the crew is also made to duck wherever it sits.
    const swept = sweep([-1.2, -0.33, 0, 0.33, 1.2], () => ({}));
    console.log(`crew swept across the boat: ${tally(swept)}`);
    expect(swept.most).toEqual({});
  }, 120_000);

  it("capsized: in the water and climbing back aboard, with only its hands on the thwart", () => {
    // The boat goes over as the sweep starts and is righted 1.85 s later; the crew holds on to the thwart.
    const holding = (rig: SailorRig) => (rig.state.swim > 0.02
      ? (solid: string, vertex: number) => solid === "thwart" && /^(hand|fingers|thumb)/.test(leadJoint(vertex))
      : undefined);
    // The boom stays where the wind has it, to starboard: over the crew when it comes back aboard on that side.
    const swept = sweep([makeBoat().boom], (i) => ({ heel: 50, recover: Math.max(0, 1.85 - (i % 240) / 60), tack: "port" }), holding);
    console.log(`crew capsized and righted: ${tally(swept)}`);
    expect(swept.most).toEqual({});
  }, 120_000);
});

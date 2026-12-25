// The helm's feet on either tack: toes reaching under the hiking strap, and no boot in the mainsheet's coil.
// Judged on the skinned model, not the ankle joints, which stand well back from the toes.
import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { COIL_REACH, floorAt, SHEET_TAIL, THWART_Z } from "../src/render/sabot/hull";
import { cockpitAt } from "../src/render/sabot/sailor";
import { SailorRig } from "../src/render/sabot/sailor-rig";
import { makeBoat } from "../src/sim/boat";
import { gearPoints, measures, skeleton, VERTICES } from "./helpers/sailor-harness";

/** Half the width of the strap's webbing (./hull.ts). */
const STRAP_HALF = 0.021;

/** The boots' vertices in the boat's frame after two seconds of one sailing state. */
function boots(weight: number, fore: number) {
  // The boots are what stands below 10 cm in the bind pose.
  const bind = skeleton().skinned().slice();
  const { root, skinned } = skeleton();
  const rig = new SailorRig(root, measures, cockpitAt);
  const boat = { ...makeBoat(), weight, fore, tack: weight > 0 ? "starboard" as const : "port" as const, boom: weight > 0 ? -0.4 : 0.4 };
  const tillerTip = new Vector3(), sheetBlock = new Vector3();
  gearPoints(boat, tillerTip, sheetBlock);
  for (let tick = 0; tick < 120; tick++) rig.step(boat, tick, tillerTip, sheetBlock);
  const posed = skinned();
  const out: Vector3[] = [];
  for (let v = 0; v < VERTICES; v++) if (bind[v * 3 + 1] < 0.1) out.push(new Vector3().fromArray(posed, v * 3));
  return out;
}

describe("the helm's feet", () => {
  for (const [tack, side] of [["port", -1], ["starboard", 1]] as const) {
    for (const [pose, weight] of [["seated", 0.42], ["hiking", 1]] as const) {
      for (const fore of [-1, 0, 1]) {
        it(`${pose} on ${tack} with fore ${fore}: toes under the strap, boots out of the coil`, () => {
          const verts = boots(side * weight, fore);
          expect(verts.length).toBeGreaterThan(100);
          const inCoil = verts.filter((p) => Math.abs(p.x - SHEET_TAIL[0]) < COIL_REACH[0]
            && Math.abs(p.z - SHEET_TAIL[2]) < COIL_REACH[1] && p.y < floorAt(p.z) + 0.04);
          expect(inCoil.length).toBe(0);
          // Some of the boot reaches the webbing, over the strap's own run.
          expect(Math.min(...verts.map((p) => side * p.x))).toBeLessThan(STRAP_HALF);
          expect(Math.min(...verts.map((p) => p.z))).toBeGreaterThan(THWART_Z - 0.1);
        });
      }
    }
  }
});

// The capsule-built stand-in sailor, shown while the rigged model loads and kept if it fails to load.
//
// Review finding: when the model failed, the two-up boat's second child ran the helm's reach and held out
// its hands for the tiller extension and the mainsheet. The stand-in crew now has a pose of its own.
import { Vector3 } from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXTENSION_LEN } from "../src/render/sabot/dims";
import { THWART_AFT_Z } from "../src/render/sabot/hull";
import { cockpitFor, ProceduralSailor, Sailor, sailorModel, TOBY_KIT } from "../src/render/sabot/sailor";
import { makeBoat, type Boat } from "../src/sim/boat";
import { gearPoints } from "./helpers/sailor-harness";

const tillerTip = new Vector3();
const sheetBlock = new Vector3();

/** Poses a stand-in for a second or so of a sailing state, as the boat model does each sim tick. */
function posed<T extends { step: Sailor["step"] }>(sailor: T, change: Partial<Boat>) {
  const boat = { ...makeBoat(), ...change };
  gearPoints(boat, tillerTip, sheetBlock);
  for (let i = 0; i < 60; i++) sailor.step(boat, i, tillerTip, sheetBlock);
  return sailor;
}

const states: Partial<Boat>[] = [
  {}, { steer: 1 }, { steer: -1, sheetLoad: 1 }, { weight: -1, steer: -1 }, { weight: 0.08, boom: 0 },
  { weight: 0.42, tack: "starboard", boom: -0.4 }, { weight: 1, fore: 1, tack: "starboard", boom: -0.4, steer: 1 }, { fore: -1 },
];

describe("stand-in sailor", () => {
  let url: string | null;
  beforeAll(() => {
    url = sailorModel.url;
    sailorModel.url = null; // as when the model cannot be fetched: every boat keeps its stand-in
  });
  afterAll(() => {
    sailorModel.url = url;
  });

  it("the helm reaches for the tiller extension and the mainsheet", () => {
    for (const state of states) {
      const helm = posed(new ProceduralSailor(TOBY_KIT, "helm-two-up"), state);
      expect(helm.tillerHand.distanceTo(tillerTip)).toBeLessThanOrEqual(EXTENSION_LEN + 0.03);
      // One hand aft on the extension, the other forward on the sheet.
      expect(helm.tillerHand.distanceTo(helm.sheetHand)).toBeGreaterThan(0.1);
    }
  });

  it("the crew holds the sheet above the bracing hand and stays clear of the tiller", () => {
    let nearestTiller = Infinity;
    let furthestHand = 0;
    for (const state of states) {
      const crew = posed(new ProceduralSailor(TOBY_KIT, "crew"), state);
      const helm = posed(new ProceduralSailor(TOBY_KIT, "helm-two-up"), state);
      const hands = [crew.tillerHand, crew.sheetHand];
      for (const hand of hands) {
        // Both hands stay close to the crew and clear of the helm.
        furthestHand = Math.max(furthestHand, hand.distanceTo(crew.hips));
        expect(hand.distanceTo(crew.hips)).toBeLessThan(0.42);
        expect(hand.y).toBeGreaterThan(crew.hips.y);
        nearestTiller = Math.min(nearestTiller, hand.distanceTo(helm.tillerHand));
        expect(hand.distanceTo(helm.tillerHand)).toBeGreaterThan(0.25);
      }
      // The sheet grip sits above the knee when the sheet is steady.
      expect(hands[0].distanceTo(hands[1])).toBeGreaterThan(0.12);
      expect(hands[0].distanceTo(hands[1])).toBeLessThan(0.35);
      expect(Math.abs(crew.sheetHand.y - crew.tillerHand.y - 0.08)).toBeLessThan(0.02);
      // The same hands whatever the helm and the sheet are doing.
      const again = posed(new ProceduralSailor(TOBY_KIT, "crew"), { ...state, steer: -(state.steer ?? 0.5), sheetLoad: 0 });
      expect(again.tillerHand.distanceTo(crew.tillerHand)).toBeLessThan(1e-6);
      expect(again.sheetHand.distanceTo(crew.sheetHand)).toBeLessThan(1e-6);
    }
    console.log(`stand-in crew: hands at most ${(furthestHand * 100).toFixed(0)} cm from its hips, never nearer the helm's steering hand than ${(nearestTiller * 100).toFixed(0)} cm`);
  });

  it("the crew sits where the rigged crew does: close behind the thwart, ahead of the helm, clear of the thwart", () => {
    for (const state of states) {
      const crew = posed(new ProceduralSailor(TOBY_KIT, "crew"), state);
      const helm = posed(new ProceduralSailor(TOBY_KIT, "helm-two-up"), state);
      const cockpit = cockpitFor("crew")(state.fore ?? 0);
      expect(crew.hips.z).toBeCloseTo(cockpit.seatZ - (state.fore ?? 0) * 0.24, 6);
      expect(crew.hips.z).toBeGreaterThan(THWART_AFT_Z + 0.12);
      expect(helm.hips.z - crew.hips.z).toBeGreaterThan(0.38);
      // Feet on the cockpit floor behind the thwart, not under it.
      for (const foot of crew.feet) expect(foot.z).toBeGreaterThan(THWART_AFT_Z);
    }
  });

  it("is what a two-up boat's crew gets when the model is unavailable", () => {
    const crew = posed(new Sailor(TOBY_KIT, { seat: "crew" }), { steer: 1, sheetLoad: 1 });
    const helm = posed(new Sailor(TOBY_KIT, { seat: "helm-two-up" }), { steer: 1, sheetLoad: 1 });
    expect(crew.isRigged).toBe(false);
    expect(helm.tillerHand.distanceTo(tillerTip)).toBeLessThanOrEqual(EXTENSION_LEN + 0.03);
    expect(crew.tillerHand.distanceTo(helm.tillerHand)).toBeGreaterThan(0.25);
    expect(crew.tillerHand.distanceTo(crew.sheetHand)).toBeLessThan(0.35);
    crew.dispose();
    helm.dispose();
  });
});

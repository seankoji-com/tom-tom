// The second child in the two-up boat (Just Cruisin) against the solid parts of the boat: the skinned
// model, posed on every tick of a club race, has no vertex inside the centreboard case, the thwart, the
// decked-over bow or the mast, keeps its head under the boom, and keeps out of the helm's way.
//
// Review finding: in club series 4 the crew's pelvis entered the centreboard case at tick 4438, and a
// centred pose put 287 skinned vertices inside the case. The crew then sat forward of the thwart, where the
// case fills the middle of the boat; it now sits close behind the thwart (src/render/sabot/sailor.ts).
import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { BOOM_Y } from "../src/render/sabot/dims";
import { STERN_SHEET } from "../src/render/sabot/hull";
import { cockpitFor } from "../src/render/sabot/sailor";
import { boomDistance } from "../src/render/sabot/sailor-pose";
import { SailorRig } from "../src/render/sabot/sailor-rig";
import { makeBoat } from "../src/sim/boat";
import { pickRivals } from "../src/sim/fleet";
import type { RaceState } from "../src/sim/race";
import { createSeries } from "../src/sim/series";
import { gearPoints, leadJoint, measures, sail, skeleton, VERTICES, verticesInside } from "./helpers/sailor-harness";

/** Club series whose five rivals include the two-up boat. */
const twoUpSeeds = Array.from({ length: 40 }, (_, i) => i + 1).filter((seed) => pickRivals(100 + seed, 5).some((boat) => boat.crew === 2));
const twoUp = (race: RaceState) => 1 + race.rivals.findIndex((rival) => rival.entry?.fleet?.crew === 2);
/** Underside of the boom's spar: where the crew's head passes it carries no blocks. */
const SPAR_UNDER = BOOM_Y - 0.021;

interface Worst {
  ticks: number;
  /** Ticks with any vertex inside a solid, and the most vertices inside each solid on any one tick. */
  bad: number;
  most: Record<string, number>;
  first: string;
  /** How much of the race the crew spent crossing the boat or ducked: the poses that pass the thwart and case. */
  crossing: number;
  /** Ticks the boom was over the crew's head, and the least the top of the cap was below the spar on any of them. */
  underBoom: number;
  headroom: number;
  /** Nearest the helm's head came to the crew's hips or chest, joint to joint. */
  apart: number;
  apartAt: string;
}

/** Poses the crew of the two-up boat, and its helm, through a club race. */
function crewThroughRace(seed: number, ticks: number): Worst {
  const worst: Worst = { ticks: 0, bad: 0, most: {}, first: "", crossing: 0, underBoom: 0, headroom: Infinity, apart: Infinity, apartAt: "" };
  const cockpit = cockpitFor("crew")(0);
  sail({ race: { startMode: "club", series: createSeries(seed) }, boat: twoUp, seat: "crew", partner: "helm-two-up", ticks }, (seen) => {
    worst.ticks++;
    const { rig, boat } = seen;
    if (rig.state.seat < 0.5 || rig.state.duck > 0.5) worst.crossing++;
    if (rig.state.swim < 0.01 && boomDistance(rig.headTop.x, rig.headTop.z, boat.boom, cockpit) < 0.1) {
      worst.underBoom++;
      worst.headroom = Math.min(worst.headroom, SPAR_UNDER - rig.headTop.y);
    }
    const helm = seen.partner!;
    const head = helm.at("head");
    const apart = Math.min(head.distanceTo(seen.at("pelvis")), head.distanceTo(seen.at("chest")));
    if (apart < worst.apart) {
      worst.apart = apart;
      worst.apartAt = `tick ${seen.tick}, crew hips x ${rig.state.x.toFixed(2)}, helm hips x ${helm.rig.state.x.toFixed(2)}`;
    }
    const inside = verticesInside(seen.skinned());
    const names = Object.keys(inside);
    if (!names.length) return;
    worst.bad++;
    for (const name of names) worst.most[name] = Math.max(worst.most[name] ?? 0, inside[name]);
    worst.first ||= `tick ${seen.tick}: ${names.map((name) => `${inside[name]} in the ${name}`).join(", ")} (hips x ${rig.state.x.toFixed(2)}, seat ${rig.state.seat.toFixed(2)}, duck ${rig.state.duck.toFixed(2)}, hike ${rig.state.hike.toFixed(2)}, swim ${rig.state.swim.toFixed(2)}, weight ${boat.weight.toFixed(2)})`;
  });
  return worst;
}

const report = (worst: Worst) =>
  `${worst.bad} of ${worst.ticks} ticks with vertices inside a solid${worst.bad ? `; most on one tick: ${Object.entries(worst.most).map(([name, count]) => `${count} in the ${name}`).join(", ")}; first at ${worst.first}` : ""}; crossing or ducked for ${worst.crossing} ticks; boom over the head on ${worst.underBoom} ticks, cap at least ${(worst.headroom * 100).toFixed(1)} cm under the spar; helm's head never nearer the crew's hips or chest than ${(worst.apart * 100).toFixed(0)} cm (${worst.apartAt})`;

function expectClear(worst: Worst) {
  expect(worst.crossing).toBeGreaterThan(30); // the crew did cross the boat
  expect(worst.most).toEqual({});
  expect(worst.underBoom).toBeGreaterThan(0);
  expect(worst.headroom).toBeGreaterThan(0);
  // The helm crosses after the crew, so its folded head is never in the crew's back.
  expect(worst.apart).toBeGreaterThan(0.22);
}

describe("two-up crew clear of the boat", () => {
  it("the two-up boat sails in club series 4", () => {
    expect(twoUpSeeds).toContain(4);
    expect(twoUpSeeds.length).toBeGreaterThanOrEqual(4);
  });

  it("club series 4: no skinned vertex of the crew inside the case, thwart, foredeck or mast, all race", () => {
    // 60 s of start sequence, then the race until the fleet is home or the three-minute limit.
    const worst = crewThroughRace(4, 60 * 60 + 180 * 60);
    console.log(`club series 4, crew of Just Cruisin: ${report(worst)}`);
    expect(worst.ticks).toBeGreaterThan(4438);
    expectClear(worst);
  }, 120_000);

  it("the same across other club series with the two-up boat", () => {
    for (const seed of twoUpSeeds.filter((s) => s !== 4).slice(0, 4)) {
      const worst = crewThroughRace(seed, 60 * 60 + 100 * 60);
      console.log(`club series ${seed}, crew of Just Cruisin: ${report(worst)}`);
      expectClear(worst);
    }
  }, 240_000);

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

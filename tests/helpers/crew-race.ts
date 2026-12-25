import { expect, it } from "vitest";
import { BOOM_Y } from "../../src/render/sabot/dims";
import { cockpitFor } from "../../src/render/sabot/sailor";
import { boomDistance } from "../../src/render/sabot/sailor-pose";
import { pickRivals } from "../../src/sim/fleet";
import type { RaceState } from "../../src/sim/race";
import { createSeries } from "../../src/sim/series";
import { sail, verticesInside } from "./sailor-harness";

/** Club series whose five rivals include the two-up boat. */
export const twoUpSeeds = Array.from({ length: 40 }, (_, i) => i + 1).filter((seed) => pickRivals(100 + seed, 5).some((boat) => boat.crew === 2));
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
export function crewThroughRace(seed: number, ticks: number): Worst {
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

export const report = (worst: Worst) =>
  `${worst.bad} of ${worst.ticks} ticks with vertices inside a solid${worst.bad ? `; most on one tick: ${Object.entries(worst.most).map(([name, count]) => `${count} in the ${name}`).join(", ")}; first at ${worst.first}` : ""}; crossing or ducked for ${worst.crossing} ticks; boom over the head on ${worst.underBoom} ticks, cap at least ${(worst.headroom * 100).toFixed(1)} cm under the spar; helm's head never nearer the crew's hips or chest than ${(worst.apart * 100).toFixed(0)} cm (${worst.apartAt})`;

export function expectClear(worst: Worst) {
  expect(worst.crossing).toBeGreaterThan(30); // the crew did cross the boat
  expect(worst.most).toEqual({});
  expect(worst.underBoom).toBeGreaterThan(0);
  expect(worst.headroom).toBeGreaterThan(0);
  // The helm crosses after the crew, so its folded head is never in the crew's back.
  expect(worst.apart).toBeGreaterThan(0.22);
}

/** One race each for the club series numbered `from` to `to` (from 0) of those, besides series 4, with the two-up boat. */
export function crewClearInOtherSeries(from: number, to: number) {
  it.each(twoUpSeeds.filter((seed) => seed !== 4).slice(from, to))("the same in club series %i with the two-up boat", (seed) => {
    const worst = crewThroughRace(seed, 60 * 60 + 100 * 60);
    console.log(`club series ${seed}, crew of Just Cruisin: ${report(worst)}`);
    expectClear(worst);
  }, 120_000);
}

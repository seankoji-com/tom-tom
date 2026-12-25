// The two-up crew through whole club races; see crew-clearance.test.ts. In a file of its own so that Vitest
// can run it beside the other long simulations.
import { describe, expect, it } from "vitest";
import { crewThroughRace, expectClear, report, twoUpSeeds } from "./helpers/crew-race";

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
});

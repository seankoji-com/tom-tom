// The two-up crew through whole club races; see crew-clearance.test.ts. In a file of its own so that Vitest
// can run it beside the other long simulations.
import { describe } from "vitest";
import { crewClearInOtherSeries } from "./helpers/crew-race";

describe("two-up crew clear of the boat", () => crewClearInOtherSeries(0, 2));

import { describe } from "vitest";
import { clubSeeds, everyBoatRoundsEveryMark } from "./helpers/race-fleet";

describe("racing rules", () => everyBoatRoundsEveryMark([...clubSeeds(21, 10), ["learn", 1]]));

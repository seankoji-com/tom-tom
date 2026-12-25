import { describe } from "vitest";
import { clubSeeds, everyBoatRoundsEveryMark } from "./helpers/race-fleet";

describe("club starts and series", () => everyBoatRoundsEveryMark(clubSeeds(11, 10)));

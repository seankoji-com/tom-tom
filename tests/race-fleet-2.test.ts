import { describe } from "vitest";
import { clubSeeds, everyBoatRoundsEveryMark } from "./helpers/race-fleet";

describe("racing rules", () => everyBoatRoundsEveryMark(clubSeeds(11, 10)));

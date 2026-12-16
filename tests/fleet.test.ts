import { describe, expect, it } from "vitest";
import { boatName, createRace } from "../src/sim/race";
import { FLEET, liveryKey, pickRivals, RIVALS, TOM_TOM } from "../src/sim/fleet";

import { recordRace, restoreSeries } from "../src/sim/series";

describe("club fleet", () => {
  it("keeps the old lanes through a saved series, then admits Flash in new draws", () => {
    const seed = Array.from({ length: 100 }, (_, i) => i + 1)
      .find(n => pickRivals(100 + n, 5).some(b => b.name === "Flash"))!;
    const times = [1, 2, 3, 4, 5, 6];
    const old = restoreSeries({ seed, results: [times] }, 6);
    for (const series of [old, recordRace(old, times)]) {
      expect(createRace({ startMode: "club", series }).rivals.map(boatName)).not.toContain("Flash");
    }
    const fresh = restoreSeries(recordRace({ seed, results: [] }, times), 6);
    expect(createRace({ startMode: "club", series: fresh }).rivals.map(boatName)).toContain("Flash");
  });
  it("matches the owner's list exactly", () => {
    expect(FLEET).toHaveLength(21);
    expect(FLEET.map((entry) => `${entry.sail} ${entry.name}`)).toEqual([
      "7081 Need for Speed", "7017 Need For Speed", "1531 Whisper", "7070 CB Valiant", "7043 Kekipi",
      "1490 Upbeat", "7123 Chimpanspeed", "7045 Firebolter", "7000 Tom Tom", "1585 Adventure Time",
      "2611 On the Loose", "7116 Manta Ray", "7000 SwordFish", "1243 Just Cruisin", "7014 Viper",
      "1477 Missing in Action", "2560 Wild Side", "7115 Usual Suspect", "7021 Luigi", "7066 CB Like a Laser", "7117 Flash",
    ]);
    expect(FLEET.filter((entry) => entry.division === "S-2up").map((entry) => entry.name)).toEqual(["Just Cruisin"]);
    expect(FLEET.find((entry) => entry.name === "Just Cruisin")!.crew).toBe(2);
  });

  it("finds Tom Tom by name even though SwordFish also carries 7000", () => {
    expect(TOM_TOM.name).toBe("Tom Tom");
    expect(RIVALS).toHaveLength(20);
    expect(RIVALS.some((entry) => entry.name === "Tom Tom")).toBe(false);
  });

  it("keeps the player out of the draw and in the player lane in every Sabot", () => {
    for (const startMode of ["learn", "club"] as const) {
      const baseline = createRace({ startMode });
      for (const boat of FLEET) {
        const race = createRace({ startMode, player: liveryKey(boat) });
        expect(boatName(race.boat)).toBe(boat.name);
        expect(race.boat.entry).toBeNull();
        expect(race.boat.lane).toBe(baseline.boat.lane);
        expect(race.rivals.map(boatName)).toEqual(baseline.rivals.map(rival =>
          rival.entry?.fleet === boat ? TOM_TOM.name : boatName(rival)));
      }
    }
    expect(boatName(createRace({ player: "unknown" }).boat)).toBe("Tom Tom");
  });

  it("picks the same rivals for the same seed, different rivals across seeds, never Tom Tom", () => {
    const a = pickRivals(1, 5);
    expect(pickRivals(1, 5)).toEqual(a);
    expect(new Set(a.map((entry) => entry.name)).size).toBe(5);
    expect(a).not.toContain(TOM_TOM);
    const seen = new Set<string>();
    for (let seed = 1; seed <= 10; seed++) for (const entry of pickRivals(seed, 5)) seen.add(entry.name);
    expect(seen.size).toBeGreaterThan(12);
    expect(pickRivals(3, 50)).toHaveLength(20);
  });
});

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FLEET, liveryKey, TOM_TOM } from "../src/sim/fleet";
import { createRace } from "../src/sim/race";
import { createSeries, recordRace, type SeriesState } from "../src/sim/series";
import { load, save, trophies, update } from "../src/clubhouse/book";
import { earned, lineup, remember, rivalries, season } from "../src/clubhouse/season";

const results = (seed: number, time: number | null = 1): SeriesState =>
  ({ seed, results: Array.from({ length: 3 }, () => [time, 2, 3, 4, 5, 6]) });
const oldKey = "tom-tom-club-series-river";
const saved = new Map<string, string>();
beforeEach(() => {
  saved.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

it("keeps the original series and badges separate through switches and reloads", async () => {
  saved.set(oldKey, JSON.stringify(results(4)));
  const first = await import("../src/clubhouse/profiles");
  expect(first.storageKey(oldKey)).toBe(oldKey);
  const book = load();
  expect(book.history[liveryKey(TOM_TOM)]).toEqual([{ ...results(4), fleetVersion: 1 }]);
  book.badges = ["gybe"];
  expect(save(book)).toBe(true);
  expect(first.selectSailor("2")).toBe(true);
  expect(first.storageKey(oldKey)).toBe(oldKey);
  vi.resetModules();
  const second = await import("../src/clubhouse/profiles");
  const other = await import("../src/clubhouse/book");
  expect(second.storageKey(oldKey)).not.toBe(oldKey);
  expect(other.load().history[liveryKey(TOM_TOM)]).toEqual([]);
  expect(other.load().badges).toEqual([]);
  expect(second.selectSailor("0")).toBe(false);
  expect(second.selectSailor("1")).toBe(true);
  vi.resetModules();
  expect((await import("../src/clubhouse/book")).load()).toEqual(book);
  expect(saved.get(oldKey)).toBe(JSON.stringify(results(4)));
});

it("recovers valid results from a damaged save and rejects blocked storage", async () => {
  saved.set(oldKey, "{");
  saved.set("tom-tom-clubhouse-v1", JSON.stringify({
    history: { [liveryKey(TOM_TOM)]: [null, { results: [[0]] }, results(5)] },
    badges: ["gybe", "<script>"],
  }));
  const book = load();
  expect(book.history[liveryKey(TOM_TOM)]).toEqual([{ ...results(5), fleetVersion: 1 }]);
  expect(book.badges).toEqual(["gybe"]);
  vi.stubGlobal("localStorage", undefined);
  expect(save(book)).toBe(false);
  expect((await import("../src/clubhouse/profiles")).selectSailor("2")).toBe(false);
});

it("replaces partial series exactly once, scores places, and keeps cups across seasons", () => {
  const book = load();
  const history = book.history[liveryKey(TOM_TOM)];
  remember(history, recordRace(createSeries(), [1, 2, 3, 4, 5, 6]));
  remember(history, results(1));
  remember(history, results(1));
  expect(history).toHaveLength(1);
  expect(season(history).cup).toBe("");
  for (let seed = 2; seed <= 6; seed++) remember(history, results(seed, seed <= 3 ? 3.5 : 7));
  expect(trophies(book).map(t => t.cup)).toEqual(["Silver", "Bronze"]);
  expect(season([results(1), results(2), results(3)]).cup).toBe("Gold");
  expect(season([results(1), results(2), results(3, null)]).cup).toBe("");
});

it("uses the actual seeded fleet and scores ties and DNFs for both boats named by sail 7000", () => {
  const player = FLEET.find(b => b.name === "SwordFish")!;
  const race = createRace({ player: liveryKey(player), startMode: "club", series: createSeries(8) });
  const book = load();
  race.series = { seed: 8, results: [[1, 1, 2, 3, 4, 5], [null, 2, 3, 4, 5, 6], [3, null, 4, 5, 6, 7]] };
  race.mode = "finished";
  update(book, race);
  const history = book.history[liveryKey(player)];
  expect(book.history[liveryKey(TOM_TOM)]).toEqual([]);
  expect(lineup(player, history[0]).slice(1)).toEqual(race.rivals.map(r => r.entry!.fleet));
  expect(rivalries(player, history)).toContainEqual({ boat: race.rivals[0].entry!.fleet, wins: 1, losses: 1, ties: 1 });
});

it("awards skill badges only for completed sails and counts only the player's signals", () => {
  const race = createRace({ startMode: "club" });
  race.startTime = 3;
  race.cleanCrossings = 1;
  race.log.push({ tick: 1, text: "", signal: "gybe", gybeBoat: 0 }, { tick: 2, text: "", signal: "crash-gybe", gybeBoat: 1 });
  race.mode = "finished";
  expect(earned(race)).toEqual([]);
  race.boat.finishTime = 300;
  race.rivals[0].finishTime = 290;
  expect(earned(race)).toEqual(["start", "gybe", "wash", "rules"]);
  race.log.push({ tick: 3, text: "", signal: "crash-gybe", gybeBoat: 0, protest: { boat: 0, rule: 13 } });
  expect(earned(race)).toEqual(["start", "wash"]);
});

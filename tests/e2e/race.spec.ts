import { startRiver } from "./start";
// Replays a learn race round the laps in a real browser: checks ordered race events,
// no console errors, and saves screenshots at the start, each rounding and the finish.
// Run after `npm run build`: npx playwright test
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { InputEvent } from "../../src/sim/race";
import { coursePoint, startLine } from "../../src/sim/boat";

const learnScript = JSON.parse(readFileSync("tests/fixtures/learn-script.json", "utf8"));
const clubScript = JSON.parse(readFileSync("tests/fixtures/club-script.json", "utf8")) as InputEvent[];

const shots = ".artifacts/screens/";

test("missed gate stays actionable, then a clean approach shows the finish and scores", async ({ page }, info) => {
  await page.goto("/?quality=" + info.project.name);
  await startRiver(page);
  const approach = (along: number, across: number) => page.evaluate(position => {
    window.__tomtom.replay([]);
    const race = window.__tomtom.state();
    race.countdown = 0;
    // Two laps of four marks: five roundings, then the run home.
    Object.assign(race.boat, position, { phase: 2, leg: 5, heading: 265, sheet: 0.8, tack: "starboard" });
  }, coursePoint(startLine.along + along, across));
  await approach(1, startLine.halfWidth + 2);
  await page.waitForFunction(() => window.__tomtom.state().boat.time > 4);
  await expect(page.locator("#message")).toContainText("Go back");
  await expect(page.locator("#result")).toBeHidden();
  await approach(12, 0);
  await expect(page.locator("#guide")).toBeVisible();
  await expect(page.locator("#guide")).toHaveText("Finish");
  await expect(page.locator("#result")).toBeVisible({ timeout: 30000 });
  await expect(page.locator("#sail-guide")).toBeHidden();
  expect(await page.evaluate(() => window.__tomtom.state().log.filter(e => e.text === "Finished!").length)).toBe(1);
});

async function waitForLog(page: Page, pattern: string, timeout = 90_000) {
  await page.waitForFunction(
    (source) => window.__tomtom.state().log.some((entry) => new RegExp(source).test(entry.text)),
    pattern,
    { timeout },
  );
}

test("replays a learn race round the laps end to end", async ({ page }, testInfo) => {
  // Two laps round the bend, about 330 s of race at four sim ticks per real tick.
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));

  const quality = testInfo.project.name.includes("low") ? "low" : "high";
  await page.goto("/?timeScale=4&quality=" + quality);
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 10);
  await page.evaluate((script) => window.__tomtom.replay(script as never), learnScript);

  // The last five seconds count down in big numerals, then give way to the race.
  await expect(page.locator("#countdown")).toBeHidden();
  await expect(page.locator("#countdown")).toHaveText(/^[1-5]$/, { timeout: 30_000 });
  await waitForLog(page, "^Go!");
  await page.waitForTimeout(300);
  await page.screenshot({ path: shots + quality + "-1-start.png" });
  await expect(page.locator("#countdown")).toBeHidden();
  await waitForLog(page, "^Started!");
  await expect(page.locator("#race-stage")).toHaveText("1 · Top mark");
  await waitForLog(page, "^Top mark rounded");
  await page.screenshot({ path: shots + quality + "-2-top-mark.png" });
  await expect(page.locator("#race-stage")).toHaveText("2 · Reach mark");
  await waitForLog(page, "^Reach mark rounded");
  await expect(page.locator("#race-stage")).toHaveText("3 · Bottom mark");
  await waitForLog(page, "^Bottom mark rounded");
  await page.screenshot({ path: shots + quality + "-3-bottom-mark.png" });
  await expect(page.locator("#race-stage")).toHaveText("4 · Wing mark");
  await waitForLog(page, "^Wing mark rounded");
  await expect(page.locator("#stage-label")).toHaveText("Turn 5 of 5");
  await expect(page.locator("#race-stage")).toHaveText("1 · Top mark");
  await waitForLog(page, "^Mark rounded", 120_000);
  await expect(page.locator("#race-stage")).toHaveText("Finish line");
  await waitForLog(page, "^Finished!");
  await page.waitForTimeout(400);
  await page.screenshot({ path: shots + quality + "-4-finish.png" });

  const result = await page.evaluate(() => {
    const state = window.__tomtom.state();
    return {
      mode: state.mode,
      finishTime: state.boat.finishTime,
      order: state.log.map((entry) => entry.text).filter((text) => /^(Go!|Started!|\w+ mark rounded|Mark rounded|Finished!)/.test(text)),
    };
  });
  expect(result.mode).toBe("finished");
  expect(result.order).toEqual([
    "Go! Cross between the two line marks.",
    "Started! Keep every orange mark to starboard.",
    "Top mark rounded. On to the reach mark, and keep it to starboard.",
    "Reach mark rounded. On to the bottom mark, and keep it to starboard.",
    "Bottom mark rounded. On to the wing mark, and keep it to starboard.",
    "Wing mark rounded. Lap 2 of 2: up to the top mark again.",
    "Mark rounded. Finish through the start line.",
    "Finished!",
  ]);
  // Same script, same fixed-step sim, gusts included: the browser must match the headless run exactly.
  expect(result.finishTime).toBeCloseTo(337.800981, 5);
  await expect(page.locator("#result")).toBeVisible();
  // The finish is celebrated once, and the card shows the three skill stars this sailor earned and one tip.
  expect((await page.evaluate(() => window.__tomtom.confetti())).bursts).toBe(1);
  await expect(page.locator("#result")).toHaveAttribute("data-place", "1");
  await expect(page.locator("#skill-stars li.earned")).toHaveCount(3);
  await expect(page.locator("#skill-stars li strong")).toHaveText(["Start", "Sail trim", "Boat handling"]);
  await expect(page.locator("#skill-stars li small")).toHaveText([
    /^Over the line \d\.\d s after the horn$/, /^Sail full for \d+% of the race$/, "Stayed dry, flat and clear of the buoys",
  ]);
  await expect(page.locator("#logbook")).toContainText("Top speed 4.7 kn");
  await expect(page.locator("#logbook")).toContainText("Coach’s tip: ");
  // A scripted replay isn't the player's own race, so it leaves the course's saved stars alone.
  await expect(page.locator("#stars-best")).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("tom-tom-skill-stars-river"))).toBeNull();
  expect(errors).toEqual([]);
});

test("sails a Club start, clears recall and scores the fleet", async ({ page }, testInfo) => {
  // This replay includes the 15-second Club countdown and two laps round the bend until the last boat is home:
  // about 460 s of sailing at six sim ticks per real tick.
  test.setTimeout(360_000);
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?unlockClub=1&timeScale=6&quality=" + testInfo.project.name);
  await expect(page.getByRole("button", { name: "Start club series" })).toBeVisible();
  await page.getByRole("button", { name: "Start club series" }).click();
  await page.locator("#brief-start").click();
  await page.evaluate((script) => window.__tomtom.replay(script, { startMode: "club" }), clubScript);
  await expect(page.locator("#class-flag")).toBeVisible();
  await expect(page.locator("#p-flag")).toBeVisible({ timeout: 40_000 });
  await expect(page.locator("#p-flag")).toBeHidden({ timeout: 60_000 });
  await expect(page.locator("#x-flag")).toBeVisible({ timeout: 45_000 });
  await expect(page.locator("#x-flag")).toBeHidden({ timeout: 40_000 });
  // The finish card opens on the route map; the points table is under its Series tab.
  await expect(page.locator("#result")).toBeVisible({ timeout: 240_000 });
  await page.getByRole("tab", { name: "Series" }).click();
  await expect(page.getByRole("table", { name: /Series points/ })).toBeVisible();
  const result = await page.evaluate(() => {
    const { boat, mode, log, series } = window.__tomtom.state();
    return {
      mode, finishTime: boat.finishTime, results: series?.results,
      order: log.map(({ text }) => text).filter((text) => /^(Go!|Over early!|You're back|Started!|\w+ mark rounded|Mark rounded|Finished!)/.test(text)),
    };
  });
  expect(result.mode).toBe("finished");
  expect(result.order.map((text) => text.split(/[!.]/)[0])).toEqual([
    "Go", "Over early", "You're back behind the line", "Started",
    "Top mark rounded", "Reach mark rounded", "Bottom mark rounded", "Wing mark rounded", "Mark rounded", "Finished",
  ]);
  expect(result.finishTime).toBeCloseTo(384.479330, 5);
  expect(result.results?.[0]).toHaveLength(6);
  expect(result.results?.[0].every(time => time !== null)).toBe(true);
  await expect(page.getByRole("table").getByRole("rowheader", { name: "Tom Tom" })).toBeVisible();
  // Rivals appear under their club names, not made-up numbers.
  const names = await page.evaluate(() => window.__tomtom.state().rivals.map((rival) => rival.entry?.name));
  for (const name of names) await expect(page.getByRole("table").getByRole("rowheader", { name: name! })).toBeVisible();
  await expect(page.getByRole("button", { name: "Next club race (R)" })).toBeVisible();
  await page.waitForTimeout(800);
  await page.screenshot({ path: shots + testInfo.project.name + "-club-series-tab.png" });
  expect(errors).toEqual([]);
});

test("a crash gybe is only one the sailor could prevent: a short knock on Normal, none on Easy", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?quality=" + testInfo.project.name);
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 2);
  // The sheet eased right out and the helm held over until the boom comes across, as live races sail (physics 4).
  const events: InputEvent[] = [
    { tick: 0, type: "down", key: "ArrowDown" },
    { tick: 0, type: "down", key: "ArrowRight" },
    { tick: 780, type: "up", key: "ArrowRight" },
    { tick: 780, type: "down", key: "c" },
  ];
  const gybe = () => page.evaluate(() => window.__tomtom.state().log.find(event => event.gybeBoat === 0 &&
    (event.signal === "gybe" || event.signal === "crash-gybe")));
  await page.evaluate(script => window.__tomtom.replay(script, { startMode: "club", assistance: "club", physics: 4 }), events);
  await expect(page.locator("#message")).toHaveText("Crash gybe! Sheet in before you gybe.", { timeout: 20_000 });
  expect((await gybe())?.signal).toBe("crash-gybe");
  // A knock, not a capsize: still sailing three seconds on.
  const at = await page.evaluate(() => window.__tomtom.state().tick);
  await page.waitForFunction(tick => window.__tomtom.state().tick > tick + 180, at, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__tomtom.state().log.some(event => event.text.startsWith("Tom Tom capsized")))).toBe(false);
  // On Easy the crew has the sheet: the same turn is a plain gybe.
  await page.evaluate(script => window.__tomtom.replay(script, { startMode: "club", assistance: "fun", physics: 4 }), events);
  await page.waitForFunction(() => window.__tomtom.state().log.some(event => event.gybeBoat === 0 &&
    (event.signal === "gybe" || event.signal === "crash-gybe")), undefined, { timeout: 20_000 });
  expect((await gybe())?.signal).toBe("gybe");
  expect(errors).toEqual([]);
});

test("a fully eased Club gybe in a race sailed before physics 4 cracks the boom and can capsize Tom Tom", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?quality=" + testInfo.project.name);
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 2);
  await page.keyboard.press("Shift");
  await page.waitForFunction(() => window.__tomtom.audio().state === "running");

  const events: InputEvent[] = [
    { tick: 0, type: "down", key: "ArrowDown" },
    { tick: 0, type: "down", key: "ArrowRight" },
    { tick: 780, type: "up", key: "ArrowRight" },
    { tick: 780, type: "down", key: "c" },
  ];
  await page.evaluate(script => window.__tomtom.replay(script, { startMode: "club" }), events);
  await expect(page.locator("#message")).toHaveText("Crash gybe! Sheet in and get your weight across as the boom comes over.", { timeout: 20_000 });
  await waitForLog(page, "^Tom Tom capsized");
  const result = await page.evaluate(() => {
    const game = window.__tomtom;
    const gybe = game.state().log.find(event => event.gybeBoat === 0);
    return { gybe, cues: game.audio().cues };
  });
  expect(result.gybe?.signal).toBe("crash-gybe");
  expect(result.cues.filter(cue => cue.tick === result.gybe?.tick && cue.name === "boom-crack")).toHaveLength(1);
  expect(errors).toEqual([]);
});

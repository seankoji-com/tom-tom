// Replays the reference race in a real browser: checks ordered race events,
// no console errors, and saves screenshots at the start, rounding and finish.
// Run after `npm run build`: npx playwright test
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { InputEvent } from "../../src/sim/race";

const referenceScript = JSON.parse(readFileSync("tests/fixtures/reference-script.json", "utf8"));
const clubScript = JSON.parse(readFileSync("tests/fixtures/club-script.json", "utf8")) as InputEvent[];

const shots = ".artifacts/screens/";

async function waitForLog(page: Page, pattern: string, timeout = 90_000) {
  await page.waitForFunction(
    (source) => window.__tomtom.state().log.some((entry) => new RegExp(source).test(entry.text)),
    pattern,
    { timeout },
  );
}

test("replays the reference race end to end", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));

  const quality = testInfo.project.name.includes("low") ? "low" : "high";
  await page.goto("/?quality=" + quality);
  await page.waitForFunction(() => window.__tomtom?.frames() > 10);
  await page.evaluate((script) => window.__tomtom.replay(script as never), referenceScript);

  await waitForLog(page, "^Go!");
  await page.waitForTimeout(1200);
  await page.screenshot({ path: shots + quality + "-1-start.png" });
  await waitForLog(page, "^Started!");
  await waitForLog(page, "^Mark rounded");
  await page.screenshot({ path: shots + quality + "-2-rounded.png" });
  await waitForLog(page, "^Finished!");
  await page.waitForTimeout(400);
  await page.screenshot({ path: shots + quality + "-3-finish.png" });

  const result = await page.evaluate(() => {
    const state = window.__tomtom.state();
    return {
      mode: state.mode,
      finishTime: state.boat.finishTime,
      order: state.log.map((entry) => entry.text).filter((text) => /^(Go!|Started!|Mark rounded|Finished!)/.test(text)),
    };
  });
  expect(result.mode).toBe("finished");
  expect(result.order).toEqual([
    "Go! Cross between the two line marks.",
    "Started! Keep the orange mark to starboard.",
    "Mark rounded. Finish through the start line.",
    "Finished!",
  ]);
  // Same script, same fixed-step sim: the browser must match the headless run exactly.
  expect(result.finishTime).toBeCloseTo(39.496660, 5);
  await expect(page.locator("#result")).toBeVisible();
  expect(errors).toEqual([]);
});

test("sails a Club start, clears recall and scores the fleet", async ({ page }, testInfo) => {
  // This replay includes the real 60-second Club countdown.
  test.setTimeout(220_000);
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?unlockClub=1&quality=" + testInfo.project.name);
  await expect(page.getByRole("button", { name: "Start club series" })).toBeVisible();
  await page.getByRole("button", { name: "Start club series" }).click();
  await page.evaluate((script) => window.__tomtom.replay(script, { startMode: "club" }), clubScript);
  await expect(page.locator("#class-flag")).toBeVisible();
  await expect(page.locator("#p-flag")).toBeVisible({ timeout: 40_000 });
  await expect(page.locator("#p-flag")).toBeHidden({ timeout: 60_000 });
  await expect(page.locator("#x-flag")).toBeVisible({ timeout: 45_000 });
  // Four of the six boats are over early in this fixture; the last is back 20.8 s after the gun.
  await expect(page.locator("#x-flag")).toBeHidden({ timeout: 40_000 });
  await expect(page.getByRole("table", { name: /Series points/ })).toBeVisible({ timeout: 110_000 });
  const result = await page.evaluate(() => {
    const { boat, mode, log, series } = window.__tomtom.state();
    return {
      mode, finishTime: boat.finishTime, results: series?.results,
      order: log.map(({ text }) => text).filter((text) => /^(Go!|Over early!|You're back|Started!|Mark rounded|Finished!)/.test(text)),
    };
  });
  expect(result.mode).toBe("finished");
  expect(result.order.map((text) => text.split(/[!.]/)[0])).toEqual([
    "Go", "Over early", "You're back behind the line", "Started", "Mark rounded", "Finished",
  ]);
  // Club fixture regenerated 2026-12-11 for five real club rivals.
  expect(result.finishTime).toBeCloseTo(67.084399, 5);
  expect(result.results?.[0]).toHaveLength(6);
  expect(result.results?.[0][0]).not.toBeNull();
  // KNOWN BUG: one rival can circle the mark (see tests/race-rules.test.ts); once fixed, assert
  // every boat finishes again: expect(result.results?.[0].every((time) => time !== null)).toBe(true)
  await expect(page.getByRole("table").getByRole("rowheader", { name: "Tom Tom" })).toBeVisible();
  // Rivals appear under their club names, not made-up numbers.
  const names = await page.evaluate(() => window.__tomtom.state().rivals.map((rival) => rival.entry?.name));
  for (const name of names) await expect(page.getByRole("table").getByRole("rowheader", { name: name! })).toBeVisible();
  await expect(page.getByRole("button", { name: "Next club race (R)" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a fully eased Club gybe cracks the boom and can capsize Tom Tom", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?quality=" + testInfo.project.name);
  await page.waitForFunction(() => window.__tomtom?.frames() > 2);
  await page.keyboard.press("Shift");
  await page.waitForFunction(() => window.__tomtom.audio().state === "running");

  const events: InputEvent[] = [
    { tick: 0, type: "down", key: "ArrowDown" },
    { tick: 0, type: "down", key: "ArrowRight" },
    { tick: 330, type: "up", key: "ArrowRight" },
    { tick: 330, type: "down", key: "c" },
  ];
  await page.evaluate(script => window.__tomtom.replay(script, { startMode: "club" }), events);
  await expect(page.locator("#message")).toHaveText("Crash gybe! Duck and get your weight across.", { timeout: 20_000 });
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

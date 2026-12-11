// Replays the reference race in a real browser: checks ordered race events,
// no console errors, and saves screenshots at the start, rounding and finish.
// Run after `npm run build`: npx playwright test
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const referenceScript = JSON.parse(readFileSync("tests/fixtures/reference-script.json", "utf8"));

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
  expect(result.finishTime).toBeCloseTo(39.462902, 5);
  await expect(page.locator("#result")).toBeVisible();
  expect(errors).toEqual([]);
});

import { test, expect } from "@playwright/test";

test("a free sail stays separate from races and responds to pause settings", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto("/?quality=" + info.project.name);
  await page.locator("#free-open").click();
  await page.locator("[data-wind='9']").click();
  await expect(page.locator("#stage-label")).toHaveText("Free sail");
  await page.waitForFunction(() => window.__tomtom.state().boat.speed > .1);
  expect(await page.evaluate(() => window.__tomtom.state().rivals.length)).toBe(0);
  await page.keyboard.press("Escape");
  await page.locator("#paused-assist").selectOption("fun");
  await page.locator("#camera-choice").click();
  await page.locator("#hud-choice").click();
  await page.locator("#resume").click();
  await page.waitForFunction(() => window.__tomtom.state().assistance === "fun");
  await page.keyboard.press("Escape");
  await page.locator("#home").click();
  await page.locator("#sail").click();
  await expect(page.locator("#assist")).toHaveValue("fun");
  await page.locator("#brief-start").click();
  await expect(page.locator("#race-stage")).toHaveText("Pre-start");
  expect(await page.evaluate(() => window.__tomtom.state().rivals.length)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

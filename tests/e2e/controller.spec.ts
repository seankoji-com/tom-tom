import { expect, test } from "@playwright/test";

test("a standard pad steers the live boat and unplugging pauses it", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    const pad = { index: 0, id: "Test Xbox", mapping: "standard", connected: true, axes: [0,0,0,0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    Object.defineProperty(navigator, "getGamepads", { value: () => pad.connected ? [pad] : [] });
    window.addEventListener("steer", () => { pad.axes[0] = .6; });
    window.addEventListener("unplug", () => { pad.connected = false; });
  });
  await page.goto("/?quality=" + info.project.name);
  await page.locator("#free-open").click();
  await page.locator("[data-wind='9']").click();
  await page.waitForFunction(() => window.__tomtom.state().tick > 20);
  await page.evaluate(() => window.dispatchEvent(new Event("steer")));
  await page.waitForFunction(() => window.__tomtom.state().boat.steer > .2);
  await page.evaluate(() => window.dispatchEvent(new Event("unplug")));
  await expect(page.locator("#options")).toBeVisible();
  await expect(page.locator("#gamepad-settings")).toBeVisible();
  await page.locator("#resume").click();
  await page.waitForFunction(() => window.__tomtom.state().boat.steer === 0);
  expect(errors).toEqual([]);
});

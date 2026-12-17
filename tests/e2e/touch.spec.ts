import { startRiver } from "./start";
// Touch pads drive the same sim inputs as the keyboard, with several fingers at once.
import { expect, test } from "@playwright/test";

test.use({ hasTouch: true });

test("touch pads steer and trim simultaneously with automatic balance", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/?touch=1");
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 10);
  await expect(page.locator("#pads-helm")).toBeVisible();
  await expect(page.locator("#pads-weight")).toBeHidden();
  // The helm responds before the horn.
  await page.waitForFunction(() => window.__tomtom.state().tick > 10, undefined, { timeout: 10_000 });

  const center = async (selector: string) => {
    const box = (await page.locator(selector).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const helmRight = await center('#pads-helm [data-key="ArrowRight"]');
  const ease = await center('#pads-helm [data-key="ArrowDown"]');
  const sheet = await page.evaluate(() => window.__tomtom.state().boat.sheet);

  // Two fingers: steer to starboard and ease the sail at the same time (pointer ids 1 and 2).
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ ...helmRight, id: 1 }, { ...ease, id: 2 }],
  });
  await page.waitForTimeout(600);
  const held = await page.evaluate(() => {
    const state = window.__tomtom.state();
    return { steer: state.boat.steer, sheet: state.boat.sheet, held: [...state.held] };
  });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(200);
  const released = await page.evaluate(() => [...window.__tomtom.state().held]);

  expect(held.held).toEqual(expect.arrayContaining(["ArrowRight", "ArrowDown"]));
  expect(held.steer).toBeGreaterThan(0.3); // rudder moved to starboard and holds
  expect(held.sheet).toBeGreaterThan(sheet);
  expect(released).toEqual([]);

  await page.screenshot({ path: ".artifacts/screens/touch-pads.png" });

  // Phone width: pads stay on screen and don't overlap each other or the wind clock.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  const boxes = await page.evaluate(() =>
    ["#pads-helm .up", "#pads-helm", "#windclock", "#bearing"].map((selector) => {
      const rect = document.querySelector(selector)!.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    }),
  );
  const [trim, helm, clock, bearing] = boxes;
  // The bearing line sits clear above the pads (and the two-line coach message below it).
  expect(bearing.bottom).toBeLessThan(Math.min(trim.top, helm.top) - 50);
  for (const box of boxes) {
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(390);
    expect(box.bottom).toBeLessThanOrEqual(844);
  }
  expect(trim.right).toBeLessThan(helm.left);
  expect(clock.bottom).toBeLessThan(helm.top);
  await page.screenshot({ path: ".artifacts/screens/touch-phone.png" });
  expect(errors).toEqual([]);
});

import { startRiver } from "./start";
// The touch tiller and mainsheet drive the same sim inputs as the keyboard, with several fingers at once.
import { expect, test } from "@playwright/test";

test.use({ hasTouch: true });

test("drag the tiller and the rope together, and the tiller springs back when let go", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/?touch=1");
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 10);
  await expect(page.locator("#tiller")).toBeVisible();
  await expect(page.locator("#rope")).toBeVisible();
  await expect(page.locator("#pads-weight")).toBeHidden();
  // The helm responds before the horn.
  await page.waitForFunction(() => window.__tomtom.state().tick > 10, undefined, { timeout: 10_000 });

  const center = async (selector: string) => {
    const box = (await page.locator(selector).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const tiller = await center("#tiller");
  const rope = await center("#rope");
  const sheet = await page.evaluate(() => window.__tomtom.state().boat.sheet);
  const tailBefore = (await page.locator("#rope .rope-tail").boundingBox())!.height;

  // Two fingers: push the tiller left (a real tiller: the boat turns right) and push the rope up to ease, together.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...tiller, id: 1 }, { ...rope, id: 2 }] });
  for (let step = 1; step <= 6; step++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: tiller.x - step * 12, y: tiller.y, id: 1 }, { x: rope.x, y: rope.y - step * 8, id: 2 }],
    });
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(700);
  const held = await page.evaluate(() => {
    const state = window.__tomtom.state();
    return { steer: state.boat.steer, sheet: state.boat.sheet };
  });
  const grip = (await page.locator("#tiller .tiller-grip").boundingBox())!;
  const tailHeld = (await page.locator("#rope .rope-tail").boundingBox())!.height;
  await page.screenshot({ path: ".artifacts/screens/touch-helm.png" });
  // A slow lift leaves the rope cleated; the tiller swings back to the middle.
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(900);
  const released = await page.evaluate(() => {
    const state = window.__tomtom.state();
    return { steer: state.boat.steer, sheet: state.boat.sheet, held: [...state.held] };
  });

  expect(held.steer).toBeGreaterThan(0.3); // tiller to port, rudder to starboard
  expect(grip.x + grip.width / 2).toBeLessThan(tiller.x - 10); // and the drawn tiller went left with the thumb
  expect(held.sheet).toBeGreaterThan(sheet + 0.05);
  expect(tailHeld).toBeLessThan(tailBefore - 5); // eased: less rope in the boat
  expect(released.steer).toBe(0);
  expect(released.sheet).toBeCloseTo(held.sheet, 1);
  expect(released.held).toEqual([]);

  // Phone width: the tiller and rope stay on screen and clear of each other, the wind clock and the bearing line.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  const boxes = await page.evaluate(() =>
    ["#tiller", "#rope", "#windclock", "#bearing", "#pause"].map((selector) => {
      const rect = document.querySelector(selector)!.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    }),
  );
  const [helm, sheetRope, clock, bearing, pause] = boxes;
  // The bearing line sits clear above the helm (and the two-line coach message below it).
  expect(bearing.bottom).toBeLessThan(Math.min(helm.top, sheetRope.top) - 50);
  for (const box of boxes) {
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(390);
    expect(box.bottom).toBeLessThanOrEqual(844);
  }
  expect(helm.right).toBeLessThan(sheetRope.left);
  expect(clock.bottom).toBeLessThan(sheetRope.top);
  expect(pause.bottom).toBeLessThan(sheetRope.top);
  await page.screenshot({ path: ".artifacts/screens/touch-phone.png" });
  expect(errors).toEqual([]);
});

test("switches to the keyboard on a sailing key and back to touch on a tap", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 10);
  await page.waitForFunction(() => window.__tomtom.state().tick > 10, undefined, { timeout: 10_000 });
  const touchMode = () => page.evaluate(() => document.body.classList.contains("touch"));
  const cdp = await page.context().newCDPSession(page);
  const tap = async (x: number, y: number) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const viewport = page.viewportSize()!;

  // A sailing key hands over to the keyboard: the on-screen helm goes.
  await page.keyboard.press("ArrowDown");
  expect(await touchMode()).toBe(false);
  await expect(page.locator("#tiller")).toBeHidden();
  // A tap on the screen brings it back.
  await tap(viewport.width / 2, viewport.height * 0.45);
  expect(await touchMode()).toBe(true);
  await expect(page.locator("#tiller")).toBeVisible();

  // The tiller is still swinging the rudder over (holding → in the sim) when the same key goes down on the keyboard:
  // the tiller lets go first, so its release never cancels the key, and the key keeps steering.
  const box = (await page.locator("#tiller").boundingBox())!;
  const grip = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...grip, id: 2 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: grip.x - 200, y: grip.y, id: 2 }] });
  await page.waitForFunction(() => window.__tomtom.state().held.has("ArrowRight"));
  await page.keyboard.down("ArrowRight");
  expect(await touchMode()).toBe(false);
  await page.waitForTimeout(900);
  const steering = await page.evaluate(() => {
    const state = window.__tomtom.state();
    return { steer: state.boat.steer, held: [...state.held] };
  });
  expect(steering.held).toEqual(["ArrowRight"]);
  expect(steering.steer).toBe(1);
  await page.keyboard.up("ArrowRight");
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => [...window.__tomtom.state().held])).toEqual([]);
  expect(errors).toEqual([]);
});

test("?touch=1 and ?touch=0 pin the controls", async ({ page }) => {
  await page.goto("/?touch=1");
  await page.waitForFunction(() => window.__tomtom?.frames() > 0);
  await page.keyboard.press("ArrowDown");
  expect(await page.evaluate(() => document.body.classList.contains("touch"))).toBe(true);
  await page.goto("/?touch=0");
  await page.waitForFunction(() => window.__tomtom?.frames() > 0);
  await page.touchscreen.tap(200, 200);
  expect(await page.evaluate(() => document.body.classList.contains("touch"))).toBe(false);
});

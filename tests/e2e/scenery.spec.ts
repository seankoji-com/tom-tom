import { startRiver } from "./start";
// Scenery checks for the Lane Cove River environment (docs/PLAN.md M4): the baked banks load,
// nothing logs an error, the frame stays inside the draw-call budget, and screenshots are saved
// from the chase camera and the fixed scenery cameras at each time of day.
// Run after `npm run build`: npx playwright test tests/e2e/scenery.spec.ts
import { expect, test, type Page } from "@playwright/test";

const shots = ".artifacts/screens/";
/** Budget for the whole frame, shadow pass included. */
const DRAW_CALL_BUDGET = 200;

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function open(page: Page, query: string) {
  await page.goto("/?" + query);
  if (!query.includes("debugCam=")) await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.environment().ready && window.__tomtom.frames() > 20, null, { timeout: 30_000 });
  // Let the first frames with scenery compile their shaders before the picture is taken.
  await page.waitForTimeout(700);
}

test("river scenery from the chase and scenery cameras", async ({ page }, testInfo) => {
  const errors = watchErrors(page);
  const quality = testInfo.project.name.includes("low") ? "low" : "high";
  const prefix = shots + "scenery-" + quality + "-";

  await open(page, `quality=${quality}`);
  await page.screenshot({ path: prefix + "start.png" });
  const info = await page.evaluate(() => ({ environment: window.__tomtom.environment(), render: window.__tomtom.renderInfo() }));
  console.log(JSON.stringify({ quality, ...info }));
  expect(info.environment.ready).toBe(true);
  expect(Number(info.environment.trees)).toBeGreaterThan(2000);
  expect(Number(info.environment.houses)).toBeGreaterThan(300);
  expect(info.render.calls).toBeLessThanOrEqual(DRAW_CALL_BUDGET);
  // Mid-December afternoon in Sydney: the sun is high in the west-north-west.
  expect(info.environment.time).toBe("afternoon");
  expect(info.environment.sunAzimuth).toBeGreaterThan(265);
  expect(info.environment.sunAzimuth).toBeLessThan(295);
  expect(info.environment.sunElevation).toBeGreaterThan(45);

  // "maskedge" looks along the west edge of the water's shore mask, where shelter used to stop at a straight line.
  for (const view of ["club", "aerial", "across", "harbour", "mark", "maskedge"]) {
    await open(page, `quality=${quality}&debugCam=${view}`);
    await page.screenshot({ path: prefix + view + ".png" });
    const calls = await page.evaluate(() => window.__tomtom.renderInfo().calls);
    expect(calls, view + " draw calls").toBeLessThanOrEqual(DRAW_CALL_BUDGET);
  }
  expect(errors).toEqual([]);
});

// The flat far-water sheet lies 0.2 m under the surface, and a heeled hull's floor dips below it.
// The animated water skips cockpit pixels (the stencil lid); the sheet must too, or it paints flat
// water inside the boat. The hook draws the frame with and without the sheet and counts the pixels
// around Tom Tom that differ.
test("far water stays out of a heeled cockpit", async ({ page }, testInfo) => {
  const errors = watchErrors(page);
  const quality = testInfo.project.name.includes("low") ? "low" : "high";
  for (const { heel, camera } of [
    { heel: 35, camera: "" }, { heel: -35, camera: "" }, { heel: 35, camera: "cockpit" }, { heel: -35, camera: "portquarter" },
  ]) {
    await open(page, `quality=${quality}&debugHeel=${heel}` + (camera ? `&debugCam=${camera}` : ""));
    const tilt = await page.evaluate(() => window.__tomtom.playerTiltDeg());
    expect(tilt, `drawn heel for ${heel}°`).toBeGreaterThan(30);
    const leak = await page.evaluate(() => window.__tomtom.farWaterLeak());
    expect(leak, "scenery loaded").not.toBeNull();
    // The box holds the whole boat, so the check is looking at the cockpit.
    expect(leak!.box).toBeGreaterThan(20_000);
    expect(leak!.pixels, `far-water pixels inside the hull at ${heel}° heel, ${camera || "chase"} camera`).toBe(0);
    await page.screenshot({ path: `${shots}scenery-${quality}-heeled-${heel > 0 ? "starboard" : "port"}-${camera || "chase"}.png` });
  }
  expect(errors).toEqual([]);
});

// The map licence asks for a visible credit and a route to the licence. The credit line links to
// OpenStreetMap's copyright page and to the credits page that ships with the game.
test("credit links lead to the licence and the full credits", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name.includes("low"), "the page furniture is the same at both quality levels");
  const errors = watchErrors(page);
  await open(page, "quality=low");

  const osm = page.locator('#credit a[href="https://www.openstreetmap.org/copyright"]');
  await expect(osm).toBeVisible();
  await expect(osm).toHaveText("© OpenStreetMap contributors");
  await expect(osm).toHaveAttribute("target", "_blank");
  await expect(osm).toHaveAttribute("rel", /noopener/);
  await expect(page.locator("#credit")).toContainText("Terrain: Mapzen");
  const credits = page.locator("#credits-link");
  await expect(credits).toHaveText("Credits");
  await expect(credits).toHaveAttribute("href", "credits.html");

  // The manifest the game ships names the licence by URI and points at the credits page.
  const sources = await page.evaluate(async () => (await (await fetch("environment/lane-cove.json")).json()).sources);
  expect(sources.osm.licenceUrl).toBe("https://opendatacommons.org/licenses/odbl/1-0/");
  expect(sources.osm.attributionUrl).toBe("https://www.openstreetmap.org/copyright");
  expect(sources.credits).toBe("credits.html");

  // Credits opens in its own tab, so the race is not thrown away.
  const [creditsPage] = await Promise.all([context.waitForEvent("page"), credits.click()]);
  await creditsPage.waitForLoadState();
  expect(new URL(creditsPage.url()).pathname).toBe("/credits.html");
  await expect(creditsPage.locator('a[href="https://opendatacommons.org/licenses/odbl/1-0/"]')).toBeVisible();
  await expect(creditsPage.locator('a[href="https://www.openstreetmap.org/copyright"]')).toHaveText("© OpenStreetMap contributors");
  await expect(creditsPage.locator('a[href="https://creativecommons.org/publicdomain/zero/1.0/"]')).toBeVisible();
  await expect(creditsPage.locator('a[href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md"]')).toBeVisible();
  for (const text of ["MakeHuman", "Mapzen", "Geoscience Australia", "U.S. Geological Survey", "ODbL", "lane-cove-river-view.jpg"]) {
    await expect(creditsPage.locator("body")).toContainText(text);
  }
  await creditsPage.screenshot({ path: shots + "credits-page.png", fullPage: true });
  await creditsPage.close();

  // Back in the game the link has given up the keyboard: Enter and Space do not open it again,
  // and the helm still answers.
  await page.bringToFront();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await page.waitForFunction(() => window.__tomtom.state().tick > 10, undefined, { timeout: 15_000 });
  await page.keyboard.press("Enter");
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => [...window.__tomtom.state().held])).toContain("ArrowRight");
  await page.keyboard.up("ArrowRight");
  expect(context.pages().length).toBe(1);

  // With touch pads on, both links stay clear of them at phone and tablet sizes, either way up.
  for (const [width, height] of [[390, 844], [844, 390], [667, 375], [1024, 768]]) {
    await page.setViewportSize({ width, height });
    await open(page, "quality=low&touch=1");
    const boxes = await page.evaluate(() => {
      const box = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      };
      return {
        links: [...document.querySelectorAll("#credit a")].map(box),
        // Every touch control on screen: the pads, the tiller and the rope.
        pads: [...document.querySelectorAll(".pads, .helm-touch")]
          .filter((element) => getComputedStyle(element).display !== "none").map(box),
        buttons: [...document.querySelectorAll("#feel-toggle, #windclock, #top .card, #controls .card")]
          .filter((element) => getComputedStyle(element).display !== "none" && (element as HTMLElement).offsetParent !== null)
          .map(box),
      };
    });
    expect(boxes.links.length).toBe(2);
    expect(boxes.pads.length).toBe(2); // the tiller and rope (balance is automatic on the river, so no weight pads)
    const gap = (a: (typeof boxes.links)[number], b: (typeof boxes.links)[number]) =>
      Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);
    for (const link of boxes.links) {
      const where = `${width}×${height} link at ${Math.round(link.left)},${Math.round(link.top)}`;
      expect(link.left, where).toBeGreaterThanOrEqual(0);
      expect(link.right, where).toBeLessThanOrEqual(width);
      expect(link.top, where).toBeGreaterThanOrEqual(0);
      expect(link.bottom, where).toBeLessThanOrEqual(height);
      for (const pad of boxes.pads) expect(gap(link, pad), where + " to a touch pad").toBeGreaterThanOrEqual(8);
      for (const button of boxes.buttons) expect(gap(link, button), where + " to a HUD card").toBeGreaterThanOrEqual(0);
    }
    await page.screenshot({ path: `${shots}credit-touch-${width}x${height}.png` });
  }
  expect(errors).toEqual([]);
});

// A stale or damaged download must not take the game down with it: the scenery is left out and
// the race still runs on open water.
test("the game runs without scenery when the baked data is invalid", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes("low"), "loading is the same at both quality levels");
  const errors = watchErrors(page);
  await page.route("**/environment/lane-cove.json", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), version: 99 } });
  });
  await page.goto("/?quality=low");
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 60, null, { timeout: 30_000 });
  const before = await page.evaluate(() => ({ frames: window.__tomtom.frames(), environment: window.__tomtom.environment() }));
  expect(before.environment.ready).toBe(false);
  expect(before.environment.trees).toBeUndefined();
  await page.waitForFunction(() => window.__tomtom.state().tick > 10, undefined, { timeout: 15_000 });
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => ({ frames: window.__tomtom.frames(), tick: window.__tomtom.state().tick, leak: window.__tomtom.farWaterLeak() }));
  expect(after.frames).toBeGreaterThan(before.frames);
  expect(after.tick).toBeGreaterThan(0);
  expect(after.leak).toBeNull();
  // One logged explanation, and nothing else went wrong.
  expect(errors.length).toBe(1);
  expect(errors[0]).toContain("The river scenery failed to load");
  expect(errors[0]).toContain("manifest version 99 is not supported");
  await page.screenshot({ path: shots + "scenery-rejected.png" });
});

// Opt-in, like the frame-rate sample: PERF=1 npx playwright test tests/e2e/scenery.spec.ts
// Measures GPU time per frame with the scenery shown and hidden; the difference is its cost.
// Budget (docs/PLAN.md M4): 2 ms at 1280×720 High on the owner's M3 Pro.
test("what the scenery costs on the GPU", async ({ page }, testInfo) => {
  test.skip(!process.env.PERF, "set PERF=1 to measure GPU time");
  const quality = testInfo.project.name.includes("low") ? "low" : "high";
  test.setTimeout(120_000);
  await open(page, `quality=${quality}&gpuTimer=1&fixedDpr=1`);
  // The race keeps moving, so the scenery is switched on and off in short turns and each state is
  // averaged over all of its turns. Run with --workers=1 so nothing else is using the GPU.
  const report = await page.evaluate(async () => {
    const hook = window.__tomtom;
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const totals = { shown: { gpu: 0, turns: 0, calls: 0, triangles: 0 }, hidden: { gpu: 0, turns: 0, calls: 0, triangles: 0 } };
    for (let turn = 0; turn < 24; turn++) {
      const state = turn % 2 === 0 ? "shown" : "hidden";
      hook.showEnvironment(state === "shown");
      await wait(250);
      hook.gpuMs(true);
      await wait(750);
      const gpu = hook.gpuMs();
      await frame();
      const info = hook.renderInfo();
      totals[state].calls += info.calls;
      totals[state].triangles += info.triangles;
      totals[state].turns++;
      if (gpu !== null) totals[state].gpu += gpu;
      else totals[state].gpu = NaN;
    }
    hook.showEnvironment(true);
    const mean = (state: "shown" | "hidden", key: "gpu" | "calls" | "triangles") => totals[state][key] / totals[state].turns;
    return {
      dpr: hook.pixelRatio(),
      viewport: innerWidth + "x" + innerHeight,
      frameGpuMs: mean("shown", "gpu"),
      frameGpuMsWithoutScenery: mean("hidden", "gpu"),
      sceneryGpuMs: mean("shown", "gpu") - mean("hidden", "gpu"),
      drawCalls: mean("shown", "calls"),
      sceneryDrawCalls: mean("shown", "calls") - mean("hidden", "calls"),
      sceneryTriangles: Math.round(mean("shown", "triangles") - mean("hidden", "triangles")),
    };
  });
  console.log(JSON.stringify({ quality, ...report }));
  test.skip(Number.isNaN(report.sceneryGpuMs), "this browser has no GPU timer query");
  if (quality === "high") expect(report.sceneryGpuMs).toBeLessThanOrEqual(2);
});

test("each time of day", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes("low"), "one quality level is enough for the light");
  const errors = watchErrors(page);
  const elevations: Record<string, number> = {};
  for (const time of ["morning", "afternoon", "evening"]) {
    await open(page, `time=${time}`);
    await page.screenshot({ path: `${shots}scenery-time-${time}.png` });
    await open(page, `time=${time}&debugCam=across`);
    await page.screenshot({ path: `${shots}scenery-time-${time}-across.png` });
    const environment = await page.evaluate(() => window.__tomtom.environment());
    expect(environment.time).toBe(time);
    elevations[time] = environment.sunElevation;
  }
  // The evening sun is low; the afternoon sun is the highest of the three.
  expect(elevations.evening).toBeLessThan(15);
  expect(elevations.afternoon).toBeGreaterThan(elevations.morning);
  expect(errors).toEqual([]);
});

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

  for (const view of ["club", "aerial", "across", "mark"]) {
    await open(page, `quality=${quality}&debugCam=${view}`);
    await page.screenshot({ path: prefix + view + ".png" });
    const calls = await page.evaluate(() => window.__tomtom.renderInfo().calls);
    expect(calls, view + " draw calls").toBeLessThanOrEqual(DRAW_CALL_BUDGET);
  }
  expect(errors).toEqual([]);
});

// Opt-in, like the frame-rate sample: PERF=1 npx playwright test tests/e2e/scenery.spec.ts
// Measures GPU time per frame with the scenery shown and hidden; the difference is its cost.
// Budget (docs/PLAN.md M4): 2 ms at 1280×720 High on the owner's M3 Pro.
test("what the scenery costs on the GPU", async ({ page }, testInfo) => {
  test.skip(!process.env.PERF, "set PERF=1 to measure GPU time");
  const quality = testInfo.project.name.includes("low") ? "low" : "high";
  test.setTimeout(120_000);
  await open(page, `quality=${quality}&gpuTimer=1`);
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
      dpr: devicePixelRatio,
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

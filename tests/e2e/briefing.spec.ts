import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

test("the map shows a north-easterly flowing south-west, with a still view for reduced motion", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/?quality=" + info.project.name);
  await page.locator("#sail").click();
  const wind = page.locator("#chart .chart-wind");
  const movement = await wind.evaluate(el => {
    const [drift] = el.getAnimations();
    drift.pause();
    const position = (time: number) => {
      drift.currentTime = time;
      const matrix = (el as SVGGraphicsElement).getCTM()!;
      return { x: matrix.e, y: matrix.f };
    };
    const start = position(0), end = position(1000);
    return { x: end.x - start.x, y: end.y - start.y };
  });
  expect(movement.x).toBeLessThan(0);
  expect(movement.y).toBeGreaterThan(0);
  expect(Math.atan2(-movement.x, movement.y) * 180 / Math.PI).toBeCloseTo(30);
  await page.locator("#chart").screenshot({ path: `.artifacts/screens/${info.project.name}-chart-wind.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#river").click();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(wind).toBeVisible();
  await expect(wind).toHaveCSS("animation-name", "none");
  await page.locator("#chart").screenshot({ path: `.artifacts/screens/${info.project.name}-chart-wind-phone.png` });
});

test("the boatshed previews both routes and pause shows the race without moving the boat", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  // Use real time for manual steering. At 4× a slow frame can overshoot
  // the target heading by a full second of rudder input.
  await page.goto("/?touch=1&quality=" + info.project.name);
  const tick = () => page.evaluate(() => window.__tomtom.state().tick);
  await page.locator("#sail").click();
  const go = page.locator("#brief-start");
  await expect(go).toBeFocused();
  await expect(page.locator("#chart")).toContainText("Wind from NE 030° · 9 kn");
  // The sprint is two laps unless another number is picked; the picker shows only for the sprint.
  await expect(page.locator("#route-order")).toHaveText("Start → 1 → 2 → 3 → 1 → 2 → 3 → Finish");
  await expect(page.locator('#lap-choice [data-laps="2"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator('#lap-choice [data-laps="1"]').click();
  await expect(page.locator("#route-order")).toHaveText("Start → 1 → 2 → 3 → Finish");
  await page.locator('#lap-choice [data-laps="3"]').click();
  await expect(page.locator("#route-order")).toHaveText("Start → 1 → 2 → 3 → 1 → 2 → 3 → 1 → 2 → 3 → Finish");
  await page.locator("#chart").screenshot({ path: `.artifacts/screens/${info.project.name}-chart-sprint-3.png` });
  await page.locator("#river").click();
  await expect(page.locator("#lap-choice")).toBeHidden();
  await expect(page.locator("#route-order")).toHaveText("Start → 1 → 2 → 3 → 4 → 5 → 6 → 1 → Finish");
  await expect(page.locator("#chart")).toContainText("Upriver");
  await page.locator("#chart").screenshot({ path: `.artifacts/screens/${info.project.name}-chart-river.png` });
  await page.locator("#sprint").click();
  await page.locator('#lap-choice [data-laps="1"]').click();
  await page.keyboard.press("Escape");
  await expect(page.locator("#dock")).toBeVisible();
  await page.locator("#sail").click();
  // The laps picked last time are remembered.
  await expect(page.locator('#lap-choice [data-laps="1"]')).toHaveAttribute("aria-pressed", "true");
  for (const [width, height] of [[390, 844], [568, 320], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await expect(go).toBeInViewport({ ratio: 1 });
    await expect(page.locator("#chart")).toBeInViewport({ ratio: 1 });
  }
  expect(await tick()).toBe(0);
  await go.click();
  await expect(page.locator("#race-stage")).toHaveText("Pre-start");
  await expect(page.locator("#clock-label")).toHaveText("Starts in");
  await page.screenshot({ path: ".artifacts/screens/" + info.project.name + "-start-phone.png" });
  await page.waitForFunction(() => window.__tomtom.state().countdown <= 13);
  await page.keyboard.down("ArrowRight");
  await page.waitForFunction(() => {
    const { heading } = window.__tomtom.state().boat;
    return heading >= 81 && heading < 160;
  });
  await page.keyboard.up("ArrowRight");
  await page.keyboard.press("c");
  await page.waitForFunction(() => window.__tomtom.state().pass?.kind === "Speedboat", undefined, { timeout: 60000 });
  await expect(page.locator("#stage-label")).toHaveText("Turn 1 of 3");
  await expect(page.locator("#guide")).toBeHidden();
  await page.locator("#pause").click();
  const paused = await tick();
  await page.locator("#course-map").click();
  await expect(page.locator("#chart .chart-wind")).toBeVisible();
  await expect(page.locator("#route-order")).toHaveText("Next up, buoy 1.");
  await expect(page.locator("#course-choice")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator("#options")).toBeVisible();
  expect(await tick()).toBe(paused);
  await page.locator("#resume").click();
  await page.waitForFunction(() => window.__tomtom.state().pass?.seen, undefined, { timeout: 50000 });
  await expect(page.locator("#message")).toContainText("Next time");
  expect(await page.evaluate(() => window.__tomtom.state().cleanCrossings)).toBe(0);
  await page.keyboard.press("r");
  await expect.poll(tick).toBeLessThan(paused);
  expect(await page.evaluate(() => window.__tomtom.state().boat.course.marks.length)).toBe(3);
  expect(errors).toEqual([]);
});

test("a RiverCat crosses after buoy one on a ferry race", async ({ page }, info) => {
  await page.goto("/?quality=" + info.project.name + "&timeScale=4");
  await page.locator("#sail").click();
  await page.locator("#river").click();
  await page.locator("#brief-start").click();
  const keys = JSON.parse(readFileSync("tests/fixtures/learn-script.json", "utf8"));
  await page.evaluate(script => window.__tomtom.replay(script, { riverCat: true }), keys);
  await expect(page.locator("#message")).toContainText("Get ready");
  await page.screenshot({ path: ".artifacts/screens/" + info.project.name + "-prestart.png" });
  await page.waitForFunction(() => {
    const pass = window.__tomtom.state().pass;
    if (pass?.kind !== "RiverCat" || pass.age < 4.4) return false;
    document.querySelector<HTMLButtonElement>("#pause")!.click();
    return true;
  }, undefined, { timeout: 110000 });
  await expect(page.locator("#message")).toContainText("RiverCat ferry");
  await page.screenshot({ path: ".artifacts/screens/" + info.project.name + "-rivercat.png",
    style: "#options, #options::backdrop { opacity: 0 !important }" });
  await page.locator("#resume").click();
  await page.waitForFunction(() => window.__tomtom.state().pass?.seen === true);
  expect(await page.evaluate(() => window.__tomtom.state().boat.leg)).toBe(1);
});

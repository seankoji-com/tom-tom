// Wind clock, feel mode and the side-panned wind sound.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const referenceScript = JSON.parse(readFileSync("tests/fixtures/learn-script.json", "utf8"));

test("wind travels towards the rig and the boom asks for the correct sheet input", async ({ page }, info) => {
  await page.goto("/?quality=" + info.project.name);
  await page.locator("#sail").click();
  await expect(page.locator("#air-speed")).toHaveText("9 kn");
  await expect(page.locator("#airflow")).toBeVisible();
  const flow = await page.locator("#airflow").evaluate(node => (node as SVGGElement).getCTM()!.a);
  expect(flow).toBeGreaterThan(0);
  await expect(page.locator("#trim-cue")).toBeHidden();
  await expect(page.locator("#sail-streams")).toBeVisible();
  const phase = () => page.locator("#sail-streams").getAttribute("stroke-dashoffset");
  const firstPhase = await phase();
  await expect.poll(phase).not.toBe(firstPhase);
  await page.keyboard.down("ArrowDown");
  await expect(page.locator("#trim-action")).toBeVisible({ timeout: 15000 });
  await page.keyboard.up("ArrowDown");
  await expect(page.locator("#trim-action")).toHaveText("Pull in ↑");
  await expect(page.locator("#sail-streams")).toBeHidden();
  await page.keyboard.press("h");
  await expect(page.locator("#sail-guide")).toBeHidden();
  await page.keyboard.press("h");
  await expect(page.locator("#sail-guide")).toBeVisible();
});

test("fast reach rewards sustained speed, while luffing removes drive and a restart clears the star", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?touch=1&quality=" + info.project.name);
  await page.locator("#sail").click();
  // Turn onto a beam reach and let the race accelerate the boat.
  const reach = () => page.evaluate(() => {
    Object.assign(window.__tomtom.state().boat, { heading: 120, sheet: 0.51 });
  });
  await reach();
  const star = page.locator("#pace-stars");
  await expect(star).toBeVisible({ timeout: 30000 });
  await expect(page.locator("#speed-card")).toHaveClass(/fast/);
  await expect(page.locator("#boat-pace")).toHaveText(/4\.\d kn/);
  await expect(page.locator("#sail-streams")).toHaveAttribute("stroke-dashoffset", "0");
  await expect(page.locator("#drive-arrow")).toBeVisible();
  await page.evaluate(() => { window.__tomtom.state().boat.heading = 30; });
  await expect(star).toBeHidden();
  await expect(page.locator("#drive-arrow")).toBeHidden();
  await expect(page.locator("#sail-streams")).toBeHidden();
  await expect(page.locator("#trim-action")).toHaveText("Turn away");
  await reach();
  await expect(star).toBeVisible({ timeout: 30000 });
  await page.keyboard.press("r");
  await expect(star).toBeHidden();
  await expect(page.locator("#speed-card")).not.toHaveClass(/fast/);
});

test("a wrapped race warning leaves the speed beside the boat readable", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?quality=" + info.project.name);
  await page.locator("#sail").click();
  await page.evaluate(() => {
    const state = window.__tomtom.state();
    state.countdown = 0;
    state.announcementTime = 20;
    state.announcement = "Protest! The windward boat keeps clear of the leeward boat. Tom Tom gets a warning.";
  });
  const message = page.locator("#message");
  await expect(message).toContainText("Protest!");
  const speed = page.locator("#boat-pace text");
  await expect(speed).toBeVisible();
  // Read both bounds in the same frame, even on software-rendered Chrome.
  await expect.poll(() => page.evaluate(() => {
    const label = document.querySelector("#boat-pace text")!.getBoundingClientRect();
    const warning = document.querySelector("#message")!.getBoundingClientRect();
    return warning.height && label.height ? warning.top - label.bottom : 0;
  })).toBeGreaterThan(0);
});

test("wind clock tracks the point of sail; feel mode hides instruments; wind is heard from its side", async ({ page }, info) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/?quality=" + info.project.name);
  await page.locator("#sail").click();
  await page.waitForFunction(() => window.__tomtom?.frames() > 10);
  await page.keyboard.press("Shift"); // user gesture so audio can start
  await page.evaluate((script) => window.__tomtom.replay(script as never), referenceScript);
  await page.waitForFunction(() => window.__tomtom.state().log.some((entry) => entry.text.startsWith("Go!")));
  await page.waitForTimeout(1500);

  // Start leg: heading ~085° in wind from 030° is a close reach, wind over the port (left) side.
  await expect(page.locator("#windclock .windclock-name")).toHaveText(/Close (hauled|reach)/);
  await page.screenshot({ path: ".artifacts/screens/windclock-start.png" });
  const pan = await page.evaluate(() => window.__tomtom.audio().levels.windPan ?? null);
  expect(pan).not.toBeNull();
  expect(pan!).toBeLessThan(-0.2);

  // Down the run home after the last lap the dial reads a broader point of sail.
  await page.waitForFunction(() => window.__tomtom.state().boat.phase === 2, undefined, { timeout: 180_000 });
  await page.waitForTimeout(1500);
  await expect(page.locator("#windclock .windclock-name")).toHaveText(/reach|run|Running/);
  await page.screenshot({ path: ".artifacts/screens/windclock-return.png" });

  // Feel mode hides the instruments and is remembered.
  await page.keyboard.press("h");
  await expect(page.locator("#windclock")).toBeHidden();
  await expect(page.locator("#wind-card")).toBeHidden();
  await expect(page.locator("#feel-toggle")).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: ".artifacts/screens/feel-mode.png" });
  await page.reload();
  await page.locator("#sail").click();
  await page.waitForFunction(() => window.__tomtom?.frames() > 10);
  await expect(page.locator("#windclock")).toBeHidden();
  await page.keyboard.press("h");
  await expect(page.locator("#windclock")).toBeVisible();

  expect(errors).toEqual([]);
});

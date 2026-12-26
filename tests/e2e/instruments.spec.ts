import { startRiver } from "./start";
// Wind clock, feel mode and the side-panned wind sound.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const referenceScript = JSON.parse(readFileSync("tests/fixtures/learn-script.json", "utf8"));

/** How far a compass bearing is from another, in degrees (0 to 180). */
const off = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

test("racing shows downwind wisps, a live course and the sheet input in words", async ({ page }, info) => {
  await page.goto("/?quality=" + info.project.name);
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 10);
  // The old airflow, drive and boom arrows round the rig are gone.
  await expect(page.locator("#airflow, #sail-streams, #sail-force, #drive-arrow, #boom-target, #trim-cue, #air-speed")).toHaveCount(0);
  await expect(page.locator("#minimap")).toBeVisible();
  await expect(page.locator("#minimap")).toHaveAttribute("aria-label", /Start next/);
  expect(await page.evaluate(() => window.__tomtom.windArrows().count)).toBeGreaterThan(20);
  await expect(page.locator("#trim-action")).toBeHidden();
  await page.evaluate(() => {
    const state = window.__tomtom.state();
    state.countdown = 0;
    state.boat.heading = 85;
  });
  await page.keyboard.down("ArrowDown");
  // With a keyboard, trim is said once, on the sheet gauge: the word beside the boom is for touch screens.
  await expect(page.locator("#sheet-feel")).toHaveText(/Sheet in/, { timeout: 15000 });
  await page.keyboard.up("ArrowDown");
  await expect(page.locator("#trim-action")).toBeHidden();
  await page.screenshot({ path: ".artifacts/screens/" + info.project.name + "-trim-action.png" });
  await page.keyboard.press("h");
  await expect(page.locator("#sail-guide")).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__tomtom.windArrows().visible)).toBe(false);
  await page.keyboard.press("h");
  await expect(page.locator("#sail-guide")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__tomtom.windArrows().visible)).toBe(true);
});

test("the map follows the leg and the other helm protests a collision", async ({ page }, info) => {
  await page.clock.install({ time: new Date("2026-12-13T00:00:00Z") });
  await page.goto("/?quality=" + info.project.name);
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom.audio().state === "running" && window.__tomtom.sailor(1)?.rigged);
  // Hold the cap and speech bubble in the same frame even on software-rendered Chrome.
  await page.clock.pauseAt(new Date("2026-12-13T01:00:00Z"));
  await page.evaluate(() => {
    const state = window.__tomtom.state();
    state.countdown = 0;
    Object.assign(state.boat, { x: 24, z: 5, phase: 1, heading: 90, speed: 2.4 });
    Object.assign(state.rivals[0], { x: 24.8, z: 6, phase: 1, heading: 88, speed: 1.5, boom: -0.7, weight: 0.42 });
  });
  for (let i = 0; i < 5; i++) await page.clock.fastForward(180);
  await expect(page.locator("#protest")).toBeVisible();
  await expect(page.locator("#minimap")).toHaveAttribute("aria-label", /Buoy 1 next/);
  await page.screenshot({ path: ".artifacts/screens/" + info.project.name + "-collision.png" });
  await page.clock.resume();
  await expect(page.locator("#protest")).toBeHidden({ timeout: 15000 });
  expect(await page.evaluate(() => window.__tomtom.audio().cues.filter(c => c.name === "hull-impact"))).toHaveLength(1);
  await page.evaluate(() => {
    const { boat, buoys } = window.__tomtom.state();
    Object.assign(boat, { x: buoys[3].x - 1.65, z: buoys[3].z, heading: 90, speed: 2.5, leg: 1 });
  });
  await expect(page.locator("#minimap")).toHaveAttribute("aria-label", /Buoy 2 next/);
  await expect.poll(() => page.evaluate(() => window.__tomtom.audio().cues.filter(c => c.name === "buoy-impact").length)).toBe(1);
});

test("the wind lab's arrows on the water swing round with the wind", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/?quality=" + info.project.name);
  await page.waitForFunction(() => window.__tomtom?.frames() > 0);
  await page.locator("#ladder-open").click();
  await page.locator(".fleet-link", { hasText: "Coach lessons" }).click();
  await page.locator('[data-lesson="wind-lab"]').click();
  await page.getByRole("button", { name: "On your own" }).click();
  await expect(page.locator("#race-stage")).toHaveText("Wind on the bow");
  await expect(page.locator("#minimap")).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__tomtom.windArrows().count)).toBeGreaterThan(20);
  const before = await page.evaluate(() => ({ arrows: window.__tomtom.windArrows(), from: window.__tomtom.state().wind.from }));
  expect(off(before.arrows.toward!, before.from + 180)).toBeLessThan(1);
  expect(before.arrows.length!).toBeGreaterThan(0.3);
  expect(before.arrows.length!).toBeLessThan(3);
  await expect.poll(() => page.evaluate(() => window.__tomtom.windArrows().travelled)).toBeGreaterThan(before.arrows.travelled + 0.5);
  await page.keyboard.down("q");
  await page.waitForFunction((from) => Math.abs(((window.__tomtom.state().wind.from - from + 540) % 360) - 180) > 40, before.from);
  await page.keyboard.up("q");
  await page.waitForTimeout(200);
  const after = await page.evaluate(() => ({ arrows: window.__tomtom.windArrows(), from: window.__tomtom.state().wind.from }));
  expect(off(after.arrows.toward!, after.from + 180)).toBeLessThan(1);
  expect(off(after.arrows.toward!, before.arrows.toward!)).toBeGreaterThan(40);
  await page.screenshot({ path: ".artifacts/screens/" + info.project.name + "-wind-lab-arrows.png" });
  // The first lesson locks the X key. Change only wind speed and leave the overhead camera fixed.
  await page.evaluate(() => { window.__tomtom.state().wind.speed = 14; });
  await expect.poll(() => page.evaluate(() => window.__tomtom.windArrows().length)).toBeGreaterThan(after.arrows.length! + 0.15);
  await page.keyboard.press("h");
  await expect.poll(() => page.evaluate(() => window.__tomtom.windArrows().visible)).toBe(false);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.keyboard.press("h");
  await expect.poll(() => page.evaluate(() => window.__tomtom.windArrows().visible)).toBe(true);
  const held = await page.evaluate(() => window.__tomtom.windArrows().travelled);
  const frame = await page.evaluate(() => window.__tomtom.frames());
  await page.waitForFunction(f => window.__tomtom.frames() > f + 10, frame);
  const still = await page.evaluate(() => window.__tomtom.windArrows());
  expect(still.count).toBeGreaterThan(20);
  expect(still.travelled).toBe(held);
});

test("fast reach rewards sustained speed, while luffing removes drive and a restart clears the star", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?touch=1&quality=" + info.project.name);
  await startRiver(page);
  // Turn onto a beam reach and let the race accelerate the boat.
  const reach = () => page.evaluate(() => {
    const state = window.__tomtom.state();
    state.countdown = 0;
    Object.assign(state.boat, { heading: 120, sheet: 0.51 });
  });
  await reach();
  const card = page.locator("#speed-card");
  await expect(card).toHaveClass(/fast/, { timeout: 30000 });
  await expect(page.locator("#speed")).toHaveText(/^4\.\d$/);
  expect(await page.evaluate(() => window.__tomtom.windArrows().visible)).toBe(true);
  await expect(page.locator("#minimap")).toBeVisible();
  await page.screenshot({ path: ".artifacts/screens/" + info.project.name + "-phone-reach.png" });
  await page.evaluate(() => { window.__tomtom.state().boat.heading = 30; });
  await expect(card).not.toHaveClass(/fast/);
  await expect(page.locator("#trim-action")).toHaveText("Turn away");
  await reach();
  await expect(card).toHaveClass(/fast/, { timeout: 30000 });
  await page.keyboard.press("r");
  await expect(card).not.toHaveClass(/fast/);
});

test("the dock animates the selected crew without starting the race", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#scene")).toBeVisible();
  await page.getByRole("button", { name: "Easy", exact: true }).click();
  await page.waitForFunction(() => window.__tomtom.crew(0) !== null);
  const frames = await page.evaluate(() => window.__tomtom.frames());
  await page.getByRole("button", { name: "Hard", exact: true }).click();
  await page.waitForFunction(n => window.__tomtom.frames() > n && !window.__tomtom.crew(0), frames);
  expect(await page.evaluate(() => window.__tomtom.state().tick)).toBe(0);
  await page.reload();
  await expect(page.locator('[data-level="expert"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator("#sail").click();
  await expect(page.locator("#assist")).toHaveValue("expert");
  await page.locator("#brief-start").click();
  await page.waitForFunction(() => window.__tomtom.state().gusts !== null && window.__tomtom.state().tick > 0);
});

test("the compass rim turns with the boat every frame", async ({ page }, info) => {
  // A controlled clock gives 16 ms frames however slowly this machine renders: the HUD text refreshes only
  // every 75 ms, so a rim tied to that refresh would lag on most of these frames.
  await page.clock.install({ time: new Date("2026-12-13T00:00:00Z") });
  await page.goto("/?quality=" + info.project.name);
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 10);
  await page.evaluate(() => {
    const race = window.__tomtom.state();
    race.countdown = 0;
    race.boat.steer = 1;
  });
  await page.clock.pauseAt(new Date("2026-12-13T01:00:00Z"));
  const headings = new Set<string>();
  for (let frame = 0; frame < 30; frame++) {
    await page.clock.runFor(16);
    const { heading, rim } = await page.evaluate(() => ({
      heading: (-window.__tomtom.state().boat.heading).toFixed(2),
      rim: document.querySelector("#windclock .compass-rim")!.getAttribute("transform"),
    }));
    expect(rim, "frame " + frame).toBe("rotate(" + heading + ")");
    headings.add(heading);
  }
  // The boat really was turning, frame after frame.
  expect(headings.size).toBeGreaterThan(20);
});

test("short desktop and phone keep the dial and pause menu readable", async ({ page }, info) => {
  await page.setViewportSize({ width: 960, height: 540 });
  await page.goto("/?quality=" + info.project.name);
  await startRiver(page);
  await expect(page.locator("#pause")).toHaveAccessibleName(/^Leg (Pre-start|Start line) Pause sailing$/i);
  await expect(page.locator("#windclock")).toHaveAccessibleName(/kn.*%/);
  // Dial units: 11 of them are about 15 px on the 180 px dial, the smallest the wind strength may be.
  await expect(page.locator("#windclock .breeze")).toHaveCSS("font-size", "11px");
  await page.screenshot({ path: ".artifacts/screens/short-panel.png" });
  await page.locator("#pause").click();
  for (const [width, height] of [[960, 540], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator("#skills")).toBeVisible();
    await expect(page.locator("#skills")).toHaveCSS("color", "rgb(244, 248, 252)");
    await page.screenshot({ path: ".artifacts/screens/pause-" + width + ".png", animations: "disabled" });
  }
});

test("ideal trim lights the boom and easing clears the cue", async ({ page }, info) => {
  await page.goto("/?quality=" + info.project.name);
  await startRiver(page);
  await page.evaluate(() => {
    const race = window.__tomtom.state();
    race.countdown = 0;
    Object.assign(race.boat, { heading: 120, sheet: .51, steer: 0 });
  });
  // Hold the speed through each HUD refresh, independent of rendering speed.
  const speed = await page.evaluateHandle(() => {
    const control = { value: 2.35, frame: 0 };
    function hold() {
      window.__tomtom.state().boat.speed = control.value;
      control.frame = requestAnimationFrame(hold);
    }
    hold();
    return control;
  });
  const boom = page.locator("#windclock .dial-boom");
  await expect(boom).toHaveAttribute("stroke", "#ffbe00", { timeout: 15000 });
  await expect(boom.locator("circle")).toBeVisible();
  await expect(page.locator(".sail-force")).toHaveClass(/gleam/);
  await expect(page.locator(".trim-goal")).toHaveClass(/gleam/);
  await expect(page.locator("#windclock .sector-speed")).toHaveCount(11);
  await expect(page.locator("#windclock .speedo")).toBeVisible();
  await expect(page.locator("#skills")).toBeHidden();

  // Both trim goals can be met below top speed. Check the rendered fill, since
  // the gold override comes from CSS rather than the SVG presentation attribute.
  const clip = await page.locator("#windclock .polar").getAttribute("clip-path");
  expect(clip).toMatch(/^url\(#windclock-\d+-sail-profile\)$/);
  await expect(page.locator("#windclock .active-bearing")).toHaveAttribute("clip-path", clip!);
  await expect(page.locator(".balance-goal")).toHaveClass(/gleam/);
  await expect(page.locator(".speedo")).not.toHaveClass(/gleam/);
  await expect(page.locator("#windclock .active-bearing")).toHaveCSS("fill", "rgb(74, 134, 232)");
  await page.screenshot({ path: ".artifacts/screens/" + info.project.name + "-trim-panel.png" });
  await page.locator("#windclock").screenshot({ path: ".artifacts/screens/ideal-trim.png" });
  await speed.evaluate(control => { control.value = 2.65; });
  await expect(page.locator(".speedo")).toHaveClass(/gleam/);
  await expect(page.locator("#windclock .active-bearing")).toHaveCSS("fill", /url\(.*#windclock-\d+-gold/);
  await speed.evaluate(control => cancelAnimationFrame(control.frame));
  await page.keyboard.down("ArrowDown");
  await expect(boom).toHaveAttribute("stroke", "#eef6ff");
  await page.keyboard.up("ArrowDown");
  await expect(boom.locator("circle")).toBeHidden();
  await expect(page.locator(".sail-force")).not.toHaveClass(/gleam/);
  await expect(page.locator(".trim-goal")).not.toHaveClass(/gleam/);
});

test("wind trails agree with the instruments on either tack", async ({ page }, info) => {
  await page.goto("/?quality=" + info.project.name);
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 10);
  for (const heading of [210, 300]) {
    await page.evaluate(h => { Object.assign(window.__tomtom.state().boat, { heading: h, sheet: h === 210 ? 0.96 : 0.51 }); }, heading);
    await page.waitForTimeout(400);
    const arrows = await page.evaluate(() => window.__tomtom.windArrows());
    expect(arrows.visible).toBe(true);
    expect(off(arrows.toward!, 210)).toBeLessThan(1);
    await expect(page.locator("#windclock")).toHaveAccessibleName(/NE 030°/);
  }
});

test("a wrapped race warning leaves the speed readable", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?quality=" + info.project.name);
  await startRiver(page);
  await page.evaluate(() => {
    const state = window.__tomtom.state();
    state.countdown = 0;
    state.announcementTime = 20;
    state.announcement = "Protest! The windward boat keeps clear of the leeward boat. Tom Tom gets a warning.";
  });
  const message = page.locator("#message");
  await expect(message).toContainText("Protest!");
  await expect(page.locator("#windclock .speedo")).toBeVisible();
  // Read both bounds in the same frame, even on software-rendered Chrome.
  await expect.poll(() => page.evaluate(() => {
    const label = document.querySelector("#windclock .speedo")!.getBoundingClientRect();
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
  // Four sim ticks per real tick, so the replay reaches the run home in about 80 s.
  await page.goto("/?timeScale=4&quality=" + info.project.name);
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 10);
  await page.keyboard.press("Shift"); // user gesture so audio can start
  await page.evaluate((script) => window.__tomtom.replay(script as never), referenceScript);
  await page.waitForFunction(() => window.__tomtom.state().log.some((entry) => entry.text.startsWith("Go!")));
  await page.waitForTimeout(400);

  // Start leg: the beat to the top mark, close-hauled at about 075° in wind from 030°, wind over the port (left) side.
  await expect(page.locator("#windclock .windclock-name")).toHaveText(/Close (hauled|reach)/);
  await page.screenshot({ path: ".artifacts/screens/windclock-start.png" });
  const pan = await page.evaluate(() => window.__tomtom.audio().levels.windPan ?? null);
  expect(pan).not.toBeNull();
  expect(pan!).toBeLessThan(-0.2);

  // On the broad reach home after the last lap the dial reads a broader point of sail.
  await page.waitForFunction(() => window.__tomtom.state().boat.phase === 2, undefined, { timeout: 180_000 });
  await page.waitForTimeout(600);
  await expect(page.locator("#windclock .windclock-name")).toHaveText(/reach|run|Running/);
  await page.screenshot({ path: ".artifacts/screens/windclock-return.png" });

  // Feel mode hides the instruments and is remembered.
  await page.keyboard.press("h");
  await expect(page.locator("#windclock")).toBeHidden();
  await expect(page.locator("#wind-card")).toHaveCount(0);
  await expect(page.locator("#feel-toggle")).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: ".artifacts/screens/feel-mode.png" });
  await page.reload();
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 10);
  await expect(page.locator("#windclock")).toBeHidden();
  await page.keyboard.press("h");
  await expect(page.locator("#windclock")).toBeVisible();

  expect(errors).toEqual([]);
});

test("Holding Q and E glances round while the wind clock stays bow-up", async ({ page }, info) => {
  await page.goto("/?quality=" + info.project.name);
  await startRiver(page);
  await expect(page.locator("#wind-card")).toHaveCount(0);
  await expect(page.locator("#speaker")).toBeHidden();
  await expect(page.locator("#pause svg")).toHaveCount(0);
  const dial = page.locator("#windclock");
  const face = await dial.boundingBox();
  const label = await dial.locator(".windclock-name").boundingBox();
  expect(face!.width).toBeGreaterThan(175);
  expect(label!.x + label!.width).toBeLessThan(face!.x + face!.width / 2);
  await expect(dial.locator(".compass")).toHaveText(["N","NE","E","SE","S","SW","W","NW"]);
  await expect(dial.locator(".breeze")).toHaveText(/\d+ kn/);
  await expect(dial.locator(".active-bearing")).toHaveAttribute("d", /^M/);
  await expect(dial.locator('[id$="-sail-profile"] path')).toHaveAttribute("d", /^M0 0 L/);
  const trim = await page.locator(".trim").boundingBox();
  expect(trim!.height).toBeGreaterThan(130);
  const helm = await page.locator("#controls").boundingBox();
  expect(trim!.x).toBeGreaterThan(helm!.x + helm!.width);
  const marker = page.locator("#sheet-mark");
  const before = (await marker.boundingBox())!.y;
  await page.keyboard.down("ArrowDown");
  await expect.poll(async () => (await marker.boundingBox())!.y).toBeGreaterThan(before + 4);
  await page.keyboard.up("ArrowDown");
  await page.keyboard.down("ArrowUp");
  await expect.poll(async () => (await marker.boundingBox())!.y).toBeLessThan(before + 2);
  await page.keyboard.up("ArrowUp");
  const angle = () => page.evaluate(() => window.__tomtom.cameraHeading());
  const start = await angle();
  // Held, Q glances to port and E to starboard; together they look astern. Letting go looks ahead again.
  await page.keyboard.down("q");
  await expect.poll(async () => off(await angle(), start - 90)).toBeLessThan(10);
  await page.keyboard.down("e");
  await expect.poll(async () => off(await angle(), start + 180)).toBeLessThan(10);
  await page.keyboard.up("q");
  await expect.poll(async () => off(await angle(), start + 90)).toBeLessThan(10);
  await page.keyboard.up("e");
  await expect.poll(async () => off(await angle(), start)).toBeLessThan(10);
});

// The powerboat crash, the arrow over the next mark, boys and girls in the boats and the leaping fish.
import { expect, test } from "@playwright/test";

const shot = (name: string, project: string) => `.artifacts/screens/${project}-${name}.png`;

async function race(page: import("@playwright/test").Page, project: string, course: "sprint" | "river" = "sprint") {
  await page.goto("/?quality=" + project);
  await page.waitForFunction(() => window.__tomtom.environment().ready, undefined, { timeout: 60_000 });
  await page.locator("#sail").click();
  await page.locator("#" + course).click();
  await page.locator("#brief-start").click();
}

test("an arrow hangs over the start line, then over each mark in turn", async ({ page }, info) => {
  await race(page, info.project.name);
  await expect.poll(() => page.evaluate(() => window.__tomtom.arrow().visible)).toBe(true);
  const atLine = await page.evaluate(() => window.__tomtom.arrow());
  expect(Math.hypot(atLine.x - 12, atLine.z - 1)).toBeLessThan(2);
  await page.screenshot({ path: shot("arrow-start", info.project.name) });
  // Past the start, it moves to the first mark.
  await page.evaluate(() => {
    const { boat } = window.__tomtom.state();
    boat.phase = 1;
  });
  await expect.poll(() => page.evaluate(() => Math.round(window.__tomtom.arrow().x))).toBe(51);
  await page.screenshot({ path: shot("arrow-mark", info.project.name) });
});

test("a powerboat that runs the Sabot down wrecks her and ends the race", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await race(page, info.project.name);
  await page.waitForFunction(() => window.__tomtom.state().countdown <= 0, undefined, { timeout: 60_000 });
  await page.waitForFunction(() => window.__tomtom.liveries().rivals.every(rival => rival.ready), undefined, { timeout: 60_000 });
  // A speedboat bearing straight down on her bow.
  await page.evaluate(() => {
    const state = window.__tomtom.state();
    const { boat } = state;
    const h = boat.heading * Math.PI / 180;
    state.pass = {
      kind: "Speedboat", x: boat.x + Math.sin(h) * 9, z: boat.z + Math.cos(h) * 9, heading: (boat.heading + 180) % 360,
      speed: 9, leg: boat.leg, age: 3, stern: 3.5, seen: false, clean: false,
    };
  });
  await page.waitForFunction(() => window.__tomtom.state().boat.wreck !== undefined, undefined, { timeout: 10_000 });
  await expect(page.locator("#countdown")).toHaveText("CRASH!");
  await expect(page.locator("#message")).toContainText("CRASH!");
  for (const [name, seconds] of [["wreck-flying", 0.5], ["wreck-landed", 2.2]] as const) {
    await page.waitForFunction(at => {
      const state = window.__tomtom.state();
      return (state.tick - state.boat.wreck!.tick) / 60 >= at;
    }, seconds, { timeout: 30_000 });
    await page.screenshot({ path: shot(name, info.project.name) });
  }
  // Thrown clear of the boat, the helm floats head and shoulders out of the water.
  const helm = (await page.evaluate(() => window.__tomtom.thrown()))[0];
  const boat = await page.evaluate(() => window.__tomtom.state().boat);
  expect(helm.inScene).toBe(true);
  expect(helm.headY).toBeGreaterThan(0.5);
  expect(Math.hypot(helm.x - boat.x, helm.z - boat.z)).toBeGreaterThan(1.5);
  await expect(page.locator("#result")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#result-title")).toHaveText("Wrecked!");
  await expect(page.locator("#result-copy")).toContainText("Run down by a speedboat");
  await expect(page.locator("#race-place")).toHaveText("DNF");
  await page.screenshot({ path: shot("wreck-result", info.project.name) });
  // Racing again puts the sailor back in a whole boat.
  await page.locator("#again").click();
  await expect.poll(() => page.evaluate(() => window.__tomtom.thrown()[0].inScene)).toBe(false);
  expect(await page.evaluate(() => window.__tomtom.state().boat.wreck)).toBeUndefined();
  expect(errors).toEqual([]);
});

test("boys and girls are picked at random for the rival boats, girls with a ponytail", async ({ page }, info) => {
  await race(page, info.project.name);
  await page.waitForFunction(() => window.__tomtom.liveries().rivals.every(rival => rival.ready), undefined, { timeout: 60_000 });
  // Race again until both a boy and a girl are helming rivals.
  let looks: { helm: boolean }[] = [];
  for (let i = 0; i < 12; i++) {
    looks = (await page.evaluate(() => window.__tomtom.ponytails())).slice(1);
    if (looks.some(look => look.helm) && looks.some(look => !look.helm)) break;
    await page.keyboard.press("r");
  }
  expect(looks.some(look => look.helm)).toBe(true);
  expect(looks.some(look => !look.helm)).toBe(true);
  // The player's own helm is left as the player.
  expect((await page.evaluate(() => window.__tomtom.ponytails()))[0].helm).toBe(false);
  const girl = looks.findIndex(look => look.helm) + 1;
  await page.evaluate(boat => window.__tomtom.look("quarter", boat), girl);
  await page.waitForTimeout(500);
  await page.screenshot({ path: shot("ponytail-quarter", info.project.name) });
  await page.evaluate(boat => window.__tomtom.look("abeam", boat), girl);
  await page.waitForTimeout(500);
  await page.screenshot({ path: shot("ponytail-abeam", info.project.name) });
});

test("now and then a fish leaps out of the water ahead of the boat", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await race(page, info.project.name);
  // After the start, from the chase view behind the boat.
  await page.waitForFunction(() => window.__tomtom.state().countdown <= 0, undefined, { timeout: 60_000 });
  await page.waitForFunction(() => !window.__tomtom.fish.status().leaping, undefined, { timeout: 10_000 });
  const before = await page.evaluate(() => window.__tomtom.fish.status().jumps);
  await page.evaluate(() => window.__tomtom.fish.soon());
  await page.waitForFunction(() => window.__tomtom.fish.status().leaping, undefined, { timeout: 10_000 });
  await page.waitForTimeout(350);
  await page.screenshot({ path: shot("fish", info.project.name) });
  expect(await page.evaluate(() => window.__tomtom.fish.status().jumps)).toBe(before + 1);
});

// The powerboat crash, the arrow over the next mark, boys and girls in the boats and the leaping fish.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const shot = (name: string, project: string) => `.artifacts/screens/${project}-${name}.png`;

async function race(page: import("@playwright/test").Page, project: string, course: "sprint" | "river" = "sprint", easy = false) {
  await page.goto("/?quality=" + project);
  await page.waitForFunction(() => window.__tomtom.environment().ready, undefined, { timeout: 60_000 });
  if (easy) await page.locator('[data-level="fun"]').click();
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

test("a rival wreck leaves the player sailing and a mark hit stays visible", async ({ page }, info) => {
  await race(page, info.project.name);
  await page.evaluate(() => {
    const state = window.__tomtom.state();
    state.countdown = 0;
    const { boat, rivals, buoys } = state;
    Object.assign(boat, { phase: 1, roundStep: 1, x: buoys[2].x, z: buoys[2].z, speed: 0 });
    Object.assign(rivals[0], { x: boat.x + 9, z: boat.z, phase: 1 });
    state.pass = {
      kind: "Speedboat", x: rivals[0].x, z: rivals[0].z, heading: 90,
      speed: 9, leg: 0, age: 3, stern: 3.5, seen: false, clean: false,
    };
  });
  await expect(page.locator("#countdown")).toHaveText("MARK HIT!");
  await expect(page.locator("#message")).toContainText("round buoy 1 again", { ignoreCase: true });
  await page.screenshot({ path: shot("mark-hit", info.project.name) });
  await expect(page.locator("#countdown")).toBeHidden();
  await expect(page.locator("#stage-label")).toHaveText("Round again");
  await page.evaluate(() => {
    const state = window.__tomtom.state();
    state.announcementTime = 0;
    state.washFeedback = null;
    state.pass = { kind: "RiverCat", x: state.boat.x + 40, z: state.boat.z, heading: 90,
      speed: 9, leg: 0, age: 3, stern: 3.5, seen: false, clean: false };
  });
  await expect(page.locator("#message")).toContainText("RiverCat ferry!");
  await expect(page.locator("#stage-label")).toHaveText("Round again");
  await page.evaluate(() => { window.__tomtom.state().pass = null; });
  await expect(page.locator("#message")).toContainText("round buoy 1 again", { ignoreCase: true });
  expect(await page.evaluate(() => {
    const { boat, rivals } = window.__tomtom.state();
    return [boat.finished, rivals[0].wreck?.kind];
  })).toEqual([false, "Speedboat"]);
});

test("RiverCat rescue brings the swimmers aboard before speeding away", async ({ page }, info) => {
  const easy = info.project.name === "low";
  await race(page, info.project.name, "sprint", easy);
  await page.waitForFunction(() => window.__tomtom.state().countdown <= 0);
  await page.evaluate(() => {
    const state = window.__tomtom.state();
    const b = state.boat;
    const h = b.heading * Math.PI / 180;
    state.pass = { kind: "RiverCat", x: b.x + Math.sin(h)*12, z: b.z + Math.cos(h)*12,
      heading: (b.heading+180)%360, speed: 8, leg: b.leg, age: 3, stern: 9.5, seen: false, clean: false };
  });
  const sample = async (age: number, name: string) => {
    await page.waitForFunction(at => {
      const { boat, tick } = window.__tomtom.state();
      return boat.wreck && (tick - boat.wreck.tick)/60 >= at;
    }, age, { timeout: 45000 });
    const people = await page.evaluate(() => window.__tomtom.thrown());
    await page.screenshot({ path: shot(name, info.project.name) });
    return people;
  };
  const afloat = await sample(3, "treading");
  expect(afloat).toHaveLength(easy ? 2 : 1);
  for (const p of afloat) expect(p.headY).toBeGreaterThan(.2);
  const climbing = await sample(6.25, "climbing");
  expect(climbing[0].y).toBeGreaterThan(afloat[0].y);
  const aboard = await sample(8, "aboard");
  for (const p of aboard) expect(p.y).toBeGreaterThan(.45);
  const away = await sample(9.5, "departure");
  away.forEach((p,i) => expect(Math.hypot(p.x-aboard[i].x,p.z-aboard[i].z)).toBeGreaterThan(4));
  await expect(page.locator("#result")).toBeVisible({ timeout: 30000 });
  await expect(page.locator("#race-place")).toHaveText("DNF");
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
  // Where the helm and the boat are is taken in the frame that time comes: a picture first can take half a second on a
  // busy machine, by when she has swum most of the way back.
  let landed: { helm: ReturnType<Window["__tomtom"]["thrown"]>[number]; boat: { x: number; z: number } } | undefined;
  for (const [name, seconds] of [["wreck-flying", 0.5], ["wreck-landed", 2.2]] as const) {
    const seen = await page.waitForFunction(at => {
      const state = window.__tomtom.state();
      if ((state.tick - state.boat.wreck!.tick) / 60 < at) return null;
      return { helm: { ...window.__tomtom.thrown()[0] }, boat: { x: state.boat.x, z: state.boat.z } };
    }, seconds, { timeout: 30_000 });
    landed = (await seen.jsonValue())!;
    await page.screenshot({ path: shot(name, info.project.name) });
  }
  // Thrown clear of the boat, the helm treads water chest-deep in her life jacket, head and shoulders out.
  const { helm, boat } = landed!;
  expect(helm.thrownOut).toBe(true);
  expect(helm.headY).toBeGreaterThan(0.4);
  expect(helm.y).toBeLessThan(0.1);
  expect(Math.hypot(helm.x - boat.x, helm.z - boat.z)).toBeGreaterThan(1.5);
  // Then swims back and climbs onto the upturned hull to sit there until rescued.
  await page.waitForFunction(() => {
    const state = window.__tomtom.state();
    return (state.tick - state.boat.wreck!.tick) / 60 >= 4.45;
  }, undefined, { timeout: 30_000 });
  await page.screenshot({ path: shot("wreck-perched", info.project.name) });
  const perched = (await page.evaluate(() => window.__tomtom.thrown()))[0];
  const hull = await page.evaluate(() => window.__tomtom.state().boat);
  expect(perched.y).toBeGreaterThan(0.3);
  expect(Math.hypot(perched.x - hull.x, perched.z - hull.z)).toBeLessThan(0.8);
  await expect(page.locator("#result")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#result-title")).toHaveText("Wrecked!");
  await expect(page.locator("#result-copy")).toContainText("Run down by a speedboat");
  await expect(page.locator("#race-place")).toHaveText("DNF");
  await page.screenshot({ path: shot("wreck-result", info.project.name) });
  // Racing again puts the sailor back in a whole boat.
  await page.locator("#again").click();
  await expect.poll(() => page.evaluate(() => window.__tomtom.thrown()[0].thrownOut)).toBe(false);
  expect(await page.evaluate(() => window.__tomtom.state().boat.wreck)).toBeUndefined();
  expect(errors).toEqual([]);
});

test("the finish brings the fleet home and pins up a time sheet and the season's pointscore", async ({ page }, info) => {
  // A season already under way (scripted replays like this one are not scored into it).
  await page.addInitScript(() => localStorage.setItem("tom-tom-season-pointscore", JSON.stringify({ races: 2, boats: {
    you: { sail: "7000", boat: "Tom Tom", mine: true, races: 2, wins: 1, points: 54 },
    "1585:Adventure Time": { sail: "1585", boat: "Adventure Time", mine: false, races: 2, wins: 1, points: 49 },
    "7014:Viper": { sail: "7014", boat: "Viper", mine: false, races: 2, wins: 0, points: 43 },
  } })));
  await page.goto("/?quality=" + info.project.name + "&timeScale=8");
  await page.locator("#sail").click();
  await page.locator("#brief-start").click();
  const keys = JSON.parse(readFileSync("tests/fixtures/learn-script.json", "utf8"));
  await page.evaluate(script => window.__tomtom.replay(script, { runOut: true }), keys);
  await page.waitForFunction(() => window.__tomtom.state().boat.finished, undefined, { timeout: 200_000 });
  await expect(page.locator("#bearing")).toHaveText("Fast-forwarding the fleet");
  await expect(page.locator("#result")).toBeVisible({ timeout: 120_000 });
  await page.locator("#sheet-open").click();
  const sheet = page.locator("#timesheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.locator("#sheet-race tbody tr")).toHaveCount(4);
  await expect(sheet.locator("#sheet-race tbody tr.mine th")).toContainText("(you)");
  await expect(sheet.locator("#sheet-facts")).toContainText("River laps");
  await expect(sheet.locator("#sheet-won")).toContainText("Won by");
  await sheet.screenshot({ path: shot("timesheet", info.project.name) });
  await page.locator("#sheet-tab-season").click();
  await expect(sheet.locator("#sheet-season-page")).toBeVisible();
  await expect(sheet.locator("#sheet-season tbody tr")).toHaveCount(3);
  await expect(sheet.locator("#sheet-season tbody tr.mine")).toContainText("54");
  await expect(sheet.locator("#sheet-season-note")).toContainText("2 races sailed");
  await sheet.screenshot({ path: shot("timesheet-season", info.project.name) });
  await page.locator("#sheet-close").click();
  await expect(sheet).toBeHidden();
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

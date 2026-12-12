import { expect, test } from "@playwright/test";
import { lessons } from "../../src/challenges/runner";
import { competent } from "../fixtures/lesson-plans";
import { sailLesson } from "../fixtures/lesson-sailor";

/** The coach lessons open from the River ladder menu. */
async function openLessons(page: import("@playwright/test").Page) {
  await page.locator("#ladder-open").click();
  await page.locator(".fleet-link", { hasText: "Coach lessons" }).click();
}

const errorsOn = (page: import("@playwright/test").Page) => {
  const errors: string[] = [];
  page.on("pageerror", err => errors.push(err.message));
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  return errors;
};

test("sails every coach lesson to its finish from the lessons menu", async ({ page }, info) => {
  test.setTimeout(420_000);
  const errors = errorsOn(page);
  const quality = info.project.name;
  const shot = (id: string) => page.screenshot({ path: ".artifacts/screens/" + quality + "-lesson-" + id + ".png" });
  await page.goto("/?quality=" + quality);
  await page.waitForFunction(() => window.__tomtom?.frames() > 0);
  await openLessons(page);
  await expect(page.locator("#lesson-cards button")).toHaveCount(lessons.length);
  // The lessons sit outside the star ladder: they never lock the club series.
  await shot("menu");
  for (const lesson of lessons) {
    await page.locator('[data-lesson="' + lesson.id + '"]').click();
    await expect(page.locator("#river-dialog")).toContainText(lesson.brief);
    await page.getByRole("button", { name: "On your own" }).click();
    await expect(page.locator("#race-stage")).toHaveText(/.+/);
    await expect(page.locator("#stage-label")).toHaveText(lesson.title);
    await expect(page.locator("#clock")).toHaveText("");
    const { events } = sailLesson(lesson, competent.get(lesson)!(), { guided: false, side: 1 });
    await page.evaluate(script => window.__tomtom.replayChallenge(script), events);
    await expect(page.locator("#river-dialog h1")).toHaveText(lesson.coached!.done, { timeout: 90_000 });
    await shot(lesson.id + "-done");
    await page.getByRole("button", { name: "Lessons" }).click();
  }
  await page.getByRole("button", { name: "Back to race" }).click();
  await page.locator("#pause").click();
  await page.locator("#home").click();
  // Lessons award no ladder stars.
  await expect(page.locator("#stars")).toHaveText("0 stars");
  expect(errors).toEqual([]);
});

test("the tack lesson pauses at checkpoints, shows the view from above and mirrors to starboard tack", async ({ page }, info) => {
  const errors = errorsOn(page);
  const quality = info.project.name;
  const shot = (id: string) => page.screenshot({ path: ".artifacts/screens/" + quality + "-lesson-" + id + ".png" });
  await page.goto("/?quality=" + quality);
  await page.waitForFunction(() => window.__tomtom?.frames() > 0);
  await openLessons(page);
  await page.locator('[data-lesson="tack-lesson"]').click();
  await page.getByRole("button", { name: "Other tack" }).click();
  await expect(page.locator(".lesson-tack")).toHaveText("Starting on starboard tack.");
  await page.getByRole("button", { name: "Other tack" }).click();
  await page.getByRole("button", { name: "Guided" }).click();
  await expect(page.locator("#race-stage")).toHaveText("Into the wind");
  await expect(page.locator("#message")).toContainText("Hold ← to point the bow straight into the wind");
  // Guided: the boat waits at the first checkpoint until the named control is used.
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => window.__tomtom.state().tick)).toBe(0);
  await expect(page.locator('kbd.lit, .pad.lit').first()).toHaveText("←");
  await shot("tack-close");
  await page.keyboard.down("ArrowLeft");
  await page.waitForFunction(() => window.__tomtom.state().tick > 30);
  await page.keyboard.up("ArrowLeft");
  // The close view shows the boom and sailor; O switches to the view from above.
  await expect(page.locator("#view-toggle")).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("o");
  await expect(page.locator("#view-toggle")).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(300);
  await shot("tack-overhead");
  await page.keyboard.press("o");
  await expect(page.locator("#view-toggle")).toHaveAttribute("aria-pressed", "false");
  // Quick reset: R starts the same lesson again at the first checkpoint.
  await page.keyboard.press("r");
  await expect(page.locator("#race-stage")).toHaveText("Into the wind");
  expect(await page.evaluate(() => window.__tomtom.state().tick)).toBe(0);
  // Mirrored attempt from the result screen.
  const tack = lessons.find(l => l.id === "tack-lesson")!;
  const { events } = sailLesson(tack, competent.get(tack)!(), { guided: true, side: 1 });
  await page.evaluate(script => window.__tomtom.replayChallenge(script), events);
  await expect(page.locator("#river-dialog h1")).toHaveText(tack.coached!.done, { timeout: 90_000 });
  await page.getByRole("button", { name: "Other tack" }).click();
  expect(await page.evaluate(() => window.__tomtom.state().boat.tack)).toBe("starboard");
  await expect(page.locator("#message")).toContainText("Hold → to point the bow");
  expect(errors).toEqual([]);
});

test("the wind lab asks for a prediction and shows wind speed apart from boat speed", async ({ page }, info) => {
  const errors = errorsOn(page);
  const quality = info.project.name;
  await page.goto("/?quality=" + quality + "&touch=1");
  await page.waitForFunction(() => window.__tomtom?.frames() > 0);
  await openLessons(page);
  await page.locator('[data-lesson="wind-lab"]').click();
  await page.getByRole("button", { name: "Guided" }).click();
  await expect(page.locator("#predict")).toBeVisible();
  await expect(page.locator("#predict-question")).toContainText("straight at the bow");
  await expect(page.locator("#pads-wind")).toBeVisible();
  await expect(page.locator("#lab")).toBeVisible();
  await expect(page.locator("#lab-wind")).toHaveText("From NE 030° · 9 kn");
  await expect(page.locator("#lab-boat")).toContainText("kn · heading 120°");
  await page.screenshot({ path: ".artifacts/screens/" + quality + "-lesson-wind-lab-predict.png" });
  await page.locator("#predict-b").click();
  await expect(page.locator("#predict")).toBeHidden();
  // Turn the wind with the touch pad: the strength and the boat's heading stay put.
  const pad = page.locator('#pads-wind [data-key="e"]');
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForFunction(() => window.__tomtom.state().wind.from > 50);
  await page.mouse.up();
  const after = await page.evaluate(() => ({ wind: window.__tomtom.state().wind, heading: window.__tomtom.state().boat.heading }));
  expect(after.wind.speed).toBe(9);
  expect(after.heading).toBeCloseTo(120, 6);
  await page.screenshot({ path: ".artifacts/screens/" + quality + "-lesson-wind-lab-turned.png" });
  expect(errors).toEqual([]);
});

test("the balance lessons draw the hull from the side and from behind", async ({ page }, info) => {
  const errors = errorsOn(page);
  const quality = info.project.name;
  await page.goto("/?quality=" + quality);
  await page.waitForFunction(() => window.__tomtom?.frames() > 0);
  await openLessons(page);
  await page.locator('[data-lesson="balance-breeze"]').click();
  await page.getByRole("button", { name: "On your own" }).click();
  await expect(page.locator("#balance")).toBeVisible();
  await page.waitForFunction(() => window.__tomtom.state().boat.heel > 12);
  await expect(page.locator("#balance-text")).toContainText("to starboard");
  await page.screenshot({ path: ".artifacts/screens/" + quality + "-lesson-balance-heeled.png" });
  await page.keyboard.press("a");
  await page.waitForFunction(() => Math.abs(window.__tomtom.state().boat.heel) < 6);
  await page.screenshot({ path: ".artifacts/screens/" + quality + "-lesson-balance-flat.png" });
  expect(errors).toEqual([]);
});

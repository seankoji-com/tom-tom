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
  await page.keyboard.down("a");
  await page.waitForFunction(() => {
    const { heel, weight } = window.__tomtom.state().boat;
    return Math.abs(heel) < 6 && weight < -0.7;
  });
  await page.screenshot({ path: ".artifacts/screens/" + quality + "-lesson-balance-flat.png" });
  await page.keyboard.up("a");
  expect(errors).toEqual([]);
});

test("a guided checkpoint keeps its instruction on screen while it waits, even with a warning showing", async ({ page }, info) => {
  const errors = errorsOn(page);
  await page.goto("/?quality=" + info.project.name);
  await page.waitForFunction(() => window.__tomtom?.frames() > 0);
  await openLessons(page);
  await page.locator('[data-lesson="balance-wave"]').click();
  await page.getByRole("button", { name: "Guided" }).click();
  // No input: the first wave buries the bow, then the lesson waits for the shift aft before the next one.
  await expect(page.locator("#race-stage")).toHaveText("Shift aft", { timeout: 30_000 });
  const tickNow = () => page.evaluate(() => window.__tomtom.state().tick);
  await expect.poll(async () => {
    const before = await tickNow();
    await page.waitForTimeout(400);
    return (await tickNow()) === before;
  }, { timeout: 20_000 }).toBe(true);
  await expect(page.locator("#message")).toContainText("hold S to move aft");
  expect(errors).toEqual([]);
});

for (const viewport of [{ width: 800, height: 600 }, { width: 768, height: 1024 }, { width: 1024, height: 768 }]) {
  test.describe("on a tablet, " + viewport.width + "x" + viewport.height, () => {
    test.use({ hasTouch: true, viewport });

    test("the lesson's camera button stands clear of the tiller and rope", async ({ page }, info) => {
      await page.goto("/?quality=" + info.project.name + "&touch=1");
      await page.waitForFunction(() => window.__tomtom?.frames() > 0);
      await openLessons(page);
      await page.locator('[data-lesson="tack-lesson"]').click();
      await page.getByRole("button", { name: "Guided" }).click();
      await expect(page.locator("#race-stage")).toHaveText("Into the wind");
      const box = async (id: string) => (await page.locator(id).boundingBox())!;
      const button = await box("#view-toggle");
      for (const id of ["#rope", "#tiller"]) {
        const b = await box(id);
        const overlaps = button.x < b.x + b.width && b.x < button.x + button.width && button.y < b.y + b.height && b.y < button.y + button.height;
        expect(overlaps, "#view-toggle overlaps " + id).toBe(false);
      }
      await page.locator("#view-toggle").tap();
      await expect(page.locator("#view-toggle")).toHaveAttribute("aria-pressed", "true");
    });
  });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }, { width: 568, height: 320 }, { width: 844, height: 390 }]) {
  const size = viewport.width + "x" + viewport.height;
  test.describe("on a phone, " + size, () => {
    test.use({ hasTouch: true, viewport });

    test("lesson panels, pads, cues and the view button fit the screen without overlapping", async ({ page }, info) => {
      const errors = errorsOn(page);
      const quality = info.project.name;
      const { width, height } = viewport;
      const shot = (id: string) => page.screenshot({ path: ".artifacts/screens/" + quality + "-phone-" + size + "-lesson-" + id + ".png" });
      await page.goto("/?quality=" + quality + "&touch=1");
      await page.waitForFunction(() => window.__tomtom?.frames() > 0);
      const layout = () => page.evaluate(() => {
        const selectors = ["#view-toggle", "#lab", "#balance", "#predict", "#pads-wind", "#tiller", "#rope", "#pads-weight", "#windclock",
          "#message", "#bearing", "#top .card:has(#race-place)", "#speed-card", "#pause"];
        return selectors.flatMap(id => {
          const el = document.querySelector<HTMLElement>(id);
          if (!el || el.hidden) return [];
          const style = getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden") return [];
          const r = el.getBoundingClientRect();
          return r.width && r.height ? [{ id, left: r.left, right: r.right, top: r.top, bottom: r.bottom }] : [];
        });
      });
      const fits = async (name: string, expected: string[]) => {
        // Let the HUD catch up with the lesson just launched before measuring.
        await page.waitForTimeout(300);
        const boxes = await layout();
        if (process.env.LAYOUT_DUMP) console.log("LAYOUT " + size + " " + name + " " + JSON.stringify(boxes.map(b => [b.id, Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)])));
        expect(boxes.map(b => b.id)).toEqual(expect.arrayContaining(expected));
        for (const b of boxes) {
          expect(b.left, name + " " + b.id).toBeGreaterThanOrEqual(0);
          expect(b.right, name + " " + b.id).toBeLessThanOrEqual(width);
          expect(b.top, name + " " + b.id).toBeGreaterThanOrEqual(0);
          expect(b.bottom, name + " " + b.id).toBeLessThanOrEqual(height);
        }
        // The middle of the screen, where the boat is drawn in both views, stays clear of the lesson panels.
        const middle = { left: width * 0.3, right: width * 0.7, top: height * 0.4, bottom: height * 0.7 };
        const hits = (a: typeof middle, b: typeof middle) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        for (const b of boxes.filter(b => b.id === "#lab" || b.id === "#balance")) expect(hits(b, middle), name + ": " + b.id + " covers the boat").toBe(false);
        // On its side, the boat is drawn about the middle of the screen: the coach line and a question stay off it.
        if (width > height) {
          const boat = { left: width / 2 - 40, right: width / 2 + 40, top: height / 2 - 40, bottom: height / 2 + 40 };
          for (const b of boxes.filter(b => b.id === "#message" || b.id === "#predict")) expect(hits(b, boat), name + ": " + b.id + " covers the boat").toBe(false);
        }
        // The coach line keeps its own height (a few lines), never stretched between two anchors.
        for (const b of boxes.filter(b => b.id === "#message")) expect(b.bottom - b.top, name + " #message height").toBeLessThan(110);
        boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => {
          expect(hits(a, b), name + ": " + a.id + " overlaps " + b.id).toBe(false);
        }));
      };
      const home = async () => {
        await page.locator("#pause").tap();
        await page.locator("#home").tap();
        await openLessons(page);
      };

      await openLessons(page);
      await shot("menu");
      await page.locator('[data-lesson="tack-lesson"]').click();
      await page.getByRole("button", { name: "Guided" }).click();
      await expect(page.locator("#race-stage")).toHaveText("Into the wind");
      await fits("tack", ["#view-toggle", "#tiller", "#rope", "#pads-weight", "#message"]);
      await shot("tack-close");
      await page.locator("#view-toggle").tap();
      await expect(page.locator("#view-toggle")).toHaveAttribute("aria-pressed", "true");
      await page.waitForTimeout(300);
      await shot("tack-overhead");

      // The gybe lesson shows the bearing cue from its first step.
      await home();
      await page.locator('[data-lesson="gybe-lesson"]').click();
      await page.getByRole("button", { name: "Guided" }).click();
      await expect(page.locator("#bearing")).toHaveText(/m$/);
      await fits("gybe", ["#view-toggle", "#bearing", "#message"]);
      await shot("gybe");

      await home();
      await page.locator('[data-lesson="wind-lab"]').click();
      await page.getByRole("button", { name: "Guided" }).click();
      await expect(page.locator("#predict")).toBeVisible();
      await fits("wind lab question", ["#predict", "#lab"]);
      await shot("wind-lab-predict");
      await page.locator("#predict-b").tap();
      await expect(page.locator("#predict")).toBeHidden();
      await expect(page.locator("#message")).toBeVisible();
      await fits("wind lab", ["#lab", "#pads-wind", "#view-toggle", "#message"]);
      await shot("wind-lab");

      await home();
      await page.locator('[data-lesson="balance-breeze"]').click();
      await page.getByRole("button", { name: "On your own" }).click();
      await expect(page.locator("#balance")).toBeVisible();
      await fits("balance", ["#balance", "#pads-weight", "#view-toggle", "#message"]);
      await shot("balance");
      expect(errors).toEqual([]);
    });
  });
}

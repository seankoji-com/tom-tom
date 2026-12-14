import { startRiver } from "./start";
// Art checks for the Sabot model: drives the boat into a few sailing states and saves
// close-up screenshots from the fixed debug cameras, checking for console (shader) errors
// and the CPU cost of updating all four boat models.
// Run after `npm run build`: npx playwright test
import { expect, test, type Page } from "@playwright/test";
import type { InputEvent, Key } from "../../src/sim/race";

const shots = ".artifacts/screens/";
/** The sim's "Go!" tick; the boats start sailing on the next one. */
const GO = 163;

const hold = (key: Key, from: number, to: number): InputEvent[] => [
  { tick: from, type: "down", key },
  { tick: to, type: "up", key },
];

// Every scenario opens the same way: luff up at the start so the rivals sail clear of the
// cameras, then bear away onto a close reach again. T0 is the tick the boat is settled by.
const T0 = GO + 470;
const opening: InputEvent[] = [
  ...hold("ArrowLeft", GO + 10, GO + 50),
  ...hold("c", GO + 50, GO + 52),
  ...hold("ArrowRight", GO + 330, GO + 342),
  ...hold("c", GO + 342, GO + 344),
];

async function sailTo(page: Page, url: string, events: InputEvent[], tick: number) {
  const pinned = url.includes("quality=") ? url : url + (url.includes("?") ? "&" : "?") + "quality=high";
  await page.goto(pinned);
  if (!pinned.includes("debugCam=")) await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 10);
  await page.evaluate((script) => window.__tomtom.replayRig(script as never), [...opening, ...events]);
  await page.waitForFunction((until) => window.__tomtom.state().tick >= until, tick, { timeout: 60_000 });
}

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

test("Tom Tom close-ups in each sailing state", async ({ page }) => {
  const errors = watchErrors(page);

  // Close reach on port tack, sail drawing, sheet loaded.
  await sailTo(page, "/?debugCam=abeam", [], T0);
  await page.screenshot({ path: shots + "boat-closeup.png" });
  const drawing = await page.evaluate(() => {
    const { boat } = window.__tomtom.state();
    return { trim: boat.trimState, tack: boat.tack, boom: boat.boom, boatMs: window.__tomtom.boatMs() };
  });
  expect(drawing.trim).toBe("drawing");
  expect(drawing.boom).toBeGreaterThan(0); // port tack: boom out to starboard
  console.log(`boat models, high quality: ${drawing.boatMs.toFixed(3)} ms CPU per frame for 4 boats`);
  expect(drawing.boatMs).toBeLessThan(1.5);

  await sailTo(page, "/?debugCam=port", [], T0);
  await page.screenshot({ path: shots + "boat-port.png" });
  await sailTo(page, "/?debugCam=cockpit", [], T0);
  await page.screenshot({ path: shots + "boat-cockpit.png" });
  await sailTo(page, "/?debugCam=bow", [], T0);
  await page.screenshot({ path: shots + "boat-bow.png" });

  // Sheet eased right out: the sail flogs and the mainsheet goes slack.
  await sailTo(page, "/?debugCam=quarter", hold("ArrowDown", T0 - 130, T0 - 40), T0);
  expect(await page.evaluate(() => window.__tomtom.state().boat.trimState)).toBe("flapping");
  await page.screenshot({ path: shots + "boat-flapping.png" });

  // Luffed up head to wind.
  await sailTo(page, "/?debugCam=abeam", hold("ArrowLeft", T0 - 170, T0 - 110), T0);
  expect(await page.evaluate(() => window.__tomtom.state().boat.trimState)).toBe("into wind");
  await page.screenshot({ path: shots + "boat-luffing.png" });

  // Hiking hard out to port with the board coming up and the helm over.
  await sailTo(
    page, "/?debugCam=portquarter",
    [...hold("a", T0 - 60, T0 + 400), { tick: T0 - 60, type: "board" }, ...hold("ArrowRight", T0 - 30, T0 - 12)],
    T0,
  );
  await page.screenshot({ path: shots + "boat-hiking.png" });

  // Overtrimmed: flat sail, leeward telltale stalled.
  await sailTo(page, "/?debugCam=abeam", hold("ArrowUp", T0 - 150, T0 - 10), T0);
  await page.screenshot({ path: shots + "boat-tight.png" });

  expect(errors).toEqual([]);
});

test("low quality path renders the boats", async ({ page }) => {
  const errors = watchErrors(page);
  await sailTo(page, "/?quality=low&debugCam=abeam", [], T0);
  await page.screenshot({ path: shots + "boat-low.png" });
  const boatMs = await page.evaluate(() => window.__tomtom.boatMs());
  console.log(`boat models, low quality: ${boatMs.toFixed(3)} ms CPU per frame for 4 boats`);
  expect(boatMs).toBeLessThan(1.5);
  expect(errors).toEqual([]);
});

test("tacking and capsizing", async ({ page }) => {
  const errors = watchErrors(page);
  const boat = () => page.evaluate(() => {
    const { boat } = window.__tomtom.state();
    return { tack: boat.tack, weight: boat.weight, boom: boat.boom, recover: boat.recover };
  });

  // Tack: catch the sailor crossing the boat, ducking as the boom comes over.
  await sailTo(page, "/?debugCam=quarter", hold("ArrowLeft", T0, T0 + 200), T0);
  await page.waitForFunction(() => {
    const { boat } = window.__tomtom.state();
    return boat.tack === "starboard" && Math.abs(boat.weight) < 0.12;
  }, undefined, { timeout: 30_000, polling: "raf" });
  await page.screenshot({ path: shots + "boat-tacking.png" });
  // Settled on starboard tack: sailor to starboard, boom to port.
  await page.waitForFunction((until) => window.__tomtom.state().tick >= until, T0 + 420, { timeout: 30_000 });
  await page.screenshot({ path: shots + "boat-starboard-tack.png" });
  const after = await boat();
  expect(after.tack).toBe("starboard");
  expect(after.weight).toBeGreaterThan(0.3);
  expect(after.boom).toBeLessThan(0);

  // Capsize: bear away slowly onto a reach, sheet hard in and sit to leeward (tips about 3 s later).
  await sailTo(
    page, "/?debugCam=quarter",
    [...hold("ArrowRight", T0, T0 + 14), ...hold("ArrowUp", T0, T0 + 900), ...hold("d", T0 + 30, T0 + 900)],
    T0,
  );
  await page.waitForFunction(() => {
    const { recover } = window.__tomtom.state().boat;
    return recover > 0 && recover < 1.25;
  }, undefined, { timeout: 30_000, polling: "raf" });
  await page.screenshot({ path: shots + "boat-capsize.png" });

  // Righting must be continuous: no one-frame jump when the sim resets heel at the end of recovery.
  const tilt = await page.evaluate(async () => {
    const samples: { tilt: number; recover: number }[] = [];
    let after = 0;
    while (after < 40 && samples.length < 600) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const recover = window.__tomtom.state().boat.recover;
      samples.push({ tilt: window.__tomtom.playerTiltDeg(), recover });
      if (recover <= 0) after++;
    }
    let maxStep = 0;
    for (let i = 1; i < samples.length; i++) maxStep = Math.max(maxStep, Math.abs(samples[i].tilt - samples[i - 1].tilt));
    return { maxStep, sawEnd: samples.some((sample) => sample.recover <= 0), final: samples[samples.length - 1].tilt };
  });
  console.log(`capsize righting: largest per-frame tilt change ${tilt.maxStep.toFixed(2)}°, final ${tilt.final.toFixed(1)}°`);
  expect(tilt.sawEnd).toBe(true);
  expect(tilt.maxStep).toBeLessThan(12);

  expect(errors).toEqual([]);
});

test("course marks", async ({ page }) => {
  const errors = watchErrors(page);
  await sailTo(page, "/?debugCam=mark", [], GO + 30);
  await page.screenshot({ path: shots + "mark-closeup.png" });
  expect(errors).toEqual([]);
});

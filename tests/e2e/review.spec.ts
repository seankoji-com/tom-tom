import { startRiver } from "./start";
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { InputEvent } from "../../src/sim/race";

const script = JSON.parse(readFileSync("tests/fixtures/learn-script.json", "utf8")) as InputEvent[];

test("spoken coach follows available English voices and remembers V", async ({ page }, info) => {
  // Headless Chrome may have no installed voices. Exercise the browser API contract with
  // delayed voice availability and capture the utterance without relying on system audio.
  await page.addInitScript(() => {
    const speech = new EventTarget();
    const voices = [{ lang: "fr-FR" }, { lang: "en-GB" }, { lang: "en-AU" }];
    Object.assign(speech, {
      getVoices: () => voices,
      cancel() {},
      speak(utterance: SpeechSynthesisUtterance) {
        document.documentElement.dataset.spoken = utterance.voice?.lang;
      },
    });
    Object.defineProperty(window, "speechSynthesis", { value: speech });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: class {} });
    window.addEventListener("remove-voice", () => {
      voices.pop();
      speech.dispatchEvent(new Event("voiceschanged"));
    });
  });
  await page.goto("/?quality=" + info.project.name);
  await page.locator("#settings").click();
  const voice = page.getByRole("button", { name: "Spoken coach" });
  await expect(voice).toHaveAttribute("aria-pressed", "false");
  await voice.click();
  await page.reload();
  await page.locator("#settings").click();
  await expect(voice).toHaveAttribute("aria-pressed", "true");
  const testTrim = () => page.evaluate(() =>
    window.__tomtom.replayRig([{ tick: 0, type: "down", key: "ArrowDown" }]));
  await testTrim();
  await expect(page.locator("html")).toHaveAttribute("data-spoken", "en-AU", { timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new Event("remove-voice")));
  await testTrim();
  await expect(page.locator("html")).toHaveAttribute("data-spoken", "en-GB", { timeout: 20_000 });
  await page.keyboard.press("v");
  await page.locator("#pause").click();
  await expect(voice).toHaveAttribute("aria-pressed", "false");
  await page.evaluate(() => window.dispatchEvent(new Event("remove-voice")));
  await expect(voice).toBeDisabled();
});

test("reviews the rounding and races the saved ghost", async ({ page }, info) => {
  // Two laps round the bend at four sim ticks per real tick, then the review and the ghost.
  test.setTimeout(360_000);
  const errors: string[] = [];
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  page.on("pageerror", err => errors.push(err.message));
  const quality = info.project.name;
  await page.goto("/?timeScale=4&quality=" + quality);
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 1);
  await page.evaluate(events => window.__tomtom.replay(events), script);
  await expect(page.locator("#result")).toBeVisible({ timeout: 200_000 });
  const finished = await page.evaluate(() => {
    const { log, tick, boat } = window.__tomtom.state();
    return { tick, time: boat.finishTime, rounded: log.find(e => e.text.startsWith("Mark rounded"))!.tick };
  });
  await page.getByRole("button", { name: "Watch replay" }).click();
  const pause = page.getByRole("button", { name: "Pause", exact: true });
  await pause.click();
  const scrub = page.getByRole("slider", { name: "Replay position" });
  const speed = page.getByRole("combobox", { name: "Speed", exact: true });
  for (const value of ["0.5", "2", "4"]) await speed.selectOption(value);
  // Each rounding is a moment of its own; the last top mark is the one before the run home.
  await expect(page.getByRole("button", { name: /Bottom mark/ })).toHaveCount(1);
  await page.getByRole("button", { name: /Top mark/ }).last().click();
  await expect(scrub).toHaveValue(String(finished.rounded));
  expect(await page.evaluate(() => window.__tomtom.state().boat.phase)).toBe(2);
  await expect(page.locator("#race-stage")).toHaveText("Finish line");
  await page.getByRole("combobox", { name: "Camera", exact: true }).selectOption("orbit");
  await page.mouse.move(400, 320);
  await page.mouse.down();
  await page.mouse.move(490, 400, { steps: 8 });
  await page.mouse.up();
  await page.mouse.wheel(0, 350);
  await page.screenshot({ path: ".artifacts/screens/" + quality + "-review.png" });
  await scrub.fill(String(finished.tick - 30));
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByRole("button", { name: "Play again" })).toBeVisible();
  expect(await page.evaluate(() => window.__tomtom.state().boat.finishTime)).toBe(finished.time);
  await page.getByRole("button", { name: /Bottom mark/ }).click();
  const moment = Number(await scrub.inputValue());
  await page.locator("#practise").click();
  await expect(page.locator("#stage-label")).toHaveText("Practice");
  const takeover = await page.evaluate(() => window.__tomtom.state().tick);
  expect(takeover).toBeGreaterThanOrEqual(moment - 300);
  expect(takeover).toBeLessThan(moment);
  await page.keyboard.press("r");
  await expect(page.locator("#race-stage")).toHaveText("Pre-start");
  // Back to real time: the ghost's cost is measured per frame at one sim tick per real tick.
  await page.goto("/?quality=" + quality);
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.ghost().tick > 230);
  await page.keyboard.down("ArrowRight");
  await page.waitForFunction(() => window.__tomtom.ghost().tick > 480);
  await page.keyboard.up("ArrowRight");
  const ghost = await page.evaluate(() => window.__tomtom.ghost());
  expect(ghost.visible).toBe(true);
  console.log(quality + " ghost simulation " + ghost.ms.toFixed(4) + " ms/frame");
  expect(ghost.ms).toBeLessThanOrEqual(0.2);
  await page.screenshot({ path: ".artifacts/screens/" + quality + "-ghost.png" });
  await page.keyboard.press("g");
  await page.waitForFunction(() => !window.__tomtom.ghost().visible);
  await page.keyboard.press("g");
  await page.waitForFunction(() => window.__tomtom.ghost().visible);
  expect(errors).toEqual([]);
});

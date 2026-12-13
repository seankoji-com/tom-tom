import { startRiver } from "./start";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { InputEvent } from "../../src/sim/race";

const script = JSON.parse(readFileSync("tests/fixtures/learn-script.json", "utf8")) as InputEvent[];

test("a learn race's sounds follow the boat and the race clock", async ({ page }, info) => {
  // Two laps round the bend, about 330 s of race at four sim ticks per real tick.
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", e => errors.push(e.message));
  const quality = info.project.name;
  await page.goto("/?timeScale=4&quality=" + quality);
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 2);
  await page.keyboard.press("Shift");
  await page.waitForFunction(() => window.__tomtom.audio().state === "running");

  const result = await page.evaluate(async ({ events, record }) => {
    const game = window.__tomtom;
    game.replay(events);
    // A tap on the actual master output, including its gain and every spatial voice.
    async function recordClip() {
      if (!record) return null;
      const { stream, release } = game.captureAudio();
      try {
        const recorder = new MediaRecorder(stream, { mimeType: "audio/webm;codecs=opus" });
        const chunks: Blob[] = [];
        const done = new Promise<Blob>((resolve, reject) => {
          recorder.ondataavailable = e => chunks.push(e.data);
          recorder.onerror = reject;
          recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }));
        });
        recorder.start();
        setTimeout(() => recorder.stop(), 25_000);
        const reader = new FileReader();
        const data = new Promise<string>((resolve, reject) => {
          reader.onload = () => resolve(String(reader.result).split(",")[1]);
          reader.onerror = reject;
        });
        reader.readAsDataURL(await done);
        return await data;
      } finally { release(); }
    }
    const recording = recordClip();
    const upwind: number[] = [], downwind: number[] = [], luff: number[] = [], draw: number[] = [];
    // The engine's level while a powerboat is passing, and while none is.
    const motor: number[] = [], quiet: number[] = [];
    await new Promise<void>(resolve => {
      function sample() {
        const { boat, countdown, pass } = game.state();
        if (boat.finished) { resolve(); return; }
        if (countdown === 0) {
          const { levels } = game.audio();
          // These are the mixer's levels for the frame just drawn; they are absent until the first frame is mixed.
          if (levels.motor !== undefined) (pass ? motor : quiet).push(levels.motor);
          const heading = Math.cos((boat.heading - boat.from) * Math.PI / 180);
          if (boat.phase === 1 && heading > 0.35) upwind.push(levels.wind);
          if (boat.phase === 2 && heading < -0.35) downwind.push(levels.wind);
          if (boat.trimState === "flapping" || boat.trimState === "into wind") luff.push(levels.luff);
          if (boat.trimState === "drawing") draw.push(levels.luff);
        }
        requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    });
    return { log: game.state().log, ...game.audio(), cpuMs: game.audioMs(), upwind, downwind, luff, draw, motor, quiet,
      recording: await recording };
  }, { events: script, record: quality === "high" && process.env.AUDIO_CAPTURE === "1" });

  if (result.recording) {
    mkdirSync(".artifacts/audio", { recursive: true });
    writeFileSync(".artifacts/audio/race.webm", Buffer.from(result.recording, "base64"));
  }
  const mean = (xs: number[]) => xs.reduce((sum, n) => sum + n, 0) / xs.length;
  expect(result.state).toBe("running");
  for (const [message, name] of [["Go!", "start-horn"], ["Finished!", "finish-horn"]]) {
    const tick = result.log.find(entry => entry.text.startsWith(message))?.tick;
    expect(tick).toBeDefined();
    expect(result.cues.filter(c => c.name === name)).toEqual([{ tick, name }]);
  }
  // The start counts down, each of the five roundings chimes, and the winner's fanfare follows the finish horn.
  const heard = (name: string) => result.cues.filter(c => c.name === name).length;
  expect(heard("countdown-pip")).toBe(6);
  expect(heard("mark-chime")).toBe(5);
  expect(heard("fanfare-win")).toBe(1);
  expect(heard("fanfare")).toBe(0);
  expect(heard("gull")).toBeGreaterThan(2);
  // Passing powerboats are heard: silent with none about, and never louder than the wind in the sailor's ears.
  expect(result.motor.length).toBeGreaterThan(0);
  expect(Math.max(...result.motor)).toBeGreaterThan(0.02);
  expect(Math.max(...result.motor)).toBeLessThan(0.3);
  expect(Math.max(...result.quiet)).toBe(0);
  expect(mean(result.upwind)).toBeGreaterThan(mean(result.downwind) + 0.01);
  expect(result.draw.length).toBeGreaterThan(0);
  expect(Math.max(...result.draw)).toBeCloseTo(0);
  // The reference sailor trims well. Force a loose sheet if the replay never luffed.
  if (!result.luff.length) {
    await page.evaluate(() => window.__tomtom.replayRig([{ tick: 163, type: "down", key: "ArrowDown" }]));
    await page.waitForFunction(() => window.__tomtom.state().boat.trimState === "flapping");
    result.luff.push(await page.evaluate(() => window.__tomtom.audio().levels.luff));
  }
  expect(Math.min(...result.luff)).toBeGreaterThan(0);
  console.log(quality + " audio CPU " + result.cpuMs.toFixed(4) + " ms/frame; wind up/down " +
    mean(result.upwind).toFixed(3) + "/" + mean(result.downwind).toFixed(3));
  expect(result.cpuMs).toBeLessThanOrEqual(0.3);
  expect(errors).toEqual([]);
});

test("mute, volume and tab visibility control the running mix", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => window.__tomtom?.frames() > 0);
  const slider = page.getByRole("slider", { name: "Master volume" });
  await page.locator("#settings").click();
  await slider.fill("0.4");
  await page.locator("#resume").click();
  await page.keyboard.press("m");
  const mute = page.getByRole("button", { name: "Mute sound" });
  await expect(mute).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await page.waitForFunction(() => window.__tomtom?.frames() > 0);
  await expect(mute).toHaveAttribute("aria-pressed", "true");
  await page.locator("#settings").click();
  await expect(slider).toHaveValue("0.4");
  await page.locator("#resume").click();
  await mute.click();
  await expect(mute).toHaveAttribute("aria-pressed", "false");
  await page.locator("#settings").click();
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveValue("0.45");
  expect(await page.evaluate(() => window.__tomtom.recorded())).toEqual([]);
  // Headless tabs all remain visible. Drive the browser's visibility event and
  // check the real AudioContext transition, including resumption.
  for (const hidden of [true, false]) {
    await page.evaluate(value => {
      Object.defineProperty(document, "hidden", { configurable: true, value });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
    await page.waitForFunction(expected => window.__tomtom.audio().state === expected, hidden ? "suspended" : "running");
  }
});

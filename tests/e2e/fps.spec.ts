import { startRiver } from "./start";
// Frame-rate sample for M1 acceptance (docs/PLAN.md criterion 5).
// Opt-in: FPS=1 npx playwright test tests/e2e/fps.spec.ts
// Method: start the reference replay, warm up 5 s, count rendered frames for 30 s.
// Acceptance is judged on the owner's laptop in GPU-accelerated Chrome.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const referenceScript = JSON.parse(readFileSync("tests/fixtures/learn-script.json", "utf8"));

test.skip(!process.env.FPS, "set FPS=1 to sample the frame rate");
// DPR=2 approximates a Retina laptop display (four times the pixels at high quality).
test.use({ deviceScaleFactor: Number(process.env.DPR ?? 1) });

test("frame rate during a learn race", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const quality = testInfo.project.name.includes("low") ? "low" : "high";
  await page.goto("/?quality=" + quality);
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 10);
  await page.evaluate((script) => window.__tomtom.replay(script as never), referenceScript);
  await page.waitForTimeout(5_000);
  const sample = await page.evaluate(async () => {
    const startFrames = window.__tomtom.frames();
    const start = performance.now();
    await new Promise((resolve) => setTimeout(resolve, 30_000));
    const frames = window.__tomtom.frames() - startFrames;
    const seconds = (performance.now() - start) / 1000;
    const gl = document.createElement("canvas").getContext("webgl2");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    return {
      fps: frames / seconds,
      dpr: devicePixelRatio,
      viewport: innerWidth + "x" + innerHeight,
      gpu: info && gl ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "unknown",
      browser: navigator.userAgent,
      boatMs: (window.__tomtom as unknown as { boatMs?: () => number }).boatMs?.() ?? null,
    };
  });
  console.log(JSON.stringify({ quality, ...sample }));
  expect(sample.fps).toBeGreaterThanOrEqual(quality === "high" ? 55 : 30);
});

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
  await page.keyboard.down("ArrowDown");
  await expect(page.locator("#trim-action")).toBeVisible({ timeout: 15000 });
  await page.keyboard.up("ArrowDown");
  await expect(page.locator("#trim-action")).toHaveText("Pull in ↑");
  await page.keyboard.press("h");
  await expect(page.locator("#sail-guide")).toBeHidden();
  await page.keyboard.press("h");
  await expect(page.locator("#sail-guide")).toBeVisible();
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

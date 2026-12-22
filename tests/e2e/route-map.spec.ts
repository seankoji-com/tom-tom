// The finish card's route map: it sails the race again in thirty seconds, can be skipped, and sits under tabs.
// The replay's corner map follows the moment being watched. Run after `npm run build`.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { startRiver } from "./start";

const learnScript = JSON.parse(readFileSync("tests/fixtures/learn-script.json", "utf8"));
const shots = ".artifacts/screens/";

/** How much of the map canvas is painted in a colour near `rgb`, as a fraction of its pixels. */
const share = (page: import("@playwright/test").Page, id: string, rgb: [number, number, number]) => page.evaluate(([id, rgb]) => {
  const canvas = document.getElementById(id as string) as HTMLCanvasElement;
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  let near = 0;
  const [r, g, b] = rgb as number[];
  for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) < 40) near++;
  return near / (data.length / 4);
}, [id, rgb] as const);
const GOLD: [number, number, number] = [0xff, 0xd2, 0x3f];
type Box = { x: number; y: number; width: number; height: number } | null;
const overlap = (a: Box, b: Box) => !!a && !!b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test("the finish card's map sails the race again, then the replay keeps a corner map", async ({ page }, info) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  page.on("pageerror", err => errors.push(err.message));
  const quality = info.project.name;
  await page.goto("/?timeScale=8&quality=" + quality);
  await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 10);
  await page.evaluate(script => window.__tomtom.replay(script as never), learnScript);
  await expect(page.locator("#result")).toBeVisible({ timeout: 180_000 });

  const map = page.locator("#route-map");
  await expect(map).toBeVisible();
  await expect(page.locator("#route-legend li").first()).toHaveText("You");
  expect(await page.locator("#route-legend li").count()).toBeGreaterThanOrEqual(2);
  // The map is drawing the race in: a little of the sailor's gold early on, then the whole track once skipped.
  const play = page.locator("#route-play");
  await expect(play).toContainText("Skip");
  await page.waitForTimeout(4000);
  await expect(play).toContainText(/Skip ⏭\s*\d:\d\d/);
  const early = await share(page, "route-map", GOLD);
  await page.screenshot({ path: shots + quality + "-route-early.png" });
  await play.click();
  await expect(play).toContainText("Replay");
  const whole = await share(page, "route-map", GOLD);
  expect(early).toBeGreaterThan(0);
  expect(whole).toBeGreaterThan(early * 1.5);
  await page.screenshot({ path: shots + quality + "-route-whole.png" });
  // The whole card, buttons included, stays on a phone's screen either way up.
  const desktop = page.viewportSize()!;
  for (const [width, height, name] of [[390, 844, "portrait"], [844, 390, "landscape"]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    for (const id of ["#again", "#finish-home", "#route-play"]) {
      const box = (await page.locator(id).boundingBox())!;
      expect(box.y + box.height, id + " on a " + name + " phone").toBeLessThanOrEqual(height);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    expect(overlap(await page.locator("#route-ribbon").boundingBox(), await play.boundingBox()), "ribbon and Skip on a " + name + " phone").toBe(false);
    await page.screenshot({ path: shots + quality + "-route-" + name + ".png" });
  }
  await page.setViewportSize(desktop);

  // The stars stay on the map; the stats and tips tab opens them out over it.
  await expect(page.locator("#skill-stars")).toBeVisible();
  await expect(page.locator("#skill-stars li small").first()).toBeHidden();
  await page.getByRole("tab", { name: "Stats & tips" }).click();
  await expect(page.locator("#logbook")).toBeVisible();
  await expect(page.locator("#logbook")).toContainText("Coach’s tip: ");
  await expect(page.locator("#skill-stars li small").first()).toBeVisible();
  await expect(page.getByRole("tab", { name: "Series" })).toBeHidden();
  await page.screenshot({ path: shots + quality + "-route-notes.png" });
  await page.getByRole("tab", { name: "Route" }).click();
  await expect(page.locator("#logbook")).toBeHidden();

  // The replay's corner map draws the tracks up to the moment shown.
  await page.getByRole("button", { name: "Watch replay" }).click();
  const corner = page.locator("#review-map");
  await expect(corner).toBeVisible();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("slider", { name: "Replay position" }).fill("3000");
  await page.waitForTimeout(300);
  const partway = await share(page, "review-map-canvas", GOLD);
  expect(partway).toBeGreaterThan(0);
  await corner.click();
  await expect(corner).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(300);
  await page.screenshot({ path: shots + quality + "-route-replay-big.png" });
  await corner.click();
  await expect(corner).toHaveAttribute("aria-pressed", "false");
  await page.screenshot({ path: shots + quality + "-route-replay.png" });
  // On a phone the corner map stays clear of the key moments.
  for (const [width, height, name] of [[390, 844, "portrait"], [844, 390, "landscape"]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    await page.screenshot({ path: shots + quality + "-route-replay-" + name + ".png" });
    const notes = page.locator("#review-notes");
    if (await notes.isVisible()) expect(overlap(await corner.boundingBox(), await notes.boundingBox()), "corner map and key moments on a " + name + " phone").toBe(false);
  }
  await page.setViewportSize(desktop);
  expect(errors).toEqual([]);
});

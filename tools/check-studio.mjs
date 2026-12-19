import { chromium, expect } from "@playwright/test";
import { preview } from "vite";

const server = await preview({ preview: { host: "127.0.0.1", port: 5327 } });
let browser;
try {
  browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader"] });
  const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
  const errors = [];
  page.on("pageerror", e => { errors.push(e.message); console.error(e); });
  page.on("console", m => {
    if (m.type() === "error") { errors.push(m.text()); console.error(m.text()); }
  });
  const base = server.resolvedUrls.local[0];
  await page.goto(base);
  await page.keyboard.press("Backquote");
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Tom Tom Studio", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => performance.getEntriesByType("resource").some(r => r.name.includes("/studio-")))).toBe(false);
  await page.goto(base + "?studio&quality=" + (process.argv[2] ?? "low"));
  const river = page.getByLabel("Ripples", { exact: true });
  await expect(river).toBeVisible({ timeout: 20000 });
  const click = name => page.getByRole("button", { name, exact: true }).click();
  await click("Freeze");
  await expect(page.getByRole("button", { name: "Resume", exact: true }).first()).toBeVisible();
  await river.fill("1.6");
  await click("Show original");
  await expect(page.getByRole("button", { name: "Save preset" })).toBeDisabled();
  await expect(river).toHaveValue("1");
  await click("Show edits");
  await expect(river).toHaveValue("1.6");
  await page.locator("details[open] summary button").click();
  await expect(river).toHaveValue("1");
  await river.fill("1.6");
  await page.getByLabel("Preset name").fill("River test");
  await page.keyboard.press("Backquote");
  await click("Open Studio");
  await expect(page.getByLabel("Preset name")).toHaveValue("River test");
  await click("Save preset");
  await click("Reset all");
  await expect(river).toHaveValue("1");
  await page.reload();
  await page.getByLabel("Load preset").selectOption("River test", { timeout: 15000 });
  await expect(river).toHaveValue("1.6");
  const download = page.waitForEvent("download");
  await click("Export JSON");
  await expect((await download).suggestedFilename()).toBe("River test.json");
  await click("Hide studio");
  await expect(river).toBeHidden();
  await click("Open Studio");
  await expect(river).toBeVisible();
  await click("Hide studio");
  await page.keyboard.press("Backquote");
  await expect(river).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + "?studio&touch=1&quality=low&debugCam=abeam");
  await click("Hide studio");
  const reopen = await page.getByRole("button", { name: "Open Studio" }).boundingBox();
  const helm = await page.locator("#pads-helm").boundingBox();
  expect(reopen.y + reopen.height).toBeLessThan(helm.y);
  expect(errors).toEqual([]);
} finally {
  await browser?.close();
  await server.close();
}

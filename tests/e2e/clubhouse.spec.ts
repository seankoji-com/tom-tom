import { expect, test } from "@playwright/test";

test("flies a pennant on the dock and keeps the original sailor’s results on switch", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addInitScript(() => {
    if (localStorage.getItem("tom-tom-clubhouse-v1")) return;
    localStorage.setItem("tom-tom-clubhouse-v1", JSON.stringify({ badges: ["wash"] }));
    localStorage.setItem("tom-tom-club-series-river", JSON.stringify({ seed: 2, results: [[380, 395, 410, 432, 464, null]] }));
  });
  await page.goto("/");
  const open = page.locator("#clubhouse-open");
  const panel = page.locator("#clubhouse");
  await open.click();
  await expect(panel.locator(".mine")).toContainText("Tom Tom");
  await expect(panel.locator(".mine")).toContainText("6:20");
  await expect(panel).toContainText("Rivalries");
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await panel.getByText("Awards", { exact: true }).click();
  await expect(panel.locator('[data-flag="2"]')).toBeDisabled();
  await panel.locator('[data-flag="1"]').click();
  await expect(page.locator("#club-pennant")).toHaveCount(1);
  await panel.getByText("Sailors", { exact: true }).click();
  await Promise.all([page.waitForEvent("load"), panel.locator('[data-slot="2"]').click()]);
  await open.click();
  await expect(panel).toContainText("Start a club series");
  await expect(page.locator("#club-pennant")).toHaveCount(0);
  await panel.getByText("Sailors", { exact: true }).click();
  await Promise.all([page.waitForEvent("load"), panel.locator('[data-slot="1"]').click()]);
  await open.click();
  await expect(panel.locator(".mine")).toContainText("Tom Tom");
  await expect(page.locator("#club-pennant")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
});

import { expect, test } from "@playwright/test";

test.use({ hasTouch: true });

for (const [width, height] of [[390, 844], [667, 375]]) {
  test(`two players opens at the top and lets touch users leave at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/?touch=1&quality=low");
    await page.locator("#couch-open").tap();
    await expect(page.locator("#couch-title")).toBeInViewport();
    await expect(page.getByText(/keyboard or gamepads to steer/)).toBeInViewport();
    await page.locator('.couch [data-act="start"]').tap();
    const pause = page.locator('.couch [data-act="pause"]');
    await expect(pause).toBeInViewport();
    await expect(pause).toHaveCSS("background-color", "rgb(4, 30, 64)");
    await expect(pause).toHaveCSS("color", "rgb(255, 255, 255)");
    const box = await pause.evaluate(b => b.getBoundingClientRect().toJSON());
    expect(box.height).toBeGreaterThanOrEqual(44);
    if (width > height) expect(box.y + box.height / 2).toBeCloseTo(height / 2, 0);
    await pause.tap();
    await page.getByRole("button", { name: "Leave two-player" }).tap();
    await expect(page.locator("#couch-open")).toBeFocused();
  });
}

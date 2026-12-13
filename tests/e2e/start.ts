import type { Page } from "@playwright/test";

/** Art checks and recorded races use the full river course. */
export async function startRiver(page: Page) {
  await page.locator("#sail").click();
  await page.locator("#river").click();
  await page.locator("#brief-start").click();
}

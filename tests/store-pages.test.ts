import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// App Store Connect links to these two pages by URL, so they must keep their paths.
describe("App Store pages", () => {
  it("ships a privacy policy that says what the app and website collect", () => {
    const page = readFileSync("public/privacy.html", "utf8");
    expect(page).toContain("<title>Tom Tom: privacy policy</title>");
    expect(page).toContain("The iPad app does not collect, sell or share any personal information");
    expect(page).toContain("uses Google Analytics to count page views");
    expect(page).toContain('href="support.html"');
  });

  it("ships a support page with a way to get help", () => {
    const page = readFileSync("public/support.html", "utf8");
    expect(page).toContain("<title>Tom Tom: support</title>");
    expect(page).toContain('href="https://github.com/seankoji-com/tom-tom/issues"');
    expect(page).toContain('href="privacy.html"');
  });
});

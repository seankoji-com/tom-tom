import { describe, expect, it } from "vitest";
import { creditHref, inNativeApp } from "../src/native-app";

const app = { protocol: "capacitor:" };
const web = { protocol: "https:" };

describe("iPad app adjustments", () => {
  it("recognises only the Capacitor page as the app", () => {
    expect(inNativeApp(app)).toBe(true);
    expect(inNativeApp(web)).toBe(false);
    expect(inNativeApp({ protocol: "http:" })).toBe(false);
  });

  it("sends bundled credit pages to the public site in the app", () => {
    expect(creditHref("credits.html", app)).toBe("https://tomtom.seankoji.com/credits.html");
    expect(creditHref("/credits.html", app)).toBe("https://tomtom.seankoji.com/credits.html");
  });

  it("leaves external and website links alone", () => {
    const osm = "https://www.openstreetmap.org/copyright";
    expect(creditHref(osm, app)).toBe(osm);
    expect(creditHref("credits.html", web)).toBe("credits.html");
  });
});

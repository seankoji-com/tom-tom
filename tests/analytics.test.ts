import { describe, expect, it } from "vitest";
import { startAnalytics } from "../src/analytics";

function page(hostname: string, readyState: DocumentReadyState = "complete") {
  const scripts: { src?: string; async?: boolean }[] = [];
  const listeners: { type: string; listener: () => void; once?: boolean }[] = [];
  const fire = (type: string) => {
    for (const entry of [...listeners]) {
      if (entry.type !== type) continue;
      if (entry.once) listeners.splice(listeners.indexOf(entry), 1);
      entry.listener();
    }
  };
  const host = {
    location: { hostname, origin: `https://${hostname}`, pathname: "/" },
    dataLayer: undefined as unknown[] | undefined,
    addEventListener: (type: string, listener: () => void, options?: { once?: boolean }) =>
      void listeners.push({ type, listener, once: options?.once }),
  };
  const doc = {
    readyState,
    referrer: `https://${hostname}/?time=evening#x`,
    createElement: () => ({}),
    head: { append: (node: { src?: string }) => void scripts.push(node) },
  };
  startAnalytics(host as never, doc as never);
  return { host, scripts, listeners, fire };
}

const entries = (layer: unknown[] | undefined) => (layer ?? []).map((entry) => Array.from(entry as ArrayLike<unknown>));

describe("analytics", () => {
  it("queues real arguments objects, which gtag.js reads and arrays are not", () => {
    const { host } = page("tomtom.seankoji.com");
    expect(host.dataLayer?.map((entry) => Object.prototype.toString.call(entry))).toEqual([
      "[object Arguments]",
      "[object Arguments]",
      "[object Arguments]",
    ]);
  });

  // The tag sends the page view when it reads `js`, so the settings only reach it if they are queued first.
  it("sets signals off and a bare address before js, then configures and loads the tag", () => {
    const { host, scripts } = page("tomtom.seankoji.com");
    const settings = {
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      page_location: "https://tomtom.seankoji.com/",
      page_referrer: "https://tomtom.seankoji.com/",
    };
    const [set, js, config] = entries(host.dataLayer);
    expect(set).toEqual(["set", settings]);
    expect(js[0]).toBe("js");
    expect(config).toEqual(["config", "G-MB898FFD6J", settings]);
    expect(scripts).toEqual([{ async: true, src: "https://www.googletagmanager.com/gtag/js?id=G-MB898FFD6J" }]);
  });

  it("waits for the page to load, and loads the tag only once", () => {
    const { host, scripts, fire } = page("tomtom.seankoji.com", "interactive");
    expect(scripts).toEqual([]);
    expect(host.dataLayer).toBeUndefined();
    fire("load");
    fire("load");
    expect(scripts).toHaveLength(1);
    expect(host.dataLayer).toHaveLength(3);
  });

  // "localhost" is also the iPad app, served from capacitor://localhost.
  it.each(["localhost", "127.0.0.1", "tom-tom-git-branch-seankoji.vercel.app", "tomtom.seankoji.com.example.org"])(
    "loads and queues nothing on %s",
    (hostname) => {
      const { host, scripts, listeners } = page(hostname, "loading");
      expect(listeners).toEqual([]);
      expect(scripts).toEqual([]);
      expect(host.dataLayer).toBeUndefined();
    },
  );
});

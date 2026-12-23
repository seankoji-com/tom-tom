// Google Analytics 4, page views only, on the production website only (see README, "Analytics").
// Never send events, race data, sailor names or anything else from the game.

const MEASUREMENT_ID = "G-MB898FFD6J";
const PRODUCTION_HOST = "tomtom.seankoji.com";

type AnalyticsWindow = Pick<Window, "addEventListener"> & {
  location: Pick<Location, "hostname" | "origin" | "pathname">;
  dataLayer?: unknown[];
};
type AnalyticsDocument = Pick<Document, "createElement" | "head" | "readyState" | "referrer">;

/** An address without its query or fragment, which hold the game's settings. */
function bare(address: string): string {
  return address.split(/[?#]/)[0];
}

/**
 * Loads the Google tag once the page has loaded. Other hosts (previews, local builds, tests and the iPad app) load and
 * queue nothing. If Google is blocked the queue is never read and the game carries on.
 */
export function startAnalytics(host: AnalyticsWindow = window, doc: AnalyticsDocument = document): void {
  if (host.location.hostname !== PRODUCTION_HOST) return;
  const load = () => {
    const layer = (host.dataLayer ??= []);
    // gtag.js only reads real `arguments` objects and silently ignores arrays, so this cannot use rest parameters.
    const gtag: (...args: unknown[]) => void = function () {
      layer.push(arguments);
    };
    const settings = {
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      page_location: host.location.origin + host.location.pathname,
      page_referrer: bare(doc.referrer),
    };
    // `set` must come before `js`. The tag's own configuration sends the page view as soon as it reads `js`, so a
    // setting queued after that, including one passed to `config`, misses the page view.
    gtag("set", settings);
    gtag("js", new Date());
    gtag("config", MEASUREMENT_ID, settings);
    const script = doc.createElement("script");
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`;
    doc.head.append(script);
  };
  if (doc.readyState === "complete") load();
  else host.addEventListener("load", load, { once: true });
}

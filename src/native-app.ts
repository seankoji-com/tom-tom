// Adjustments for the iPad app, which runs this same build in a WKWebView served from
// capacitor://localhost (see docs/ipad.md). The website is unaffected.

const SITE = "https://tomtom.seankoji.com/";

/** True inside the iPad app. */
export function inNativeApp(loc: Pick<Location, "protocol"> = location): boolean {
  return loc.protocol === "capacitor:";
}

/** The page a credit link should open: Safari cannot open capacitor:// pages from the app. */
export function creditHref(href: string, loc: Pick<Location, "protocol"> = location): string {
  if (!inNativeApp(loc)) return href;
  const url = new URL(href, "capacitor://localhost/");
  return url.protocol === "capacitor:" ? new URL(url.pathname.replace(/^\//, ""), SITE).href : href;
}

export function adaptForNativeApp(): void {
  if (!inNativeApp()) return;
  // A long press anywhere would otherwise select text or raise the iOS callout mid-race.
  document.documentElement.classList.add("native-app");
  for (const link of document.querySelectorAll<HTMLAnchorElement>("#credit a")) {
    link.href = creditHref(link.getAttribute("href") ?? link.href);
  }
}

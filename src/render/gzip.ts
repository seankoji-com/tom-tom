// Fetches binary game assets, preferring pre-compressed .gz siblings decoded natively via
// DecompressionStream when available, with automatic fallback to uncompressed files.

const canGunzip = () => typeof DecompressionStream === "function";

function isHtmlBytes(raw: ArrayBuffer): boolean {
  const bytes = new Uint8Array(raw, 0, Math.min(raw.byteLength, 32));
  let i = 0;
  // Skip optional UTF-8 BOM (EF BB BF).
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) i++;
  return i < bytes.length && bytes[i] === 0x3c; // '<' (e.g. <!doctype html> or <html>)
}

function isHtmlResponse(response: Response, raw: ArrayBuffer): boolean {
  const contentType = response.headers?.get?.("content-type")?.toLowerCase() ?? "";
  return contentType.includes("text/html") || isHtmlBytes(raw);
}

/** Decompresses a buffer if it starts with the gzip magic header (0x1f 0x8b); otherwise returns it as-is. */
export async function maybeGunzip(raw: ArrayBuffer): Promise<ArrayBuffer> {
  if (raw.byteLength < 2) return raw;
  const head = new Uint8Array(raw, 0, 2);
  if (head[0] !== 0x1f || head[1] !== 0x8b || !canGunzip()) return raw;
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

function withGzPath(url: string): string {
  const q = url.indexOf("?");
  return q === -1 ? url + ".gz" : url.slice(0, q) + ".gz" + url.slice(q);
}

/**
 * Fetches a binary asset, preferring a `.gz` sibling when `DecompressionStream` is supported
 * and falling back cleanly to `url` on 404, SPA HTML fallback (plain, BOM, or gzipped),
 * corrupt gzip, or caller validation failure.
 */
export async function fetchBinaryAsset(
  url: string,
  label: string,
  validate?: (buffer: ArrayBuffer) => boolean | Promise<boolean>,
  keepInvalidOnRawError = false,
): Promise<ArrayBuffer> {
  let fallbackCandidate: ArrayBuffer | null = null;
  if (canGunzip()) {
    try {
      const gzResponse = await fetch(withGzPath(url));
      if (gzResponse.ok) {
        const raw = await gzResponse.arrayBuffer();
        if (!isHtmlResponse(gzResponse, raw)) {
          const decoded = await maybeGunzip(raw);
          if (!isHtmlBytes(decoded)) {
            if (!validate || (await validate(decoded))) return decoded;
            if (keepInvalidOnRawError) fallbackCandidate = decoded;
          }
        }
      }
    } catch {
      /* Fall back to uncompressed asset below. */
    }
  }
  try {
    const response = await fetch(url);
    if (!response.ok) {
      if (fallbackCandidate) return fallbackCandidate;
      throw new Error(`${label}: ${response.status}`);
    }
    const raw = await response.arrayBuffer();
    if (isHtmlResponse(response, raw)) {
      if (fallbackCandidate) return fallbackCandidate;
      throw new Error(`${label}: received HTML instead of binary data`);
    }
    const decoded = await maybeGunzip(raw);
    if (isHtmlBytes(decoded)) {
      if (fallbackCandidate) return fallbackCandidate;
      throw new Error(`${label}: received HTML instead of binary data`);
    }
    return decoded;
  } catch (error) {
    if (fallbackCandidate) return fallbackCandidate;
    throw error;
  }
}

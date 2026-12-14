// Fetches binary game assets, preferring pre-compressed .gz siblings decoded natively via
// DecompressionStream when available, with automatic fallback to uncompressed files.

const canGunzip = () => typeof DecompressionStream === "function";

function isHtmlPayload(response: Response, raw: ArrayBuffer): boolean {
  const contentType = response.headers?.get?.("content-type")?.toLowerCase() ?? "";
  if (contentType.includes("text/html")) return true;
  // Detect SPA HTML fallback even if content-type header is omitted.
  const bytes = new Uint8Array(raw, 0, Math.min(raw.byteLength, 32));
  let i = 0;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) i++;
  if (i < bytes.length && bytes[i] === 0x3c) return true; // '<' (e.g. <!doctype html> or <html>)
  return false;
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
 * and falling back cleanly to `url` on 404, SPA HTML fallback, corrupt gzip, or validation failure.
 */
export async function fetchBinaryAsset(
  url: string,
  label: string,
  validate?: (buffer: ArrayBuffer) => boolean,
): Promise<ArrayBuffer> {
  if (canGunzip()) {
    try {
      const gzResponse = await fetch(withGzPath(url));
      if (gzResponse.ok) {
        const raw = await gzResponse.arrayBuffer();
        if (!isHtmlPayload(gzResponse, raw)) {
          const decoded = await maybeGunzip(raw);
          if (!validate || validate(decoded)) return decoded;
        }
      }
    } catch {
      /* Fall back to uncompressed asset below. */
    }
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${label}: ${response.status}`);
  const raw = await response.arrayBuffer();
  if (isHtmlPayload(response, raw)) throw new Error(`${label}: received HTML instead of binary data`);
  const decoded = await maybeGunzip(raw);
  if (validate && !validate(decoded)) throw new Error(`${label}: invalid binary payload`);
  return decoded;
}

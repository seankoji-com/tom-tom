// Fetches binary game assets, preferring pre-compressed .gz siblings decoded natively via
// DecompressionStream when available, with automatic fallback to uncompressed files.

const canGunzip = () => typeof DecompressionStream === "function";

/** Decompresses a buffer if it starts with the gzip magic header (0x1f 0x8b); otherwise returns it as-is. */
export async function maybeGunzip(raw: ArrayBuffer): Promise<ArrayBuffer> {
  if (raw.byteLength < 2) return raw;
  const head = new Uint8Array(raw, 0, 2);
  if (head[0] !== 0x1f || head[1] !== 0x8b || !canGunzip()) return raw;
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

/**
 * Fetches a binary asset, preferring `url + ".gz"` when `DecompressionStream` is supported
 * and falling back cleanly to `url` on 404 or unsupported environments.
 */
export async function fetchBinaryAsset(url: string, label: string): Promise<ArrayBuffer> {
  if (canGunzip()) {
    try {
      const gzResponse = await fetch(url + ".gz");
      if (gzResponse.ok) return maybeGunzip(await gzResponse.arrayBuffer());
    } catch {
      /* Fall back to uncompressed asset below. */
    }
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${label}: ${response.status}`);
  return maybeGunzip(await response.arrayBuffer());
}

import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { fetchBinaryAsset, maybeGunzip } from "../src/render/gzip";
import { ResolutionScaler, resolveQuality } from "../src/render/scaler";

function feed(scaler: ResolutionScaler, frames: number, dtMs: number) {
  const steps: number[] = [];
  for (let i = 0; i < frames; i++) {
    const next = scaler.sample(dtMs);
    if (next !== null) steps.push(next);
  }
  return steps;
}

describe("ResolutionScaler", () => {
  it("caps initial pixel ratio to 1.5 on High and 1.0 on Low", () => {
    expect(new ResolutionScaler({ quality: "high", devicePixelRatio: 2 }).pixelRatio).toBe(1.5);
    expect(new ResolutionScaler({ quality: "high", devicePixelRatio: 1 }).pixelRatio).toBe(1);
    expect(new ResolutionScaler({ quality: "low", devicePixelRatio: 2 }).pixelRatio).toBe(1);
    expect(new ResolutionScaler({ quality: "low", devicePixelRatio: 3 }).pixelRatio).toBe(1);
  });

  it("steps down quickly when GPU-bound and never drops below its floor", () => {
    const scaler = new ResolutionScaler({ quality: "high", devicePixelRatio: 2 });
    // Skip 12 warmup frames, then feed ~30 ms frames (~33 FPS).
    const steps = feed(scaler, 160, 30);
    expect(steps.length).toBeGreaterThanOrEqual(2);
    expect(steps[0]).toBeLessThan(1.5);
    expect(scaler.pixelRatio).toBe(0.75);
    // Once at floor and still >33.5 ms, struggling triggers after two slow windows.
    feed(scaler, 120, 40);
    expect(scaler.struggling).toBe(true);
  });

  it("respects hysteresis and cooldown before scaling back up", () => {
    const scaler = new ResolutionScaler({ quality: "high", devicePixelRatio: 2 });
    const down = feed(scaler, 60, 22);
    expect(down.length).toBeGreaterThanOrEqual(1);
    const lowered = scaler.pixelRatio;
    // Short burst of fast frames (< 6 s cooldown) must not upscale yet.
    expect(feed(scaler, 120, 10)).toEqual([]);
    expect(scaler.pixelRatio).toBe(lowered);
    // Sustained fast frames past 6 s cooldown + 3 clean windows step back up smoothly.
    const up = feed(scaler, 900, 10);
    expect(up.length).toBeGreaterThanOrEqual(1);
    expect(scaler.pixelRatio).toBeGreaterThan(lowered);
    expect(scaler.pixelRatio).toBeLessThanOrEqual(1.5);
  });

  it("ignores pause outliers and stays fixed when disabled", () => {
    const scaler = new ResolutionScaler({ quality: "high", devicePixelRatio: 2 });
    expect(feed(scaler, 50, 500)).toEqual([]);
    expect(scaler.pixelRatio).toBe(1.5);

    const fixed = new ResolutionScaler({ quality: "high", devicePixelRatio: 2, enabled: false });
    expect(feed(fixed, 200, 40)).toEqual([]);
    expect(fixed.pixelRatio).toBe(1.5);
  });
});

describe("resolveQuality", () => {
  it("honours URL overrides, then saved preference, then low-power device heuristics", () => {
    expect(resolveQuality("?quality=low", "high", false, 16)).toBe("low");
    expect(resolveQuality("?quality=high", "low", true, 2)).toBe("high");
    expect(resolveQuality("", "low", false, 16)).toBe("low");
    expect(resolveQuality("", "high", true, 2)).toBe("high");
    expect(resolveQuality("", null, true, 16)).toBe("low");
    expect(resolveQuality("", null, false, 4)).toBe("low");
    expect(resolveQuality("", null, false, 8)).toBe("high");
  });
});

describe("gzip binary asset loader", () => {
  it("decompresses gzipped buffers and passes uncompressed buffers through unchanged", async () => {
    const plain = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const untouched = await maybeGunzip(plain.buffer);
    expect(new Uint8Array(untouched)).toEqual(plain);

    const compressed = gzipSync(plain);
    const ab = compressed.buffer.slice(compressed.byteOffset, compressed.byteOffset + compressed.byteLength);
    const inflated = await maybeGunzip(ab);
    expect(new Uint8Array(inflated)).toEqual(plain);
  });

  it("prefers .gz sibling and falls back cleanly when .gz returns 404", async () => {
    const payload = new Uint8Array([42, 43, 44, 45]);
    const gz = gzipSync(payload);
    const seen: string[] = [];

    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(url);
      if (url.endsWith(".gz")) {
        return { ok: true, status: 200, arrayBuffer: async () => gz.buffer.slice(gz.byteOffset, gz.byteOffset + gz.byteLength) };
      }
      return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
    });
    expect(new Uint8Array(await fetchBinaryAsset("sailor.glb", "sailor"))).toEqual(payload);
    expect(seen).toEqual(["sailor.glb.gz"]);

    seen.length = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(url);
      if (url.endsWith(".gz")) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
      return { ok: true, status: 200, arrayBuffer: async () => payload.buffer };
    });
    expect(new Uint8Array(await fetchBinaryAsset("sailor.glb", "sailor"))).toEqual(payload);
    expect(seen).toEqual(["sailor.glb.gz", "sailor.glb"]);
    vi.unstubAllGlobals();
  });
});

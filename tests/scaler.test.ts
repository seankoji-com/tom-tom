import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { loadEnvironment, type Manifest } from "../src/render/environment/data";
import { fetchBinaryAsset, maybeGunzip } from "../src/render/gzip";
import { glbDeclaredLength, loadSailorAsset } from "../src/render/sabot/sailor-asset";
import { ResolutionScaler, resolveQuality, resolveSharp } from "../src/render/scaler";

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
    // Simulate genuine GPU speedup as pixel ratio falls, then persistent load at floor.
    const steps: number[] = [];
    for (let i = 0; i < 240; i++) {
      // Frame time scales with pixel count so each step shows real GPU improvement until floor.
      const dt = Math.max(24, 28 * (scaler.pixelRatio / 1.5) ** 1.4);
      const next = scaler.sample(dt);
      if (next !== null) steps.push(next);
    }
    expect(steps.length).toBeGreaterThanOrEqual(2);
    expect(steps[0]).toBeLessThan(1.5);
    expect(scaler.pixelRatio).toBe(0.75);
    // Once at floor and still >33.5 ms, struggling triggers after two slow windows.
    feed(scaler, 120, 40);
    expect(scaler.struggling).toBe(true);
  });

  it("detects a steady 50 Hz refresh-limited display even across a pause, while still scaling real 4% GPU gains", () => {
    const scaler = new ResolutionScaler({ quality: "high", devicePixelRatio: 2 });
    // Trigger the first 50 Hz step (1.5 -> 1.27), then immediately pause/resetWindow().
    let stepped = false;
    for (let i = 0; i < 80; i++) {
      const next = scaler.sample(20.0);
      if (next !== null) { stepped = true; break; }
    }
    expect(stepped).toBe(true);
    expect(scaler.pixelRatio).toBeLessThan(1.5);
    scaler.resetWindow();
    // Resuming at steady 50 Hz (20.0 ms) must still roll back to 1.5x instead of stranding at 0.75x.
    feed(scaler, 240, 20.0);
    expect(scaler.pixelRatio).toBe(1.5);
    expect(scaler.struggling).toBe(false);

    // A single 40 ms or 21.3 ms spike in the first post-downscale window on a 50 Hz display
    // must NOT defeat refresh-rate detection or strand High at 0.75x.
    for (const spikeMs of [40.0, 21.3]) {
      const spiky = new ResolutionScaler({ quality: "high", devicePixelRatio: 2 });
      for (let i = 0; i < 80; i++) {
        if (spiky.sample(20.0) !== null) break;
      }
      expect(spiky.pixelRatio).toBeLessThan(1.5);
      // Warmup (6 frames), then one spike inside the evaluation window, followed by 50 Hz frames.
      feed(spiky, 8, 20.0);
      spiky.sample(spikeMs);
      feed(spiky, 300, 20.0);
      expect(spiky.pixelRatio).toBe(1.5);
    }

    // A genuine 4% GPU speedup (20.0 -> 19.2 ms) must NOT be misclassified as refresh-limited,
    // and if frame time plateaus at 19.2 ms on lower ratios, the scaler keeps 1.27x across 1,200 frames
    // rather than discarding the gain back to 1.50x.
    const plateau = new ResolutionScaler({ quality: "high", devicePixelRatio: 2 });
    for (let i = 0; i < 1200; i++) {
      const dt = plateau.pixelRatio > 1.3 ? 20.0 : 19.2;
      plateau.sample(dt);
    }
    expect(plateau.pixelRatio).toBe(1.27);
  });

  it("recovers at vsynced 60 Hz (16.67 ms) after a temporary slowdown", () => {
    const scaler = new ResolutionScaler({ quality: "high", devicePixelRatio: 2 });
    // Temporary GPU overload triggers one downscale step from 1.5x.
    let lowered = scaler.pixelRatio;
    for (let i = 0; i < 80; i++) {
      const next = scaler.sample(26);
      if (next !== null) { lowered = next; break; }
    }
    expect(lowered).toBeLessThan(1.5);
    // Short 60 Hz burst (< 6 s cooldown) must not upscale yet.
    expect(feed(scaler, 180, 16.67)).toEqual([]);
    expect(scaler.pixelRatio).toBe(lowered);
    // Sustained 60 Hz (16.67 ms) past cooldown + clean windows probes upward and keeps the gain.
    const up = feed(scaler, 700, 16.67);
    expect(up.length).toBeGreaterThanOrEqual(1);
    expect(scaler.pixelRatio).toBeGreaterThan(lowered);
    expect(scaler.pixelRatio).toBeLessThanOrEqual(1.5);
  });

  it("rolls back a failed recovery probe and backs off cooldown", () => {
    const scaler = new ResolutionScaler({ quality: "high", devicePixelRatio: 2 });
    // Drop one step, then run clean 60 Hz until the first recovery probe fires.
    feed(scaler, 55, 24);
    const lowered = scaler.pixelRatio;
    let probed = false;
    for (let i = 0; i < 650; i++) {
      const next = scaler.sample(16.67);
      if (next !== null && next > lowered) {
        probed = true;
        break;
      }
    }
    expect(probed).toBe(true);
    expect(scaler.pixelRatio).toBeGreaterThan(lowered);
    // Feed slow frames at the probed ratio: scaler must immediately roll back.
    const back = feed(scaler, 60, 23);
    expect(back).toContain(lowered);
    expect(scaler.pixelRatio).toBe(lowered);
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

describe("resolveSharp", () => {
  it("is left to the game until chosen, and the address wins over what was saved", () => {
    expect(resolveSharp("", null, true)).toBeNull();
    expect(resolveSharp("", "1", true)).toBe(true);
    expect(resolveSharp("", "0", true)).toBe(false);
    expect(resolveSharp("?sharp=0", "1", true)).toBe(false);
    expect(resolveSharp("?sharp=1", "0", true)).toBe(true);
  });

  it("is never on where the scene goes straight to the screen, or Low graphics could not draw less when it struggles", () => {
    expect(resolveSharp("", null, false)).toBe(false);
    expect(resolveSharp("", "1", false)).toBe(false);
    expect(resolveSharp("?quality=low&sharp=1", "1", false)).toBe(false);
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

  it("prefers .gz sibling (preserving query string) and falls back on 404, HTML SPA 200, or corrupt gzip", async () => {
    const payload = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]);
    const gz = gzipSync(payload);
    const html = new TextEncoder().encode("<!doctype html><html></html>");
    const corruptGz = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xff, 0xff]);
    const seen: string[] = [];

    // 1. Happy path with query string
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(url);
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/gzip" }),
        arrayBuffer: async () => gz.buffer.slice(gz.byteOffset, gz.byteOffset + gz.byteLength),
      };
    });
    expect(new Uint8Array(await fetchBinaryAsset("sailor.glb?v=abc123", "sailor"))).toEqual(payload);
    expect(seen).toEqual(["sailor.glb.gz?v=abc123"]);

    // 2. HTTP 200 HTML SPA fallback on .gz must fall back to raw URL
    seen.length = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(url);
      if (url.includes(".gz")) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "text/html; charset=utf-8" }),
          arrayBuffer: async () => html.buffer.slice(html.byteOffset, html.byteOffset + html.byteLength),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "model/gltf-binary" }),
        arrayBuffer: async () => payload.buffer,
      };
    });
    expect(new Uint8Array(await fetchBinaryAsset("sailor.glb", "sailor"))).toEqual(payload);
    expect(seen).toEqual(["sailor.glb.gz", "sailor.glb"]);

    // 3. Truncated/corrupt .gz must catch async decompression error and fall back to raw URL
    seen.length = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(url);
      if (url.includes(".gz")) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/gzip" }),
          arrayBuffer: async () => corruptGz.buffer,
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "model/gltf-binary" }),
        arrayBuffer: async () => payload.buffer,
      };
    });
    expect(new Uint8Array(await fetchBinaryAsset("sailor.glb", "sailor"))).toEqual(payload);
    expect(seen).toEqual(["sailor.glb.gz", "sailor.glb"]);

    // 4. Gzipped HTML, BOM-prefixed HTML, and validator-rejected bytes on .gz all fall back to raw URL
    const gzHtml = gzipSync(html);
    const bomHtml = new Uint8Array([0xef, 0xbb, 0xbf, ...html]);
    const shortGarbage = new Uint8Array([1, 2, 3, 4]);
    for (const bad of [gzHtml, bomHtml, shortGarbage]) {
      seen.length = 0;
      vi.stubGlobal("fetch", async (url: string) => {
        seen.push(url);
        if (url.includes(".gz")) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ "content-type": "application/octet-stream" }),
            arrayBuffer: async () => bad.buffer.slice(bad.byteOffset, bad.byteOffset + bad.byteLength),
          };
        }
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "model/gltf-binary" }),
          arrayBuffer: async () => payload.buffer,
        };
      });
      const result = await fetchBinaryAsset("sailor.glb", "sailor", (buf) => buf.byteLength === payload.byteLength);
      expect(new Uint8Array(result)).toEqual(payload);
      expect(seen).toEqual(["sailor.glb.gz", "sailor.glb"]);
    }

    // 5. 404 on .gz falls back to raw URL
    seen.length = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(url);
      if (url.includes(".gz")) return { ok: false, status: 404, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) };
      return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => payload.buffer };
    });
    expect(new Uint8Array(await fetchBinaryAsset("sailor.glb", "sailor"))).toEqual(payload);
    expect(seen).toEqual(["sailor.glb.gz", "sailor.glb"]);

    // 6. Truncated 12-byte GLB header (declared length 542452 != actual 12) rejected by GLB validator
    const truncatedGlb = new Uint8Array(12);
    const dv = new DataView(truncatedGlb.buffer);
    dv.setUint32(0, 0x46546c67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, 542452, true);
    const gzTrunc = gzipSync(truncatedGlb);
    seen.length = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(url);
      if (url.includes(".gz")) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/gzip" }),
          arrayBuffer: async () => gzTrunc.buffer.slice(gzTrunc.byteOffset, gzTrunc.byteOffset + gzTrunc.byteLength),
        };
      }
      return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => payload.buffer };
    });
    const isGlb = (buf: ArrayBuffer) => glbDeclaredLength(buf) !== null;
    expect(new Uint8Array(await fetchBinaryAsset("sailor.glb", "sailor", isGlb))).toEqual(payload);
    expect(seen).toEqual(["sailor.glb.gz", "sailor.glb"]);

    // 6b. GLB header validator allows trailing padding (returning declared length) and rejects truncated/invalid payloads
    const validGlb = new Uint8Array(20);
    const validDv = new DataView(validGlb.buffer);
    validDv.setUint32(0, 0x46546c67, true);
    validDv.setUint32(4, 2, true);
    validDv.setUint32(8, 20, true);
    expect(glbDeclaredLength(validGlb.buffer)).toBe(20);
    const paddedGlb = new Uint8Array(24);
    paddedGlb.set(validGlb);
    expect(glbDeclaredLength(paddedGlb.buffer)).toBe(20);
    expect(glbDeclaredLength(truncatedGlb.buffer)).toBeNull();
    validDv.setUint32(4, 1, true);
    expect(glbDeclaredLength(validGlb.buffer)).toBeNull();

    // 6c. Validation-rejected sailor .glb.gz with raw 404 rejects instead of passing invalid GLB bytes,
    // and loadSailorAsset keys cache by URL and evicts failed loads so retries work.
    seen.length = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(url);
      if (url.endsWith(".gz")) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/gzip" }),
          arrayBuffer: async () => gzTrunc.buffer.slice(gzTrunc.byteOffset, gzTrunc.byteOffset + gzTrunc.byteLength),
        };
      }
      return { ok: false, status: 404, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) };
    });
    await expect(loadSailorAsset("sailor-a.glb")).rejects.toThrow("sailor model: 404");
    await expect(loadSailorAsset("sailor-b.glb")).rejects.toThrow("sailor model: 404");
    await expect(loadSailorAsset("sailor-a.glb")).rejects.toThrow("sailor model: 404");
    expect(seen).toEqual([
      "sailor-a.glb.gz", "sailor-a.glb",
      "sailor-b.glb.gz", "sailor-b.glb",
      "sailor-a.glb.gz", "sailor-a.glb",
    ]);

    // 7. Malformed manifests (missing section, bad count, or oversized shoreline.bytes) preserve their
    // exact diagnostic error even when raw .bin returns 404.
    const manifest = JSON.parse(readFileSync("public/environment/lane-cove.json", "utf8")) as Manifest;
    const bin = readFileSync("public/environment/lane-cove.bin");
    const binGz = gzipSync(bin);
    const brokenCases: [string, (m: Manifest) => void, RegExp][] = [
      ["missing trees", (m) => { delete (m.sections as Partial<Manifest["sections"]>).trees; }, /section trees is missing/],
      ["bad trees count", (m) => { m.sections.trees.count += 1; }, /section trees holds \d+ bytes/],
      ["oversized shoreline.bytes", (m) => { m.sections.shoreline.bytes += 1; }, /section shoreline needs bytes/],
    ];
    for (const [, mutate, pattern] of brokenCases) {
      const broken = structuredClone(manifest);
      mutate(broken);
      vi.stubGlobal("fetch", async (url: string) => {
        if (url.endsWith(".json")) return { ok: true, status: 200, headers: new Headers(), json: async () => broken };
        if (url.endsWith(".gz")) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ "content-type": "application/gzip" }),
            arrayBuffer: async () => binGz.buffer.slice(binGz.byteOffset, binGz.byteOffset + binGz.byteLength),
          };
        }
        return { ok: false, status: 404, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) };
      });
      await expect(loadEnvironment()).rejects.toThrow(pattern);
    }
    vi.unstubAllGlobals();
  });
});

import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { defineConfig, type Plugin, type ResolvedConfig } from "vite";
import { telemetryPlugin } from "./tools/telemetry-plugin.ts";

const GZIP_ASSETS = ["environment/lane-cove.bin", "sailor.glb"];

function hashFile(publicDir: string, rel: string): string {
  const file = resolve(publicDir, rel);
  if (!existsSync(file)) return "";
  return createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 10);
}

/**
 * Emits `.gz` siblings for large binary assets through Rollup's asset pipeline (honouring
 * `root`, `publicDir`, `build.outDir`, and `build.write`), computes content hashes from the
 * resolved `publicDir`, and serves `.gz` siblings in dev mode with mtime/size invalidation.
 */
function gzipBinaryAssets(): Plugin {
  let config: ResolvedConfig;
  const devCache = new Map<string, { mtimeMs: number; size: number; gz: Buffer }>();
  return {
    name: "gzip-binary-assets",
    config(userConfig) {
      const root = resolve(userConfig.root ?? ".");
      const pubDir = userConfig.publicDir === false ? "" : resolve(root, userConfig.publicDir ?? "public");
      const sailorHash = pubDir ? hashFile(pubDir, "sailor.glb") : "";
      return {
        define: {
          __SAILOR_ASSET_HASH__: JSON.stringify(sailorHash),
        },
      };
    },
    configResolved(resolved) {
      config = resolved;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = req.url?.split("?")[0] ?? "";
        const match = GZIP_ASSETS.find((rel) => urlPath === "/" + rel + ".gz");
        if (!match) return next();
        const src = resolve(server.config.publicDir, match);
        if (!existsSync(src)) return next();
        const stat = statSync(src);
        let entry = devCache.get(match);
        if (!entry || entry.mtimeMs !== stat.mtimeMs || entry.size !== stat.size) {
          entry = { mtimeMs: stat.mtimeMs, size: stat.size, gz: gzipSync(readFileSync(src), { level: 6 }) };
          devCache.set(match, entry);
        }
        res.setHeader("Content-Type", "application/gzip");
        res.setHeader("Cache-Control", "no-cache");
        res.end(entry.gz);
      });
    },
    generateBundle() {
      for (const rel of GZIP_ASSETS) {
        const src = resolve(config.publicDir, rel);
        if (!existsSync(src)) continue;
        this.emitFile({
          type: "asset",
          fileName: rel + ".gz",
          source: gzipSync(readFileSync(src), { level: 9 }),
        });
      }
    },
  };
}

export default defineConfig({
  plugins: [gzipBinaryAssets(), telemetryPlugin()],
  build: {
    // Three.js alone is ~688 kB minified (173 kB gzip) in its own cacheable vendor chunk.
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "three",
              test: /node_modules[\\/]three/,
            },
          ],
        },
      },
    },
  },
});

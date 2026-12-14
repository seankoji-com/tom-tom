import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { defineConfig, type Plugin } from "vite";

const GZIP_ASSETS = ["environment/lane-cove.bin", "sailor.glb"];

/** Emits .gz siblings for large binary assets at build time and serves them in dev mode. */
function gzipBinaryAssets(): Plugin {
  const devCache = new Map<string, Buffer>();
  return {
    name: "gzip-binary-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = req.url?.split("?")[0] ?? "";
        const match = GZIP_ASSETS.find((rel) => urlPath === "/" + rel + ".gz");
        if (!match) return next();
        let gz = devCache.get(match);
        if (!gz) {
          const src = resolve(server.config.publicDir, match);
          if (!existsSync(src)) return next();
          gz = gzipSync(readFileSync(src), { level: 6 });
          devCache.set(match, gz);
        }
        res.setHeader("Content-Type", "application/gzip");
        res.setHeader("Cache-Control", "no-cache");
        res.end(gz);
      });
    },
    closeBundle() {
      const outDir = resolve("dist");
      for (const rel of GZIP_ASSETS) {
        const src = resolve(outDir, rel);
        if (!existsSync(src)) continue;
        writeFileSync(src + ".gz", gzipSync(readFileSync(src), { level: 9 }));
      }
    },
  };
}

export default defineConfig({
  plugins: [gzipBinaryAssets()],
  build: {
    // Three.js alone is ~550 kB minified (145 kB gzip) in its own cacheable vendor chunk.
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

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // .mjs tests cover the build tools under tools/, which are plain ES modules.
    include: ["tests/**/*.test.ts", "tests/**/*.test.mjs"],
  },
});

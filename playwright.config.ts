import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  outputDir: ".artifacts/test-results",
  timeout: 120_000,
  use: {
    baseURL: "http://127.0.0.1:4317",
    viewport: { width: 1280, height: 720 },
    // Installed Google Chrome: real GPU path, no browser download.
    channel: "chrome",
    launchOptions: { args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] },
  },
  webServer: {
    command: "npx vite preview --host 127.0.0.1 --port 4317 --strictPort",
    url: "http://127.0.0.1:4317",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});

import { defineConfig } from "@playwright/test";

// PW_PORT (or E2E_PORT) lets several checkouts run their browser tests at the same time.
const port = Number(process.env.PW_PORT ?? process.env.E2E_PORT ?? 4317);
const url = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "tests/e2e",
  outputDir: ".artifacts/test-results",
  timeout: 120_000,
  use: {
    baseURL: url,
    viewport: { width: 1280, height: 720 },
    // Installed Google Chrome: real GPU path, no browser download.
    channel: "chrome",
    launchOptions: { args: process.platform === "darwin"
      ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"]
      : ["--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"] },
  },
  // The spec reads the project name to pick ?quality=.
  projects: [
    { name: "high", use: { viewport: { width: 1280, height: 720 } } },
    { name: "low", use: { viewport: { width: 1024, height: 768 } } },
  ],
  webServer: {
    command: `npx vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    url,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});

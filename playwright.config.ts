import { defineConfig } from "@playwright/test";

// E2E_PORT lets two checkouts run their browser tests at the same time.
const port = Number(process.env.E2E_PORT ?? 4317);

export default defineConfig({
  testDir: "tests/e2e",
  outputDir: ".artifacts/test-results",
  timeout: 120_000,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 1280, height: 720 },
    // Installed Google Chrome: real GPU path, no browser download.
    channel: "chrome",
    launchOptions: { args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] },
  },
  // The spec reads the project name to pick ?quality=.
  projects: [
    { name: "high", use: { viewport: { width: 1280, height: 720 } } },
    { name: "low", use: { viewport: { width: 1024, height: 768 } } },
  ],
  webServer: {
    command: `npx vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});

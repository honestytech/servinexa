import { defineConfig } from "@playwright/test";

const port = 3579;
export default defineConfig({
  testDir: "./e2e",
  testMatch: "scoped-activation.fixture.spec.ts",
  grep: /customer explicitly authorizes Meta/,
  workers: 1,
  fullyParallel: false,
  timeout: 120000,
  reporter: "list",
  outputDir:
    process.env.SERVINEXA_BROWSER_ARTIFACTS ||
    "test-results/applications-actions",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "off",
    screenshot: "only-on-failure",
    actionTimeout: 10000,
  },
  projects: [
    {
      name: "desktop",
      use: { browserName: "chromium", viewport: { width: 1440, height: 1000 } },
    },
    {
      name: "mobile",
      use: { browserName: "chromium", viewport: { width: 390, height: 844 } },
    },
  ],
  webServer: {
    cwd: process.env.SERVINEXA_UI_SOURCE,
    command: `pnpm dev --hostname 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}/studio`,
    reuseExistingServer: false,
    timeout: 120000,
    env: {
      SERVINEXA_LOCAL_API_URL: "http://127.0.0.1:9",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
});

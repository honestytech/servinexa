import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "scoped-activation.fixture.spec.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 90000,
  reporter: "list",
  outputDir: "test-results/scoped-activation",
  use: {
    baseURL: "http://127.0.0.1:3461",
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
  webServer: [
    {
      command: "pnpm dev --hostname 127.0.0.1 --port 3461",
      url: "http://127.0.0.1:3461/studio",
      reuseExistingServer: false,
      timeout: 120000,
    },
    {
      command: "pnpm --dir ../admin-web dev --hostname 127.0.0.1 --port 3462",
      url: "http://127.0.0.1:3462/admin",
      env: {
        SERVINEXA_SINGLE_HOST: "true",
        SERVINEXA_LOCAL_API_URL: "http://127.0.0.1:9",
      },
      reuseExistingServer: false,
      timeout: 120000,
    },
  ],
});

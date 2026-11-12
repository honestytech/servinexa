import { defineConfig } from "@playwright/test";

if (!/^https:\/\/127\.0\.0\.1:\d+$/.test(process.env.SERVINEXA_GATEWAY_URL ?? ""))
  throw new Error("An owned extracted Runtime gateway fixture is required");

export default defineConfig({
  testDir: "./e2e",
  testMatch: "hybrid-gateway.spec.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 45000,
  reporter: "list",
  outputDir: process.env.SERVINEXA_BROWSER_ARTIFACTS || "test-results/gateway",
  use: {
    baseURL: process.env.SERVINEXA_GATEWAY_URL,
    ignoreHTTPSErrors: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { browserName: "chromium", viewport: { width: 1440, height: 1000 } } },
    { name: "mobile", use: { browserName: "chromium", viewport: { width: 390, height: 844 } } },
  ],
});

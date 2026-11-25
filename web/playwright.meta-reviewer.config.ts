import { defineConfig } from "@playwright/test";
const baseURL = process.env.SERVINEXA_META_REVIEW_ADMIN_URL;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL ?? ""))
  throw new Error("Owned loopback Meta reviewer fixture URL required");
export default defineConfig({
  testDir: "./e2e",
  testMatch: "meta-reviewer.spec.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 120000,
  reporter: "list",
  expect: { timeout: 20000 },
  outputDir: "test-results/meta-reviewer",
  use: { baseURL, trace: "retain-on-failure", screenshot: "only-on-failure" },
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
});

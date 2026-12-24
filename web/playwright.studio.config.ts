import { defineConfig } from "@playwright/test";

if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.SERVINEXA_STUDIO_URL ?? ""))
  throw new Error("Use pnpm test:studio for owned local fixtures");
export default defineConfig({
  testIgnore: [
    "**/scoped-activation.fixture.spec.ts",
    "**/website-production.spec.ts",
    "**/workspace-approval.spec.ts",
    "**/commercial-approval.spec.ts",
    "**/provider-onboarding.spec.ts",
    "**/studio-properties.spec.ts",
    "**/hybrid-gateway.spec.ts",
    "**/whatsapp-review.spec.ts",
    "**/meta-reviewer.spec.ts",
  ],
  testDir: "./e2e",
  workers: 1,
  fullyParallel: false,
  timeout: 90000,
  reporter: "list",
  outputDir: process.env.SERVINEXA_BROWSER_ARTIFACTS || "test-results/studio",
  use: {
    baseURL: process.env.SERVINEXA_STUDIO_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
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
});

import { defineConfig } from "@playwright/test";

const fixture = JSON.parse(process.env.SERVINEXA_APPROVAL_FIXTURE ?? "{}") as {
  preview?: string;
};
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(fixture.preview ?? ""))
  throw new Error("Use the owned workspace-approval-qualification.ts runner");
export default defineConfig({
  testDir: "./e2e",
  testMatch: [
    "**/workspace-approval.spec.ts",
    "**/commercial-approval.spec.ts",
    "**/provider-onboarding.spec.ts",
    "**/studio-properties.spec.ts",
  ],
  workers: 1,
  maxFailures: 1,
  fullyParallel: false,
  timeout: 90000,
  reporter: "list",
  outputDir: "test-results/workspace-approval",
  use: {
    baseURL: fixture.preview,
    trace: "off",
    screenshot: "only-on-failure",
    actionTimeout: 15000,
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

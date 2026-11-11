import { defineConfig } from "@playwright/test";

const fixture = JSON.parse(process.env.SERVINEXA_WEBSITE_FIXTURE ?? "{}") as {
  port?: number;
  spki?: string;
};
if (
  !Number.isInteger(fixture.port) ||
  !/^[A-Za-z0-9+/]{43}=$/.test(fixture.spki ?? "")
)
  throw new Error(
    "Use node tests/control/website-qualification.ts for owned HTTPS/PostgreSQL fixtures",
  );
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/website-production.spec.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 90000,
  reporter: "list",
  outputDir: "test-results/website-production",
  use: {
    baseURL: `https://servinexa.website.test:${fixture.port}`,
    trace: "off",
    screenshot: "only-on-failure",
    launchOptions: {
      args: [
        "--no-proxy-server",
        "--host-resolver-rules=MAP *.website.test 127.0.0.1",
        `--ignore-certificate-errors-spki-list=${fixture.spki}`,
      ],
    },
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

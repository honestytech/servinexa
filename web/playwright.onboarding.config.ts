import { defineConfig } from "@playwright/test";
import base from "./playwright.config";
import path from "node:path";

const directory = path.resolve(__dirname, ".onboarding-test-data");
const environment = {
  ONBOARDING_TEST_DIRECTORY: directory, AUTH_MODE: "development",
  DOCUMENT_GCS_BUCKET: "", OIDC_ISSUER_URL: "", OIDC_CLIENT_ID: "",
  ALLOW_LEGACY_OPERATOR: "false", ONBOARDING_DOCUMENT_REQUIREMENTS: "",
  AI_TOKENS_PER_CREDIT: "1000", AI_INPUT_CREDIT_WEIGHT: "1",
  AI_OUTPUT_CREDIT_WEIGHT: "1", AI_CACHED_CREDIT_WEIGHT: "1",
};

export default defineConfig({
  ...base,
  testMatch: "onboarding.spec.ts",
  testIgnore: [],
  globalTeardown: "./a11y/onboarding-teardown.ts",
  webServer: [
    {
      command: "cd .. && .venv/bin/python -m uvicorn tests.onboarding_browser_server:customer_app --host 127.0.0.1 --port 8085 --no-access-log",
      url: "http://127.0.0.1:8085/health", env: environment, reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: "cd .. && .venv/bin/python -m uvicorn tests.onboarding_browser_server:operator_app --host 127.0.0.1 --port 8086 --no-access-log",
      url: "http://127.0.0.1:8086/health", env: environment, reuseExistingServer: false,
      timeout: 120_000,
    },
    base.webServer as Exclude<typeof base.webServer, undefined | unknown[]>,
    {
      command: "cd ../admin-web && npx next start --hostname 127.0.0.1 --port 3401",
      url: "http://127.0.0.1:3401",
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});

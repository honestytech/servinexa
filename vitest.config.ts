import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { conditions: ["servinexa-source"] },
  test: {
    include: [
      "packages/**/*.test.ts",
      "apps/api/**/*.test.ts",
      "tests/equivalence/**/*.test.ts",
      "tests/http/**/*.test.ts",
      "tests/makuta/**/*.test.ts",
    ],
    testTimeout: 30000,
  },
});

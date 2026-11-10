import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { conditions: ["servinexa-source"] },
  test: {
    include: ["tests/postgres/**/*.test.ts"],
    testTimeout: 30000, hookTimeout: 60000, fileParallelism: false,
  },
});

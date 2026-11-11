import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { conditions: ["servinexa-source"] },
  test: { include: ["tests/hybrid/*.vitest.ts"], testTimeout: 30000 },
});

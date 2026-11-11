import { randomUUID } from "node:crypto";
import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config.ts";

export default mergeConfig(
  base,
  defineConfig({
    test: {
      testNamePattern: "performs a real loopback TLS handoff",
      provide: {
        hybridProofOutput: `scripts/hybrid-artifacts/platform-handoff-${randomUUID()}`,
      },
    },
  }),
);

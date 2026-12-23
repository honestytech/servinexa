import { defineConfig } from "vitest/config";

export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: { dedupe: ["react", "react-dom"] },
  test: {
    environment: "jsdom",
    environmentOptions: { jsdom: { runScripts: "outside-only" } },
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["./tests/setup.ts"],
    passWithNoTests: true,
    clearMocks: true,
    maxWorkers: 2,
    execArgv: ["--no-experimental-webstorage"],
  },
});

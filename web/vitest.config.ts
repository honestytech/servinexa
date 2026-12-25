import { defineConfig } from "vitest/config";

export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: { dedupe: ["react", "react-dom"] },
  test: {
    environment: "jsdom",
    environmentOptions: { jsdom: { runScripts: "outside-only" } },
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["./tests/setup.ts"],
    clearMocks: true,
    // Keep concurrent jsdom/Fluent renders within hosted-runner CPU limits.
    maxWorkers: 2,
    // Whole-dashboard workflow tests take 2-3s locally and can pass 5s on a
    // shared hosted runner; a timeout there is runner load, not a hang.
    testTimeout: 15000,
    // Use browser storage from jsdom, not Node's host-level Web Storage.
    execArgv: ["--no-experimental-webstorage"],
  },
});

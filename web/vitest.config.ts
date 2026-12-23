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
    // Use browser storage from jsdom, not Node's host-level Web Storage.
    execArgv: ["--no-experimental-webstorage"],
  },
});

import { defineConfig } from "vitest/config";

export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: { dedupe: ["react", "react-dom"] },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["./tests/setup.ts"],
    clearMocks: true,
    // Use browser storage from jsdom, not Node's host-level Web Storage.
    poolOptions: { forks: { execArgv: ["--no-experimental-webstorage"] } },
  },
});

import js from "@eslint/js";
import ts from "typescript-eslint";

export default ts.config(
  { ignores: ["**/dist/**", "**/node_modules/**"] },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ["**/*.ts"],
    rules: {
      "no-undef": "off",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "no-restricted-imports": ["error", {
        patterns: [{ group: ["**/ussd_app/**", "**/web/**", "**/admin-web/**"], message: "Use public workspace exports, not application internals." }],
      }],
    },
  },
  {
    files: ["apps/api/src/application/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{ regex: "^(?!@servinexa/(?:contracts|runtime)$|\\./)", message: "Application services depend on domain packages and explicit application ports, not infrastructure or frameworks." }],
      }],
    },
  },
  {
    files: ["packages/contracts/src/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{ regex: "^(?!\\./|@sinclair/typebox$|ajv(?:/|$)|@noble/hashes/)", message: "Contracts may import their own files and approved schema/hash primitives only." }],
      }],
    },
  },
  {
    files: ["packages/runtime/src/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{ regex: "^(?!@servinexa/contracts$|\\./)", message: "Runtime may import contracts and its own files only." }],
      }],
      "no-restricted-globals": ["error", "fetch", "process", "Date", "crypto", "performance", "console", "setTimeout", "setInterval", "XMLHttpRequest", "WebSocket"],
      "no-restricted-properties": ["error", { object: "Date", property: "now" }, { object: "Math", property: "random" }],
    },
  },
);

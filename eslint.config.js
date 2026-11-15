import js from "@eslint/js";
import ts from "typescript-eslint";

const applicationImports = [
  {
    regex: "^(?!@servinexa/(?:contracts|runtime)$|\\./)",
    message:
      "Application services depend on domain packages and explicit application ports, not infrastructure or frameworks.",
  },
];

export default ts.config(
  { ignores: ["**/dist/**", "**/node_modules/**"] },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ["**/*.ts"],
    rules: {
      "no-undef": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_" },
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/ussd_app/**", "**/web/**", "**/admin-web/**"],
              message:
                "Use public workspace exports, not application internals.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/api/src/application/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: applicationImports,
        },
      ],
    },
  },
  {
    files: [
      "apps/api/src/application/{application-lifecycle,application-environments,public-content,experience-document,control-policy,sandbox-limits}.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "./control-plane.js",
              allowTypeImports: true,
              message:
                "Import runtime policy from control-policy.js, not the ControlPlane composition root.",
            },
          ],
          patterns: applicationImports,
        },
      ],
    },
  },
  {
    files: ["packages/contracts/src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(?!\\./|@sinclair/typebox$|ajv(?:/|$)|@noble/hashes/|@xmldom/xmldom$)",
              message:
                "Contracts may import their own files and approved schema/hash/XML primitives only.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/runtime/src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(?!@servinexa/contracts$|\\./)",
              message: "Runtime may import contracts and its own files only.",
            },
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        "fetch",
        "process",
        "Date",
        "crypto",
        "performance",
        "console",
        "setTimeout",
        "setInterval",
        "XMLHttpRequest",
        "WebSocket",
      ],
      "no-restricted-properties": [
        "error",
        { object: "Date", property: "now" },
        { object: "Math", property: "random" },
      ],
    },
  },
);

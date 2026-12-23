import { describe, expect, it } from "vitest";
import { uiBoundaryViolations } from "../../scripts/verify-ui-boundaries.ts";

const root = "/repository";
const filename = root + "/web/components/designer.tsx";
const dependencies = new Set([
  "react",
  "next",
  "@servinexa/api-client",
  "@servinexa/contracts",
]);
const check = (source: string) =>
  uiBoundaryViolations(filename, source, root, dependencies);

describe("frontend/backend isolation", () => {
  it("allows UI rendering, frontend helpers, public contracts and browser configuration", () => {
    expect(
      check(`
      import React from "react";
      import { api } from "@servinexa/api-client";
      import type { Contract } from "@servinexa/contracts";
      import { presentation } from "../lib/presentation";
      import { apiAdapter } from "../lib/api";
      import "./designer.module.css";
      const mode = process.env.NODE_ENV;
      const origin = process.env.NEXT_PUBLIC_API_BASE;
      export const Designer = () => <button>Save</button>;
    `),
    ).toEqual([]);
  });

  it.each([
    'import { api } from "../../apps/api/src/app";',
    'import { api } from "../../ops/deploy";',
    'export * from "../../packages/contracts/src/private";',
    'import { api } from "@servinexa/api-client/src/private";',
    'import db from "pg";',
    'import fs from "node:fs";',
    'import fs from "fs";',
    'import { cookies } from "next/headers";',
    'import { cookies } from "next/dist/server/headers";',
    'import { action } from "../app/api/handler";',
    'import { action } from "./action.server.tsx";',
    'import("node:fs");',
    'const fs = require("node:fs");',
    'const fs = require.resolve("node:fs");',
    'type Internal = import("../../apps/api/src/app").Internal;',
    "import(target);",
    '"use server";',
    'async function action() { "use server"; }',
    "const key = process.env.DATABASE_URL;",
    'const key = process.env["DATABASE_URL"];',
    "const environment = process.env;",
    'const key = process["env"].DATABASE_URL;',
    "const key = globalThis.process.env.DATABASE_URL;",
    'const key = globalThis["process"].env.DATABASE_URL;',
    'eval("require")("fs");',
    'new Function("return process.env")();',
    "const loader = Function;",
    'module.require("fs");',
    '__non_webpack_require__("fs");',
  ])("rejects backend/infra coupling: %s", (source) => {
    expect(check(source).length).toBeGreaterThan(0);
  });
});

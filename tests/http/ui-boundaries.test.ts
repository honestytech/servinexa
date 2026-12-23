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
      import Link from "next/link";
      import type { Metadata } from "next";
      import { type Viewport } from "next";
      export type { MetadataRoute } from "next";
      type NextMetadata = import("next").Metadata;
      import { api } from "@servinexa/api-client";
      import type { Contract } from "@servinexa/contracts";
      import { presentation } from "../lib/presentation";
      import { apiAdapter } from "../lib/api";
      import "./designer.module.css";
      const mode = process.env.NODE_ENV;
      const origin = process.env.NEXT_PUBLIC_API_BASE;
      const wrapped = ((process).env).NEXT_PUBLIC_API_BASE;
      const fetcher = globalThis.fetch;
      const row = { process: "pending", globalThis: "label", Function: "label" };
      interface Row { process: string }
      declare global { interface Window { process: string } }
      const label = row.process;
      const Step = ({ process: value }: Row) => <span>{value}</span>;
      const status = <Step process={row.process} />;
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
    'import { cookies } from "next/dist/api/headers";',
    'import { cookies } from "next/dist/api/headers.js";',
    'import { cookies } from "next/./headers";',
    'import { cookies } from "next//headers";',
    'import { cookies } from "next/dist/./server/headers";',
    'import { cookies } from "next/experimental/testing/server";',
    'import next from "next";',
    'import next, { type Metadata } from "next";',
    'import {} from "next";',
    'import("next");',
    'import { action } from "../app/api/handler";',
    'import { action } from "./action.server.tsx";',
    'import { action } from "./action.server";',
    'import("node:fs");',
    'const fs = require("node:fs");',
    'const fs = require.resolve("node:fs");',
    'const fs = (require)("node:fs");',
    'const fs = module["require"]("node:fs");',
    'const load = require; load("node:fs");',
    'const load = (require as any); load("node:fs");',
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
    "const g = globalThis; const key = g.process.env.DATABASE_URL;",
    "const key = (globalThis).process.env.DATABASE_URL;",
    "const key = globalThis.globalThis.process.env.DATABASE_URL;",
    'const key = globalThis["global"].process.env.DATABASE_URL;',
    'const key = Reflect.get(globalThis, "process").env.DATABASE_URL;',
    "const { process: backend } = globalThis;",
    "const leaked = {process};",
    'eval("require")("fs");',
    'new Function("return process.env")();',
    "const loader = Function;",
    'globalThis["Function"]("return process.env")();',
    '(() => {}).constructor("return process.env")();',
    'const { constructor: run } = () => {}; run("return process.env")();',
    'const { constructor } = () => {}; constructor("return process.env")();',
    'const { "constructor": run } = () => {}; run("return process.env")();',
    'const { ["constructor"]: run } = () => {}; run("return process.env")();',
    'const execute = (eval); execute("process.env");',
    'module.require("fs");',
    '__non_webpack_require__("fs");',
  ])("rejects backend/infra coupling: %s", (source) => {
    expect(check(source).length).toBeGreaterThan(0);
  });
});

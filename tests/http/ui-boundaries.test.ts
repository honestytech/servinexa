import { afterEach, describe, expect, it, vi } from "vitest";
import {
  uiBoundaryViolations,
  verifyUiBoundaries,
} from "../../scripts/verify-ui-boundaries.ts";

const fixtures = vi.hoisted(() => new Map<string, string>());
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    existsSync: (filename: string) =>
      fixtures.size
        ? [...fixtures.keys()].some((file) => file.startsWith(filename + "/"))
        : actual.existsSync(filename),
    readFileSync: (filename: string, encoding: "utf8") =>
      fixtures.size
        ? fixtures.get(filename)
        : actual.readFileSync(filename, encoding),
    readdirSync: (directory: string, options: { withFileTypes: true }) =>
      fixtures.size
        ? [
            ...new Set(
              [...fixtures.keys()]
                .filter((file) => file.startsWith(directory + "/"))
                .map((file) => file.slice(directory.length + 1).split("/")[0]!),
            ),
          ].map((name) => ({
            name,
            isDirectory: () =>
              [...fixtures.keys()].some((file) =>
                file.startsWith(`${directory}/${name}/`),
              ),
            isFile: () => fixtures.has(`${directory}/${name}`),
          }))
        : actual.readdirSync(directory, options),
  };
});

afterEach(() => fixtures.clear());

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

  it.each([
    "function Step({ process }: { process: string }) { return <span>{process}</span>; }",
    "function Step(process: string) { return <span>{process}</span>; }",
    "const Step = ({ process = 'pending' }: { process?: string }) => <span>{process}</span>;",
    "const process = 'pending'; const row = { process };",
    "{ const process = { env: { DATABASE_URL: 'label' } }; const label = process.env.DATABASE_URL; }",
    "import { label as process } from './labels'; const row = { process };",
    "import process from './labels'; const row = { process };",
    "import * as process from './labels'; const row = { process };",
  ])("allows lexically bound process values: %s", (source) => {
    expect(check(source)).toEqual([]);
  });

  it.each([
    "function Step(process: string) { return process; } const key = process.env.DATABASE_URL;",
    "{ const process = 'label'; } const leaked = { process };",
    "type process = string; const key = process.env.DATABASE_URL;",
    "interface process { env: string } const leaked = { process };",
    "import type { process } from './labels'; const key = process.env.DATABASE_URL;",
    "import { type process } from './labels'; const leaked = { process };",
    "import type process from './labels'; const leaked = { process };",
    "import type * as process from './labels'; const leaked = { process };",
    "declare const process: any; const key = process.env.DATABASE_URL;",
    "declare namespace Ambient { const process: any; }",
    "const process = globalThis.process;",
  ])(
    "retains global, ambient and type-only process restrictions: %s",
    (source) => {
      expect(check(source).length).toBeGreaterThan(0);
    },
  );

  const checkTest = (source: string) =>
    uiBoundaryViolations(
      root + "/web/tests/designer.test.tsx",
      source,
      root,
      new Set([
        ...dependencies,
        "vitest",
        "@testing-library/react",
        "typescript",
      ]),
      "test",
    );

  it("allows explicit testing dependencies, local fixtures and read-only helpers only in tests", () => {
    const source = `
      import { it } from "vitest";
      import { render } from "@testing-library/react";
      import ts from "typescript";
      import { readFileSync as read, readdirSync } from "node:fs";
      import { readFileSync } from "fs";
      import path from "node:path";
      import { randomBytes } from "node:crypto";
      import { fixture } from "./fixtures";
      import { sharedFixture } from "../../tests/fixtures/openapi";
      import Step from "../components/step";
      vi.spyOn(globalThis, "setTimeout");
      vi.spyOn(globalThis, "clearTimeout");
    `;
    expect(checkTest(source)).toEqual([]);
    expect(check(source).length).toBeGreaterThan(0);
    expect(
      check('import { fixture } from "../tests/fixtures";').length,
    ).toBeGreaterThan(0);
  });

  it.each([
    'import { api } from "../../apps/api/src/app";',
    'import { deploy } from "../../ops/deploy";',
    'import { internal } from "@servinexa/runtime";',
    'import { internal } from "@servinexa/contracts/src/private";',
    'import { fixture } from "../../tests/http/private";',
    'import { fixture } from "../../tests/fixtures/backend";',
    'import { fixture } from "../../tests/fixtures/../../apps/api/src/app";',
    'import { readFileSync, writeFileSync } from "node:fs";',
    'import fs from "node:fs";',
    'import * as fs from "fs";',
    'import { exec } from "node:child_process";',
    'import { spawn } from "child_process";',
    'import { Script } from "node:vm";',
    'import("node:fs");',
    "const key = process.env.DATABASE_URL;",
    "const leaked = { process };",
    'const load = require; load("fs");',
    'eval("process.env");',
    'new Function("return process.env")();',
    'vi.spyOn(globalThis, "process");',
    'vi.spyOn(globalThis, "eval");',
    "vi.spyOn(globalThis, key);",
    "const alias = globalThis;",
    "import(target);",
  ])(
    "keeps test profiles inside the backend/configuration boundary: %s",
    (source) => {
      expect(checkTest(source).length).toBeGreaterThan(0);
    },
  );

  it("scans frontend tests with test-only dependencies and tolerates absent admin tests", () => {
    for (const frontend of ["web", "admin-web"]) {
      fixtures.set(
        `${root}/${frontend}/package.json`,
        JSON.stringify({
          dependencies: Object.fromEntries(
            [...dependencies].map((name) => [name, "*"]),
          ),
          devDependencies: { vitest: "*" },
        }),
      );
    }
    fixtures.set(`${root}/web/public/servinexa-widget.js`, "");
    fixtures.set(
      `${root}/web/tests/designer.test.tsx`,
      `
      import { it } from "vitest";
      import { readFileSync } from "node:fs";
      import Step from "../components/step";
    `,
    );
    expect(verifyUiBoundaries(root)).toEqual([]);

    fixtures.set(
      `${root}/web/tests/designer.test.tsx`,
      'import { exec } from "node:child_process";',
    );
    fixtures.set(
      `${root}/admin-web/tests/nested/designer.test.tsx`,
      "const key = process.env.DATABASE_URL;",
    );
    fixtures.set(
      `${root}/web/components/step.tsx`,
      'import { it } from "vitest"; import { readFileSync } from "node:fs";',
    );
    const problems = verifyUiBoundaries(root);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining("web/tests/designer.test.tsx:1:"),
        expect.stringContaining("admin-web/tests/nested/designer.test.tsx:1:"),
        expect.stringContaining(
          "web/components/step.tsx:1: Use declared frontend dependencies",
        ),
        expect.stringContaining(
          "web/components/step.tsx:1: Server module is forbidden",
        ),
      ]),
    );
  });
});

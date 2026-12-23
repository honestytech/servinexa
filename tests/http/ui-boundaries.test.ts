import { readFileSync } from "node:fs";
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
      dependencies,
      "test",
      new Set([
        "vitest",
        "@testing-library/react",
        "@testing-library/dom",
        "@testing-library/jest-dom",
        "typescript",
        "jsdom",
        "@playwright/test",
        "@axe-core/playwright",
      ]),
    );

  // Vitest scans string literals too, so construct these markers at runtime.
  const environmentMarker = (runner: string) => `@${runner}-environment`;
  it.each([
    `/** ${environmentMarker("vitest")} node */`,
    `// ${environmentMarker("jest")} node`,
    `/** ${environmentMarker("vitest")}-options {"environment":"node"} */`,
    `/** ${environmentMarker("jest")}-options {"environment":"node"} */`,
    `const note = "${environmentMarker("vitest")} node";`,
    `const note = \`${environmentMarker("jest")} node\`;`,
  ])("rejects raw test environment directives anywhere: %s", (source) => {
    expect(checkTest(source)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Test environment directives are forbidden"),
      ]),
    );
  });

  it.each(["", "/", "///"])(
    "normalizes repository roots before checking absolute CSS dependencies: %s",
    (suffix) => {
      for (const profile of ["runtime", "test"] as const) {
        expect(
          uiBoundaryViolations(
            `${root}/web/app/theme.css`,
            '@import "/repository/ops/deployment.css";',
            root + suffix,
            dependencies,
            profile,
          ),
        ).toEqual(
          expect.arrayContaining([
            expect.stringContaining(
              "CSS dependencies require a known public browser asset path",
            ),
          ]),
        );
      }
    },
  );

  it.each([
    "useFakeTimers()",
    "useRealTimers()",
    "runOnlyPendingTimers()",
    "runAllTimers()",
    "runAllTicks()",
    "advanceTimersByTime(1)",
    "advanceTimersToNextTimer()",
    "advanceTimersToNextFrame()",
    "setSystemTime(0)",
    "clearAllTimers()",
    'setTimerTickMode("manual")',
    "clearAllMocks()",
    "resetAllMocks()",
    "restoreAllMocks()",
    'stubGlobal("fixture", 1)',
    'stubEnv("FIXTURE", "value")',
    "unstubAllGlobals()",
    "unstubAllEnvs()",
    "resetModules()",
  ])(
    "tracks Vitest API-returning calls without exposing aliases: %s",
    (call) => {
      for (const source of [
        `vi.${call}.importActual("node:fs");`,
        `vi.${call}["importMock"]("../../apps/api/src/app");`,
        `const tools = vi.${call}; tools.importActual("node:fs");`,
        `const load = vi.${call}.importActual; load("node:fs");`,
        `const method = vi.${call.split("(")[0]}; method().importActual("node:fs");`,
        `function tools() { return vi.${call}; } tools().importActual("node:fs");`,
      ]) {
        expect(check(source).length, source).toBeGreaterThan(0);
        expect(checkTest(source).length, source).toBeGreaterThan(0);
      }
      expect(checkTest(`vi.${call};`)).toEqual([]);
      expect(
        checkTest(`vi.${call}.importActual("@servinexa/contracts");`),
      ).toEqual([]);
    },
  );

  it.each([
    "runOnlyPendingTimersAsync()",
    "runAllTimersAsync()",
    "advanceTimersByTimeAsync(1)",
    "advanceTimersToNextTimerAsync()",
  ])("tracks API values resolved by asynchronous Vitest calls: %s", (call) => {
    for (const source of [
      `(await vi.${call}).importActual("node:fs");`,
      `const tools = await vi.${call}; tools.importActual("node:fs");`,
      `const pending = vi.${call}; (await pending).importActual("node:fs");`,
      `vi.${call}.then(tools => tools.importActual("node:fs"));`,
    ]) {
      expect(check(source).length, source).toBeGreaterThan(0);
      expect(checkTest(source).length, source).toBeGreaterThan(0);
    }
    expect(checkTest(`await vi.${call};`)).toEqual([]);
    expect(
      checkTest(`(await vi.${call}).importActual("@servinexa/contracts");`),
    ).toEqual([]);
  });

  it.each([
    'import { vi as tools } from "vitest"; tools.resetModules().importActual("node:fs");',
    'import * as testing from "vitest"; testing.vi.clearAllMocks().importActual("node:fs");',
    'const key = "reset" + "Modules"; vi[key]().importActual("node:fs");',
    'const load = vi.resetModules().clearAllMocks().importActual; load("node:fs");',
    "function afterEach(callback: any) { return callback(); } const tools = afterEach(() => vi.resetModules());",
    'import { act } from "@testing-library/react"; const tools = await act(() => vi.resetModules());',
    'import { act } from "react"; (await act(() => vi.resetModules())).importActual("node:fs");',
    'function act(callback: any) { return callback(); } act(() => vi.resetModules()).importActual("node:fs");',
  ])(
    "retains loader and alias guards through API-returning chains: %s",
    (source) => {
      expect(checkTest(source).length).toBeGreaterThan(0);
    },
  );

  it.each([
    "vi.fn().mockResolvedValue({ items: [] });",
    "const request = vi.fn().mockImplementation(() => ({ ok: true }));",
    "vi.clearAllMocks().resetAllMocks().restoreAllMocks();",
    'import { afterEach, vi } from "vitest"; afterEach(() => vi.restoreAllMocks());',
    'import { afterEach as cleanup, vi } from "vitest"; cleanup(vi.restoreAllMocks);',
    'import * as testing from "vitest"; testing.afterEach(() => testing.vi.unstubAllEnvs());',
    'import { afterEach, vi } from "vitest"; afterEach(() => { return vi.restoreAllMocks(); });',
    'import { afterEach, vi } from "vitest"; afterEach(async () => await vi.runAllTimersAsync());',
    'import { act } from "@testing-library/react"; act(() => vi.advanceTimersByTime(1));',
    'import { act } from "@testing-library/react"; await act(async () => vi.advanceTimersByTime(1));',
    'import { act as flush } from "react"; await flush(async () => { return vi.runAllTimersAsync(); });',
    'import React from "react"; React.act(() => vi.advanceTimersByTime(1));',
    'import * as testing from "@testing-library/react"; await testing.act(() => vi.advanceTimersByTime(1));',
  ])(
    "preserves mock chains and discarded lifecycle cleanup results: %s",
    (source) => {
      expect(checkTest(source)).toEqual([]);
    },
  );

  it.each(["?", "#"])(
    "rejects module suffixes before path normalization or allowlisting: %s",
    (suffix) => {
      for (const specifier of [
        `../../apps/api/src/app.ts${suffix}ignored/../../../../web/tests/example.tsx`,
        `../components/step${suffix}raw`,
        `@servinexa/contracts${suffix}raw`,
        `../../tests/fixtures/openapi${suffix}raw`,
      ]) {
        for (const source of [
          `import { internal } from "${specifier}";`,
          `import type { Internal } from "${specifier}";`,
          `export * from "${specifier}";`,
          `type Internal = import("${specifier}").Internal;`,
          `import("${specifier}");`,
          ...[
            "importActual",
            "importMock",
            "mock",
            "doMock",
            "unmock",
            "doUnmock",
          ].map((method) => `vi.${method}("${specifier}");`),
        ]) {
          for (const violations of [check(source), checkTest(source)]) {
            expect(violations, source).toEqual(
              expect.arrayContaining([
                expect.stringContaining(
                  "Module specifier query/hash suffixes are forbidden in UI",
                ),
              ]),
            );
          }
        }
      }
    },
  );

  it.each([
    "../app/api/private",
    "../app/server/private",
    "../app/nested/api/deep/private",
    "../app/nested/server/deep/private",
    "../components/api/private",
    "../components/server/private",
    "../components/nested/api/deep/private",
    "../components/nested/server/deep/private",
  ])(
    "rejects protected app/component directories in both profiles: %s",
    (specifier) => {
      const source = `import { internal } from "${specifier}";`;
      expect(check(source).length).toBeGreaterThan(0);
      expect(checkTest(source).length).toBeGreaterThan(0);
    },
  );

  it.each([
    'const key = "constructor"; const run = (() => {})[key];',
    'const run = (() => {})["con" + "structor"];',
    'const prefix = "con"; const key = prefix + "structor"; const alias = key; const run = (() => {})[alias];',
    'const prefix = "con"; const run = (() => {})[`${prefix}structor`];',
    'const key = ("constructor" as const); const { [key]: run } = () => {};',
    'const prefix = "con"; const { [prefix + "structor"]: run } = () => {};',
    'const suffix = "quire"; const load = object["re" + suffix];',
    'const key = "require"; const { [key]: load } = object;',
    'const key = "eval"; const run = object[key];',
    'const key = "Function"; const { [key]: run } = object;',
    'const key = "constructor"; let run; ({ [key]: run } = () => {});',
    'const key = "constructor"; let run; ({ value: { [key]: run } } = object);',
    'const key = "constructor"; let run; for ({ [key]: run } of rows) {}',
    "let constructor; ({ constructor } = () => {});",
    "let constructor; ({ constructor = fallback } = () => {});",
    "let constructor; ({ nested: { constructor } } = object);",
    "let constructor; for ({ constructor } of rows) {}",
    "let constructor; for ({ constructor = fallback } of rows) {}",
    "let constructor; for ({ constructor } in rows) {}",
  ])(
    "rejects statically known forbidden computed members and binding keys: %s",
    (source) => {
      expect(check(source).length).toBeGreaterThan(0);
      expect(checkTest(source).length).toBeGreaterThan(0);
    },
  );

  it.each(["getOwnPropertyDescriptor", "getOwnPropertyDescriptors"])(
    "rejects descriptor API member access and aliases in both profiles: %s",
    (method) => {
      const sources = [
        `Object.${method}(Object.getPrototypeOf(() => {}), "constructor").value("return process.env")();`,
        `const object = Object; const descriptor = object.${method};`,
        `const descriptor = Object["${method}"];`,
        `const key = "getOwnProperty" + "${method.slice("getOwnProperty".length)}"; const descriptor = Object[key];`,
        `const { ${method}: descriptor } = Object;`,
        `const { ["${method}"]: descriptor } = Object;`,
        `const { ${method} } = Object;`,
        `let descriptor; ({ ${method}: descriptor } = Object);`,
        `let ${method}; ({ ${method} = fallback } = Object);`,
        `let descriptor; for ({ ${method}: descriptor } of objects) {}`,
      ];
      for (const source of sources) {
        expect(check(source).length, source).toBeGreaterThan(0);
        expect(checkTest(source).length, source).toBeGreaterThan(0);
      }
    },
  );

  it.each([
    "const w = document.defaultView; const secret = w.process.env.DATABASE_URL;",
    "const doc = document; const w = doc.defaultView; const secret = w.process.env.DATABASE_URL;",
    'const key = "default" + "View"; const w = document[key];',
    "const { defaultView: w } = document;",
    "let defaultView; ({ defaultView } = document);",
    "let defaultView; ({ defaultView = fallback } = document);",
    "let defaultView; for ({ defaultView } of documents) {}",
  ])(
    "rejects the document defaultView global bridge and aliases in both profiles: %s",
    (source) => {
      expect(check(source).length).toBeGreaterThan(0);
      expect(checkTest(source).length).toBeGreaterThan(0);
    },
  );

  it.each([
    "const rows = ['draft', 'ready']; const index = 1; const label = rows[index];",
    "function label(row: Record<string, string>, key: string) { return row[key]; }",
    'const key = "label"; const alias = key; const label = record[alias];',
    'const prefix = "la"; const { [prefix + "bel"]: label } = record;',
    'const key = "constructor"; function label(key: string) { return record[key]; }',
    "const key = currentField(); const label = record[key];",
    'const key = "label"; let label; ({ [key]: label } = record);',
  ])(
    "preserves ordinary array/record indexing and lexical key bindings: %s",
    (source) => {
      expect(check(source)).toEqual([]);
      expect(checkTest(source)).toEqual([]);
    },
  );

  it.each([
    "__vite_ssr_import__",
    "__vite_ssr_dynamic_import__",
    "__vite_ssr_import_meta__",
    "__vite_browser_external",
    "__vitest_worker__",
    "__vitest_mocker__",
  ])("reserves injected internal loader %s in both profiles", (loader) => {
    for (const source of [
      `${loader}("../../apps/api/src/app");`,
      `const load = ${loader}; load("../../apps/api/src/app");`,
      `const load = (${loader} as any); load("../../apps/api/src/app");`,
      `function Step(${loader}: any) { const load = ${loader}; return load("node:fs"); }`,
      `declare const ${loader}: any; const load = ${loader};`,
      `const key = "${loader}"; const load = object[key];`,
      `const key = "${loader}"; const { [key]: load } = object;`,
    ]) {
      expect(check(source).length, source).toBeGreaterThan(0);
      expect(checkTest(source).length, source).toBeGreaterThan(0);
    }
  });

  it.each([
    "const runner = import.meta.vitest;",
    'const runner = import.meta["vitest"];',
    'const name = "vi" + "test"; const runner = import.meta[name];',
    "const { vitest: runner } = import.meta;",
    "const privatePath = import.meta.dirname;",
    'const key = "__vitest_" + "worker__"; const runner = globalThis[key];',
  ])(
    "rejects private runner handles and non-public import.meta metadata: %s",
    (source) => {
      expect(check(source).length).toBeGreaterThan(0);
      expect(checkTest(source).length).toBeGreaterThan(0);
    },
  );

  it("preserves the public import.meta URL through statically known keys", () => {
    const source =
      'const key = "u" + "rl"; const here = new URL("./icon.svg", import.meta[key]);';
    expect(check(source)).toEqual([]);
    expect(checkTest(source)).toEqual([]);
  });

  it.each([
    'import("./Chart").then(module => module.Chart);',
    'import("./Chart").then(({ Chart: module }) => module);',
    'import { Chart as module } from "./Chart"; const Component = module;',
    "function Step(globalThis: { process: string }) { return globalThis.process; }",
    "function Step(global: { Reflect: string }) { return global.Reflect; }",
    "function Step(window: { process: string }) { return window.process; }",
    "function Step(self: { module: string }) { return self.module; }",
  ])(
    "allows lexical values instead of mistaking them for Node globals: %s",
    (source) => {
      expect(check(source)).toEqual([]);
      expect(checkTest(source)).toEqual([]);
    },
  );

  it.each(["module", "globalThis", "global"])(
    "distinguishes local %s values from global, ambient and type-only names",
    (name) => {
      const local = `function Step(${name}: string) { return { label: ${name} }; }`;
      expect(check(local)).toEqual([]);
      expect(checkTest(local)).toEqual([]);
      for (const source of [
        `const leaked = ${name};`,
        `${local} const leaked = { ${name} };`,
        `declare const ${name}: any; const leaked = ${name};`,
        `type ${name} = string; const leaked = ${name};`,
        `import type { label as ${name} } from "./Chart"; const leaked = ${name};`,
        `import { type label as ${name} } from "./Chart"; const leaked = ${name};`,
      ]) {
        expect(check(source).length, source).toBeGreaterThan(0);
        expect(checkTest(source).length, source).toBeGreaterThan(0);
      }
    },
  );

  it.each([
    "require",
    "__non_webpack_require__",
    "eval",
    "Reflect",
    "Function",
  ])("keeps local %s loader aliases blocked", (name) => {
    const source = `function Step(${name}: any) { const load = ${name}; return load("node:fs"); }`;
    expect(check(source).length).toBeGreaterThan(0);
    expect(checkTest(source).length).toBeGreaterThan(0);
  });

  it.each([
    "var module = module; const wrapper = module;",
    'var require = require; const load = require; load("node:fs");',
    "var module; const wrapper = module;",
    'function Step(module: any) { return module.require("node:fs"); }',
    'function Step(module: any) { const load = module["require"]; return load("node:fs"); }',
    'import("./Chart").then(module => module["require"]("node:fs"));',
    'function Step(module: any) { const { require: load } = module; return load("node:fs"); }',
  ])(
    "retains CommonJS-wrapper and local loader-property restrictions: %s",
    (source) => {
      expect(check(source).length).toBeGreaterThan(0);
      expect(checkTest(source).length).toBeGreaterThan(0);
    },
  );

  it.each([
    "importActual",
    "importMock",
    "mock",
    "doMock",
    "unmock",
    "doUnmock",
  ])("validates literal and computed Vitest %s targets", (method) => {
    expect(checkTest(`vi.${method}("../components/step");`)).toEqual([]);
    expect(checkTest(`vi.${method}("@servinexa/contracts");`)).toEqual([]);
    for (const target of [
      '"../../apps/api/src/app"',
      '"../../ops/deploy"',
      '"@servinexa/runtime"',
      '"@servinexa/api-client/src/private"',
      '"node:child_process"',
      '"node:fs"',
      "target",
      '"../components/" + name',
    ]) {
      expect(
        checkTest(`vi.${method}(${target});`).length,
        `${method}(${target})`,
      ).toBeGreaterThan(0);
    }
  });

  it.each([
    'import { vi as tools } from "vitest"; tools.importActual("../components/step");',
    'import { vitest as tools } from "vitest"; tools.mock("@servinexa/api-client", async original => original());',
    'import * as testing from "vitest"; testing.vi.importMock("../components/step");',
    'import * as testing from "vitest"; testing.vitest.doMock("../components/step");',
    'vi["importActual"]("../components/step");',
    '(vi.importActual)("../components/step");',
    'vi.mock(import("../components/step"), async original => original());',
    'vi.mock("../../tests/fixtures/openapi", () => ({}));',
    "vi.mocked(client.request).mockResolvedValue({ items: [] });",
    "vi.fn().mock.calls;",
    'const url = new URL("./icon.svg", import.meta.url);',
  ])("preserves safe Vitest/profile use: %s", (source) => {
    expect(checkTest(source)).toEqual([]);
  });

  it.each([
    'new URL("../../apps/api/migrations/0001_control_plane.sql", import.meta.url);',
    'new URL("../../apps/api/src/private.json", import.meta.url);',
    'const target = "../../ops/" + "deployment.json"; new URL(target, import.meta.url);',
    'const target = "../../apps/api/src/private.json"; const alias = target; new URL(alias, import.meta.url);',
    'new URL("../components/server/private.svg", import.meta.url);',
    'new URL("../components/nested/api/private.svg", import.meta.url);',
    'new URL("../public/private/config.json", import.meta.url);',
    'new URL("../public/.env", import.meta.url);',
    'new URL("../public/.private/config.json", import.meta.url);',
    'new URL("../public/node_modules/package/icon.svg", import.meta.url);',
    'new URL("../public/icon.svg?raw", import.meta.url);',
    'new URL("../public/%2e%2e/config.json", import.meta.url);',
    'new URL("../public/..\\\\..\\\\ops/config.json", import.meta.url);',
    'new URL("../../tests/fixtures/openapi.ts", import.meta.url);',
    "new URL(target, import.meta.url);",
    'const target = "./" + name + ".svg"; new URL(target, import.meta.url);',
    'let target = "./icon.svg"; new URL(target, import.meta.url);',
    'const base = import.meta.url; new URL("../../apps/api/src/private.json", base);',
    'const { url: base } = import.meta; new URL("./icon.svg", base);',
    'const base = import.meta["url"]; new URL(target, base);',
    'const makeUrl = URL; new makeUrl("./icon.svg", import.meta.url);',
    'function asset(URL: any) { return new URL("./icon.svg", import.meta.url); }',
    "consume(import.meta.url);",
  ])(
    "rejects unchecked or private asset URL dependencies in both profiles: %s",
    (source) => {
      expect(check(source).length).toBeGreaterThan(0);
      expect(checkTest(source).length).toBeGreaterThan(0);
    },
  );

  it.each([
    'new URL("./icon.svg", import.meta.url);',
    'new URL("../public/fonts/interface.woff2", import.meta.url);',
    'new URL("../public/manifest.json", import.meta.url);',
    'const target = "../public/" + "logo.png"; const alias = target; new URL(alias, import.meta.url);',
    'const name = "logo"; new URL(`../public/${name}.webp`, import.meta.url);',
    'const key = "u" + "rl"; new URL("./icon.svg", import.meta[key]);',
    'new URL("./icon.svg", ((import.meta.url)));',
    'new URL("/logo.svg?v=2#logo", "https://public.example");',
  ])(
    "allows checked frontend browser assets in both profiles: %s",
    (source) => {
      expect(check(source)).toEqual([]);
      expect(checkTest(source)).toEqual([]);
    },
  );

  it.each([
    'body { background: url("../../apps/api/migrations/0001_control_plane.sql"); }',
    "body { background: URL(../../ops/deployment.json); }",
    '@import "../../apps/api/src/private.css";',
    '@import url("../../ops/private.css") screen;',
    '@import "~../../ops/deployment.css";',
    '@import "@/../ops/deployment.css";',
    '@import "file:///repository/ops/deployment.css";',
    '@import "/repository/ops/deployment.css";',
    '@import/**/"../../apps/api/src/private.css";',
    String.raw`@\69mport "../../ops/private.css";`,
    String.raw`body { background: u\72l("../../apps/api/src/private.json"); }`,
    String.raw`body { background: url("\2e\2e/\2e\2e/ops/private.json"); }`,
    '@import "./nested/server/private.css";',
    'body { background: url("../public/.env"); }',
    'body { background: url("../public/private/config.json"); }',
    'body { background: url("../public/%2e%2e/config.json"); }',
    'body { background: url("../public/logo.svg?raw"); }',
    "body { background: url(var(--asset)); }",
    "@import var(--stylesheet);",
    'body { background: url("./logo.svg"; }',
  ])("rejects protected or unchecked CSS asset edges: %s", (source) => {
    for (const frontend of ["web", "admin-web"]) {
      for (const profile of ["runtime", "test"] as const) {
        expect(
          uiBoundaryViolations(
            `${root}/${frontend}/app/designer.css`,
            source,
            root,
            dependencies,
            profile,
          ).length,
        ).toBeGreaterThan(0);
      }
    }
  });

  it.each([
    '@import "./styles/theme.css";',
    '@import url("./styles/theme.css") layer(theme) screen;',
    'body { background: url("../public/logo.svg"); }',
    "body { background: url(/images/logo.png); }",
    '@font-face { src: url("../public/fonts/interface.woff2"); }',
    'body { background: url("data:image/svg+xml,%3Csvg%3E%3C/svg%3E"); }',
    "body { background: url(data:image/png;base64,AAAA); }",
    'body { background: url("https://cdn.example/logo.svg?v=2#logo"); }',
    "body { filter: url(#shadow); }",
    '/* @import "../../ops/private.css"; */ body::after { content: "url(../../ops/private.css)"; }',
  ])(
    "allows public CSS assets, inline data and ordinary stylesheet imports: %s",
    (source) => {
      for (const frontend of ["web", "admin-web"]) {
        for (const profile of ["runtime", "test"] as const) {
          expect(
            uiBoundaryViolations(
              `${root}/${frontend}/app/designer.css`,
              source,
              root,
              dependencies,
              profile,
            ),
          ).toEqual([]);
        }
      }
    },
  );

  it.each([
    'import { vi } from "vitest"; const clientFor = (request: ReturnType<typeof vi.fn>) => ({ request });',
    'import { vi as tools } from "vitest"; type Factory = typeof tools.fn;',
    'import * as testing from "vitest"; type Factory = typeof testing.vi.fn;',
    'import { vi } from "vitest"; type Api = typeof vi; type LoaderType = typeof vi.importActual;',
  ])(
    "allows erased Vitest type references without treating them as object aliases: %s",
    (source) => {
      expect(checkTest(source)).toEqual([]);
    },
  );

  it.each([
    "const tools: typeof vi = vi;",
    "const load: typeof vi.importActual = vi.importActual;",
    "const tools = vi as typeof vi;",
    "const mock: typeof vi.fn = vi[method];",
    'class Step extends vi.importActual("../../apps/api/src/app") {}',
    "class Step extends (vi.importActual as any) {}",
    'type Internal = typeof import("../../apps/api/src/app");',
    'type Factory = typeof vi.fn<typeof import("../../apps/api/src/app")>;',
  ])(
    "retains runtime Vitest guards and backend import checks around types: %s",
    (source) => {
      expect(checkTest(source).length).toBeGreaterThan(0);
    },
  );

  it.each([
    'import { vi as tools } from "vitest"; tools.importActual("../../apps/api/src/app");',
    'import { vitest as tools } from "vitest"; tools.mock("../../ops/deploy", () => ({}));',
    'import * as testing from "vitest"; testing.vi.importMock("node:child_process");',
    'import * as testing from "vitest"; testing.vitest.doMock("../../apps/api/src/app");',
    'vi["importActual"]("../../apps/api/src/app");',
    '(vi.importActual)("../../apps/api/src/app");',
    '(await import("vitest")).vi.importActual("../../apps/api/src/app");',
    'vi.mock(import("../../apps/api/src/app"), () => ({}));',
    "vi.mock(import(target), () => ({}));",
    'const load = vi.importActual; load("../../apps/api/src/app");',
    'const { importActual: load } = vi; load("../../apps/api/src/app");',
    'const { mock: replace } = vi; replace("../../apps/api/src/app", () => ({}));',
    'const tools = vi; tools.importActual("../../apps/api/src/app");',
    'const tools = { vi }; tools.vi.importActual("../../apps/api/src/app");',
    'import * as testing from "vitest"; const { vi: tools } = testing; tools.importActual("../../apps/api/src/app");',
    'const testing = await import("vitest"); testing.vi.importActual("../../apps/api/src/app");',
    'import("vitest").then(({ vi }) => vi.importActual("../../apps/api/src/app"));',
    'const testing = await vi.importActual("vitest"); testing.vi.importActual("../../apps/api/src/app");',
    'export { vi as tools } from "vitest";',
    'import { vi } from "vitest"; export { vi as tools };',
    'import { importActual as load } from "vitest"; load("../../apps/api/src/app");',
    'vi.importActual.call(vi, "../../apps/api/src/app");',
    'const load = vi.importActual.bind(vi); load("../../apps/api/src/app");',
    'vi[method]("../../apps/api/src/app");',
    'vi["import" + "Actual"]("../../apps/api/src/app");',
  ])("rejects unsafe targets and escaped Vitest aliases: %s", (source) => {
    expect(checkTest(source).length).toBeGreaterThan(0);
  });

  it.each([
    'import { createVitest } from "vitest/node";',
    'import { defineConfig } from "vitest/config";',
    'import { chromium } from "@playwright/test";',
    'import AxeBuilder from "@axe-core/playwright";',
    'import { render } from "@testing-library/react/dist/index.js";',
    'import { JSDOM } from "jsdom";',
    'import ts from "typescript";',
    'import ts from "typescript/lib/typescript.js";',
    'const tools = await import("vitest/node");',
    'vi.importActual("typescript");',
    'vi.mock("jsdom", () => ({}));',
  ])(
    "rejects runtime infrastructure entrypoints despite declared testing dependencies: %s",
    (source) => {
      expect(checkTest(source)).toEqual(
        expect.arrayContaining([
          expect.stringMatching(
            /Server module is forbidden|Use declared frontend dependencies/,
          ),
        ]),
      );
    },
  );

  it("preserves public testing APIs and tooling types without importing tooling runtime", () => {
    expect(
      checkTest(`
      import { it, vi } from "vitest";
      import { render } from "@testing-library/react";
      import { screen } from "@testing-library/dom";
      import "@testing-library/jest-dom/vitest";
      import type { SourceFile } from "typescript";
      type WindowType = import("jsdom").DOMWindow;
      import type { Browser } from "@playwright/test";
    `),
    ).toEqual([]);
  });

  it.each([
    'import.meta.glob("../../apps/api/src/**/*.ts", { eager: true });',
    'import.meta.glob("../components/*.tsx");',
    'import.meta.globEager("../../apps/api/src/**/*.ts");',
    'import.meta["glob"]("../../apps/api/src/**/*.ts");',
    "import.meta.glob(target);",
    'const load = import.meta.glob; load("../../apps/api/src/**/*.ts");',
    'const { glob: load } = import.meta; load("../../apps/api/src/**/*.ts");',
    'const meta = import.meta; meta.glob("../../apps/api/src/**/*.ts");',
    'import.meta[method]("../../apps/api/src/**/*.ts");',
  ])("rejects unchecked glob loading in runtime and tests: %s", (source) => {
    expect(checkTest(source).length).toBeGreaterThan(0);
    expect(check(source).length).toBeGreaterThan(0);
  });

  it.each([
    "const secret = import.meta.env.DATABASE_URL;",
    'const secret = import.meta["env"]["DATABASE_URL"];',
    "const secret = (import.meta as any).env.DATABASE_URL;",
    "const environment = import.meta.env; const secret = environment.DATABASE_URL;",
    "const { env: environment } = import.meta; const secret = environment.DATABASE_URL;",
    "const meta = import.meta; const secret = meta.env.DATABASE_URL;",
    'const environment = import.meta["e" + "nv"];',
  ])(
    "rejects import.meta environment access and aliases in both profiles: %s",
    (source) => {
      for (const violations of [check(source), checkTest(source)]) {
        expect(violations).toEqual(
          expect.arrayContaining([
            expect.stringContaining(
              "Private import.meta access (environment, runner hooks or glob loading) is forbidden",
            ),
          ]),
        );
      }
    },
  );

  it("allows normal Admin tests against the actual declared frontend dependencies", () => {
    const manifest = JSON.parse(
      readFileSync(
        new URL("../../admin-web/package.json", import.meta.url),
        "utf8",
      ),
    ) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(
      uiBoundaryViolations(
        root + "/admin-web/tests/designer.test.tsx",
        `
        import { render, screen } from "@testing-library/react";
        import { describe, expect, it, vi } from "vitest";
        import Step from "../components/step";
        vi.mock("../components/step", () => ({ default: () => <span>Step</span> }));
      `,
        root,
        new Set(Object.keys(manifest.dependencies)),
        "test",
        new Set(Object.keys(manifest.devDependencies)),
      ),
    ).toEqual([]);
  });

  it("allows public testing APIs, approved fixtures and bounded helpers only in tests", () => {
    const source = `
      import { it } from "vitest";
      import { render } from "@testing-library/react";
      import { readPublicUiFixture } from "../../tests/fixtures/ui-source";
      import { randomBytes } from "node:crypto";
      import { fixture } from "./fixtures";
      import { sharedFixture } from "../../tests/fixtures/openapi";
      import Step from "../components/step";
      vi.spyOn(globalThis, "setTimeout");
      vi.spyOn(globalThis, "clearTimeout");
      vi.spyOn(window, "confirm");
      window.localStorage.getItem("language");
    `;
    expect(checkTest(source)).toEqual([]);
    expect(check(source).length).toBeGreaterThan(0);
    expect(
      check('import { fixture } from "../tests/fixtures";').length,
    ).toBeGreaterThan(0);
    expect(
      check(
        'import { readPublicUiFixture } from "../../tests/fixtures/ui-source";',
      ).length,
    ).toBeGreaterThan(0);
  });

  it.each([
    'import { readFileSync } from "node:fs"; readFileSync("/proc/self/environ", "utf8");',
    'import { readFileSync } from "fs"; readFileSync("../.env", "utf8");',
    'import { readdirSync } from "node:fs";',
    'import { readFile } from "node:fs/promises";',
  ])(
    "rejects direct filesystem capabilities in editable tests: %s",
    (source) => {
      expect(checkTest(source).length).toBeGreaterThan(0);
    },
  );

  it.each(["window", "self", "top", "parent"])(
    "rejects Node-global access and escapes through browser alias %s in both profiles",
    (name) => {
      for (const source of [
        `const secret = ${name}.process.env.DATABASE_URL;`,
        `const alias = ${name}; alias.process.env.DATABASE_URL;`,
        `const alias = { browser: ${name} };`,
        `const { process: backend } = ${name};`,
        `const secret = globalThis.${name}.process.env.DATABASE_URL;`,
        `const secret = ${name}.window.process.env.DATABASE_URL;`,
        `const secret = ${name}["self"].process.env.DATABASE_URL;`,
        `vi.spyOn(${name}, "process");`,
      ]) {
        expect(check(source).length, source).toBeGreaterThan(0);
        expect(checkTest(source).length, source).toBeGreaterThan(0);
      }
    },
  );

  it("allows browser guards and static DOM access without granting runtime test-spy allowances", () => {
    const source = `
      if (typeof window !== "undefined") window.localStorage.getItem("language");
      window.dispatchEvent(new Event("resize"));
      const fromSelf = event.source === window;
      const fromParent = event.source !== parent;
    `;
    expect(check(source)).toEqual([]);
    expect(checkTest(source)).toEqual([]);
    const spy = 'vi.spyOn(window, "confirm");';
    expect(checkTest(spy)).toEqual([]);
    expect(check(spy).length).toBeGreaterThan(0);
  });

  it.each([
    "const secret = this.process.env.DATABASE_URL;",
    'const secret = this["process"].env.DATABASE_URL;',
    "const w = this; const secret = w.process.env.DATABASE_URL;",
    "(() => this.process.env.DATABASE_URL)();",
    "(function () { return this.process.env.DATABASE_URL; })();",
    "class Step { render() { return function () { return this.process.env.DATABASE_URL; }; } }",
  ])(
    "rejects unbound this globals in classic runtime/widget code and tests: %s",
    (source) => {
      expect(check(source).length).toBeGreaterThan(0);
      expect(checkTest(source).length).toBeGreaterThan(0);
      expect(
        uiBoundaryViolations(
          root + "/web/public/servinexa-widget.js",
          source,
          root,
          dependencies,
        ).length,
      ).toBeGreaterThan(0);
    },
  );

  it("preserves bound instance/method this values", () => {
    const source = `
      class Step { label = "ready"; render() { return (() => this.label)(); } }
      const view = { label: "ready", render() { return this.label; } };
    `;
    expect(check(source)).toEqual([]);
    expect(checkTest(source)).toEqual([]);
  });

  it.each([
    "const object = { run() { return this.process.env.DATABASE_URL; } }; const run = object.run; run();",
    "const object = { run() { return this.process.env.DATABASE_URL; } }; object.run.call(null);",
    "const object = { run() { return this.process.env.DATABASE_URL; } }; object.run.apply(null, []);",
    'const object = { get secret() { return this.process.env.DATABASE_URL; } }; Object.getOwnPropertyDescriptor(object, "secret").get.call(null);',
    'const object = { set secret(value) { leak = this.process.env.DATABASE_URL; } }; Object.getOwnPropertyDescriptor(object, "secret").set.call(null, "value");',
  ])(
    "rejects classic-script object method/accessor this even when called with null: %s",
    (source) => {
      for (const profile of ["runtime", "test"] as const)
        expect(
          uiBoundaryViolations(
            root + "/web/public/servinexa-widget.js",
            source,
            root,
            dependencies,
            profile,
          ).length,
        ).toBeGreaterThan(0);
    },
  );

  it("allows only class-bound this values in classic scripts", () => {
    const source = `
      class View {
        label = "ready";
        render() { return this.label; }
        get name() { return this.label; }
        set name(value) { this.label = value; }
      }
    `;
    for (const profile of ["runtime", "test"] as const)
      expect(
        uiBoundaryViolations(
          root + "/web/public/servinexa-widget.js",
          source,
          root,
          dependencies,
          profile,
        ),
      ).toEqual([]);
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
    fixtures.set(`${root}/web/public/servinexa-widget.css`, "");
    fixtures.set(
      `${root}/web/tests/designer.test.tsx`,
      `
      import { it } from "vitest";
      import { readPublicUiFixture } from "../../tests/fixtures/ui-source";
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
    fixtures.set(
      `${root}/web/public/servinexa-widget.js`,
      "const w = window; const secret = w.process.env.DATABASE_URL;",
    );
    for (const filename of [
      "web/app/nested/theme.css",
      "admin-web/components/theme.module.css",
      "web/public/servinexa-widget.css",
    ]) {
      fixtures.set(
        `${root}/${filename}`,
        '@import "../../../apps/api/src/private.css";',
      );
    }
    const problems = verifyUiBoundaries(root);
    expect(verifyUiBoundaries(root + "/")).toEqual(problems);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining("web/tests/designer.test.tsx:1:"),
        expect.stringContaining("admin-web/tests/nested/designer.test.tsx:1:"),
        expect.stringContaining("web/public/servinexa-widget.js:1:"),
        expect.stringContaining("web/public/servinexa-widget.css:1:"),
        expect.stringContaining("web/app/nested/theme.css:1:"),
        expect.stringContaining("admin-web/components/theme.module.css:1:"),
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

import { describe, expect, it } from "vitest";
import {
  changedTreeFiles,
  enforceUiScope,
  type GitTreeEntry,
  isUiPath,
  scopeViolations,
} from "../../scripts/ui-contribution-policy.ts";

const head = "a".repeat(40);
const pr = {
  number: 123,
  state: "open",
  user: { login: "designer" },
  changed_files: 1,
  head: { sha: head, repo: { full_name: "designer/servinexa" } },
  base: { sha: "b".repeat(40), ref: "main" },
};
const css = "web/app/styles/features/login.css";
const tree = [{ path: css, mode: "100644", type: "blob", sha: "c".repeat(40) }];

function fixture(
  options: {
    filename?: string;
    author?: string;
    headRepository?: string | null;
    ownerControlled?: boolean;
    changedHead?: boolean;
    truncated?: "base" | "head";
    baseTree?: GitTreeEntry[];
    headTree?: GitTreeEntry[];
    baseRef?: string;
  } = {},
) {
  const mutations: { path: string; method: string; body: unknown }[] = [];
  const reads: string[] = [];
  let prReads = 0;
  const request = async <T>(
    path: string,
    method = "GET",
    body?: unknown,
  ): Promise<T> => {
    if (method !== "GET") {
      mutations.push({ path, method, body });
      return {} as T;
    }
    reads.push(path);
    if (path.includes("/branches-where-head"))
      return (
        options.ownerControlled
          ? [{ protected: true, commit: { sha: head } }]
          : []
      ) as T;
    if (path.includes("/compare/"))
      return { merge_base_commit: { sha: pr.base.sha } } as T;
    if (path.includes("/git/trees/")) {
      expect(path).toMatch(/^repos\/honestytech\/servinexa\/git\/trees\//);
      const base = path.includes(pr.base.sha);
      return {
        truncated: options.truncated === (base ? "base" : "head"),
        tree: base
          ? (options.baseTree ?? [])
          : (options.headTree ?? [
              { ...tree[0]!, path: options.filename ?? css },
            ]),
      } as T;
    }
    expect(path).toBe("repos/honestytech/servinexa/pulls/123");
    prReads++;
    return {
      ...pr,
      user: { login: options.author ?? "designer" },
      base: { ...pr.base, ref: options.baseRef ?? "main" },
      head: {
        sha: options.changedHead && prReads > 1 ? "d".repeat(40) : head,
        repo:
          options.headRepository === null
            ? null
            : { full_name: options.headRepository ?? "designer/private-fork" },
      },
    } as T;
  };
  return { request, mutations, reads };
}

describe("UI-only contribution policy", () => {
  it("allows all UI components and pages, not backend or infrastructure paths", () => {
    for (const path of [
      css,
      "web/public/images/new-banner.png",
      "admin-web/components/whatsapp-review.module.css",
      "web/components/dashboard.tsx",
      "admin-web/components/credit-management.tsx",
      "web/app/studio/page.tsx",
      "admin-web/app/platform/page.tsx",
      "web/tests/dashboard.test.tsx",
      "web/public/servinexa-widget.js",
    ]) {
      expect(isUiPath(path), path).toBe(true);
    }
    for (const path of [
      "web/lib/operator-auth.ts",
      "admin-web/lib/operator-api.ts",
      "web/app/api/route.ts",
      "web/app/api/hidden.tsx",
      "admin-web/app/server/invoke.tsx",
      "web/components/session.server.tsx",
      "web/components/session.server.jsx",
      "web/app/hooks/route.tsx",
      "web/app/(api)/x/route.jsx",
      "admin-web/app/opengraph-image.tsx",
      "web/app/opengraph-image1.tsx",
      "admin-web/app/icon2.tsx",
      "web/app/apple-icon3.tsx",
      "web/app/private/sitemap.tsx",
      "apps/api/src/app.ts",
      "packages/runtime/src/index.ts",
      "package.json",
      "pnpm-lock.yaml",
      ".github/workflows/ui-scope.yml",
      ".github/CODEOWNERS",
      "Dockerfile",
      "web/public/brand/servinexa-logo.svg",
      "web/app/styles/../api/server.css",
    ]) {
      expect(isUiPath(path), path).toBe(false);
    }
  });

  it("rejects mixed changes, renames from protected paths and symlink/executable assets", () => {
    expect(
      scopeViolations([{ filename: css, status: "modified" }], tree),
    ).toEqual([]);
    expect(
      scopeViolations(
        [
          { filename: css, status: "modified" },
          { filename: "apps/api/src/app.ts", status: "modified" },
        ],
        tree,
      ),
    ).toEqual(["apps/api/src/app.ts"]);
    expect(
      scopeViolations(
        [
          {
            filename: css,
            previous_filename: "scripts/deploy.ts",
            status: "renamed",
          },
        ],
        tree,
      ),
    ).toEqual([css]);
    for (const mode of ["120000", "100755", "160000"]) {
      expect(
        scopeViolations(
          [{ filename: css, status: "added" }],
          [{ ...tree[0]!, mode }],
        ),
      ).toEqual([css]);
    }
  });

  it.each([
    ["designer", css, true, false],
    ["designer", "web/components/dashboard.tsx", true, false],
    ["designer", "admin-web/components/credit-management.tsx", true, false],
    ["designer", "apps/api/src/app.ts", false, false],
    ["another-admin", "package.json", false, false],
    ["dependabot[bot]", "pnpm-lock.yaml", false, false],
    ["cmbuyamba", "apps/api/src/app.ts", true, true],
    ["designer", "apps/api/src/app.ts", true, true],
  ])(
    "enforces %s scope for %s",
    async (author, filename, allowed, ownerControlled) => {
      const { request, mutations } = fixture({
        author,
        filename,
        ownerControlled,
      });
      expect(await enforceUiScope(123, request)).toBe(allowed);
      expect(mutations.some((call) => call.method === "PATCH")).toBe(false);
      if (!allowed)
        expect(
          mutations.find((call) => call.path.endsWith("/comments"))?.body,
        ).toMatchObject({
          body: expect.stringContaining(`Commit \`${head}\``),
        });
      expect(
        mutations.filter((call) => call.path.includes("/statuses/")).at(-1)
          ?.body,
      ).toMatchObject({
        state: allowed ? "success" : "failure",
        context: "UI-only contribution scope",
      });
    },
  );

  it("does not close a PR when its head changes during review", async () => {
    const { request, mutations } = fixture({
      filename: "package.json",
      changedHead: true,
    });
    expect(await enforceUiScope(123, request)).toBe(false);
    expect(mutations.some((call) => call.method === "PATCH")).toBe(false);
  });

  it.each(["base", "head"] as const)(
    "fails closed on an incomplete %s tree",
    async (incomplete) => {
      const { request, mutations } = fixture({ truncated: incomplete });
      await expect(enforceUiScope(123, request)).rejects.toThrow("Incomplete");
      expect(mutations.some((call) => call.method === "PATCH")).toBe(false);
      expect(mutations.at(-1)?.body).toMatchObject({ state: "failure" });
    },
  );

  it("reviews immutable trees beyond the PR file-list limit without accessing the fork", async () => {
    const headTree = Array.from({ length: 3101 }, (_, index) => ({
      ...tree[0]!,
      path: `web/components/ui-${index}.tsx`,
    }));
    const { request, reads } = fixture({ headTree });
    expect(await enforceUiScope(123, request)).toBe(true);
    expect(
      reads.every((path) => path.startsWith("repos/honestytech/servinexa/")),
    ).toBe(true);
  });

  it.each(["honestytech/servinexa", "cmbuyamba/servinexa", null])(
    "does not trust owner-author metadata without protected-origin provenance (%s)",
    async (headRepository) => {
      const { request, mutations } = fixture({
        author: "cmbuyamba",
        headRepository,
        filename: "apps/api/src/app.ts",
      });
      expect(await enforceUiScope(123, request)).toBe(false);
      expect(mutations.some((call) => call.method === "PATCH")).toBe(false);
      expect(mutations.at(-2)?.body).toMatchObject({ state: "failure" });
    },
  );

  it("publishes the same owner-controlled SHA result regardless of PR author or metadata event actor", async () => {
    const results = [];
    for (const author of ["cmbuyamba", "designer"]) {
      const { request, mutations } = fixture({
        author,
        ownerControlled: true,
        filename: "apps/api/src/app.ts",
      });
      expect(await enforceUiScope(123, request)).toBe(true);
      expect(mutations.some((call) => call.method === "PATCH")).toBe(false);
      results.push(mutations.at(-1)?.body);
    }
    expect(results[0]).toEqual(results[1]);
  });

  it("detects immutable content/mode changes and renames without trusting PR file metadata", () => {
    const before = [
      { ...tree[0]!, path: "scripts/deploy.ts" },
      { ...tree[0]!, path: css },
      { ...tree[0]!, path: "web/components/unchanged.tsx" },
    ];
    const after = [
      { ...tree[0]!, path: css, mode: "120000" },
      { ...tree[0]!, path: "web/components/unchanged.tsx" },
      { ...tree[0]!, path: "web/components/copied.tsx" },
      { ...tree[0]!, path: "web", type: "tree" },
    ];
    const files = changedTreeFiles(before, after);
    expect(files.map((file) => file.filename)).toEqual([
      "scripts/deploy.ts",
      css,
      "web/components/copied.tsx",
    ]);
    expect(scopeViolations(files, after)).toEqual(["scripts/deploy.ts", css]);
  });

  it.each([
    [css, true],
    ["apps/api/src/app.ts", false],
  ])(
    "audits non-main PRs without overwriting the required main status (%s)",
    async (filename, allowed) => {
      const { request, mutations } = fixture({ filename, baseRef: "preview" });
      expect(await enforceUiScope(123, request)).toBe(allowed);
      expect(mutations.some((call) => call.method === "PATCH")).toBe(false);
      expect(
        mutations.filter((call) => call.path.includes("/statuses/")).at(-1)
          ?.body,
      ).toMatchObject({
        context: `UI-only contribution scope (base ${pr.base.sha})`,
        state: allowed ? "success" : "failure",
      });
    },
  );
});

import { describe, expect, it } from "vitest";
import {
  enforceUiScope,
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
const tree = [{ path: css, mode: "100644", type: "blob" }];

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
    ["designer", css, true],
    ["designer", "web/components/dashboard.tsx", true],
    ["designer", "admin-web/components/credit-management.tsx", true],
    ["designer", "apps/api/src/app.ts", false],
    ["another-admin", "package.json", false],
    ["dependabot[bot]", "pnpm-lock.yaml", false],
    ["cmbuyamba", "apps/api/src/app.ts", true],
  ])("enforces %s scope for %s", async (author, filename, allowed) => {
    const mutations: { path: string; method: string; body: unknown }[] = [];
    const current = {
      ...pr,
      user: { login: author },
      head: {
        ...pr.head,
        repo: {
          full_name:
            author === "cmbuyamba"
              ? "honestytech/servinexa"
              : "designer/servinexa",
        },
      },
    };
    const request = async <T>(
      path: string,
      method = "GET",
      body?: unknown,
    ): Promise<T> => {
      if (method !== "GET") {
        mutations.push({ path, method, body });
        return {} as T;
      }
      if (path.includes("/files?per_page=100"))
        return [{ filename, status: "modified" }] as T;
      if (path.includes("/git/trees/"))
        return {
          truncated: false,
          tree: [{ path: filename, mode: "100644", type: "blob" }],
        } as T;
      return current as T;
    };
    expect(await enforceUiScope(123, request, author)).toBe(allowed);
    expect(
      mutations.some(
        (call) =>
          call.method === "PATCH" &&
          JSON.stringify(call.body) === '{"state":"closed"}',
      ),
    ).toBe(!allowed);
    expect(
      mutations.filter((call) => call.path.includes("/statuses/")).at(-1)?.body,
    ).toMatchObject({
      state: allowed ? "success" : "failure",
      context: "UI-only contribution scope",
    });
  });

  it("does not close a PR when its head changes during review", async () => {
    let reads = 0;
    const closed: unknown[] = [];
    const request = async <T>(
      path: string,
      method = "GET",
      body?: unknown,
    ): Promise<T> => {
      if (method === "PATCH") closed.push(body);
      if (method !== "GET") return {} as T;
      if (path.includes("/files?per_page=100"))
        return [{ filename: "package.json", status: "modified" }] as T;
      if (path.includes("/git/trees/")) return { truncated: false, tree } as T;
      reads++;
      return (
        reads === 1 ? pr : { ...pr, head: { ...pr.head, sha: "c".repeat(40) } }
      ) as T;
    };
    await expect(enforceUiScope(123, request, "designer")).rejects.toThrow(
      "PR changed",
    );
    expect(closed).toEqual([]);
  });

  it.each(["files", "tree"])(
    "fails closed on an incomplete %s response",
    async (incomplete) => {
      const mutations: string[] = [];
      const request = async <T>(path: string, method = "GET"): Promise<T> => {
        if (method !== "GET") {
          mutations.push(method);
          return {} as T;
        }
        if (path.includes("/files?per_page=100"))
          return (
            incomplete === "files"
              ? []
              : [{ filename: css, status: "modified" }]
          ) as T;
        if (path.includes("/git/trees/")) return { truncated: true, tree } as T;
        return pr as T;
      };
      await expect(enforceUiScope(123, request, "designer")).rejects.toThrow(
        "Incomplete",
      );
      expect(mutations).not.toContain("PATCH");
    },
  );

  it("reviews component redesigns spanning multiple file-list pages", async () => {
    const files = Array.from({ length: 101 }, (_, index) => ({
      filename: `web/components/ui-${index}.tsx`,
      status: "modified",
    }));
    const request = async <T>(path: string, method = "GET"): Promise<T> => {
      if (method !== "GET") return {} as T;
      if (path.includes("/files?per_page=100&page=1"))
        return files.slice(0, 100) as T;
      if (path.includes("/files?per_page=100&page=2"))
        return files.slice(100) as T;
      if (path.includes("/git/trees/"))
        return {
          truncated: false,
          tree: files.map((file) => ({
            path: file.filename,
            mode: "100644",
            type: "blob",
          })),
        } as T;
      return { ...pr, changed_files: files.length } as T;
    };
    expect(await enforceUiScope(123, request, "designer")).toBe(true);
  });

  it.each([
    ["designer", "honestytech/servinexa"],
    ["cmbuyamba", "cmbuyamba/servinexa"],
  ])(
    "does not exempt an unprotected owner PR update (%s, %s)",
    async (actor, headRepository) => {
      const mutations: string[] = [];
      const request = async <T>(path: string, method = "GET"): Promise<T> => {
        if (method !== "GET") {
          mutations.push(method);
          return {} as T;
        }
        if (path.includes("/files?"))
          return [{ filename: "apps/api/src/app.ts", status: "modified" }] as T;
        if (path.includes("/git/trees/"))
          return { truncated: false, tree } as T;
        return {
          ...pr,
          user: { login: "cmbuyamba" },
          head: { ...pr.head, repo: { full_name: headRepository } },
        } as T;
      };
      expect(await enforceUiScope(123, request, actor)).toBe(false);
      expect(mutations).toContain("PATCH");
    },
  );

  it("does not mutate a manually audited PR targeting another branch", async () => {
    const request = async <T>(_path: string, method = "GET"): Promise<T> => {
      expect(method).toBe("GET");
      return { ...pr, base: { ...pr.base, ref: "preview" } } as T;
    };
    expect(await enforceUiScope(123, request, "designer")).toBe(true);
  });
});

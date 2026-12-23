import { describe, expect, it } from "vitest";
import {
  auditOpenUiPrs,
  approvalEnvironment,
  changedTreeFiles,
  enforceUiScope,
  type GitTreeEntry,
  isUiPath,
  ownerContext,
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
    commits?: { sha: string; parents: { sha: string }[] }[];
    totalCommits?: number;
    commitTrees?: Record<string, GitTreeEntry[]>;
    attestations?: {
      context: string;
      state: string;
      creator: { id: number };
    }[];
    approvalSha?: string;
    comments?: { body: string | null; user: { id: number } | null }[];
  } = {},
) {
  const mutations: { path: string; method: string; body: unknown }[] = [];
  const reads: string[] = [];
  const comments = [...(options.comments ?? [])];
  let prReads = 0;
  let approvalId = 0;
  const request = async <T>(
    path: string,
    method = "GET",
    body?: unknown,
  ): Promise<T> => {
    if (method !== "GET") {
      mutations.push({ path, method, body });
      if (path.endsWith("/comments"))
        comments.push({
          body: (body as { body: string }).body,
          user: { id: 41898282 },
        });
      const approval = body as { ref: string; environment: string };
      return (
        path.endsWith("/deployments")
          ? {
              id: ++approvalId,
              sha: options.approvalSha ?? approval.ref,
              environment: approval.environment,
            }
          : {}
      ) as T;
    }
    reads.push(path);
    if (path.includes("/issues/123/comments?")) {
      const page = Number(path.match(/page=(\d+)$/)?.[1] ?? 1);
      return comments.slice((page - 1) * 100, page * 100) as T;
    }
    if (path.includes("/commits/") && path.includes("/statuses?"))
      return (options.attestations ?? []) as T;
    if (path.includes("/branches-where-head"))
      return (
        options.ownerControlled
          ? [{ protected: true, commit: { sha: head } }]
          : []
      ) as T;
    if (path.includes("/compare/")) {
      const commits = options.commits ?? [
        { sha: head, parents: [{ sha: pr.base.sha }] },
      ];
      const page = Number(path.match(/page=(\d+)$/)?.[1] ?? 1);
      return {
        merge_base_commit: { sha: pr.base.sha },
        total_commits: options.totalCommits ?? commits.length,
        commits: commits.slice((page - 1) * 100, page * 100),
      } as T;
    }
    if (path.includes("/git/trees/")) {
      expect(path).toMatch(/^repos\/honestytech\/servinexa\/git\/trees\//);
      const base = path.includes(pr.base.sha);
      const sha = path.split("/git/trees/")[1]!.split("?")[0]!;
      return {
        truncated: options.truncated === (base ? "base" : "head"),
        tree: base
          ? (options.baseTree ?? [])
          : (options.commitTrees?.[sha] ??
            options.headTree ?? [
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
      "web/components/server/private.tsx",
      "admin-web/components/api/private.tsx",
      "web/components/nested/server/private.css",
      "admin-web/components/nested/api/private.jsx",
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
      expect(mutations.some((call) => call.path.includes("/pulls/"))).toBe(
        false,
      );
      if (!allowed)
        expect(
          mutations.find((call) => call.path.endsWith("/comments"))?.body,
        ).toMatchObject({
          body: expect.stringContaining(`Commit \`${head}\``),
        });
      const approval = mutations.find((call) =>
        call.path.endsWith("/deployments"),
      );
      if (allowed) {
        expect(approval?.body).toMatchObject({
          ref: head,
          environment: approvalEnvironment,
          task: "ui-scope-approval",
          auto_merge: false,
          required_contexts: [],
          production_environment: false,
        });
        expect(mutations.at(-1)?.body).toMatchObject({
          state: "success",
          auto_inactive: false,
        });
      } else expect(approval).toBeUndefined();
    },
  );

  it("does not close a PR when its head changes during review", async () => {
    const { request, mutations } = fixture({
      filename: "package.json",
      changedHead: true,
    });
    expect(await enforceUiScope(123, request)).toBe(false);
    expect(mutations.some((call) => call.path.includes("/pulls/"))).toBe(false);
  });

  it("posts rejection feedback only once for repeated audits of the same head and base", async () => {
    const { request, mutations } = fixture({ filename: "package.json" });
    expect(await enforceUiScope(123, request)).toBe(false);
    expect(await enforceUiScope(123, request)).toBe(false);
    expect(
      mutations.filter((call) => call.path.endsWith("/comments")),
    ).toHaveLength(1);
    expect(mutations.some((call) => call.path.includes("/deployments"))).toBe(
      false,
    );
  });

  it("finds existing rejection feedback beyond the first comments page", async () => {
    const { request, mutations, reads } = fixture({
      filename: "package.json",
      comments: [
        ...Array.from({ length: 100 }, () => ({
          body: "Unrelated feedback",
          user: { id: 41898282 },
        })),
        {
          body: `Commit \`${head}\` against base \`${pr.base.sha}\` is rejected by the UI-only contribution policy.`,
          user: { id: 41898282 },
        },
      ],
    });
    expect(await enforceUiScope(123, request)).toBe(false);
    expect(
      reads.some((path) => path.endsWith("comments?per_page=100&page=2")),
    ).toBe(true);
    expect(mutations).toEqual([]);
  });

  it.each([
    [12345, head, pr.base.sha],
    [41898282, "d".repeat(40), pr.base.sha],
    [41898282, head, "d".repeat(40)],
  ] as const)(
    "does not suppress feedback for another actor or snapshot (%s, %s, %s)",
    async (id, commentHead, commentBase) => {
      const { request, mutations } = fixture({
        filename: "package.json",
        comments: [
          {
            body: `Commit \`${commentHead}\` against base \`${commentBase}\` is rejected by the UI-only contribution policy.`,
            user: { id },
          },
        ],
      });
      expect(await enforceUiScope(123, request)).toBe(false);
      expect(
        mutations.filter((call) => call.path.endsWith("/comments")),
      ).toHaveLength(1);
    },
  );

  it.each(["base", "head"] as const)(
    "fails closed on an incomplete %s tree",
    async (incomplete) => {
      const { request, mutations } = fixture({ truncated: incomplete });
      await expect(enforceUiScope(123, request)).rejects.toThrow("Incomplete");
      expect(mutations.some((call) => call.path.includes("/pulls/"))).toBe(
        false,
      );
      expect(mutations.some((call) => call.path.includes("/deployments"))).toBe(
        false,
      );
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
      expect(mutations.some((call) => call.path.includes("/pulls/"))).toBe(
        false,
      );
      expect(mutations.some((call) => call.path.includes("/deployments"))).toBe(
        false,
      );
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
      expect(mutations.some((call) => call.path.includes("/pulls/"))).toBe(
        false,
      );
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

  it("rejects protected changes later reverted instead of caching a pass before main advances", async () => {
    const intermediate = "e".repeat(40);
    const protectedFile = { ...tree[0]!, path: "apps/api/src/app.ts" };
    const { request } = fixture({
      baseTree: [protectedFile],
      headTree: [protectedFile, ...tree],
      commits: [
        { sha: intermediate, parents: [{ sha: pr.base.sha }] },
        { sha: head, parents: [{ sha: intermediate }] },
      ],
      commitTrees: {
        [intermediate]: [{ ...protectedFile, sha: "d".repeat(40) }],
      },
    });
    expect(await enforceUiScope(123, request)).toBe(false);
  });

  it("checks every merge parent, not only the first-parent or final diff", async () => {
    const otherParent = "e".repeat(40);
    const protectedFile = { ...tree[0]!, path: "apps/api/src/app.ts" };
    const { request } = fixture({
      baseTree: [protectedFile],
      headTree: [protectedFile, ...tree],
      commits: [
        { sha: head, parents: [{ sha: pr.base.sha }, { sha: otherParent }] },
      ],
      commitTrees: {
        [otherParent]: [{ ...protectedFile, sha: "d".repeat(40) }],
      },
    });
    expect(await enforceUiScope(123, request)).toBe(false);
  });

  it("allows UI-only history across paginated immutable commit lists", async () => {
    const commits = Array.from({ length: 101 }, (_, index) => ({
      sha: index === 100 ? head : (index + 1).toString(16).padStart(40, "0"),
      parents: [
        {
          sha: index === 0 ? pr.base.sha : index.toString(16).padStart(40, "0"),
        },
      ],
    }));
    const { request, reads } = fixture({ commits });
    expect(await enforceUiScope(123, request)).toBe(true);
    expect(
      reads.some(
        (path) => path.includes("/compare/") && path.endsWith("page=2"),
      ),
    ).toBe(true);
  });

  it("fails closed when commit history is incomplete", async () => {
    const { request } = fixture({ totalCommits: 2 });
    await expect(enforceUiScope(123, request)).rejects.toThrow(
      "Incomplete commit history",
    );
  });

  it("bounds tree memory and fails closed before excessive history inspection", async () => {
    const commits = Array.from({ length: 201 }, (_, index) => ({
      sha: index === 200 ? head : (index + 1).toString(16).padStart(40, "0"),
      parents: [
        {
          sha: index === 0 ? pr.base.sha : index.toString(16).padStart(40, "0"),
        },
      ],
    }));
    const { request, mutations, reads } = fixture({ commits });
    const cache = new Map<string, Promise<GitTreeEntry[]>>();
    await expect(enforceUiScope(123, request, true, cache)).rejects.toThrow(
      "Inspection budget exceeded",
    );
    expect(cache.size).toBeLessThanOrEqual(16);
    expect(reads.filter((path) => path.includes("/git/trees/"))).toHaveLength(
      200,
    );
    expect(mutations.some((call) => call.path.includes("/deployments"))).toBe(
      false,
    );
  });

  it("uses independent approval records without capped statuses or ambiguous Actions check suites", async () => {
    const { request, mutations } = fixture({
      attestations: [
        { context: ownerContext, state: "success", creator: { id: 41898282 } },
      ],
    });
    expect(await enforceUiScope(123, request)).toBe(true);
    expect(await enforceUiScope(123, request)).toBe(true);
    for (const id of [1, 2])
      expect(
        mutations.find((call) =>
          call.path.endsWith(`/deployments/${id}/statuses`),
        )?.body,
      ).toMatchObject({ state: "success", auto_inactive: false });
    expect(mutations.some((call) => call.path.includes("/statuses/"))).toBe(
      false,
    );
    expect(mutations.some((call) => call.path.includes("/check-runs"))).toBe(
      false,
    );
  });

  it("does not approve a mismatched deployment head", async () => {
    const { request, mutations } = fixture({ approvalSha: "f".repeat(40) });
    await expect(enforceUiScope(123, request)).rejects.toThrow(
      "Invalid scope approval",
    );
    expect(
      mutations.some((call) => /\/deployments\/\d+\/statuses$/.test(call.path)),
    ).toBe(false);
  });

  it("retries a rejected shared tree for the next PR instead of poisoning the batch cache", async () => {
    const { request: api, mutations } = fixture();
    let baseReads = 0;
    const request = async <T>(
      path: string,
      method = "GET",
      body?: unknown,
    ): Promise<T> => {
      if (path.includes("/pulls?")) return [pr, { ...pr, number: 124 }] as T;
      if (path.includes(`/git/trees/${pr.base.sha}`) && ++baseReads === 1)
        throw new Error("Temporary tree API outage");
      return api<T>(path, method, body);
    };
    expect(await auditOpenUiPrs(request)).toBe(false);
    expect(baseReads).toBe(2);
    expect(mutations.at(-1)?.body).toMatchObject({
      state: "success",
      auto_inactive: false,
    });
  });

  it.each([false, true])(
    "refreshes later PRs after a rejection/API error without repeating feedback (%s)",
    async (apiError) => {
      const other = "e".repeat(40);
      const { request: api, mutations } = fixture({
        filename: "package.json",
        ...(apiError ? { truncated: "head" as const } : {}),
      });
      const request = async <T>(
        path: string,
        method = "GET",
        body?: unknown,
      ): Promise<T> => {
        if (path.includes("/pulls?"))
          return [pr, { ...pr, number: 124, head: { sha: other } }] as T;
        if (path.includes("/pulls/")) throw new Error("PR unavailable");
        if (path.includes(`/commits/${other}/branches-where-head`))
          return [{ protected: true, commit: { sha: other } }] as T;
        return api<T>(path, method, body);
      };
      expect(await auditOpenUiPrs(request)).toBe(false);
      expect(
        mutations.find(
          (call) =>
            call.path.endsWith("/deployments") &&
            (call.body as { ref: string }).ref === other,
        ),
      ).toBeDefined();
      expect(mutations.at(-1)?.body).toMatchObject({ state: "success" });
      expect(mutations.some((call) => call.path.endsWith("/comments"))).toBe(
        false,
      );
    },
  );

  it("retains verified owner publication after its branch moves or is deleted", async () => {
    const { request, mutations, reads } = fixture({
      filename: "apps/api/src/app.ts",
      attestations: [
        { context: ownerContext, state: "success", creator: { id: 41898282 } },
      ],
    });
    expect(await enforceUiScope(123, request)).toBe(true);
    expect(reads.some((path) => path.includes("/branches-where-head"))).toBe(
      false,
    );
    expect(mutations.at(-1)?.body).toMatchObject({ state: "success" });
  });

  it.each([
    { context: ownerContext, state: "success", creator: { id: 123 } },
    { context: ownerContext, state: "failure", creator: { id: 41898282 } },
    { context: "unrelated", state: "success", creator: { id: 41898282 } },
  ])(
    "does not accept an invalid or forged owner attestation: %j",
    async (attestation) => {
      const { request } = fixture({
        filename: "apps/api/src/app.ts",
        attestations: [attestation],
      });
      expect(await enforceUiScope(123, request)).toBe(false);
    },
  );

  it.each([
    [css, true],
    ["apps/api/src/app.ts", false],
  ])(
    "audits non-main PRs without granting a main approval (%s)",
    async (filename, allowed) => {
      const { request, mutations } = fixture({ filename, baseRef: "preview" });
      expect(await enforceUiScope(123, request)).toBe(allowed);
      expect(mutations.some((call) => call.path.includes("/pulls/"))).toBe(
        false,
      );
      expect(mutations.some((call) => call.path.includes("/deployments"))).toBe(
        false,
      );
    },
  );
});

import { pathToFileURL } from "node:url";

export const policyOwner = "cmbuyamba";
export const approvalEnvironment = "ui-contribution-scope";
export const ownerContext = "Servinexa owner-controlled content";
const repository = "honestytech/servinexa";
const actionsBotId = 41898282;

interface PullRequest {
  number: number;
  state: string;
  head: { sha: string };
  base: { sha: string; ref: string };
}

interface ChangedFile {
  filename: string;
  previous_filename?: string;
  status: string;
}

interface TreeEntry {
  path: string;
  mode: string;
  type: string;
}

export interface GitTreeEntry extends TreeEntry {
  sha: string;
}

interface ComparedCommit {
  sha: string;
  parents: { sha: string }[];
}

type Request = <T>(path: string, method?: string, body?: unknown) => Promise<T>;
type TreeCache = Map<string, Promise<GitTreeEntry[]>>;

export function changedTreeFiles(
  base: GitTreeEntry[],
  head: GitTreeEntry[],
): ChangedFile[] {
  const files = (entries: GitTreeEntry[]) =>
    new Map(
      entries
        .filter((entry) => entry.type !== "tree")
        .map((entry) => {
          if (!/^[a-f0-9]{40}$/.test(entry.sha))
            throw new Error("Incomplete tree object");
          return [entry.path, entry] as const;
        }),
    );
  const before = files(base);
  const after = files(head);
  return [...new Set([...before.keys(), ...after.keys()])]
    .sort()
    .flatMap((filename) => {
      const old = before.get(filename);
      const next = after.get(filename);
      if (
        old?.sha === next?.sha &&
        old?.mode === next?.mode &&
        old?.type === next?.type
      )
        return [];
      return [
        { filename, status: !next ? "removed" : !old ? "added" : "modified" },
      ];
    });
}

export function isUiPath(path: string): boolean {
  if (path.split("/").some((part) => !part || part === "." || part === "..")) {
    return false;
  }
  if (
    /^(?:web|admin-web)\/(?:app|components)\/(?:.*\/)?(?:api|server)(?:\/|$)/.test(
      path,
    ) ||
    /\.server\.[^/]+$/.test(path) ||
    (/^(?:web|admin-web)\/app\//.test(path) &&
      /\/(?:route|middleware|instrumentation|(?:opengraph-image|twitter-image|icon|apple-icon)\d?|sitemap|robots|manifest)\.[jt]sx?$/.test(
        path,
      ))
  ) {
    return false;
  }
  return (
    /^(?:web|admin-web)\/(?:app|components)\/.+\.(?:tsx|jsx|css)$/.test(path) ||
    /^(?:web|admin-web)\/tests\/.+\.test\.tsx$/.test(path) ||
    [
      "web/public/servinexa-widget.css",
      "web/public/servinexa-widget.js",
    ].includes(path) ||
    /^web\/public\/images\/.+\.(?:png|jpe?g|webp|gif|avif)$/.test(path)
  );
}

export function scopeViolations(
  files: ChangedFile[],
  tree: TreeEntry[],
): string[] {
  const entries = new Map(tree.map((entry) => [entry.path, entry]));
  return files.flatMap((file) => {
    if (
      !isUiPath(file.filename) ||
      !["added", "modified", "removed", "renamed"].includes(file.status) ||
      (file.status === "renamed" &&
        (!file.previous_filename || !isUiPath(file.previous_filename)))
    ) {
      return [file.filename];
    }
    if (file.status !== "removed") {
      const entry = entries.get(file.filename);
      if (entry?.mode !== "100644" || entry.type !== "blob") {
        return [file.filename];
      }
    }
    return [];
  });
}

function snapshot(pr: PullRequest): string {
  return JSON.stringify([pr.head.sha, pr.base.sha, pr.base.ref]);
}

async function hasOwnerAttestation(
  prefix: string,
  sha: string,
  request: Request,
): Promise<boolean> {
  for (let page = 1; ; page++) {
    const statuses = await request<
      {
        context: string;
        state: string;
        creator: { id: number } | null;
      }[]
    >(`${prefix}/commits/${sha}/statuses?per_page=100&page=${page}`);
    if (
      statuses.some(
        (status) =>
          status.context === ownerContext &&
          status.state === "success" &&
          status.creator?.id === actionsBotId,
      )
    )
      return true;
    if (statuses.length < 100) return false;
  }
}

async function hasRejectionFeedback(
  prefix: string,
  number: number,
  marker: string,
  request: Request,
): Promise<boolean> {
  for (let page = 1; ; page++) {
    const comments = await request<
      { body: string | null; user: { id: number } | null }[]
    >(`${prefix}/issues/${number}/comments?per_page=100&page=${page}`);
    if (
      comments.some(
        (comment) =>
          comment.user?.id === actionsBotId && comment.body?.startsWith(marker),
      )
    )
      return true;
    if (comments.length < 100) return false;
  }
}

export async function enforceUiScope(
  number: number,
  request: Request,
  postFeedback = true,
  trees: TreeCache = new Map(),
  listedPr?: PullRequest,
): Promise<boolean> {
  if (!Number.isSafeInteger(number) || number < 1)
    throw new Error("Invalid PR number");
  const prefix = `repos/${repository}`;
  const prPath = `${prefix}/pulls/${number}`;
  const pr = listedPr ?? (await request<PullRequest>(prPath));
  if (pr.number !== number) throw new Error("Invalid PR snapshot");
  if (!/^[a-f0-9]{40}$/.test(pr.head.sha)) throw new Error("Invalid PR head");
  if (!/^[a-f0-9]{40}$/.test(pr.base.sha)) throw new Error("Invalid PR base");
  const statusPath = `${prefix}/statuses/${pr.head.sha}`;
  const approve = async () => {
    if (pr.base.ref !== "main") return;
    const deployment = await request<{
      id: number;
      sha: string;
      environment: string;
    }>(`${prefix}/deployments`, "POST", {
      ref: pr.head.sha,
      task: "ui-scope-approval",
      auto_merge: false,
      required_contexts: [],
      environment: approvalEnvironment,
      description: "UI scope approval only; no application release",
      production_environment: false,
      transient_environment: true,
      payload: { base_sha: pr.base.sha },
    });
    if (
      !Number.isSafeInteger(deployment.id) ||
      deployment.id < 1 ||
      deployment.sha !== pr.head.sha ||
      deployment.environment !== approvalEnvironment
    )
      throw new Error("Invalid scope approval");
    await request(`${prefix}/deployments/${deployment.id}/statuses`, "POST", {
      state: "success",
      auto_inactive: false,
      description: "Verified UI-only history or owner-controlled publication",
    });
  };
  let ownerControlled = await hasOwnerAttestation(prefix, pr.head.sha, request);
  if (!ownerControlled) {
    const originHeads = await request<
      { protected: boolean; commit: { sha: string } }[]
    >(`${prefix}/commits/${pr.head.sha}/branches-where-head?per_page=100`);
    ownerControlled = originHeads.some(
      (branch) => branch.protected && branch.commit.sha === pr.head.sha,
    );
    if (ownerControlled)
      await request(statusPath, "POST", {
        state: "success",
        context: ownerContext,
        description:
          "Verified publication to an owner-only protected origin branch",
      });
  }
  let violations: string[] = [];
  if (!ownerControlled) {
    const comparePath = `${prefix}/compare/${pr.base.sha}...${pr.head.sha}?per_page=100&page=`;
    const comparison = await request<{
      merge_base_commit: { sha: string };
      total_commits: number;
      commits: ComparedCommit[];
    }>(`${comparePath}1`);
    const base = comparison.merge_base_commit.sha;
    if (!/^[a-f0-9]{40}$/.test(base)) throw new Error("Invalid merge base");
    let treeRequests = 0;
    const readTree = (sha: string): Promise<GitTreeEntry[]> => {
      if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("Invalid commit");
      let tree = trees.get(sha);
      if (!tree) {
        if (++treeRequests > 200)
          throw new Error(
            "Inspection budget exceeded; squash UI branch history",
          );
        tree = request<{ truncated: boolean; tree: GitTreeEntry[] }>(
          `${prefix}/git/trees/${sha}?recursive=1`,
        )
          .then((result) => {
            if (result.truncated) throw new Error("Incomplete Git tree");
            return result.tree;
          })
          .catch((error: unknown) => {
            if (trees.get(sha) === tree) trees.delete(sha);
            throw error;
          });
        trees.set(sha, tree);
        if (trees.size > 16) trees.delete(trees.keys().next().value!);
      } else {
        trees.delete(sha);
        trees.set(sha, tree);
      }
      return tree;
    };
    const [baseTree, headTree] = await Promise.all([
      readTree(base),
      readTree(pr.head.sha),
    ]);
    violations = scopeViolations(
      changedTreeFiles(baseTree, headTree),
      headTree,
    );
    if (!violations.length) {
      const total = comparison.total_commits;
      if (!Number.isSafeInteger(total) || total < 0)
        throw new Error("Incomplete commit history");
      if (total > 1000)
        throw new Error("Inspection budget exceeded; squash UI branch history");
      const commits = new Map<string, ComparedCommit>();
      const addCommits = (batch: ComparedCommit[]) => {
        if (!batch.length || batch.length > 100)
          throw new Error("Incomplete commit history");
        for (const commit of batch) {
          if (!/^[a-f0-9]{40}$/.test(commit.sha) || commits.has(commit.sha))
            throw new Error("Incomplete commit history");
          commits.set(commit.sha, commit);
        }
      };
      if (total) addCommits(comparison.commits);
      for (let page = 2; commits.size < total; page++) {
        const batch = await request<{ commits: ComparedCommit[] }>(
          `${comparePath}${page}`,
        );
        addCommits(batch.commits);
      }
      if (
        commits.size !== total ||
        (total > 0 && !commits.has(pr.head.sha)) ||
        (total === 0 && (comparison.commits.length || base !== pr.head.sha))
      )
        throw new Error("Incomplete commit history");
      for (const commit of commits.values()) {
        if (!commit.parents.length)
          throw new Error("Unverifiable commit ancestry");
        const currentTree = await readTree(commit.sha);
        for (const parent of commit.parents) {
          const parentTree = await readTree(parent.sha);
          violations = scopeViolations(
            changedTreeFiles(parentTree, currentTree),
            currentTree,
          );
          if (violations.length) break;
        }
        if (violations.length) break;
      }
    }
  }
  if (violations.length) {
    const marker = `Commit \`${pr.head.sha}\` against base \`${pr.base.sha}\` is rejected by the UI-only contribution policy.`;
    const current =
      postFeedback &&
      !(await hasRejectionFeedback(prefix, number, marker, request))
        ? await request<PullRequest>(prPath)
        : undefined;
    if (current?.state === "open" && snapshot(current) === snapshot(pr)) {
      const paths = violations
        .slice(0, 20)
        .map((path) => `    ${JSON.stringify(path)}`)
        .join("\n");
      await request(`${prefix}/issues/${number}/comments`, "POST", {
        body: `${marker} This inspection grants no scope approval. Main's strict up-to-date CI also prevents reusing an old head's approval after a policy update.\n\nOnly @${policyOwner} is exempt through verified protected-origin content. Other contributors may change Studio/Admin UI components, pages, styles, UI component tests and approved static images. Every introduced commit must be UI-only against every parent, not just the final diff. Backend, infrastructure, auth/data libraries, contracts, payments, dependencies, CI and deployment are owner-only. Symlinks and executable files are not allowed.\n\nOut-of-scope changes:\n\n${paths}\n\nRemove protected edits from the branch history, using rebase/squash if needed. Owner-controlled backend or infrastructure changes must be submitted separately from protected origin branches.`,
      });
    }
    return false;
  }
  await approve();
  return true;
}

export async function auditOpenUiPrs(request: Request): Promise<boolean> {
  let passed = true;
  const trees: TreeCache = new Map();
  for (let page = 1; ; page++) {
    const prs = await request<PullRequest[]>(
      `repos/${repository}/pulls?state=open&base=main&per_page=100&page=${page}`,
    );
    for (const pr of prs) {
      try {
        passed =
          (await enforceUiScope(pr.number, request, false, trees, pr)) &&
          passed;
      } catch (error) {
        passed = false;
        console.error(
          `PR ${pr.number}: ${error instanceof Error ? error.message : "Scope could not be verified"}`,
        );
      }
    }
    if (prs.length < 100) return passed;
  }
}

async function main(): Promise<void> {
  if (process.env.GITHUB_REPOSITORY !== repository)
    throw new Error("Unexpected repository");
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("GitHub token is required");
  const request: Request = async <T>(
    path: string,
    method = "GET",
    body?: unknown,
  ) => {
    const response = await fetch(`https://api.github.com/${path}`, {
      method,
      redirect: "error",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: body === undefined ? null : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok)
      throw new Error(`GitHub policy request failed: HTTP ${response.status}`);
    return (await response.json()) as T;
  };
  const passed = process.env.PR_NUMBER
    ? await enforceUiScope(Number(process.env.PR_NUMBER), request)
    : await auditOpenUiPrs(request);
  if (!passed) process.exitCode = 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main().catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "UI scope enforcement failed",
    );
    process.exitCode = 1;
  });
}

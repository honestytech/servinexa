import { pathToFileURL } from "node:url";

export const policyOwner = "cmbuyamba";
export const policyContext = "UI-only contribution scope";
const repository = "honestytech/servinexa";
const maximumFiles = 100;

interface PullRequest {
  number: number;
  state: string;
  user: { login: string };
  changed_files: number;
  head: { sha: string; repo: { full_name: string } | null };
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

type Request = <T>(path: string, method?: string, body?: unknown) => Promise<T>;

export function isPresentationPath(path: string): boolean {
  if (path.split("/").some((part) => !part || part === "." || part === "..")) {
    return false;
  }
  return (
    /^web\/app\/styles\/.+\.css$/.test(path) ||
    [
      "web/app/globals.css",
      "web/app/studio/studio.css",
      "web/public/servinexa-widget.css",
    ].includes(path) ||
    /^admin-web\/(?:app|components)\/.+\.module\.css$/.test(path) ||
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
      !isPresentationPath(file.filename) ||
      !["added", "modified", "removed", "renamed"].includes(file.status) ||
      (file.status === "renamed" &&
        (!file.previous_filename ||
          !isPresentationPath(file.previous_filename)))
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
  return JSON.stringify([
    pr.state,
    pr.user.login,
    pr.head.sha,
    pr.base.sha,
    pr.base.ref,
  ]);
}

export async function enforceUiScope(
  number: number,
  request: Request,
): Promise<boolean> {
  if (!Number.isSafeInteger(number) || number < 1)
    throw new Error("Invalid PR number");
  const prefix = `repos/${repository}`;
  const prPath = `${prefix}/pulls/${number}`;
  const pr = await request<PullRequest>(prPath);
  if (!/^[a-f0-9]{40}$/.test(pr.head.sha)) throw new Error("Invalid PR head");
  const statusPath = `${prefix}/statuses/${pr.head.sha}`;
  const status = (state: string, description: string) =>
    request(statusPath, "POST", { state, context: policyContext, description });
  await status(
    "pending",
    "Checking the owner exception and presentation-only scope",
  );
  try {
    let violations: string[] = [];
    if (pr.user.login.toLowerCase() !== policyOwner) {
      if (pr.changed_files > maximumFiles) {
        violations = ["PR exceeds the 100-file presentation review limit"];
      } else {
        const files = await request<ChangedFile[]>(
          `${prPath}/files?per_page=100`,
        );
        if (files.length !== pr.changed_files)
          throw new Error("Incomplete PR file list");
        const headRepository = pr.head.repo?.full_name;
        if (
          !headRepository ||
          !/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(headRepository)
        ) {
          throw new Error("PR head repository is unavailable");
        }
        const tree = await request<{ truncated: boolean; tree: TreeEntry[] }>(
          `repos/${headRepository}/git/trees/${pr.head.sha}?recursive=1`,
        );
        if (tree.truncated) throw new Error("Incomplete head tree");
        violations = scopeViolations(files, tree.tree);
      }
    }
    const current = await request<PullRequest>(prPath);
    if (snapshot(current) !== snapshot(pr))
      throw new Error("PR changed during scope review");
    if (violations.length) {
      await status(
        "failure",
        "Rejected: changes exceed presentation-only scope",
      );
      if (pr.state === "open") {
        const paths = violations
          .slice(0, 20)
          .map((path) => `    ${JSON.stringify(path)}`)
          .join("\n");
        await request(`${prefix}/issues/${number}/comments`, "POST", {
          body: `This PR is rejected by the UI-only contribution policy.\n\nOnly @${policyOwner} is exempt. Other contributors may change approved CSS and static raster images only; React/TypeScript, behavior, APIs, authentication, payments, data, dependencies, CI and deployment are owner-only. Symlinks and executable files are not allowed.\n\nOut-of-scope changes:\n\n${paths}\n\nSubmit a new presentation-only PR. The owner must author any broader changes separately.`,
        });
        const latest = await request<PullRequest>(prPath);
        if (snapshot(latest) !== snapshot(pr))
          throw new Error("PR changed before rejection");
        await request(prPath, "PATCH", { state: "closed" });
      }
      return false;
    }
    await status(
      "success",
      pr.user.login.toLowerCase() === policyOwner
        ? "Repository owner is exempt from the UI-only scope restriction"
        : "Presentation-only paths; owner approval and normal CI are still required",
    );
    return true;
  } catch (error) {
    await status(
      "failure",
      "Scope could not be verified; merging remains blocked",
    );
    throw error;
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
  const passed = await enforceUiScope(Number(process.env.PR_NUMBER), request);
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

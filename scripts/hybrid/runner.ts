import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson, digest, parseJson } from "@servinexa/contracts";
import {
  admitHybridRelease,
  authorizeHybridExecution,
  HYBRID_ABI,
  safeStateSummary,
  TransitionEngine,
  updateHybridAuthority,
  type HybridAuthority,
  type HybridEnrollment,
  type HybridEnvelope,
  type HybridPayload,
  type HybridRelease,
  type HybridState,
  type TransitionOutcome,
} from "@servinexa/runtime";
import { loadHybridTrust, type HybridTrustFile } from "./crypto.ts";
import { fileInventory, hashBytes } from "./package.ts";

type Installation = {
  version: 1;
  enrollment: HybridEnvelope<HybridEnrollment>;
  state: HybridState;
  payload: HybridPayload | null;
  checkpoint: { releaseDigest: string; outcome: TransitionOutcome } | null;
};
const MAX_FILE = 1024 * 1024;
function read<T>(path: string): T {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > MAX_FILE)
    throw new Error("Invalid or oversized local input");
  return parseJson(readFileSync(path, "utf8")) as T;
}
function persist(path: string, installation: Installation) {
  const next = `${path}.next`;
  const fd = openSync(next, "wx", 0o600);
  try {
    writeFileSync(fd, canonicalJson(installation, false));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(next, path);
  const dir = openSync(dirname(path), "r");
  try {
    fsyncSync(dir);
  } finally {
    closeSync(dir);
  }
}
function packageIntegrity(root: string, expected: string) {
  if (Number(process.versions.node.split(".")[0]) !== 26)
    throw new Error("Node 26 required");
  const manifestPath = join(root, "runtime-manifest.json");
  const text = readFileSync(manifestPath, "utf8");
  if (hashBytes(text) !== expected)
    throw new Error("Runtime package digest mismatch");
  const manifest = JSON.parse(text);
  if (
    manifest.kind !== "servinexa.runtime-package/1" ||
    manifest.abi !== HYBRID_ABI ||
    manifest.nodeMajor !== 26
  )
    throw new Error("Incompatible Runtime package");
  const actual = fileInventory(root);
  delete actual["runtime-manifest.json"];
  if (canonicalJson(actual, false) !== canonicalJson(manifest.files, false))
    throw new Error("Runtime package file integrity mismatch");
}

/** Local file transfer only. No listener, polling, provider calls or secret export. */
export function runHybrid(args: string[], packageRoot: string) {
  const [command, trustPath, statePath, ...inputs] = args;
  if (!command || !trustPath || !statePath)
    throw new Error(
      "Usage: runner.ts enroll|refresh|install|start|step|status <public-trust.json> <state.json> [input files]",
    );
  const trust = loadHybridTrust(read<HybridTrustFile>(trustPath));
  packageIntegrity(packageRoot, trust.runtimeDigest);
  const stateFile = resolve(statePath);
  if (stateFile.startsWith(resolve(packageRoot) + "/"))
    throw new Error("Keep mutable state outside immutable package");
  const lock = `${stateFile}.lock`;
  mkdirSync(lock, { mode: 0o700 });
  try {
    if (existsSync(`${stateFile}.next`))
      throw new Error("Interrupted write: operator recovery required");
    const now = Math.floor(Date.now() / 1000);
    let installation: Installation;
    if (command === "enroll") {
      if (existsSync(stateFile) || inputs.length !== 2)
        throw new Error("Enrollment requires fresh state and two signed files");
      const enrolled = read<HybridEnvelope<HybridEnrollment>>(inputs[0]!);
      const authority = read<HybridEnvelope<HybridAuthority>>(inputs[1]!);
      installation = {
        version: 1,
        enrollment: enrolled,
        state: updateHybridAuthority(enrolled, authority, null, trust, now),
        payload: null,
        checkpoint: null,
      };
    } else {
      installation = read<Installation>(stateFile);
      if (installation.version !== 1)
        throw new Error("Unsupported installation state");
      if (command === "refresh" && inputs.length === 1) {
        // Persist revocations even when they disable the currently active release.
        installation.state = updateHybridAuthority(
          installation.enrollment,
          read<HybridEnvelope<HybridAuthority>>(inputs[0]!),
          installation.state,
          trust,
          now,
        );
      } else if (command === "install" && inputs.length === 2) {
        if (
          installation.checkpoint &&
          installation.checkpoint.outcome.status !== "completed"
        )
          throw new Error(
            "Finish or explicitly recover the pinned session before changing releases",
          );
        const release = read<HybridEnvelope<HybridRelease>>(inputs[0]!);
        const payload = read<HybridPayload>(inputs[1]!);
        installation.state = admitHybridRelease(
          installation.enrollment,
          installation.state,
          release,
          payload,
          trust,
          now,
        );
        installation.payload = payload;
        installation.checkpoint = null;
      } else if (["start", "step", "status"].includes(command)) {
        if (!installation.payload) throw new Error("No installed payload");
        installation.state = authorizeHybridExecution(
          installation.enrollment,
          installation.state,
          installation.payload,
          trust,
          now,
        );
        const releaseDigest = digest(installation.state.active);
        const engine = new TransitionEngine(installation.payload.experience);
        if (command === "start" && inputs.length === 0) {
          if (
            installation.checkpoint &&
            installation.checkpoint.outcome.status !== "completed"
          )
            throw new Error("Session already started");
          installation.checkpoint = {
            releaseDigest,
            outcome: engine.initialize({
              execution_id: `local-${releaseDigest}`,
            }),
          };
        } else if (command === "step" && inputs.length === 1) {
          const checkpoint = installation.checkpoint;
          if (
            !checkpoint ||
            checkpoint.releaseDigest !== releaseDigest ||
            checkpoint.outcome.status === "error" ||
            checkpoint.outcome.status === "completed"
          )
            throw new Error("No compatible active checkpoint");
          const outcome = engine.advance(
            checkpoint.outcome.state,
            read<unknown>(inputs[0]!),
          );
          if (outcome.status === "error") throw new Error("Transition refused");
          checkpoint.outcome = outcome;
        } else if (!(command === "status" && inputs.length === 0))
          throw new Error("Invalid command inputs");
      } else throw new Error("Invalid command or inputs");
    }
    persist(stateFile, installation);
    // No authored text, entered values or provider payloads leave this local runner.
    const outcome = installation.checkpoint?.outcome;
    return {
      command,
      releaseId: installation.state.active?.payload.releaseId ?? null,
      authoritySequence: installation.state.authority.payload.sequence,
      status: outcome?.status ?? "idle",
      ...(outcome?.state ? { state: safeStateSummary(outcome.state) } : {}),
    };
  } finally {
    rmdirSync(lock);
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const result = runHybrid(
      process.argv.slice(2),
      dirname(fileURLToPath(import.meta.url)),
    );
    console.log(canonicalJson(result, false));
  } catch {
    // Inputs and validation messages can contain authored or entered content.
    console.error(
      "Hybrid operation refused; inspect local policy and recovery state.",
    );
    process.exitCode = 1;
  }
}

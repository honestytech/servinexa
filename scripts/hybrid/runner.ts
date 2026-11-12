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
import { createPrivateKey, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { canonicalJson, digest, parseJson } from "@servinexa/contracts";
import {
  admitHybridRelease,
  authorizeHybridExecution,
  HYBRID_ABI,
  safeStateSummary,
  TransitionEngine,
  updateHybridAuthority,
  renewHybridEnrollment,
  type HybridAuthority,
  type HybridDeliveryRequest,
  type HybridRenewalBundle,
  type HybridEnrollment,
  type HybridEnvelope,
  type HybridPayload,
  type HybridRelease,
  type HybridState,
  type TransitionOutcome,
} from "@servinexa/runtime";
import { signResult, type InvocationResult } from "@servinexa/contracts";
import {
  actionConfiguration,
  actionEngineOptions,
  authorizeMachineAction,
  executeHybridAction,
  privateActionFile,
  prepareHybridAction,
  type HybridActionProof,
} from "./actions.ts";
import {
  loadHybridTrust,
  publicKeyId,
  signHybrid,
  type HybridTrustFile,
} from "./crypto.ts";
import { fileInventory, hashBytes } from "./package.ts";
import { retrieveHybrid } from "./retrieve.ts";

type Installation = {
  version: 1;
  enrollment: HybridEnvelope<HybridEnrollment>;
  state: HybridState;
  payload: HybridPayload | null;
  checkpoint: { releaseDigest: string; outcome: TransitionOutcome } | null;
  deliverySequence?: number;
  actionSequence?: number;
  actionAttempts?: Record<
    string,
    { requestDigest: string; result: InvocationResult | null }
  >;
  conversationUsage?: {
    eventId: string;
    executionId: string;
    releaseId: string;
    startedAt: number;
  }[];
};
const MAX_FILE = 1024 * 1024;
function read<T>(path: string): T {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > MAX_FILE)
    throw new Error("Invalid or oversized local input");
  return parseJson(readFileSync(path, "utf8")) as T;
}
function persist(path: string, installation: Installation) {
  const text = canonicalJson(installation, false);
  if (Buffer.byteLength(text) > MAX_FILE)
    throw new Error("Installation state capacity reached");
  const next = `${path}.next`;
  const fd = openSync(next, "wx", 0o600);
  try {
    writeFileSync(fd, text);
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
function context(trustPath: string, statePath: string, packageRoot: string) {
  const trust = loadHybridTrust(read<HybridTrustFile>(trustPath));
  packageIntegrity(packageRoot, trust.runtimeDigest);
  const stateFile = resolve(statePath);
  if (stateFile.startsWith(resolve(packageRoot) + "/"))
    throw new Error("Keep mutable state outside immutable package");
  return { trust, stateFile, lock: `${stateFile}.lock` };
}
function installed(stateFile: string) {
  if (existsSync(`${stateFile}.next`))
    throw new Error("Interrupted write: operator recovery required");
  const installation = read<Installation>(stateFile);
  if (
    installation.version !== 1 ||
    !Number.isSafeInteger(installation.deliverySequence ?? 0) ||
    (installation.deliverySequence ?? 0) < 0
  )
    throw new Error("Unsupported installation state");
  return installation;
}
function hasSession(installation: Installation) {
  return (
    installation.checkpoint &&
    installation.checkpoint.outcome.status !== "completed"
  );
}
function renew(
  installation: Installation,
  bundle: HybridRenewalBundle,
  trust: ReturnType<typeof loadHybridTrust>,
  now: number,
) {
  const previousDigest = digest(installation.state.active);
  const next = renewHybridEnrollment(
    installation.enrollment,
    installation.state,
    bundle,
    trust,
    now,
  );
  if (installation.checkpoint) {
    if (installation.checkpoint.releaseDigest !== previousDigest)
      throw new Error("Incompatible renewal checkpoint");
    installation.checkpoint.releaseDigest = digest(next.active);
  }
  installation.enrollment = bundle.enrollment;
  installation.state = next;
}

/** Reserve before sending; persist stop authority before considering a release. */
export async function synchronizeHybrid(
  args: string[],
  packageRoot: string,
  retrieve = retrieveHybrid,
) {
  const [trustPath, statePath, origin, privateKeyPath, caPath] = args;
  if (!trustPath || !statePath || !origin || !privateKeyPath || args.length > 5)
    throw new Error(
      "Usage: sync.ts <public-trust.json> <state.json> <https-origin> <runtime-private-key.pem> [ca.pem]",
    );
  const { trust, stateFile, lock } = context(trustPath, statePath, packageRoot);
  mkdirSync(lock, { mode: 0o700 });
  try {
    const installation = installed(stateFile);
    const keyStat = lstatSync(privateKeyPath);
    if (
      !keyStat.isFile() ||
      keyStat.size > 8192 ||
      (keyStat.mode & 0o077) !== 0 ||
      resolve(privateKeyPath).startsWith(resolve(packageRoot) + "/")
    )
      throw new Error("Runtime key requires a private external file");
    const key = createPrivateKey(readFileSync(privateKeyPath));
    const now = Math.floor(Date.now() / 1000);
    const sequence = (installation.deliverySequence ?? 0) + 1;
    if (
      !Number.isSafeInteger(sequence) ||
      now < installation.state.lastNow ||
      digest(installation.enrollment) !== installation.state.enrollmentDigest
    )
      throw new Error("Invalid delivery sequence, enrollment or clock");
    const envelope = signHybrid<HybridDeliveryRequest>(
      {
        kind: "servinexa.delivery-request/1",
        scope: trust.scope,
        enrollmentId: installation.enrollment.payload.enrollmentId,
        sequence,
        issuedAt: now,
        expiresAt: now + 60,
      },
      key,
    );
    let ca: Buffer | undefined;
    if (caPath) {
      const stat = lstatSync(caPath);
      if (!stat.isFile() || stat.size > MAX_FILE)
        throw new Error("Invalid CA file");
      ca = readFileSync(caPath);
    }
    installation.deliverySequence = sequence;
    persist(stateFile, installation);
    const delivery = await retrieve(origin, envelope, ca);
    if (
      !delivery ||
      ![
        "authority,enrollment,payload,release",
        "authority,enrollment,payload,release,renewals",
      ].includes(Object.keys(delivery).sort().join(","))
    )
      throw new Error("Unexpected delivery enrollment or fields");
    const admittedAt = Math.floor(Date.now() / 1000);
    if (delivery.renewals !== undefined) {
      if (!Array.isArray(delivery.renewals) || delivery.renewals.length > 8)
        throw new Error("Invalid hybrid renewal chain");
      for (const bundle of delivery.renewals) {
        if (
          bundle.authorization.payload.previousEnrollmentDigest ===
          digest(installation.enrollment)
        ) {
          renew(installation, bundle, trust, admittedAt);
          persist(stateFile, installation);
        }
      }
    }
    if (digest(delivery.enrollment) !== digest(installation.enrollment))
      throw new Error("Unexpected delivery enrollment");
    installation.state = updateHybridAuthority(
      installation.enrollment,
      delivery.authority,
      installation.state,
      trust,
      admittedAt,
    );
    persist(stateFile, installation);
    let releaseStatus:
      "no-release" | "unchanged" | "installed" | "session-pinned" =
      "no-release";
    if (delivery.release !== null) {
      if (!delivery.payload) throw new Error("Missing delivered payload");
      if (digest(delivery.release) === digest(installation.state.active)) {
        authorizeHybridExecution(
          installation.enrollment,
          installation.state,
          delivery.payload,
          trust,
          admittedAt,
        );
        releaseStatus = "unchanged";
      } else {
        const next = admitHybridRelease(
          installation.enrollment,
          installation.state,
          delivery.release,
          delivery.payload,
          trust,
          admittedAt,
        );
        if (hasSession(installation)) releaseStatus = "session-pinned";
        else {
          installation.state = next;
          installation.payload = delivery.payload;
          installation.checkpoint = null;
          persist(stateFile, installation);
          releaseStatus = "installed";
        }
      }
    } else if (delivery.payload !== null)
      throw new Error("Unexpected payload without release");
    return {
      command: "sync",
      deliverySequence: sequence,
      authoritySequence: installation.state.authority.payload.sequence,
      releaseId: installation.state.active?.payload.releaseId ?? null,
      releaseStatus,
    };
  } finally {
    rmdirSync(lock);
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

/** Only explicit signed operator-machine authority; never a channel identity. */
export async function executeHybrid(
  args: string[],
  packageRoot: string,
  fixture?: { certificate: string },
) {
  const [trustPath, statePath, configurationPath, proofPath] = args;
  if (
    !trustPath ||
    !statePath ||
    !configurationPath ||
    !proofPath ||
    args.length !== 4
  )
    throw new Error(
      "Action execution requires trust, state, private configuration and machine proof",
    );
  const { trust, stateFile, lock } = context(trustPath, statePath, packageRoot);
  if (fixture && trust.scope.environment !== "sandbox")
    throw new Error("Loopback action transport is fixture-only");
  mkdirSync(lock, { mode: 0o700 });
  try {
    const installation = installed(stateFile);
    if (
      !installation.payload ||
      !installation.checkpoint ||
      installation.checkpoint.outcome.status !== "pending" ||
      installation.checkpoint.releaseDigest !==
        digest(installation.state.active)
    )
      throw new Error("No pinned pending action");
    const now = Math.floor(Date.now() / 1000);
    installation.state = authorizeHybridExecution(
      installation.enrollment,
      installation.state,
      installation.payload,
      trust,
      now,
    );
    const local = actionConfiguration(
      configurationPath,
      packageRoot,
      trust.scope,
      installation.payload,
    );
    const pending = installation.checkpoint.outcome;
    const request = pending.invocation;
    const previousSequence = installation.actionSequence ?? 0;
    if (!Number.isSafeInteger(previousSequence) || previousSequence < 0)
      throw new Error("Invalid machine sequence");
    const sequence = authorizeMachineAction(
      read<HybridActionProof>(proofPath),
      local,
      request,
      trust.scope,
      installation.enrollment.payload.enrollmentId,
      installation.checkpoint.releaseDigest,
      previousSequence,
      now,
    );
    const attempts = installation.actionAttempts ?? {};
    if (
      !attempts ||
      typeof attempts !== "object" ||
      Array.isArray(attempts) ||
      Object.keys(attempts).length > 1024
    )
      throw new Error("Invalid action ledger");
    let attempt = attempts[request.invocation_id];
    if (attempt && attempt.requestDigest !== digest(request))
      throw new Error("Conflicting hybrid action");
    const prepared = !attempt
      ? await prepareHybridAction(
          request,
          installation.payload,
          local,
          packageRoot,
          fixture,
        )
      : null;
    if (!attempt) {
      if (Object.keys(attempts).length === 1024)
        throw new Error("Hybrid action ledger capacity reached");
      attempt = { requestDigest: digest(request), result: null };
      attempts[request.invocation_id] = attempt;
    }
    installation.actionSequence = sequence;
    installation.actionAttempts = attempts;
    persist(stateFile, installation);
    if (prepared)
      attempt.result = await executeHybridAction(prepared, local.resultKey);
    if (!attempt.result) {
      attempt.result = signResult(
        {
          invocation_id: request.invocation_id,
          input_digest: request.input_digest,
          capability_digest: request.capability_digest,
          status: "unknown",
          outputs: {},
        },
        local.resultKey,
      );
    }
    persist(stateFile, installation);
    // A reply cannot extend expired execution authority while the network was pending.
    installation.state = authorizeHybridExecution(
      installation.enrollment,
      installation.state,
      installation.payload,
      trust,
      Math.floor(Date.now() / 1000),
    );
    const engine = new TransitionEngine(
      installation.payload.experience,
      actionEngineOptions(local, installation.payload),
    );
    const outcome = engine.acceptResult(pending.state, attempt.result);
    if (outcome.status === "error") throw new Error("Action result refused");
    installation.checkpoint.outcome = outcome;
    persist(stateFile, installation);
    return {
      command: "execute",
      status: outcome.status,
      invocationStatus: attempt.result.status,
      invocationId: request.invocation_id,
    };
  } finally {
    rmdirSync(lock);
  }
}

/** Local file transfer only. No listener, polling, provider calls or secret export. */
export function runHybrid(args: string[], packageRoot: string) {
  const [command, trustPath, statePath, ...inputs] = args;
  if (!command || !trustPath || !statePath)
    throw new Error(
      "Usage: runner.ts enroll|renew|refresh|install|start|step|status|authorize|execute|usage <public-trust.json> <state.json> [input files]",
    );
  const { trust, stateFile, lock } = context(trustPath, statePath, packageRoot);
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
      installation = installed(stateFile);
      if (command === "renew" && inputs.length === 1) {
        renew(installation, read<HybridRenewalBundle>(inputs[0]!), trust, now);
      } else if (command === "refresh" && inputs.length === 1) {
        // Persist revocations even when they disable the currently active release.
        installation.state = updateHybridAuthority(
          installation.enrollment,
          read<HybridEnvelope<HybridAuthority>>(inputs[0]!),
          installation.state,
          trust,
          now,
        );
      } else if (command === "install" && inputs.length === 2) {
        if (hasSession(installation))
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
      } else if (command === "usage" && inputs.length === 2) {
        if (!installation.payload) throw new Error("No installed usage scope");
        const local = actionConfiguration(
          inputs[0]!,
          packageRoot,
          trust.scope,
          installation.payload,
        );
        const key = createPrivateKey(
          privateActionFile(inputs[1]!, packageRoot, 8192),
        );
        const events = installation.conversationUsage ?? [];
        if (
          !Array.isArray(events) ||
          events.length > 256 ||
          new Set(events.map((event) => event.eventId)).size !== events.length
        )
          throw new Error("Invalid hybrid usage ledger");
        const report = signHybrid(
          {
            kind: "servinexa.hybrid-usage/1",
            scope: trust.scope,
            enrollmentId: installation.enrollment.payload.enrollmentId,
            metric: "conversation",
            purpose: "nonbillable-telemetry",
            events,
          },
          key,
        );
        if (report.keyId !== publicKeyId(local.key))
          throw new Error("Approved machine usage signer required");
        return {
          command,
          releaseId: installation.state.active?.payload.releaseId ?? null,
          authoritySequence: installation.state.authority.payload.sequence,
          status: "telemetry",
          report,
        };
      } else if (command === "authorize" && inputs.length === 2) {
        if (
          !installation.payload ||
          installation.checkpoint?.outcome.status !== "pending"
        )
          throw new Error(
            "Confirmation must produce a pinned pending action first",
          );
        installation.state = authorizeHybridExecution(
          installation.enrollment,
          installation.state,
          installation.payload,
          trust,
          now,
        );
        const local = actionConfiguration(
          inputs[0]!,
          packageRoot,
          trust.scope,
          installation.payload,
        );
        const key = createPrivateKey(
          privateActionFile(inputs[1]!, packageRoot, 8192),
        );
        const sequence = (installation.actionSequence ?? 0) + 1;
        if (!Number.isSafeInteger(sequence) || sequence < 1)
          throw new Error("Invalid action sequence");
        const request = installation.checkpoint.outcome.invocation;
        const proof = signHybrid(
          {
            kind: "servinexa.machine-action/1" as const,
            scope: trust.scope,
            enrollmentId: installation.enrollment.payload.enrollmentId,
            releaseDigest: installation.checkpoint.releaseDigest,
            invocationId: request.invocation_id,
            requestDigest: digest(request),
            sequence,
            issuedAt: now,
            expiresAt: now + 60,
          },
          key,
        );
        authorizeMachineAction(
          proof,
          local,
          request,
          trust.scope,
          installation.enrollment.payload.enrollmentId,
          digest(installation.state.active),
          installation.actionSequence ?? 0,
          now,
        );
        persist(stateFile, installation);
        return {
          command,
          releaseId: installation.state.active?.payload.releaseId ?? null,
          authoritySequence: installation.state.authority.payload.sequence,
          status: "pending",
          proof,
        };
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
        const hasActions = installation.payload.capabilities.length > 0;
        const local = hasActions
          ? actionConfiguration(
              inputs.at(-1) ?? "",
              packageRoot,
              trust.scope,
              installation.payload,
            )
          : null;
        if (hasActions) inputs.pop();
        const engine = new TransitionEngine(
          installation.payload.experience,
          local ? actionEngineOptions(local, installation.payload) : {},
        );
        if (command === "start" && inputs.length === 0) {
          if (hasSession(installation))
            throw new Error("Session already started");
          const events = installation.conversationUsage ?? [];
          if (!Array.isArray(events) || events.length >= 256)
            throw new Error("Hybrid conversation usage capacity reached");
          const executionId = `local-${randomUUID()}`;
          installation.checkpoint = {
            releaseDigest,
            outcome: engine.initialize({
              execution_id: executionId,
            }),
          };
          if (installation.checkpoint.outcome.status === "error")
            throw new Error("Session initialization refused");
          installation.conversationUsage = [
            ...events,
            {
              eventId: digest({
                scope: trust.scope,
                enrollmentId: installation.enrollment.payload.enrollmentId,
                executionId,
              }),
              executionId,
              releaseId: installation.state.active!.payload.releaseId,
              startedAt: now,
            },
          ];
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
    const root = dirname(fileURLToPath(import.meta.url));
    const result =
      process.argv[2] === "execute"
        ? await executeHybrid(process.argv.slice(3), root)
        : runHybrid(process.argv.slice(2), root);
    console.log(canonicalJson(result, false));
  } catch {
    // Inputs and validation messages can contain authored or entered content.
    console.error(
      "Hybrid operation refused; inspect local policy and recovery state.",
    );
    process.exitCode = 1;
  }
}

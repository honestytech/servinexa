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
import {
  createPrivateKey,
  createPublicKey,
  randomBytes,
  randomUUID,
} from "node:crypto";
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
  isHybridEnvelope,
  type HybridWebChatRequest,
  type HybridWebChatPermission,
  type HybridWebChatUsageReceipt,
  type HybridAuthority,
  type HybridDeliveryRequest,
  type HybridRenewalBundle,
  type HybridEnrollment,
  type HybridEnvelope,
  type HybridPayload,
  type HybridRelease,
  type HybridState,
  type TransitionOutcome,
  validateHybridGatewayPolicy,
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
import {
  acknowledgeSettlement,
  settlementAuthority,
  type PendingHybridConversation,
} from "./settlement.ts";
import { sendHybridWebChat } from "./web-chat.ts";
import type { LocalJournalState } from "./local-journal.ts";
import {
  offlineOperation,
  authorizeOfflineContinuation,
  type OfflineLedger,
} from "./offline.ts";

export type Installation = {
  offlineReservations?: OfflineLedger;
  offlineSession?: string;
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
  billableConversations?: PendingHybridConversation[];
  webChat?: {
    conversationId: string;
    sessionSecret: string;
    sequence: number;
    view?: {
      revision: number;
      invocation_status: string | null;
      outcome: Exclude<TransitionOutcome, { status: "error" }>;
    };
    permission?: HybridEnvelope<HybridWebChatPermission> | null;
    journal?: LocalJournalState;
    expiresAt?: number;
    localConsumed?: Record<string, string>;
    acknowledgements?: Record<string, string>;
  };
};
const MAX_FILE = 1024 * 1024;
export function inspectHybridWebChatGateway(
  args: [string, string, string, string],
  packageRoot: string,
) {
  const [trustPath, templatePath, policyPath, machinePath] = args;
  for (const path of args) privateActionFile(path, packageRoot, MAX_FILE);
  const { trust, stateFile } = context(trustPath, templatePath, packageRoot);
  const installation = installed(stateFile);
  if (
    !installation.payload ||
    !installation.state.active ||
    installation.webChat ||
    installation.checkpoint ||
    installation.offlineReservations ||
    Object.keys(installation.actionAttempts ?? {}).length ||
    installation.conversationUsage?.length ||
    installation.billableConversations?.length
  )
    throw new Error("A pristine approved public-peer template is required");
  const machineKeyText = privateActionFile(machinePath, packageRoot, 8192);
  createPrivateKey(machineKeyText);
  authorizeHybridExecution(
    installation.enrollment,
    installation.state,
    installation.payload,
    trust,
    Math.floor(Date.now() / 1000),
    publicKeyId(createPublicKey(machineKeyText)),
  );
  const policy = parseJson(
    privateActionFile(policyPath, packageRoot),
  ) as Record<string, unknown>;
  if (
    installation.payload.business?.phonePolicy !== "twilio-verify-per-action" ||
    digest(policy) !== installation.payload.business.actionPolicyDigest
  )
    throw new Error("An exact signed public-peer publication is required");
  const gateway = validateHybridGatewayPolicy(policy.gateway);
  const now = Math.floor(Date.now() / 1000);
  if (now < gateway.approvedAt || now >= gateway.expiresAt)
    throw new Error("The public-peer approval is not current");
  return { scope: trust.scope, gateway };
}
function read<T>(path: string): T {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > MAX_FILE)
    throw new Error("Invalid or oversized local input");
  return parseJson(readFileSync(path, "utf8")) as T;
}
/** Canonical workflow and HTTP execution live in this extracted customer process. */
export async function runHybridWebChat(
  args: string[],
  packageRoot: string,
  fixture?: { certificate: string },
  operatorMode?: "reconcile" | "maintain",
) {
  const [
    trustPath,
    statePath,
    policyPath,
    machinePath,
    operationPath,
    localPath,
    caPath,
  ] = args;
  if (
    !trustPath ||
    !statePath ||
    !policyPath ||
    !machinePath ||
    !operationPath ||
    !localPath ||
    args.length > 7 ||
    (fixture && process.env.NODE_ENV !== "test")
  )
    throw new Error(
      "WebChat requires trust, state, approved policy, enrolled key, private user operation and local configuration",
    );
  const { trust, stateFile, lock } = context(trustPath, statePath, packageRoot);
  mkdirSync(lock, { mode: 0o700 });
  try {
    const installation = installed(stateFile),
      now = Math.floor(Date.now() / 1000);
    if (
      !installation.payload ||
      !installation.state.active ||
      installation.payload.business?.phonePolicy !== "twilio-verify-per-action"
    )
      throw new Error("Approved hybrid WebChat publication required");
    const key = createPrivateKey(
      privateActionFile(machinePath, packageRoot, 8192),
    );
    const machineKeyId = publicKeyId(
      createPublicKey(key.export({ type: "pkcs8", format: "pem" })),
    );
    installation.state = authorizeHybridExecution(
      installation.enrollment,
      installation.state,
      installation.payload,
      trust,
      now,
      machineKeyId,
    );
    const policy = parseJson(
      privateActionFile(policyPath, packageRoot),
    ) as unknown as Record<string, unknown>;
    if (
      !policy ||
      typeof policy !== "object" ||
      Array.isArray(policy) ||
      digest(policy) !== installation.payload.business.actionPolicyDigest ||
      typeof policy.brokerOrigin !== "string"
    )
      throw new Error("Exact signed private WebChat broker policy required");
    const operation = parseJson(
      privateActionFile(operationPath, packageRoot),
    ) as unknown as Record<string, unknown>;
    if (
      !operation ||
      typeof operation !== "object" ||
      Array.isArray(operation) ||
      Object.keys(operation).sort().join(",") !== "input,operation" ||
      (![
        "open",
        "input",
        "confirm",
        "phone",
        "execute",
        "status",
        "recover",
      ].includes(String(operation.operation)) &&
        operation.operation !== operatorMode) ||
      (operatorMode !== undefined && operation.operation !== operatorMode)
    )
      throw new Error("Invalid private user operation");
    if (!installation.webChat) {
      if (operation.operation !== "open")
        throw new Error("Open a private WebChat session first");
      installation.webChat = {
        conversationId: randomUUID(),
        sessionSecret: randomBytes(32).toString("base64url"),
        sequence: 0,
      };
    }
    const session = installation.webChat;
    const send = async (
      controlOperation: HybridWebChatRequest["operation"],
      input: unknown,
    ) => {
      const at = Math.floor(Date.now() / 1000),
        sequence = session.sequence + 1;
      if (!Number.isSafeInteger(sequence))
        throw new Error("Private WebChat sequence exhausted");
      const envelope = signHybrid<HybridWebChatRequest>(
        {
          kind: "servinexa.hybrid-web-chat-request/1",
          scope: trust.scope,
          enrollmentId: installation.enrollment.payload.enrollmentId,
          releaseId: installation.state.active!.payload.releaseId,
          runtimeDigest: trust.runtimeDigest,
          conversationId: session.conversationId,
          sessionSecret: session.sessionSecret,
          sequence,
          issuedAt: at,
          expiresAt: at + 30,
          operation: controlOperation,
          input,
        },
        key,
      );
      session.sequence = sequence;
      persist(stateFile, installation);
      const response = await sendHybridWebChat(
        String(policy.brokerOrigin),
        envelope,
        caPath ? privateActionFile(caPath, packageRoot, 65536) : undefined,
        operatorMode === "reconcile"
          ? (operation.input as Record<string, unknown>).approval
          : undefined,
      );
      if (
        !isHybridEnvelope(response) ||
        response.keyId !== trust.rootKeyId ||
        !trust.verify(
          trust.rootKeyId,
          canonicalJson(response.payload),
          response.signature,
        )
      )
        throw new Error("Trusted private WebChat reply required");
      const reply = response.payload as {
        kind: string;
        scope: unknown;
        conversationId: string;
        sequence: number;
        requestDigest: string;
        result: {
          lifecycle: "live" | "terminal" | "unresolved";
          permission: NonNullable<Installation["webChat"]>["permission"];
          usage: HybridWebChatUsageReceipt;
          expiresAt: number;
          consumption: {
            permissionDigest: string;
            requestDigest: string;
            invocationId: string;
            expiresAt: number;
          } | null;
          phone: unknown;
        };
      };
      if (
        reply.kind !== "servinexa.hybrid-web-chat-response/1" ||
        canonicalJson(reply.scope) !== canonicalJson(trust.scope) ||
        reply.conversationId !== session.conversationId ||
        reply.sequence !== sequence ||
        reply.requestDigest !== digest(envelope) ||
        !reply.result
      )
        throw new Error("Private WebChat reply scope mismatch");
      if (
        reply.result.usage?.kind !==
          "servinexa.hybrid-online-conversation-receipt/1" ||
        reply.result.usage.metric !== "conversation" ||
        reply.result.usage.quantity !== "1" ||
        typeof reply.result.usage.usageId !== "string" ||
        typeof reply.result.usage.sourceDigest !== "string"
      )
        throw new Error(
          "Signed durable online conversation usage receipt required",
        );
      session.expiresAt = reply.result.expiresAt;
      persist(stateFile, installation);
      return reply.result;
    };
    const { executeLocalHybridWebChat } = await import("./local-web-chat.ts");
    return await executeLocalHybridWebChat({
      installation,
      packageRoot,
      localPath,
      policy,
      trust,
      machineKeyId,
      operation,
      send,
      persist: () => persist(stateFile, installation),
      ...(fixture ? { fixture } : {}),
      ...(operatorMode ? { operatorMode } : {}),
    });
  } finally {
    rmdirSync(lock);
  }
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
function acknowledgeUsage(
  installation: Installation,
  exported: unknown,
  acknowledgement: unknown,
  trust: ReturnType<typeof loadHybridTrust>,
  now: number,
) {
  const exact = (
    value: unknown,
    fields: string,
  ): value is Record<string, unknown> =>
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).sort().join(",") === fields.split(",").sort().join(",");
  if (
    !exact(exported, "keyId,signature,payload") ||
    !exact(exported.payload, "kind,scope,enrollmentId,metric,purpose,events") ||
    !exact(acknowledgement, "keyId,signature,payload") ||
    !exact(
      acknowledgement.payload,
      "kind,scope,enrollmentId,exportDigest,receiptId,acceptedAt,purpose,acceptedEventIds",
    )
  )
    throw new Error("Invalid hybrid usage acknowledgement");
  const report = exported.payload;
  const ack = acknowledgement.payload;
  if (
    acknowledgement.keyId !== trust.rootKeyId ||
    typeof acknowledgement.signature !== "string" ||
    !/^[A-Za-z0-9_-]{86}$(?![\s\S])/.test(acknowledgement.signature) ||
    !trust.verify(
      trust.rootKeyId,
      canonicalJson(ack),
      acknowledgement.signature,
    ) ||
    ack.kind !== "servinexa.hybrid-usage-ack/1" ||
    report.kind !== "servinexa.hybrid-usage/1" ||
    report.metric !== "conversation" ||
    report.purpose !== "nonbillable-telemetry" ||
    ack.purpose !== "nonbillable-telemetry" ||
    canonicalJson(ack.scope) !== canonicalJson(trust.scope) ||
    canonicalJson(report.scope) !== canonicalJson(trust.scope) ||
    ack.enrollmentId !== installation.enrollment.payload.enrollmentId ||
    report.enrollmentId !== ack.enrollmentId ||
    ack.exportDigest !== digest(exported) ||
    typeof ack.receiptId !== "string" ||
    !/^[A-Za-z0-9_.:-]{1,128}$(?![\s\S])/.test(ack.receiptId) ||
    typeof ack.acceptedAt !== "number" ||
    !Number.isSafeInteger(ack.acceptedAt) ||
    ack.acceptedAt < 0 ||
    ack.acceptedAt > now ||
    !Array.isArray(report.events) ||
    report.events.length > 256 ||
    !Array.isArray(ack.acceptedEventIds)
  )
    throw new Error("Untrusted hybrid usage acknowledgement");
  const events = new Map<string, unknown>();
  for (const event of report.events) {
    if (
      !exact(event, "eventId,executionId,releaseId,startedAt") ||
      typeof event.eventId !== "string" ||
      events.has(event.eventId)
    )
      throw new Error("Invalid acknowledged hybrid usage export");
    events.set(event.eventId, event);
  }
  if (canonicalJson(ack.acceptedEventIds) !== canonicalJson([...events.keys()]))
    throw new Error("Incomplete hybrid usage acknowledgement");
  const current = installation.conversationUsage ?? [];
  if (
    !Array.isArray(current) ||
    current.length > 256 ||
    new Set(current.map((event) => event.eventId)).size !== current.length ||
    current.some(
      (event) =>
        events.has(event.eventId) &&
        canonicalJson(events.get(event.eventId)) !== canonicalJson(event),
    )
  )
    throw new Error("Conflicting local hybrid usage ledger");
  const remaining = current.filter((event) => !events.has(event.eventId));
  installation.conversationUsage = remaining;
  return {
    command: "usage-ack",
    status: "acknowledged",
    releaseId: installation.state.active?.payload.releaseId ?? null,
    authoritySequence: installation.state.authority.payload.sequence,
    removedEvents: current.length - remaining.length,
    remainingEvents: remaining.length,
    receiptId: ack.receiptId,
  };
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
      if (
        delivery.payload.business &&
        delivery.payload.business.machineKeyId !== envelope.keyId
      )
        throw new Error(
          "Business delivery belongs to another enrolled machine",
        );
      if (digest(delivery.release) === digest(installation.state.active)) {
        authorizeHybridExecution(
          installation.enrollment,
          installation.state,
          delivery.payload,
          trust,
          admittedAt,
          envelope.keyId,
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
      "Usage: runner.ts enroll|renew|refresh|install|start|start-billable|step|status|authorize|execute|usage|usage-ack|usage-billable|usage-billable-ack <public-trust.json> <state.json> [input files]",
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
        delete installation.offlineSession;
      } else if (
        [
          "offline-reserve",
          "start-offline",
          "offline-export",
          "offline-ack",
        ].includes(command)
      ) {
        return {
          ...offlineOperation({
            command,
            inputs,
            installation,
            trust,
            packageRoot,
            read: (path) => read<unknown>(path),
            persist: () => persist(stateFile, installation),
            now,
          }),
          releaseId: installation.state.active?.payload.releaseId ?? null,
          authoritySequence: installation.state.authority.payload.sequence,
        };
      } else if (command === "usage-billable-ack" && inputs.length === 2) {
        const queue = installation.billableConversations ?? [];
        const remaining = acknowledgeSettlement(
          queue,
          read<unknown>(inputs[0]!),
          read<unknown>(inputs[1]!),
          trust,
          installation.enrollment.payload.enrollmentId,
          now,
        );
        installation.billableConversations = remaining;
        persist(stateFile, installation);
        return {
          command,
          status: "acknowledged",
          releaseId: installation.state.active?.payload.releaseId ?? null,
          authoritySequence: installation.state.authority.payload.sequence,
          removedEvents: queue.length - remaining.length,
          remainingEvents: remaining.length,
        };
      } else if (command === "usage-billable" && inputs.length === 2) {
        if (!installation.payload || !installation.state.active)
          throw new Error("No business publication");
        const key = createPrivateKey(
          privateActionFile(inputs[1]!, packageRoot, 8192),
        );
        const machineKeyId = publicKeyId(
          createPublicKey(key.export({ type: "pkcs8", format: "pem" })),
        );
        const authority = settlementAuthority(
          read<unknown>(inputs[0]!),
          trust,
          installation.payload,
          installation.enrollment.payload.enrollmentId,
          installation.state.active.payload.releaseId,
          machineKeyId,
          now,
        );
        const queue = installation.billableConversations ?? [];
        if (!Array.isArray(queue) || queue.length > 256)
          throw new Error("Invalid billable queue");
        const events = queue
          .filter((p) => digest(p.authority) === digest(authority))
          .map((p) => p.event);
        if (!events.length)
          throw new Error("No explicitly billable conversations pending");
        const report = signHybrid(
          {
            kind: "servinexa.hybrid-usage/2",
            purpose: "billable-managed-conversation",
            metric: "conversation",
            authority,
            issuedAt: now,
            expiresAt: Math.min(now + 300, authority.payload.expiresAt),
            events,
          },
          key,
        );
        return {
          command,
          status: "pending-central-acceptance",
          report,
          releaseId: installation.state.active.payload.releaseId,
          authoritySequence: installation.state.authority.payload.sequence,
        };
      } else if (command === "usage-ack" && inputs.length === 2) {
        const summary = acknowledgeUsage(
          installation,
          read<unknown>(inputs[0]!),
          read<unknown>(inputs[1]!),
          trust,
          now,
        );
        persist(stateFile, installation);
        return summary;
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
      } else if (
        ["start", "start-billable", "step", "status"].includes(command)
      ) {
        if (!installation.payload) throw new Error("No installed payload");
        if (
          installation.payload.business?.phonePolicy ===
          "twilio-verify-per-action"
        )
          throw new Error(
            "Use the private online WebChat SDK for this publication",
          );
        let machineKeyId: string | undefined;
        if (installation.payload.business) {
          const path = inputs.pop();
          if (!path)
            throw new Error(
              "Business execution requires the enrolled private machine key",
            );
          const key = createPrivateKey(
            privateActionFile(path, packageRoot, 8192),
          );
          if (key.asymmetricKeyType !== "ed25519")
            throw new Error("Enrolled Ed25519 machine required");
          machineKeyId = publicKeyId(
            createPublicKey(key.export({ type: "pkcs8", format: "pem" })),
          );
        }
        installation.state = authorizeHybridExecution(
          installation.enrollment,
          installation.state,
          installation.payload,
          trust,
          now,
          machineKeyId,
        );
        const releaseDigest = digest(installation.state.active);
        if (command === "step" || command === "status")
          authorizeOfflineContinuation(installation, trust, machineKeyId, now);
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
        const billable = command === "start-billable";
        const settlement =
          billable && inputs.length === 1 && machineKeyId
            ? settlementAuthority(
                read<unknown>(inputs[0]!),
                trust,
                installation.payload,
                installation.enrollment.payload.enrollmentId,
                installation.state.active!.payload.releaseId,
                machineKeyId,
                now,
              )
            : null;
        if (
          (command === "start" && inputs.length === 0) ||
          (billable && settlement)
        ) {
          if (hasSession(installation))
            throw new Error("Session already started");
          const events = installation.conversationUsage ?? [];
          if (!billable && (!Array.isArray(events) || events.length >= 256))
            throw new Error("Hybrid conversation usage capacity reached");
          const pending = installation.billableConversations ?? [];
          if (billable && (!Array.isArray(pending) || pending.length >= 256))
            throw new Error("Pending billable conversation capacity reached");
          const executionId = `local-${randomUUID()}`;
          delete installation.offlineSession;
          installation.checkpoint = {
            releaseDigest,
            outcome: engine.initialize({
              execution_id: executionId,
            }),
          };
          if (installation.checkpoint.outcome.status === "error")
            throw new Error("Session initialization refused");
          const event = {
            eventId: digest({
              scope: trust.scope,
              enrollmentId: installation.enrollment.payload.enrollmentId,
              executionId,
            }),
            executionId,
            releaseId: installation.state.active!.payload.releaseId,
            startedAt: now,
          };
          if (settlement)
            installation.billableConversations = [
              ...pending,
              { event, authority: settlement },
            ];
          else installation.conversationUsage = [...events, event];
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
      businessProvenance: installation.payload?.business
        ? {
            approvalRef: installation.payload.business.approvalRef,
            publicationId: installation.payload.business.publicationId,
            expiresAt: installation.payload.business.expiresAt,
            phonePolicy: installation.payload.business.phonePolicy,
          }
        : null,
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
  // Command modules import these SDK exports; finish module evaluation first.
  void (async () => {
    try {
      const root = dirname(fileURLToPath(import.meta.url));
      const result =
        process.argv[2] === "gateway-maintain"
          ? await (
              await import("./gateway-maintenance.ts")
            ).runHybridGatewayMaintenance(process.argv.slice(3), root)
          : process.argv[2] === "gateway"
            ? await (
                await import("./gateway.ts")
              ).runHybridGateway(process.argv.slice(3), root)
            : process.argv[2] === "execute"
              ? await executeHybrid(process.argv.slice(3), root)
              : ["hybrid-reconcile", "hybrid-maintain"].includes(
                    process.argv[2] ?? "",
                  )
                ? await runHybridWebChat(
                    process.argv.slice(3),
                    root,
                    undefined,
                    process.argv[2] === "hybrid-reconcile"
                      ? "reconcile"
                      : "maintain",
                  )
                : process.argv[2] === "web-chat"
                  ? await runHybridWebChat(process.argv.slice(3), root)
                  : runHybrid(process.argv.slice(2), root);
      console.log(canonicalJson(result, false));
    } catch {
      // Inputs and validation messages can contain authored or entered content.
      console.error(
        "Hybrid operation refused; inspect local policy and recovery state.",
      );
      process.exitCode = 1;
    }
  })();
}

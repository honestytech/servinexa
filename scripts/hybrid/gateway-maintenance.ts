import { createHash, createPublicKey } from "node:crypto";
import {
  constants,
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { canonicalJson, digest, parseJson } from "@servinexa/contracts";
import {
  verifyHybridEvidenceApproval,
  type HybridEnvelope,
  type HybridRetentionApproval,
} from "@servinexa/runtime";
import { privateActionFile } from "./actions.ts";
import {
  loadHybridTrust,
  publicKeyId,
  type HybridTrustFile,
} from "./crypto.ts";
import {
  inspectHybridWebChatGateway,
  runHybridWebChat,
  type Installation,
} from "./runner.ts";

type Configuration = {
  schemaVersion: number;
  deployment: string;
  origin: string;
  host: string;
  port: number;
  directory: string;
  trustFile: string;
  templateFile: string;
  policyFile: string;
  machineKeyFile: string;
  localConfigurationFile: string;
  tlsKeyFile: string;
  tlsCertificateFile: string;
  sessionKeyFile: string;
  locale: string;
  brokerCertificateFile?: string;
};
type Index = {
  version: number;
  deployment: string;
  policyDigest: string;
  keyDigest: string;
  lastClock: number;
  peers: Record<
    string,
    {
      expiresAt: number;
      pending?: unknown;
      pendingInvocation?: unknown;
      view?: { pending?: boolean };
    }
  >;
  rates: Record<string, unknown>;
};
type Counter = {
  version: 1;
  deployment: string;
  policyDigest: string;
  keyDigest: string;
  count: number;
  pending: { peerId: string; approvalDigest: string } | null;
};
type Tombstone = {
  kind: "servinexa.hybrid-gateway-tombstone/1";
  peerId: string;
  deployment: string;
  gatewayPolicyDigest: string;
  keyDigest: string;
  sourceDigest: string;
  peerDigest: string;
  createdAt: number;
  identity: {
    scope: unknown;
    enrollmentId: string;
    releaseId: string;
    runtimeDigest: string;
    actionPolicyDigest: string;
    machineKeyId: string;
    conversationId: string;
  };
  sequence: number;
  expiresAt: number;
  secretDigest: string;
  retention: NonNullable<
    NonNullable<Installation["webChat"]>["journal"]
  >["retention"];
  consumed: Record<string, string>;
  acknowledgements: Record<string, string>;
  reconciliations: NonNullable<
    NonNullable<Installation["webChat"]>["journal"]
  >["reconciliations"];
  approval: HybridEnvelope<HybridRetentionApproval>;
};
type Fixture = {
  inspect: typeof inspectHybridWebChatGateway;
  invoke: typeof runHybridWebChat;
  after?: (
    stage: "reserved" | "tombstone" | "unlinked" | "index",
    peerId: string,
  ) => void;
};
const idPattern = /^[a-f0-9]{64}$(?![\s\S])/;
function exact(
  value: unknown,
  fields: string[],
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(",") !== [...fields].sort().join(",")
  )
    throw new Error("Exact private gateway maintenance fields required");
}
function directory(path: string, packageRoot: string) {
  if (
    !isAbsolute(path) ||
    realpathSync(path) !== resolve(path) ||
    resolve(path) === resolve(packageRoot) ||
    resolve(path).startsWith(resolve(packageRoot) + "/")
  )
    throw new Error("Canonical external gateway directory required");
  const stat = lstatSync(path);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.geteuid?.() ||
    stat.mode & 0o077
  )
    throw new Error("Owner-private gateway directory required");
}
function read<T>(path: string, packageRoot: string, maximum = 1024 * 1024): T {
  return parseJson(
    privateActionFile(path, packageRoot, maximum),
  ) as unknown as T;
}
function syncDirectory(path: string) {
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
/** A matching interrupted stage is resumed; a different stage is never overwritten. */
function durable(
  path: string,
  value: unknown,
  packageRoot: string,
  replace: boolean,
) {
  const source = canonicalJson(value),
    next = path + ".reclaim.next";
  if (existsSync(next)) {
    if (canonicalJson(read(next, packageRoot, 32 * 1024 * 1024)) !== source)
      throw new Error("Conflicting interrupted gateway maintenance write");
  } else {
    const fd = openSync(
      next,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      0o600,
    );
    try {
      writeFileSync(fd, source);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }
  if (!replace && existsSync(path))
    throw new Error("Gateway tombstone collision");
  renameSync(next, path);
  syncDirectory(dirname(path));
}

/** Offline only: the same directory lock excludes the running HTTPS gateway. */
export async function runHybridGatewayMaintenance(
  args: string[],
  packageRoot: string,
  fixture?: Fixture,
) {
  if (
    args.length !== 2 ||
    !args[0] ||
    !args[1] ||
    (fixture && process.env.NODE_ENV !== "test")
  )
    throw new Error(
      "Gateway maintenance requires protected configuration and approval bundle",
    );
  const config = read<Configuration>(args[0], packageRoot);
  exact(config, [
    "schemaVersion",
    "deployment",
    "origin",
    "host",
    "port",
    "directory",
    "trustFile",
    "templateFile",
    "policyFile",
    "machineKeyFile",
    "localConfigurationFile",
    "tlsKeyFile",
    "tlsCertificateFile",
    "sessionKeyFile",
    "locale",
    ...(config.brokerCertificateFile === undefined
      ? []
      : ["brokerCertificateFile"]),
  ]);
  if (
    config.schemaVersion !== 1 ||
    typeof config.deployment !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(config.deployment) ||
    process.env.SERVINEXA_GATEWAY_APPROVED !== config.deployment ||
    process.env.SERVINEXA_GATEWAY_MAINTENANCE_APPROVED !== config.deployment ||
    !["127.0.0.1", "0.0.0.0", "::1", "::"].includes(config.host) ||
    !Number.isSafeInteger(config.port) ||
    config.port < 1024 ||
    config.port > 65535 ||
    !["en", "fr"].includes(config.locale)
  )
    throw new Error(
      "Explicit deployment-approved offline gateway maintenance required",
    );
  directory(config.directory, packageRoot);
  const sessions = join(config.directory, "sessions");
  directory(sessions, packageRoot);
  const lock = join(config.directory, "gateway.lock");
  mkdirSync(lock, { mode: 0o700 });
  try {
    const inspection = (fixture?.inspect ?? inspectHybridWebChatGateway)(
      [
        config.trustFile,
        config.templateFile,
        config.policyFile,
        config.machineKeyFile,
      ],
      packageRoot,
    );
    const policy = inspection.gateway,
      now = Math.floor(Date.now() / 1000);
    if (
      policy.origin !== config.origin ||
      now < policy.approvedAt ||
      now >= policy.expiresAt ||
      !Number.isSafeInteger(policy.maxTombstones) ||
      policy.maxTombstones < policy.maxStoredSessions ||
      policy.maxTombstones > 1000000
    )
      throw new Error("Current signed gateway retention capacity required");
    const key = privateActionFile(config.sessionKeyFile, packageRoot).trim();
    if (!idPattern.test(key))
      throw new Error("Stable private gateway session key required");
    const keyDigest = createHash("sha256")
      .update("gateway.v1\0")
      .update(Buffer.from(key, "hex"))
      .digest("hex");
    const policyDigest = digest(policy),
      indexPath = join(config.directory, "gateway-index.json");
    if (existsSync(indexPath + ".next"))
      throw new Error("Interrupted gateway index requires operator recovery");
    const index = read<Index>(indexPath, packageRoot, 32 * 1024 * 1024);
    exact(index, [
      "version",
      "deployment",
      "policyDigest",
      "keyDigest",
      "lastClock",
      "peers",
      "rates",
    ]);
    if (
      index.version !== 1 ||
      index.deployment !== config.deployment ||
      index.policyDigest !== policyDigest ||
      index.keyDigest !== keyDigest ||
      !Number.isSafeInteger(index.lastClock) ||
      index.lastClock > now ||
      index.lastClock < 0 ||
      !index.peers ||
      typeof index.peers !== "object" ||
      Array.isArray(index.peers) ||
      !index.rates ||
      typeof index.rates !== "object" ||
      Array.isArray(index.rates) ||
      Object.keys(index.peers).length > policy.maxSessions ||
      Object.keys(index.peers).some((id) => !idPattern.test(id))
    )
      throw new Error("Exact gateway index identity required");
    const bundle = read<Record<string, unknown>>(
      args[1],
      packageRoot,
      4 * 1024 * 1024,
    );
    exact(bundle, [
      "schemaVersion",
      "deployment",
      "gatewayPolicyDigest",
      "entries",
    ]);
    if (
      bundle.schemaVersion !== 1 ||
      bundle.deployment !== config.deployment ||
      bundle.gatewayPolicyDigest !== policyDigest ||
      !Array.isArray(bundle.entries) ||
      bundle.entries.length < 1 ||
      bundle.entries.length > 25
    )
      throw new Error("A bounded exact gateway maintenance bundle is required");
    const entries = bundle.entries as {
      peerId: string;
      approval: HybridEnvelope<HybridRetentionApproval>;
    }[];
    const seen = new Set<string>();
    for (const entry of entries) {
      exact(entry, ["peerId", "approval"]);
      if (
        typeof entry.peerId !== "string" ||
        !idPattern.test(entry.peerId) ||
        seen.has(entry.peerId)
      )
        throw new Error("Unique exact HMAC peer identities required");
      seen.add(entry.peerId);
    }
    const counterPath = join(config.directory, "gateway-retention.json");
    const counterExists = existsSync(counterPath);
    const counter: Counter = counterExists
      ? read<Counter>(counterPath, packageRoot)
      : {
          version: 1,
          deployment: config.deployment,
          policyDigest,
          keyDigest,
          count: 0,
          pending: null,
        };
    exact(counter, [
      "version",
      "deployment",
      "policyDigest",
      "keyDigest",
      "count",
      "pending",
    ]);
    if (
      counter.version !== 1 ||
      counter.deployment !== config.deployment ||
      counter.policyDigest !== policyDigest ||
      counter.keyDigest !== keyDigest ||
      !Number.isSafeInteger(counter.count) ||
      counter.count < 0 ||
      counter.count > policy.maxTombstones
    )
      throw new Error("Exact durable gateway retention identity required");
    if (counter.pending) {
      exact(counter.pending, ["peerId", "approvalDigest"]);
      if (
        !idPattern.test(counter.pending.peerId) ||
        !idPattern.test(counter.pending.approvalDigest) ||
        !entries.some(
          (entry) =>
            entry.peerId === counter.pending!.peerId &&
            digest(entry.approval) === counter.pending!.approvalDigest,
        )
      )
        throw new Error(
          "Resume the exact interrupted gateway retention approval first",
        );
      entries.sort(
        (a, b) =>
          Number(b.peerId === counter.pending!.peerId) -
          Number(a.peerId === counter.pending!.peerId),
      );
    }
    const trust = loadHybridTrust(
      read<HybridTrustFile>(config.trustFile, packageRoot),
    );
    if (canonicalJson(trust.scope) !== canonicalJson(inspection.scope))
      throw new Error("Gateway trust scope mismatch");
    const ownerKeyId = publicKeyId(
      createPublicKey(
        privateActionFile(config.machineKeyFile, packageRoot, 8192),
      ),
    );
    const actionPolicyDigest = digest(read(config.policyFile, packageRoot));
    const result = {
      command: "gateway-maintain",
      scanned: 0,
      compacted: 0,
      reclaimed: 0,
      preserved: 0,
    };
    for (const entry of entries) {
      result.scanned++;
      const at = Math.floor(Date.now() / 1000);
      if (at < now || at >= policy.expiresAt)
        throw new Error(
          "Gateway maintenance authority expired during the batch",
        );
      const peer = index.peers[entry.peerId],
        path = join(sessions, entry.peerId + ".json");
      const tombstonePath = join(sessions, entry.peerId + ".tombstone.json");
      const operationPath = join(
        sessions,
        entry.peerId + ".maintenance.operation.json",
      );
      if (
        (peer &&
          (!Number.isSafeInteger(peer.expiresAt) ||
            peer.expiresAt > now ||
            peer.pending !== undefined ||
            peer.pendingInvocation ||
            peer.view?.pending)) ||
        existsSync(path + ".lock") ||
        existsSync(path + ".next") ||
        existsSync(join(sessions, entry.peerId + ".operation.json"))
      ) {
        if (counter.pending?.peerId === entry.peerId)
          throw new Error(
            "Interrupted peer is no longer eligible for reclamation",
          );
        result.preserved++;
        continue;
      }
      const tombstoneDurable = existsSync(tombstonePath);
      const stagedTombstone = existsSync(tombstonePath + ".reclaim.next");
      const existing =
        tombstoneDurable || stagedTombstone
          ? read<Tombstone>(
              tombstoneDurable
                ? tombstonePath
                : tombstonePath + ".reclaim.next",
              packageRoot,
              4 * 1024 * 1024,
            )
          : undefined;
      if (stagedTombstone && counter.pending?.peerId !== entry.peerId)
        throw new Error("Unreserved interrupted gateway tombstone");
      if (
        existing &&
        (existing.kind !== "servinexa.hybrid-gateway-tombstone/1" ||
          existing.peerId !== entry.peerId ||
          existing.deployment !== config.deployment ||
          existing.gatewayPolicyDigest !== policyDigest ||
          existing.keyDigest !== keyDigest ||
          digest(existing.approval) !== digest(entry.approval))
      )
        throw new Error("Gateway tombstone collision");
      if (existing && (!counterExists || counter.count < 1))
        throw new Error("Unregistered gateway tombstone");
      if (existing && peer && digest(peer) !== existing.peerDigest)
        throw new Error("Gateway peer changed after its durable tombstone");
      if (!existsSync(path) && !existing) {
        if (counter.pending?.peerId === entry.peerId)
          throw new Error("Missing interrupted gateway evidence");
        result.preserved++;
        continue;
      }
      let installation = existsSync(path)
        ? read<Installation>(path, packageRoot)
        : undefined;
      if (existing && !counter.pending && installation)
        throw new Error("A reclaimed gateway peer identity cannot be reused");
      if (
        installation &&
        (!installation.webChat ||
          !installation.state?.active ||
          !installation.enrollment?.payload)
      ) {
        if (counter.pending?.peerId === entry.peerId)
          throw new Error("Missing interrupted gateway installation identity");
        result.preserved++;
        continue;
      }
      const identity = installation
        ? {
            scope: trust.scope,
            enrollmentId: installation.enrollment.payload.enrollmentId,
            releaseId: installation.state.active!.payload.releaseId,
            runtimeDigest: trust.runtimeDigest,
            actionPolicyDigest,
            machineKeyId: ownerKeyId,
            conversationId: installation.webChat!.conversationId,
          }
        : existing!.identity;
      const approval = verifyHybridEvidenceApproval(
        entry.approval,
        trust,
        {
          enrollmentId: identity.enrollmentId,
          releaseId: identity.releaseId,
          actionPolicyDigest,
          conversationId: identity.conversationId,
          ownerKeyId,
        },
        at,
      );
      if (
        approval.kind !== "servinexa.hybrid-local-retention/1" ||
        approval.legalHold
      ) {
        result.preserved++;
        continue;
      }
      if (installation && !existing) {
        if (counter.count >= policy.maxTombstones && !counter.pending)
          throw new Error("Signed gateway tombstone capacity reached");
        if (existsSync(operationPath)) {
          if (
            canonicalJson(read(operationPath, packageRoot)) !==
            canonicalJson({
              operation: "maintain",
              input: { approval: entry.approval },
            })
          )
            throw new Error(
              "Conflicting interrupted local maintenance operation",
            );
        } else
          durable(
            operationPath,
            { operation: "maintain", input: { approval: entry.approval } },
            packageRoot,
            false,
          );
        try {
          const maintained = (await (fixture?.invoke ?? runHybridWebChat)(
            [
              config.trustFile,
              path,
              config.policyFile,
              config.machineKeyFile,
              operationPath,
              config.localConfigurationFile,
              ...(config.brokerCertificateFile
                ? [config.brokerCertificateFile]
                : []),
            ],
            packageRoot,
            undefined,
            "maintain",
          )) as { purged?: boolean };
          if (maintained.purged) result.compacted++;
        } finally {
          if (existsSync(operationPath)) {
            unlinkSync(operationPath);
            syncDirectory(sessions);
          }
        }
        installation = read<Installation>(path, packageRoot);
        if (
          !installation.webChat?.journal?.retention ||
          installation.webChat.journal.legalHold
        ) {
          result.preserved++;
          continue;
        }
      }
      const stateLock = path + ".lock";
      mkdirSync(stateLock, { mode: 0o700 });
      try {
        const lockedInstallation = existsSync(path)
          ? read<Installation>(path, packageRoot)
          : undefined;
        if (digest(lockedInstallation ?? null) !== digest(installation ?? null))
          throw new Error("Gateway source changed before its archival lock");
        const session = installation?.webChat,
          journal = session?.journal;
        if (
          installation &&
          (!journal?.retention ||
            journal.legalHold ||
            Object.keys(journal.invocations).length ||
            Object.keys(journal.conversations).length ||
            Object.keys(journal.confirmations).length ||
            Object.keys(journal.turns).length ||
            !session?.expiresAt ||
            session.expiresAt >= now - approval.retentionSeconds)
        ) {
          result.preserved++;
          continue;
        }
        const tombstone: Tombstone = installation
          ? {
              kind: "servinexa.hybrid-gateway-tombstone/1",
              peerId: entry.peerId,
              deployment: config.deployment,
              gatewayPolicyDigest: policyDigest,
              keyDigest,
              sourceDigest: digest(installation),
              peerDigest: existing?.peerDigest ?? digest(peer ?? null),
              createdAt: existing?.createdAt ?? at,
              identity,
              sequence: session!.sequence,
              expiresAt: session!.expiresAt!,
              secretDigest: digest(session!.sessionSecret),
              retention: journal!.retention,
              consumed: session!.localConsumed ?? {},
              acknowledgements: session!.acknowledgements ?? {},
              reconciliations: journal!.reconciliations ?? {},
              approval: entry.approval,
            }
          : existing!;
        if (existing && canonicalJson(existing) !== canonicalJson(tombstone))
          throw new Error("Gateway source changed after its durable tombstone");
        if (!counter.pending && !existing) {
          counter.count++;
          counter.pending = {
            peerId: entry.peerId,
            approvalDigest: digest(entry.approval),
          };
          durable(counterPath, counter, packageRoot, existsSync(counterPath));
          fixture?.after?.("reserved", entry.peerId);
        }
        if (!tombstoneDurable)
          durable(tombstonePath, tombstone, packageRoot, false);
        fixture?.after?.("tombstone", entry.peerId);
        if (installation) {
          if (
            Math.floor(Date.now() / 1000) >=
            Math.min(approval.expiresAt, policy.expiresAt)
          )
            throw new Error("Gateway archival approval expired before unlink");
          unlinkSync(path);
          syncDirectory(sessions);
          result.reclaimed++;
        }
        fixture?.after?.("unlinked", entry.peerId);
        if (peer) {
          delete index.peers[entry.peerId];
          durable(indexPath, index, packageRoot, true);
        }
        fixture?.after?.("index", entry.peerId);
        if (counter.pending) {
          counter.pending = null;
          durable(counterPath, counter, packageRoot, true);
        }
      } finally {
        rmdirSync(stateLock);
      }
    }
    return result;
  } finally {
    rmdirSync(lock);
  }
}

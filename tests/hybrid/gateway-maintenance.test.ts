import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { canonicalJson, digest } from "@servinexa/contracts";
import type { HybridGatewayPolicy } from "@servinexa/runtime";
import {
  loadHybridTrust,
  publicKeyId,
  signHybrid,
} from "../../scripts/hybrid/crypto.ts";
import { runHybridGatewayMaintenance } from "../../scripts/hybrid/gateway-maintenance.ts";
import { packageHybrid } from "../../scripts/hybrid/package.ts";
import type {
  Installation,
  inspectHybridWebChatGateway,
  runHybridWebChat,
} from "../../scripts/hybrid/runner.ts";

function setup(
  options: {
    unknown?: boolean;
    hold?: boolean;
    lease?: boolean;
    peer?: "current" | "pending" | "absent";
  } = {},
) {
  const directory = resolve(
    "test-results",
    "gateway-reclamation-" + randomUUID(),
  );
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const sessions = join(directory, "sessions");
  mkdirSync(sessions, { mode: 0o700 });
  const packagePath = join(directory, "runtime-package");
  packageHybrid(packagePath);
  const now = Math.floor(Date.now() / 1000),
    peerId = "a".repeat(64),
    key = "b".repeat(64);
  const root = generateKeyPairSync("ed25519"),
    machine = generateKeyPairSync("ed25519");
  const scope = {
    tenantId: "tenant",
    applicationId: "application",
    runtimeId: "runtime",
    environment: "production" as const,
  };
  const gateway: HybridGatewayPolicy = {
    kind: "servinexa.public-peer-gateway/1",
    approvalRef: "gateway",
    approvedBy: "operator",
    approvedAt: now - 60,
    expiresAt: now + 3600,
    origin: "https://owned.invalid",
    peerMode: "anonymous-verified-phone",
    maxSessions: 2,
    maxStoredSessions: 2,
    maxTombstones: 4,
    sessionSeconds: 300,
    requestsPerMinute: 60,
    startsPerMinute: 10,
    maxConcurrent: 2,
  };
  const registrations = { integrations: [], credentialReferences: [] };
  const policy = {
    gateway,
    registrationDigest: digest(registrations),
    grants: [],
  };
  const trustFile = {
    scope,
    rootKeyId: publicKeyId(root.publicKey),
    runtimeDigest: "c".repeat(64),
    keys: {
      [publicKeyId(root.publicKey)]: root.publicKey
        .export({ type: "spki", format: "pem" })
        .toString(),
    },
  };
  const trust = loadHybridTrust(trustFile);
  const file = (name: string, value: unknown) => {
    const path = join(directory, name);
    writeFileSync(
      path,
      typeof value === "string" ? value : canonicalJson(value),
      { mode: 0o600 },
    );
    return path;
  };
  const config = {
    schemaVersion: 1,
    deployment: "owned-maintenance",
    origin: gateway.origin,
    host: "127.0.0.1",
    port: 4443,
    directory,
    trustFile: file("trust.json", trustFile),
    templateFile: file("template.json", {}),
    policyFile: file("policy.json", policy),
    machineKeyFile: file(
      "machine.pem",
      machine.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    ),
    localConfigurationFile: file("local.json", {
      registrations,
      credentials: {},
      resultKey: "d".repeat(64),
    }),
    tlsKeyFile: file("tls.pem", "not-read-by-offline-maintenance"),
    tlsCertificateFile: file("tls.crt", "not-read-by-offline-maintenance"),
    sessionKeyFile: file("session.key", key),
    locale: "en",
  };
  const statePath = join(sessions, peerId + ".json"),
    tombstonePath = join(sessions, peerId + ".tombstone.json");
  const journal = {
    legalHold: options.hold ?? false,
    conversations: {
      conversation: {
        id: "conversation",
        revision: 3,
        updated_at: now - 600,
        state: canonicalJson({ completed: true, pending: null }),
      },
    },
    invocations: {
      invocation: {
        id: "invocation",
        status: options.unknown ? "unknown" : "succeeded",
        updated_at: now - 600,
        lease_until: options.lease ? now + 600 : now - 600,
        request: canonicalJson({ exact: "original-input" }),
        result: canonicalJson({ status: "succeeded" }),
        result_digest: digest("known-result"),
        idempotency_key: "permanent-idempotency-fence",
      },
    },
    confirmations: {},
    turns: {},
  };
  const installation = {
    version: 1,
    enrollment: { payload: { enrollmentId: "enrollment" } },
    state: { active: { payload: { releaseId: "release" } } },
    payload: { capabilities: [] },
    webChat: {
      conversationId: "conversation",
      sessionSecret: "private-session-secret",
      sequence: 7,
      expiresAt: now - 600,
      journal,
      localConsumed: { invocation: digest("consumed") },
      acknowledgements: { invocation: digest("ack") },
      view: { private: "must-not-survive" },
    },
  } as unknown as Installation;
  writeFileSync(statePath, canonicalJson(installation), { mode: 0o600 });
  const index = {
    version: 1,
    deployment: config.deployment,
    policyDigest: digest(gateway),
    keyDigest: createHash("sha256")
      .update("gateway.v1\0")
      .update(Buffer.from(key, "hex"))
      .digest("hex"),
    lastClock: now - 1,
    rates: {},
    peers:
      options.peer === "absent"
        ? {}
        : {
            [peerId]: {
              createdAt: now - 600,
              expiresAt: options.peer === "current" ? now + 600 : now - 600,
              ipHash: "e".repeat(64),
              csrf: "synthetic",
              sequence: 7,
              opened: true,
              revision: 3,
              pendingInvocation: null,
              ...(options.peer === "pending"
                ? {
                    pending: {
                      sequence: 8,
                      digest: "f".repeat(64),
                      turnId: "turn",
                    },
                  }
                : {}),
            },
          },
  };
  const indexPath = file("gateway-index.json", index);
  const approval = signHybrid(
    {
      kind: "servinexa.hybrid-local-retention/1" as const,
      scope,
      enrollmentId: "enrollment",
      releaseId: "release",
      runtimeDigest: trust.runtimeDigest,
      actionPolicyDigest: digest(policy),
      conversationId: "conversation",
      ownerKeyId: publicKeyId(machine.publicKey),
      operatorId: "independent.operator",
      approvalRef: "owned.retention",
      approvedAt: now - 1,
      expiresAt: now + 600,
      marketId: "owned-market",
      retentionSeconds: 60,
      legalHold: false,
    },
    root.privateKey,
  );
  const bundle = {
    schemaVersion: 1,
    deployment: config.deployment,
    gatewayPolicyDigest: digest(gateway),
    entries: [{ peerId, approval }],
  };
  const configPath = file("gateway-config.json", config),
    bundlePath = file("approvals.json", bundle);
  const fixture = {
    inspect: (() => ({ scope, gateway })) as typeof inspectHybridWebChatGateway,
    invoke: (async (args: string[], packageRoot: string) => {
      const { executeLocalHybridWebChat } = await import(
        pathToFileURL(join(packagePath, "local-web-chat.ts")).href
      );
      const current = JSON.parse(
        readFileSync(args[1]!, "utf8"),
      ) as Installation;
      return executeLocalHybridWebChat({
        installation: current,
        packageRoot,
        localPath: config.localConfigurationFile,
        policy,
        trust,
        machineKeyId: publicKeyId(machine.publicKey),
        operation: JSON.parse(readFileSync(args[4]!, "utf8")),
        operatorMode: "maintain",
        send: async () => {
          throw new Error("Offline cleanup must never contact broker");
        },
        persist: () => writeFileSync(args[1]!, canonicalJson(current)),
      });
    }) as typeof runHybridWebChat,
  };
  const environment = {
    NODE_ENV: process.env.NODE_ENV,
    SERVINEXA_GATEWAY_APPROVED: process.env.SERVINEXA_GATEWAY_APPROVED,
    SERVINEXA_GATEWAY_MAINTENANCE_APPROVED:
      process.env.SERVINEXA_GATEWAY_MAINTENANCE_APPROVED,
  };
  process.env.NODE_ENV = "test";
  process.env.SERVINEXA_GATEWAY_APPROVED = config.deployment;
  process.env.SERVINEXA_GATEWAY_MAINTENANCE_APPROVED = config.deployment;
  return {
    directory,
    sessions,
    peerId,
    statePath,
    tombstonePath,
    indexPath,
    bundle,
    bundlePath,
    configPath,
    fixture,
    file,
    approve: (patch: Record<string, unknown>) =>
      signHybrid({ ...approval.payload, ...patch }, root.privateKey),
    run: (
      after?: (
        stage: "reserved" | "tombstone" | "unlinked" | "index",
        id: string,
      ) => void,
    ) =>
      runHybridGatewayMaintenance(
        [configPath, bundlePath],
        resolve("scripts/hybrid"),
        { ...fixture, ...(after ? { after } : {}) },
      ),
    close: () => {
      for (const [key, value] of Object.entries(environment)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
test("offline per-peer reclamation keeps root-approved proof and frees only the counted installation slot", async () => {
  const f = setup();
  try {
    const unrelated = f.file("sessions/unrelated.json", { preserve: true });
    assert.deepEqual(await f.run(), {
      command: "gateway-maintain",
      scanned: 1,
      compacted: 1,
      reclaimed: 1,
      preserved: 0,
    });
    assert(!existsSync(f.statePath));
    const source = readFileSync(f.tombstonePath, "utf8"),
      tombstone = JSON.parse(source);
    assert.equal(lstatSync(f.tombstonePath).mode & 0o077, 0);
    assert.equal(
      tombstone.approval.signature,
      f.bundle.entries[0]!.approval.signature,
    );
    assert.equal(
      tombstone.retention.invocations.invocation.idempotencyKey,
      "permanent-idempotency-fence",
    );
    assert.equal(tombstone.consumed.invocation, digest("consumed"));
    assert.equal(tombstone.acknowledgements.invocation, digest("ack"));
    assert(!source.includes("private-session-secret"));
    assert(!source.includes("original-input"));
    assert(!source.includes("must-not-survive"));
    assert.equal(
      readdirSync(f.sessions).filter((name) =>
        /^[a-f0-9]{64}\.json$/.test(name),
      ).length,
      0,
    );
    assert(existsSync(unrelated));
    assert.deepEqual(JSON.parse(readFileSync(f.indexPath, "utf8")).peers, {});
    assert.equal((await f.run()).reclaimed, 0);
    assert.equal(readFileSync(f.tombstonePath, "utf8"), source);
  } finally {
    f.close();
  }
});
test("unknown effects, holds, leases and current or pending peers remain intact", async () => {
  for (const options of [
    { unknown: true },
    { hold: true },
    { lease: true },
    { peer: "current" as const },
    { peer: "pending" as const },
  ]) {
    const f = setup(options);
    try {
      const before = readFileSync(f.statePath, "utf8");
      assert.equal((await f.run()).preserved, 1);
      assert.equal(readFileSync(f.statePath, "utf8"), before);
      assert(!existsSync(f.tombstonePath));
    } finally {
      f.close();
    }
  }
  const absent = setup({ peer: "absent" });
  try {
    assert.equal((await absent.run()).reclaimed, 1);
  } finally {
    absent.close();
  }
  const locked = setup();
  try {
    mkdirSync(locked.statePath + ".lock", { mode: 0o700 });
    assert.equal((await locked.run()).preserved, 1);
    assert(existsSync(locked.statePath));
    assert(!existsSync(locked.tombstonePath));
  } finally {
    locked.close();
  }
});
test("every durable crash boundary resumes without losing proof or allocating another tombstone slot", async () => {
  for (const stage of ["reserved", "tombstone", "unlinked", "index"] as const) {
    const f = setup();
    try {
      await assert.rejects(
        f.run((at) => {
          if (at === stage) throw new Error("owned crash");
        }),
        /owned crash/,
      );
      if (stage === "reserved" || stage === "tombstone")
        assert(existsSync(f.statePath));
      if (stage !== "reserved") assert(existsSync(f.tombstonePath));
      await f.run();
      assert(!existsSync(f.statePath));
      assert(existsSync(f.tombstonePath));
      const counter = JSON.parse(
        readFileSync(join(f.directory, "gateway-retention.json"), "utf8"),
      );
      assert.equal(counter.count, 1);
      assert.equal(counter.pending, null);
      assert.deepEqual(JSON.parse(readFileSync(f.indexPath, "utf8")).peers, {});
    } finally {
      f.close();
    }
  }
});
test("an interrupted tombstone copy resumes, but conflicting proof or recreated peer state is rejected", async () => {
  const f = setup();
  try {
    await assert.rejects(
      f.run((stage) => {
        if (stage === "tombstone") throw new Error("owned crash");
      }),
    );
    renameSync(f.tombstonePath, f.tombstonePath + ".reclaim.next");
    await f.run();
    assert(existsSync(f.tombstonePath));
    assert(!existsSync(f.tombstonePath + ".reclaim.next"));
    f.file("approvals.json", {
      ...f.bundle,
      entries: [
        {
          peerId: f.peerId,
          approval: f.approve({ approvalRef: "different.approval" }),
        },
      ],
    });
    await assert.rejects(f.run(), /collision/);
    f.file("approvals.json", f.bundle);
    f.file("sessions/" + f.peerId + ".json", { version: 1 });
    await assert.rejects(f.run());
    assert(existsSync(f.statePath));
    assert(existsSync(f.tombstonePath));
  } finally {
    f.close();
  }
});
test("offline lock, exact peer manifest, root signature, identity and signed tombstone capacity fail closed", async () => {
  const f = setup();
  try {
    mkdirSync(join(f.directory, "gateway.lock"), { mode: 0o700 });
    await assert.rejects(f.run(), /EEXIST/);
    rmSync(join(f.directory, "gateway.lock"), { recursive: true });
    f.file("approvals.json", {
      ...f.bundle,
      entries: [{ ...f.bundle.entries[0], peerId: "../escape" }],
    });
    await assert.rejects(f.run(), /HMAC/);
    f.file("approvals.json", {
      ...f.bundle,
      entries: [
        {
          ...f.bundle.entries[0],
          approval: {
            ...f.bundle.entries[0]!.approval,
            signature: "a".repeat(86),
          },
        },
      ],
    });
    await assert.rejects(f.run(), /approval/);
    f.file("approvals.json", f.bundle);
    for (const approval of [
      f.approve({ expiresAt: Math.floor(Date.now() / 1000) - 1 }),
      f.approve({ conversationId: "different-conversation" }),
    ]) {
      f.file("approvals.json", {
        ...f.bundle,
        entries: [{ peerId: f.peerId, approval }],
      });
      await assert.rejects(f.run(), /approval/);
    }
    f.file("approvals.json", {
      ...f.bundle,
      entries: Array.from({ length: 26 }, () => f.bundle.entries[0]),
    });
    await assert.rejects(f.run(), /bounded/);
    f.file("approvals.json", f.bundle);
    const index = JSON.parse(readFileSync(f.indexPath, "utf8"));
    f.file("gateway-index.json", { ...index, keyDigest: "f".repeat(64) });
    await assert.rejects(f.run(), /identity/);
    f.file("gateway-index.json", index);
    f.file("gateway-retention.json", {
      version: 1,
      deployment: index.deployment,
      policyDigest: index.policyDigest,
      keyDigest: index.keyDigest,
      count: 4,
      pending: null,
    });
    await assert.rejects(f.run(), /capacity/);
    assert(existsSync(f.statePath));
    assert(!existsSync(f.tombstonePath));
  } finally {
    f.close();
  }
});

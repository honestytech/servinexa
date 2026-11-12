import { randomBytes } from "node:crypto";
import {
  canonicalJson,
  digest,
  parseJson,
  parseInvocationRequest,
  signResult,
  type InvocationResult,
} from "@servinexa/contracts";
import {
  authorizeHybridExecution,
  verifyHybridWebChatPermission,
  verifyHybridEvidenceApproval,
  verifyHybridReconciliationRequest,
  type HybridTrust,
  type HybridWebChatRequest,
  type HybridWebChatPermission,
  type HybridEnvelope,
  type HybridWebChatUsageReceipt,
} from "@servinexa/runtime";
import type { Installation } from "./runner.ts";
import { privateActionFile } from "./actions.ts";
import { LocalInvocationJournal, emptyLocalJournal } from "./local-journal.ts";
import {
  TrustedExecutionService,
  HttpCapabilityExecutor,
  claimProofs,
  EgressPolicy,
  ApprovedCustomerNetwork,
} from "./adapters.ts";
import type { HttpIntegration } from "../../apps/api/src/infrastructure/http-capabilities.js";
import type { HybridWebChatPolicy } from "../../apps/api/src/config/hybrid-web-chat.js";

type ControlResult = {
  lifecycle: "live" | "terminal" | "unresolved";
  permission?: HybridEnvelope<HybridWebChatPermission> | null | undefined;
  usage: HybridWebChatUsageReceipt;
  phone: unknown;
  expiresAt: number;
  consumption: {
    permissionDigest: string;
    requestDigest: string;
    invocationId: string;
    expiresAt: number;
  } | null;
};
export async function executeLocalHybridWebChat(ports: {
  installation: Installation;
  packageRoot: string;
  localPath: string;
  policy: Record<string, unknown>;
  trust: HybridTrust;
  machineKeyId: string;
  operation: Record<string, unknown>;
  send: (
    op: HybridWebChatRequest["operation"],
    input: unknown,
  ) => Promise<ControlResult>;
  persist: () => void;
  fixture?: { certificate: string };
  operatorMode?: "reconcile" | "maintain";
}) {
  const { installation: i, packageRoot, trust } = ports,
    session = i.webChat!,
    payload = i.payload!;
  const policy = ports.policy as unknown as HybridWebChatPolicy;
  const config = parseJson(
    privateActionFile(ports.localPath, packageRoot),
  ) as unknown as {
    registrations: {
      integrations: HttpIntegration[];
      credentialReferences: string[];
    };
    credentials: Record<string, string>;
    resultKey: string;
    networkCertificate?: string;
  };
  if (
    !config ||
    Object.keys(config).sort().join(",") !==
      [
        "credentials",
        "registrations",
        "resultKey",
        ...(config.networkCertificate === undefined
          ? []
          : ["networkCertificate"]),
      ]
        .sort()
        .join(",") ||
    digest(config.registrations) !== policy.registrationDigest ||
    typeof config.resultKey !== "string" ||
    !/^[a-f0-9]{64}$(?![\s\S])/.test(config.resultKey) ||
    canonicalJson(Object.keys(config.credentials).sort()) !==
      canonicalJson([...config.registrations.credentialReferences].sort())
  )
    throw new Error("Exact private customer-runtime registrations required");
  if (
    config.networkCertificate !== undefined &&
    (typeof config.networkCertificate !== "string" ||
      !policy.network?.certificateDigest)
  )
    throw new Error("An approved private-network certificate is required");
  const customerNetwork = policy.network
    ? new ApprovedCustomerNetwork(
        policy.network,
        config.networkCertificate === undefined
          ? undefined
          : privateActionFile(config.networkCertificate, packageRoot),
      )
    : undefined;
  for (const integration of config.registrations.integrations) {
    const egress = new EgressPolicy(integration.egress, customerNetwork);
    if (
      integration.tenant_id !== trust.scope.tenantId ||
      egress.protocol !== "https:" ||
      (egress.local_fixture && !ports.fixture)
    )
      throw new Error("Unqualified private production targets refused");
  }
  const clock = () => Math.floor(Date.now() / 1000);
  const operatorApproval = ports.operatorMode
    ? verifyHybridEvidenceApproval(
        (ports.operation.input as Record<string, unknown>)?.approval,
        trust,
        {
          enrollmentId: i.enrollment.payload.enrollmentId,
          releaseId: i.state.active!.payload.releaseId,
          actionPolicyDigest: digest(policy),
          conversationId: session.conversationId,
          ownerKeyId: ports.machineKeyId,
        },
        clock(),
      )
    : undefined;
  if (ports.operatorMode === "maintain") {
    if (operatorApproval?.kind !== "servinexa.hybrid-local-retention/1")
      throw new Error("Explicit signed market retention approval required");
    const journal = session.journal;
    if (!journal) throw new Error("Missing local journal");
    if (operatorApproval.legalHold) {
      journal.legalHold = true;
      ports.persist();
      return { command: "hybrid-maintain", held: true, purged: false };
    }
    if (journal.legalHold)
      return { command: "hybrid-maintain", held: true, purged: false };
    if (journal.retention)
      return {
        command: "hybrid-maintain",
        purged: false,
        alreadyCompacted: true,
      };
    const cutoff = clock() - operatorApproval.retentionSeconds;
    const conversations = Object.values(journal.conversations);
    const invocations = Object.values(journal.invocations);
    if (
      !conversations.length ||
      !session.expiresAt ||
      session.expiresAt >= cutoff ||
      conversations.some((row) => {
        const state = parseJson(row.state) as {
          completed?: boolean;
          pending?: unknown;
        };
        return row.updated_at >= cutoff || !state.completed || !!state.pending;
      }) ||
      Object.values(journal.confirmations).some(
        (row) => row.expires_at > clock(),
      ) ||
      invocations.some(
        (row) =>
          !["succeeded", "failed"].includes(row.status) ||
          row.updated_at >= cutoff ||
          (row.lease_until !== null && row.lease_until > clock()) ||
          !row.result ||
          !row.result_digest ||
          !session.acknowledgements?.[row.id],
      )
    )
      return { command: "hybrid-maintain", purged: false, preserved: true };
    const journalDigest = digest(journal);
    journal.retention = {
      approvalDigest: digest(operatorApproval),
      marketId: operatorApproval.marketId,
      purgedAt: clock(),
      journalDigest,
      conversations: Object.fromEntries(
        conversations.map((row) => [row.id, row.revision]),
      ),
      invocations: Object.fromEntries(
        invocations.map((row) => [
          row.id,
          {
            requestDigest: digest(parseJson(row.request)),
            resultDigest: row.result_digest,
            idempotencyKey: row.idempotency_key,
          },
        ]),
      ),
    };
    journal.conversations = {};
    journal.invocations = {};
    journal.confirmations = {};
    journal.turns = {};
    delete session.view;
    delete session.permission;
    ports.persist();
    return { command: "hybrid-maintain", purged: true, journalDigest };
  }
  const authorize = () => {
    i.state = authorizeHybridExecution(
      i.enrollment,
      i.state,
      payload,
      trust,
      clock(),
      ports.machineKeyId,
    );
    if (
      !session.expiresAt ||
      (!ports.operatorMode && clock() >= session.expiresAt)
    )
      throw new Error("Expired private conversation");
  };
  const op = String(ports.operation.operation),
    input = ports.operation.input as Record<string, unknown>;
  if (session.journal?.retention)
    throw new Error("Terminal journal compacted; replay refused");
  let control = await ports.send(op === "open" ? "open" : "status", {});
  authorize();
  const id =
    "hybrid.webchat." +
    digest([trust.scope, session.conversationId]).slice(0, 40);
  const actor = "hybrid.customer." + digest(id).slice(0, 40),
    customer = Object.freeze({}),
    worker = Object.freeze({});
  session.journal ??= emptyLocalJournal();
  let staging = ports.operatorMode === "reconcile";
  const journal = new LocalInvocationJournal(
    () => session.journal!,
    (state) => {
      session.journal = state;
      if (!staging) ports.persist();
    },
  );
  const principal = () => {
    authorize();
    if (
      operatorApproval &&
      (clock() < operatorApproval.approvedAt ||
        clock() >= operatorApproval.expiresAt)
    )
      throw new Error("Expired operator evidence approval");
    return {
      tenant_id: trust.scope.tenantId,
      actor_id: actor,
      roles: ["customer"] as const,
      grants: policy.grants,
      expires_at:
        ports.operatorMode === "reconcile"
          ? operatorApproval!.expiresAt
          : session.expiresAt!,
    };
  };
  const service = new TrustedExecutionService({
    journal,
    capabilities: payload.capabilities,
    resultKey: Buffer.from(config.resultKey, "hex"),
    clock,
    newId: () => randomBytes(16).toString("hex"),
    proofs: claimProofs,
    authenticator: {
      verify: (token, role) => {
        const p = principal();
        if (token === customer && role === "customer") return p;
        if (token === worker && ["executor", "reconciler"].includes(role))
          return {
            ...p,
            actor_id: "hybrid.local.worker",
            roles: ["executor", "reconciler"],
          };
        if (
          token === operatorApproval &&
          role === "reconciler" &&
          operatorApproval?.kind === "servinexa.hybrid-effect-reconciliation/1"
        )
          return {
            ...p,
            actor_id: operatorApproval.reconcilerId,
            roles: ["reconciler"],
            grants: operatorApproval.grants,
            expires_at: operatorApproval.expiresAt,
          };
        throw new Error("Private local actor required");
      },
      actor: (tenant, given) => {
        if (tenant !== trust.scope.tenantId || given !== actor)
          throw new Error("Private local owner required");
        return principal();
      },
      isCredential: (value) => value === session.sessionSecret,
    },
  });
  let view =
    op === "open"
      ? await service.create(customer, id, payload.experience)
      : await service.get(customer, id);
  const pending = () => {
    const p = view.outcome.state.pending?.request;
    if (!p) throw new Error("No local pending invocation");
    return p;
  };
  if (op === "reconcile" && ports.operatorMode === "reconcile") {
    if (operatorApproval?.kind !== "servinexa.hybrid-effect-reconciliation/1")
      throw new Error("Explicit signed reconciliation evidence required");
    const approval = operatorApproval;
    let row = session.journal.invocations[approval.invocationId];
    if (!row) throw new Error("Missing pinned uncertain invocation");
    const request = parseInvocationRequest(parseJson(row.request));
    verifyHybridReconciliationRequest(approval, request);
    if (
      session.permission?.payload.invocationId !== row.id ||
      session.localConsumed?.[row.id] !== digest(request) ||
      (approval.result.status === "succeeded" &&
        row.dispatch_started_at === null)
    )
      throw new Error(
        "Durable exact dispatch and consumed permission evidence required",
      );
    const cap = payload.capabilities.find(
      (cap) => digest(cap) === request.capability_digest,
    );
    if (
      !cap ||
      (row.dispatch_started_at !== null &&
        approval.evidence.observedAt < row.dispatch_started_at)
    )
      throw new Error(
        "Evidence predates dispatch or capability is unavailable",
      );
    const receipts = (session.journal.reconciliations ??= {});
    const previous = receipts[approval.approvalRef];
    if (previous && previous.approvalDigest !== digest(approval))
      throw new Error("Conflicting reconciliation approval");
    if (!previous && view.revision !== approval.expectedRevision)
      throw new Error("Stale reconciliation revision or outcome");
    if (
      !previous &&
      row.status === "claimed" &&
      row.lease_until !== null &&
      row.lease_until <= clock()
    ) {
      view = await service.recover(worker, id);
      row = session.journal.invocations[approval.invocationId]!;
    }
    if (!previous && row.status !== "unknown")
      throw new Error("Uncertain outcome or expired claim required");
    if (Object.keys(receipts).length >= 1024 && !previous)
      throw new Error("Local reconciliation audit capacity reached");
    view = await service.reconcile(
      operatorApproval,
      id,
      row.id,
      signResult(approval.result, Buffer.from(config.resultKey, "hex")),
    );
    receipts[approval.approvalRef] = {
      approvalDigest: digest(approval),
      resultDigest: digest(approval.result),
      evidenceDigest: approval.evidence.digest,
      operatorId: approval.operatorId,
      reconcilerId: approval.reconcilerId,
      expectedRevision: approval.expectedRevision,
      revision: view.revision,
      acceptedAt: previous?.acceptedAt ?? clock(),
    };
    // The canonical transition and operator receipt share one fsync/rename.
    session.journal.reconciliations = receipts;
    staging = false;
    ports.persist();
  } else if (op === "input") {
    if (
      !input ||
      Object.keys(input).sort().join(",") !== "event,revision,turnId"
    )
      throw new Error("Invalid local turn");
    view = await service.advance(customer, id, input.event, {
      revision: input.revision,
      turn_id: input.turnId,
    });
  } else if (op === "confirm") {
    const p = pending();
    if (
      !input ||
      Object.keys(input).sort().join(",") !==
        "confirmed,inputDigest,invocationId" ||
      input.confirmed !== true ||
      input.invocationId !== p.invocation_id ||
      input.inputDigest !== p.input_digest
    )
      throw new Error("Exact local pending-input consent required");
    control = await ports.send("confirm", {
      request: { ...p, confirmed: false },
    });
    session.permission = null;
  } else if (op === "phone") {
    control = await ports.send("phone", input);
    if (control.permission) {
      const p = pending();
      verifyHybridWebChatPermission(
        control.permission,
        trust,
        payload,
        i.enrollment.payload.enrollmentId,
        i.state.active!.payload.releaseId,
        session.conversationId,
        { ...p, confirmed: true },
        clock(),
      );
      if (view.invocation_status !== "ready") {
        const evidence = await service.issueConfirmation(
          customer,
          id,
          p.invocation_id,
          { input_digest: p.input_digest, ttl: 30 },
        );
        view = await service.authorize(customer, id, p.invocation_id, evidence);
      }
      verifyHybridWebChatPermission(
        control.permission,
        trust,
        payload,
        i.enrollment.payload.enrollmentId,
        i.state.active!.payload.releaseId,
        session.conversationId,
        pending(),
        clock(),
      );
      session.permission = control.permission;
    }
  } else if (op === "execute") {
    const permission = session.permission;
    session.localConsumed ??= {};
    if (permission && session.localConsumed[permission.payload.invocationId]) {
      view = await service.recover(worker, id);
    } else {
      const p = pending();
      verifyHybridWebChatPermission(
        permission,
        trust,
        payload,
        i.enrollment.payload.enrollmentId,
        i.state.active!.payload.releaseId,
        session.conversationId,
        p,
        clock(),
      );
      const consume = async () => {
        authorize();
        verifyHybridWebChatPermission(
          permission,
          trust,
          payload,
          i.enrollment.payload.enrollmentId,
          i.state.active!.payload.releaseId,
          session.conversationId,
          p,
          clock(),
        );
        control = await ports.send("execute", { permission });
        if (
          control.consumption?.permissionDigest !== digest(permission) ||
          control.consumption.requestDigest !== digest(p) ||
          control.consumption.invocationId !== p.invocation_id ||
          clock() >= control.consumption.expiresAt
        )
          throw new Error(
            "Current central consumption acknowledgement required",
          );
      };
      await consume();
      const base = new HttpCapabilityExecutor({
        capabilities: payload.capabilities,
        integrations: config.registrations.integrations.map((integration) => ({
          ...integration,
          connector: {
            ...integration.connector,
            headers: {
              ...integration.connector.headers,
              ...(ports.fixture
                ? { "X-Servinexa-Runtime-Pid": String(process.pid) }
                : {}),
            },
          },
        })),
        resultKey: Buffer.from(config.resultKey, "hex"),
        enableNonproduction: true,
        ...(customerNetwork ? { customerNetwork } : {}),
        ...(ports.fixture &&
        config.registrations.integrations.every((r) => r.egress.local_fixture)
          ? { fixtureCertificate: ports.fixture.certificate }
          : {}),
        secrets: {
          resolve: (tenant, revision, reference) => {
            if (
              tenant !== trust.scope.tenantId ||
              !config.registrations.integrations.some(
                (r) => r.integration_revision === revision,
              ) ||
              !config.credentials[reference]
            )
              throw new Error("Unapproved local credential");
            return privateActionFile(
              config.credentials[reference],
              packageRoot,
              4096,
            ).trim();
          },
        },
      });
      session.localConsumed[p.invocation_id] = digest(p);
      ports.persist();
      view = await service.executeHttp(worker, id, p.invocation_id, {
        kind: "secure_http",
        enabled: true,
        forClaim: (s, token, claim) => ({
          execute: async (request) => {
            await consume();
            return base.forClaim(s, token, claim).execute(request);
          },
        }),
      });
    }
  } else if (op === "recover") view = await service.recover(worker, id);
  else if (!["open", "status"].includes(op))
    throw new Error("Unsupported private local operation");
  const consumedId = session.permission?.payload.invocationId;
  const row = consumedId ? session.journal.invocations[consumedId] : undefined;
  if (row?.result && session.localConsumed?.[row.id]) {
    const acknowledgement = {
      permissionDigest: digest(session.permission),
      result: parseJson(row.result) as unknown as InvocationResult,
      currentNode: view.outcome.state.current_node,
      status: view.outcome.status,
      journalDigest: digest(session.journal),
    };
    session.acknowledgements ??= {};
    if (session.acknowledgements[row.id] !== digest(acknowledgement)) {
      control = await ports.send("ack", acknowledgement);
      session.acknowledgements[row.id] = digest(acknowledgement);
      if (control.lifecycle === "live") session.permission = null;
      ports.persist();
    }
  }
  session.view = view;
  ports.persist();
  return {
    command: "web-chat",
    status: view.outcome.status,
    conversationId: session.conversationId,
    conversationExpiresAt: session.expiresAt,
    revision: view.revision,
    interaction: view.outcome.interaction ?? null,
    invocationStatus: view.invocation_status,
    phone: control.phone,
    pending: view.outcome.state.pending
      ? {
          invocationId: view.outcome.state.pending.request.invocation_id,
          inputDigest: view.outcome.state.pending.request.input_digest,
        }
      : null,
    permissionExpiresAt: session.permission?.payload.expiresAt ?? null,
    usage: control.usage,
    executionPlacement: "customer-runtime",
    runtimePid: process.pid,
  };
}

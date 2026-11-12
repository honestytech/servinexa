import { randomBytes } from "node:crypto";
import {
  canonicalJson,
  digest,
  parseJson,
  type InvocationResult,
} from "@servinexa/contracts";
import {
  authorizeHybridExecution,
  verifyHybridWebChatPermission,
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
  };
  if (
    !config ||
    Object.keys(config).sort().join(",") !==
      "credentials,registrations,resultKey" ||
    digest(config.registrations) !== policy.registrationDigest ||
    typeof config.resultKey !== "string" ||
    !/^[a-f0-9]{64}$(?![\s\S])/.test(config.resultKey) ||
    canonicalJson(Object.keys(config.credentials).sort()) !==
      canonicalJson([...config.registrations.credentialReferences].sort())
  )
    throw new Error("Exact private customer-runtime registrations required");
  for (const integration of config.registrations.integrations) {
    const egress = new EgressPolicy(integration.egress);
    if (
      integration.tenant_id !== trust.scope.tenantId ||
      egress.protocol !== "https:" ||
      (egress.local_fixture && !ports.fixture)
    )
      throw new Error("Unqualified private production targets refused");
  }
  const clock = () => Math.floor(Date.now() / 1000);
  const authorize = () => {
    i.state = authorizeHybridExecution(
      i.enrollment,
      i.state,
      payload,
      trust,
      clock(),
      ports.machineKeyId,
    );
    if (!session.expiresAt || clock() >= session.expiresAt)
      throw new Error("Expired private conversation");
  };
  const op = String(ports.operation.operation),
    input = ports.operation.input as Record<string, unknown>;
  let control = await ports.send(op === "open" ? "open" : "status", {});
  authorize();
  const id =
    "hybrid.webchat." +
    digest([trust.scope, session.conversationId]).slice(0, 40);
  const actor = "hybrid.customer." + digest(id).slice(0, 40),
    customer = Object.freeze({}),
    worker = Object.freeze({});
  session.journal ??= emptyLocalJournal();
  const journal = new LocalInvocationJournal(
    () => session.journal!,
    (state) => {
      session.journal = state;
      ports.persist();
    },
  );
  const principal = () => {
    authorize();
    return {
      tenant_id: trust.scope.tenantId,
      actor_id: actor,
      roles: ["customer"] as const,
      grants: policy.grants,
      expires_at: session.expiresAt!,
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
  if (op === "input") {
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
        ...(ports.fixture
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

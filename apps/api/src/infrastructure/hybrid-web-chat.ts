import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createPublicKey,
  hkdfSync,
  randomBytes,
  verify,
} from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  canonicalJson,
  digest,
  parseInvocationRequest,
  parseInvocationResult,
  validatePayload,
  type BillingUsage,
  type CommercialPlan,
  type InvocationRequest,
  type ManagedConversation,
} from "@servinexa/contracts";
import {
  authorizeHybridExecution,
  isHybridEnvelope,
  verifyHybridWebChatPermission,
  type HybridEnvelope,
  type HybridPayload,
  type HybridWebChatPermission,
  type HybridWebChatRequest,
  type HybridWebChatUsageReceipt,
} from "@servinexa/runtime";
import { ControlRejected } from "../application/control-policy.js";
import {
  exactHybridUsageObject as exact,
  hybridUsageIdentifier,
} from "../application/hybrid-usage.js";
import {
  validateHybridScope,
  type HybridDeliveryService,
} from "../application/hybrid-delivery.js";
import { ProductionService } from "../application/production.js";
import { checkGrant } from "../application/authorization.js";
import {
  PhoneVerification,
  type PhoneVerificationProvider,
  type PhoneVerificationScope,
  type PhoneVerificationState,
} from "../application/phone-verification.js";
import type { BillingService } from "../application/billing.js";
import type {
  HybridWebChatConfiguration,
  HybridWebChatPin,
} from "../config/hybrid-web-chat.js";
import { PostgresProductionRepository } from "./production-repository.js";
import { PostgresBillingRepository } from "./billing-repository.js";
import { FileHybridDeliveryRepository } from "./hybrid-repository.js";
import { PostgresPhoneVerificationStore } from "./phone-verification-store.js";
import { TwilioVerify } from "./twilio-verify.js";
import { managedConversationMeter } from "./runtime-meter.js";

type BrokerState = {
  secretDigest: string;
  authorityDigest: string;
  usage: HybridWebChatUsageReceipt;
  expiresAt: number;
  sequence: number;
  requestDigest: string;
  reply: unknown | null;
  pending?: InvocationRequest;
  phone?: PhoneVerificationState;
  permission?: HybridEnvelope<HybridWebChatPermission>;
  consumption?: {
    permissionDigest: string;
    requestDigest: string;
    invocationId: string;
    issuedAt: number;
    expiresAt: number;
  };
  lifecycle: "live" | "terminal" | "unresolved";
  acknowledgement?: unknown;
};
const refused = (): never => {
  throw new ControlRejected(403, "HYBRID_WEB_CHAT_REFUSED");
};
const normalized = (request: InvocationRequest): InvocationRequest => ({
  ...request,
  confirmed: false,
});

/** Admission/Verify/control only. No workflow engine, execution journal, registrations or HTTP executor. */
export class HybridWebChatBroker {
  readonly #phone: PhoneVerification;
  readonly #pins: HybridWebChatPin[];
  readonly #sessionKey: Buffer;
  constructor(
    private readonly ports: {
      pool: Pool;
      config: HybridWebChatConfiguration;
      hybrid: HybridDeliveryService;
      production: ProductionService;
      billing: BillingService;
      billingRepository: PostgresBillingRepository;
      phoneStore: PostgresPhoneVerificationStore;
      key: Uint8Array;
      clock: () => number;
      provider?: PhoneVerificationProvider;
    },
  ) {
    if (
      !(ports.production.repository instanceof PostgresProductionRepository) ||
      !(
        ports.hybrid.ports.repository instanceof FileHybridDeliveryRepository
      ) ||
      !ports.hybrid.ports.business ||
      !ports.billing.meteringEnabled ||
      (ports.provider && process.env.NODE_ENV !== "test")
    )
      throw new Error(
        "Actual governed hybrid/Production/Verify composition required",
      );
    this.#pins = structuredClone(ports.config.pins);
    this.#sessionKey = Buffer.from(
      hkdfSync(
        "sha256",
        ports.key,
        "",
        "servinexa.hybrid-web-chat.sessions.v1",
        32,
      ),
    );
    for (const pin of this.#pins)
      if (
        pin.policy.usage?.kind !==
        "servinexa.hybrid-online-conversation-usage/1"
      )
        throw new Error(
          "Explicit online hybrid conversation usage approval required",
        );
    this.#phone = new PhoneVerification(
      ports.phoneStore,
      ports.provider ?? new TwilioVerify(),
      ports.clock,
    );
  }
  private seal(id: string, value: BrokerState) {
    const body = Buffer.from(canonicalJson(value));
    if (body.length > 262144)
      throw new ControlRejected(413, "HYBRID_WEB_CHAT_STATE_LIMIT");
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", this.#sessionKey, iv);
    cipher.setAAD(Buffer.from(id));
    return Buffer.concat([
      iv,
      cipher.update(body),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString("base64");
  }
  private open(id: string, value: string): BrokerState {
    if (value.length > 350000) return refused();
    try {
      const body = Buffer.from(value, "base64"),
        decipher = createDecipheriv(
          "aes-256-gcm",
          this.#sessionKey,
          body.subarray(0, 12),
        );
      decipher.setAAD(Buffer.from(id));
      decipher.setAuthTag(body.subarray(-16));
      return JSON.parse(
        Buffer.concat([
          decipher.update(body.subarray(12, -16)),
          decipher.final(),
        ]).toString("utf8"),
      ) as BrokerState;
    } catch {
      return refused();
    }
  }
  private pending(
    input: unknown,
    payload: HybridPayload,
    pin: HybridWebChatPin,
  ) {
    const request = parseInvocationRequest(input),
      cap = payload.capabilities.find(
        (c) => digest(c) === request.capability_digest,
      );
    const node = payload.experience.nodes[request.node_id];
    if (
      !cap ||
      cap.execution.kind !== "http" ||
      !node ||
      node.type !== "action" ||
      request.definition_digest !== digest(payload.experience) ||
      request.max_attempts !== 1 ||
      request.input_digest !== digest(request.inputs) ||
      canonicalJson(request.capability) !==
        canonicalJson(payload.experience.capability_refs[node.capability]) ||
      canonicalJson(request.policy) !== canonicalJson(cap.policy) ||
      !cap.policy.confirmation_required ||
      !node.confirmation_required ||
      request.permission !== node.authorization.permission
    )
      return refused();
    validatePayload(cap.inputs, request.inputs);
    checkGrant(
      {
        tenant_id: pin.scope.tenantId,
        actor_id: "hybrid.customer",
        roles: ["customer"],
        grants: pin.policy.grants,
      },
      request,
    );
    return normalized(request);
  }
  async handle(input: unknown) {
    if (!isHybridEnvelope(input))
      throw new ControlRejected(422, "INVALID_HYBRID_WEB_CHAT");
    exact(
      input.payload,
      "kind,scope,enrollmentId,releaseId,runtimeDigest,conversationId,sessionSecret,sequence,issuedAt,expiresAt,operation,input",
    );
    const request = input.payload as unknown as HybridWebChatRequest;
    validateHybridScope(request.scope);
    if (
      request.kind !== "servinexa.hybrid-web-chat-request/1" ||
      ![request.enrollmentId, request.releaseId, request.conversationId].every(
        hybridUsageIdentifier,
      ) ||
      !Number.isSafeInteger(request.sequence) ||
      request.sequence < 1 ||
      !Number.isSafeInteger(request.issuedAt) ||
      !Number.isSafeInteger(request.expiresAt) ||
      request.expiresAt <= request.issuedAt ||
      request.expiresAt - request.issuedAt > 30 ||
      typeof request.sessionSecret !== "string" ||
      !/^[A-Za-z0-9_-]{43}$(?![\s\S])/.test(request.sessionSecret) ||
      ![
        "open",
        "confirm",
        "phone",
        "execute",
        "ack",
        "status",
        "recover",
      ].includes(request.operation)
    )
      throw new ControlRejected(422, "INVALID_HYBRID_WEB_CHAT");
    const pin = this.#pins.find(
      (p) =>
        canonicalJson(p.scope) === canonicalJson(request.scope) &&
        p.enrollmentId === request.enrollmentId &&
        p.releaseId === request.releaseId &&
        p.runtimeDigest === request.runtimeDigest &&
        p.machineKeyId === input.keyId,
    );
    if (!pin) return refused();
    const now = () => Math.floor(this.ports.clock());
    const current = () => {
      const at = now();
      if (
        at < pin.approvedAt ||
        at >= pin.expiresAt ||
        at < request.issuedAt ||
        at >= request.expiresAt ||
        at < pin.policy.usage.approvedAt ||
        at >= pin.policy.usage.expiresAt
      )
        return refused();
    };
    current();
    const client = await this.ports.pool.connect();
    let committed = false;
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='3s'");
      return await (
        this.ports.production.repository as PostgresProductionRepository
      ).withClient(client, pin.scope.tenantId, async (production) => {
        const publication = production.publications.find(
          (p) =>
            p.application_id === pin.scope.applicationId &&
            p.binding.id === pin.bindingId,
        );
        if (
          !publication ||
          publication.binding.runtime_placement !== "hybrid" ||
          publication.binding.channel !== "web_chat"
        )
          return refused();
        const service = new ProductionService(
          {
            guard: async (_tenant, work) => work(production),
            transaction: async () => {
              throw new Error("Read-only broker guard");
            },
          },
          this.ports.production.clock,
          this.ports.production.requirements,
          this.ports.production.validateActor,
          this.ports.production.billingAdmission,
          this.ports.production.isCredential,
        );
        return service.executeApprovedPublication(
          publication,
          () =>
            (
              this.ports.hybrid.ports.repository as FileHybridDeliveryRepository
            ).guard(pin.scope, async (enrollment) => {
              if (
                !enrollment ||
                enrollment.revoked ||
                !enrollment.payload?.business ||
                enrollment.runtimeKeyId !== pin.machineKeyId ||
                enrollment.bindingId !== pin.bindingId ||
                enrollment.enrollment.payload.enrollmentId !==
                  pin.enrollmentId ||
                enrollment.guard.active?.payload.releaseId !== pin.releaseId ||
                enrollment.payload.business.phonePolicy !==
                  "twilio-verify-per-action" ||
                enrollment.payload.business.actionPolicyDigest !==
                  digest(pin.policy) ||
                pin.expiresAt > enrollment.payload.business.expiresAt
              )
                return refused();
              if (
                !verify(
                  null,
                  Buffer.from(canonicalJson(request)),
                  createPublicKey(enrollment.runtimePublicKey),
                  Buffer.from(input.signature, "base64url"),
                )
              )
                return refused();
              const payload = enrollment.payload,
                trust = this.ports.hybrid.ports.signing.trust(
                  pin.scope,
                  pin.runtimeDigest,
                );
              authorizeHybridExecution(
                enrollment.enrollment,
                enrollment.guard,
                payload,
                trust,
                now(),
                pin.machineKeyId,
              );
              return this.ports.billingRepository.withClient(
                client,
                pin.scope.tenantId,
                async (tx) => {
                  const entitlement = await tx.latestEntitlement(),
                    commercial = pin.policy.commercial;
                  const plan = (
                    await tx.get<CommercialPlan>("plan", commercial.planId)
                  )?.data;
                  if (
                    !entitlement ||
                    entitlement.state !== "active" ||
                    digest(entitlement) !== commercial.entitlementDigest ||
                    entitlement.period.id !== commercial.periodId ||
                    entitlement.period.plan_id !== commercial.planId ||
                    !plan ||
                    digest(plan) !== commercial.planDigest
                  )
                    return refused();
                  const admitted = async () => {
                    current();
                    if (
                      now() < entitlement.period.starts_at ||
                      now() >= entitlement.period.ends_at
                    )
                      return refused();
                    await service.executeApprovedPublication(
                      publication,
                      async () => {
                        if (
                          canonicalJson(
                            this.ports.hybrid.ports.business!.approve(
                              enrollment,
                              publication,
                              production,
                              pin.businessApprovalRef,
                            ),
                          ) !== canonicalJson(payload.business)
                        )
                          return refused();
                        await this.ports.billing.assertEntitled(
                          pin.scope.tenantId,
                          {
                            tenant_id: pin.scope.tenantId,
                            latestEntitlement: async () => entitlement,
                          },
                        );
                      },
                      undefined,
                      "admitted_conversation",
                    );
                  };
                  await admitted();
                  const credentialScope = {
                    tenant: pin.scope.tenantId,
                    application: pin.scope.applicationId,
                    binding: pin.bindingId,
                    conversation: request.conversationId,
                    mock: false,
                  };
                  const credentials =
                    await this.ports.phoneStore.configuration(credentialScope);
                  if (
                    credentials.revision !== pin.policy.phone.revision ||
                    credentials.account_sid !== pin.policy.phone.account_sid ||
                    credentials.service_sid !== pin.policy.phone.service_sid
                  )
                    return refused();
                  return this.session(
                    pin,
                    request,
                    digest(input),
                    digest(payload),
                    {
                      client,
                      receipt: async (id, fresh) => {
                        const source: ManagedConversation = {
                          tenant_id: pin.scope.tenantId,
                          application_id: pin.scope.applicationId,
                          binding_id: pin.bindingId,
                          version_id: publication.version.id,
                          conversation_id: id,
                          channel: "web_chat",
                          surface: "hybrid",
                          hybrid_authority: {
                            kind: pin.policy.usage.kind,
                            runtime_id: pin.scope.runtimeId,
                            enrollment_id: pin.enrollmentId,
                            release_id: pin.releaseId,
                            runtime_digest: pin.runtimeDigest,
                            machine_key_id: pin.machineKeyId,
                            business_digest: digest(payload.business),
                            policy_digest: digest(pin.policy),
                            approval_ref: pin.policy.usage.approvalRef,
                          },
                        };
                        if (fresh)
                          await managedConversationMeter(
                            this.ports.billingRepository,
                            this.ports.clock,
                          )(client, source);
                        const usageId = `runtime.hybrid.web_chat.${id}`,
                          usage = await tx.get<BillingUsage>("usage", usageId);
                        if (
                          !usage ||
                          usage.data.period_id !== commercial.periodId ||
                          usage.data.quantity !== "1" ||
                          usage.data.metric !== "conversation" ||
                          canonicalJson(usage.data.source) !==
                            canonicalJson(source)
                        )
                          return refused();
                        return {
                          kind: "servinexa.hybrid-online-conversation-receipt/1",
                          usageId,
                          periodId: commercial.periodId,
                          quantity: "1",
                          metric: "conversation",
                          admittedAt: usage.data.occurred_at,
                          sourceDigest: digest(source),
                        };
                      },
                      commit: async () => {
                        await admitted();
                        await client.query("COMMIT");
                        committed = true;
                      },
                    },
                    async (state, save, scope, id) => {
                      if (request.operation === "confirm") {
                        exact(request.input, "request");
                        if (state.lifecycle !== "live" || state.consumption)
                          return refused();
                        state.pending = this.pending(
                          request.input.request,
                          payload,
                          pin,
                        );
                        delete state.phone;
                        delete state.permission;
                        await save();
                      } else if (request.operation === "phone") {
                        exact(request.input, "value");
                        if (
                          !state.pending ||
                          state.lifecycle !== "live" ||
                          state.consumption
                        )
                          return refused();
                        if (
                          request.input.value !== null &&
                          (typeof request.input.value !== "string" ||
                            request.input.value.length > 32)
                        )
                          throw new ControlRejected(
                            422,
                            "INVALID_HYBRID_WEB_CHAT",
                          );
                        const checked = await this.#phone.require(
                          scope,
                          state.pending,
                          state.phone,
                          request.input.value === null
                            ? undefined
                            : String(request.input.value),
                          async (value) => {
                            state.phone = value;
                            await save();
                          },
                        );
                        if (checked.allowed && !state.permission) {
                          await admitted();
                          const proof = await this.#phone.verified(
                            scope,
                            state.pending,
                            state.phone,
                          );
                          const granted = { ...state.pending, confirmed: true };
                          state.permission =
                            this.ports.hybrid.ports.signing.root<HybridWebChatPermission>(
                              {
                                kind: "servinexa.hybrid-web-chat-permission/1",
                                scope: pin.scope,
                                enrollmentId: pin.enrollmentId,
                                releaseId: pin.releaseId,
                                runtimeDigest: pin.runtimeDigest,
                                machineKeyId: pin.machineKeyId,
                                businessDigest: digest(payload.business),
                                actionPolicyDigest: digest(pin.policy),
                                conversationId: request.conversationId,
                                invocationId: granted.invocation_id,
                                requestDigest: digest(granted),
                                inputDigest: granted.input_digest,
                                phoneDigest: createHmac(
                                  "sha256",
                                  this.ports.key,
                                )
                                  .update(
                                    canonicalJson([
                                      id,
                                      proof.phone,
                                      proof.verification,
                                    ]),
                                  )
                                  .digest("hex"),
                                verificationRevision: proof.revision,
                                issuedAt: now(),
                                expiresAt: Math.floor(
                                  Math.min(
                                    now() + 30,
                                    proof.expires_at,
                                    state.expiresAt,
                                    request.expiresAt,
                                  ),
                                ),
                              },
                            );
                          await save();
                        }
                      } else if (request.operation === "execute") {
                        exact(request.input, "permission");
                        if (
                          !state.permission ||
                          !state.pending ||
                          canonicalJson(request.input.permission) !==
                            canonicalJson(state.permission)
                        )
                          return refused();
                        try {
                          verifyHybridWebChatPermission(
                            state.permission,
                            trust,
                            payload,
                            pin.enrollmentId,
                            pin.releaseId,
                            request.conversationId,
                            { ...state.pending, confirmed: true },
                            now(),
                          );
                        } catch {
                          return refused();
                        }
                        await this.#phone.verified(
                          scope,
                          state.pending,
                          state.phone,
                        );
                        await admitted();
                        state.consumption ??= {
                          permissionDigest: digest(state.permission),
                          requestDigest: state.permission.payload.requestDigest,
                          invocationId: state.permission.payload.invocationId,
                          issuedAt: now(),
                          expiresAt: state.permission.payload.expiresAt,
                        };
                        if (state.lifecycle !== "terminal")
                          state.lifecycle = "unresolved";
                        await save();
                      } else if (request.operation === "ack") {
                        exact(
                          request.input,
                          "permissionDigest,result,currentNode,status,journalDigest",
                        );
                        if (
                          state.acknowledgement &&
                          canonicalJson(state.acknowledgement) ===
                            canonicalJson(request.input)
                        )
                          return {
                            usage: state.usage,
                            expiresAt: state.expiresAt,
                            lifecycle: state.lifecycle,
                            permission: state.permission ?? null,
                            consumption: state.consumption ?? null,
                            acknowledgement: state.acknowledgement,
                            phone: null,
                          };
                        if (
                          !state.consumption ||
                          !state.pending ||
                          request.input.permissionDigest !==
                            state.consumption.permissionDigest ||
                          typeof request.input.journalDigest !== "string" ||
                          !/^[a-f0-9]{64}$(?![\s\S])/.test(
                            request.input.journalDigest,
                          )
                        )
                          return refused();
                        const result = parseInvocationResult(
                            request.input.result,
                          ),
                          pending = state.pending;
                        if (
                          result.invocation_id !== pending.invocation_id ||
                          result.input_digest !== pending.input_digest ||
                          result.capability_digest !== pending.capability_digest
                        )
                          return refused();
                        const cap = payload.capabilities.find(
                          (c) => digest(c) === pending.capability_digest,
                        )!;
                        if (result.status === "succeeded")
                          validatePayload(cap.outputs, result.outputs ?? {});
                        const node =
                          typeof request.input.currentNode === "string"
                            ? payload.experience.nodes[
                                request.input.currentNode
                              ]
                            : null;
                        const terminal =
                          request.input.status === "completed" &&
                          node?.type === "end" &&
                          ["succeeded", "failed"].includes(result.status);
                        if (request.input.status === "completed" && !terminal)
                          return refused();
                        state.acknowledgement = request.input;
                        state.lifecycle = terminal
                          ? "terminal"
                          : ["unknown", "pending"].includes(result.status)
                            ? "unresolved"
                            : "live";
                        if (state.lifecycle === "live") {
                          delete state.pending;
                          delete state.permission;
                          delete state.phone;
                          delete state.consumption;
                        }
                        await save();
                      } else exact(request.input, "");
                      return {
                        usage: state.usage,
                        expiresAt: state.expiresAt,
                        lifecycle: state.lifecycle,
                        permission: state.permission ?? null,
                        consumption: state.consumption ?? null,
                        acknowledgement: state.acknowledgement ?? null,
                        phone: state.phone
                          ? {
                              step: state.phone.step,
                              error: state.phone.error ?? null,
                              expiresAt: state.phone.expires_at,
                            }
                          : null,
                      };
                    },
                  );
                },
              );
            }),
          undefined,
          "admitted_conversation",
        );
      });
    } finally {
      if (!committed) await client.query("ROLLBACK");
      client.release();
    }
  }
  private async session<T>(
    pin: HybridWebChatPin,
    request: HybridWebChatRequest,
    fingerprint: string,
    authorityDigest: string,
    admission: {
      client: PoolClient;
      receipt: (
        id: string,
        fresh: boolean,
      ) => Promise<HybridWebChatUsageReceipt>;
      commit: () => Promise<void>;
    },
    work: (
      state: BrokerState,
      save: () => Promise<void>,
      scope: PhoneVerificationScope,
      id: string,
    ) => Promise<T>,
  ) {
    const client = await this.ports.pool.connect(),
      id =
        "hybrid.webchat." +
        digest([pin.scope, request.conversationId]).slice(0, 40);
    const scope = {
      tenant: pin.scope.tenantId,
      application: pin.scope.applicationId,
      binding: pin.bindingId,
      conversation: id,
      mock: false,
    };
    let locked = false;
    try {
      await client.query("SET lock_timeout='3s'");
      await client.query(
        "SELECT pg_advisory_lock(hashtextextended($1,770634))",
        [id],
      );
      locked = true;
      const row = (
        await client.query(
          "SELECT document FROM servinexa_hybrid_web_chat_sessions WHERE id=$1",
          [id],
        )
      ).rows[0];
      const fresh = !row;
      let state: BrokerState;
      if (!row) {
        if (request.operation !== "open" || request.sequence !== 1)
          return refused();
        await admission.client.query(
          "UPDATE servinexa_hybrid_web_chat_sessions SET lifecycle='expired' WHERE tenant_id=$1 AND application_id=$2 AND runtime_id=$3 AND lifecycle='live' AND expires_at<=$4",
          [
            pin.scope.tenantId,
            pin.scope.applicationId,
            pin.scope.runtimeId,
            this.ports.clock(),
          ],
        );
        const count = (
          await admission.client.query(
            "SELECT count(*)::int AS n FROM servinexa_hybrid_web_chat_sessions WHERE tenant_id=$1 AND application_id=$2 AND runtime_id=$3 AND lifecycle IN ('live','unresolved')",
            [pin.scope.tenantId, pin.scope.applicationId, pin.scope.runtimeId],
          )
        ).rows[0].n;
        if (count >= 256)
          throw new ControlRejected(429, "HYBRID_WEB_CHAT_CAPACITY");
        state = {
          secretDigest: digest(request.sessionSecret),
          authorityDigest,
          usage: await admission.receipt(id, true),
          expiresAt: Math.floor(
            Math.min(this.ports.clock() + 600, pin.expiresAt),
          ),
          sequence: 0,
          requestDigest: "",
          reply: null,
          lifecycle: "live",
        };
        await admission.client.query(
          "INSERT INTO servinexa_hybrid_web_chat_sessions(id,tenant_id,application_id,runtime_id,document,lifecycle,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [
            id,
            pin.scope.tenantId,
            pin.scope.applicationId,
            pin.scope.runtimeId,
            this.seal(id, state),
            state.lifecycle,
            state.expiresAt,
          ],
        );
      } else state = this.open(id, row.document);
      if (
        state.secretDigest !== digest(request.sessionSecret) ||
        state.authorityDigest !== authorityDigest ||
        state.expiresAt <= this.ports.clock() ||
        canonicalJson(state.usage) !==
          canonicalJson(await admission.receipt(id, false))
      )
        return refused();
      if (request.sequence <= state.sequence) {
        if (
          request.sequence === state.sequence &&
          state.requestDigest === fingerprint &&
          state.reply
        )
          return state.reply;
        throw new ControlRejected(409, "HYBRID_WEB_CHAT_REPLAY");
      }
      const save = async () => {
        await (fresh ? admission.client : client).query(
          "UPDATE servinexa_hybrid_web_chat_sessions SET document=$2,lifecycle=$3,expires_at=$4 WHERE id=$1",
          [id, this.seal(id, state), state.lifecycle, state.expiresAt],
        );
      };
      state.sequence = request.sequence;
      state.requestDigest = fingerprint;
      state.reply = null;
      await save();
      const result = await work(state, save, scope, id);
      state.reply = this.ports.hybrid.ports.signing.root({
        kind: "servinexa.hybrid-web-chat-response/1",
        scope: pin.scope,
        conversationId: request.conversationId,
        sequence: request.sequence,
        requestDigest: fingerprint,
        result,
      });
      await save();
      if (fresh) await admission.commit();
      return state.reply;
    } finally {
      if (locked)
        await client.query(
          "SELECT pg_advisory_unlock(hashtextextended($1,770634))",
          [id],
        );
      client.release();
    }
  }
}

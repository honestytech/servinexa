import { createPublicKey, verify } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  canonicalJson,
  digest,
  type ControlIdentity,
  type CommercialPlan,
  type WorkspaceEntitlement,
  type ManagedConversation,
} from "@servinexa/contracts";
import {
  authorizeHybridExecution,
  isHybridEnvelope,
  isHybridConversationAuthority,
  offlineConversationId,
  type OfflineReservation,
  type OfflineExport,
  type OfflineAcknowledgement,
} from "@servinexa/runtime";
import type {
  HybridOfflineConfiguration,
  OfflinePolicy,
} from "../config/hybrid-offline.js";
import {
  exactHybridUsageObject as exact,
  type HybridUsagePin,
} from "../application/hybrid-usage.js";
import { ControlRejected } from "../application/control-policy.js";
import { ProductionService } from "../application/production.js";
import type { HybridDeliveryService } from "../application/hybrid-delivery.js";
import { PostgresProductionRepository } from "./production-repository.js";
import { FileHybridDeliveryRepository } from "./hybrid-repository.js";
import type { PostgresBillingRepository } from "./billing-repository.js";
import type { BillingService } from "../application/billing.js";
import { RuntimeConversationMeter } from "../application/runtime-meter.js";
import {
  billingAllowance,
  roundedUsageMinor,
} from "../application/billing-allowance.js";
import type { CommercialMarketPolicyCatalog } from "../application/commercial-market-catalog.js";
const denied = (): never => {
  throw new ControlRejected(403, "HYBRID_OFFLINE_REFUSED");
};
export class HybridOfflineService {
  constructor(
    readonly ports: {
      pool: Pool;
      config: HybridOfflineConfiguration;
      collectors: readonly HybridUsagePin[];
      production: ProductionService;
      hybrid: HybridDeliveryService;
      billing: BillingService;
      repository: PostgresBillingRepository;
      marketCatalog: CommercialMarketPolicyCatalog;
      validateActor: (
        actor: ControlIdentity,
        client: PoolClient,
      ) => Promise<void>;
      clock: () => number;
    },
  ) {
    if (
      !ports.billing.meteringEnabled ||
      !(ports.production.repository instanceof PostgresProductionRepository) ||
      !(
        ports.hybrid.ports.repository instanceof FileHybridDeliveryRepository
      ) ||
      !ports.hybrid.ports.business
    )
      throw new Error("Actual governed metered hybrid composition required");
  }
  private collector(actor: ControlIdentity, policy: OfflinePolicy) {
    const a = policy.authority,
      now = this.ports.clock();
    const p = this.ports.collectors.find(
      (c) =>
        canonicalJson(c.scope) === canonicalJson(a.scope) &&
        c.enrollmentId === a.enrollmentId &&
        c.bindingId === a.bindingId &&
        c.keyId === a.machineKeyId &&
        c.releaseIds.includes(a.releaseId),
    );
    if (
      !p ||
      actor.development ||
      now < p.approval.approvedAt ||
      now >= p.approval.expiresAt ||
      !p.collectors.some(
        (c) =>
          c.actorId === actor.actor_id &&
          c.role === actor.role &&
          (actor.role === "operator"
            ? actor.tenant_id === null
            : actor.tenant_id === a.scope.tenantId),
      )
    )
      return denied();
    return p;
  }
  private async transaction<T>(
    actor: ControlIdentity,
    work: (c: PoolClient) => Promise<T>,
  ) {
    const c = await this.ports.pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL lock_timeout='3s'");
      await this.ports.validateActor(actor, c);
      const result = await work(c);
      await c.query("COMMIT");
      return result;
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
  async reserve(actor: ControlIdentity, input: unknown) {
    exact(input, "reference,id,units");
    const p = this.ports.config.pins.find(
      (p) => p.authority.reference === input.reference,
    );
    if (
      !p ||
      typeof input.id !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,80}$/.test(input.id) ||
      !Number.isSafeInteger(input.units) ||
      Number(input.units) < 1 ||
      Number(input.units) > p.maxUnits
    )
      return denied();
    const pin = p.authority,
      collector = this.collector(actor, p),
      now = Math.floor(this.ports.clock());
    if (now < pin.approvedAt || now >= pin.expiresAt) return denied();
    return this.transaction(actor, (c) =>
      (
        this.ports.production.repository as PostgresProductionRepository
      ).withClient(c, pin.scope.tenantId, async (record) => {
        const publication = record.publications.find(
          (v) =>
            v.binding.id === pin.bindingId &&
            v.application_id === pin.scope.applicationId,
        );
        if (!publication) return denied();
        const current = new ProductionService(
          {
            guard: async (_t, f) => f(record),
            transaction: async () => {
              throw new Error("Read-only offline guard");
            },
          },
          this.ports.production.clock,
          this.ports.production.requirements,
          this.ports.production.validateActor,
          this.ports.production.billingAdmission,
          this.ports.production.isCredential,
        );
        return current.executeApprovedPublication(
          publication,
          () =>
            (
              this.ports.hybrid.ports.repository as FileHybridDeliveryRepository
            ).guard(pin.scope, async (enrollment) => {
              const payload = enrollment?.payload,
                business = payload?.business;
              if (
                !enrollment ||
                enrollment.revoked ||
                !payload ||
                !business ||
                payload.capabilities.length ||
                business.phonePolicy !== "no-end-user-authority" ||
                enrollment.runtimeKeyId !== pin.machineKeyId ||
                enrollment.enrollment.payload.enrollmentId !==
                  pin.enrollmentId ||
                enrollment.guard.active?.payload.releaseId !== pin.releaseId ||
                enrollment.bindingId !== pin.bindingId ||
                digest(business) !== pin.businessDigest ||
                canonicalJson(
                  this.ports.hybrid.ports.business!.approve(
                    enrollment,
                    publication,
                    record,
                    pin.businessApprovalRef,
                  ),
                ) !== canonicalJson(business)
              )
                return denied();
              authorizeHybridExecution(
                enrollment.enrollment,
                enrollment.guard,
                payload,
                this.ports.hybrid.ports.signing.trust(
                  pin.scope,
                  pin.runtimeDigest,
                ),
                now,
                pin.machineKeyId,
              );
              return this.ports.repository.withClient(
                c,
                pin.scope.tenantId,
                async (tx) => {
                  const entitlement = await tx.latestEntitlement(),
                    plan = (await tx.get<CommercialPlan>("plan", pin.planId))
                      ?.data;
                  const market = this.ports.marketCatalog.select(
                    {
                      tenant_id: pin.scope.tenantId,
                      application_id: pin.scope.applicationId,
                      environment: "production",
                    },
                    now,
                  );
                  if (
                    !entitlement ||
                    digest(entitlement) !== pin.entitlementDigest ||
                    entitlement.period.id !== pin.periodId ||
                    entitlement.period.plan_id !== pin.planId ||
                    !plan ||
                    digest(plan) !== pin.planDigest ||
                    market.profile_id !== p.marketProfileId ||
                    business.marketProfileId !== p.marketProfileId ||
                    market.defaults.currency !== plan.currency ||
                    market.defaults.minor_unit_exponent !==
                      plan.minor_unit_exponent ||
                    now < entitlement.period.starts_at ||
                    now >= entitlement.period.ends_at ||
                    pin.expiresAt > business.expiresAt ||
                    pin.expiresAt > entitlement.period.ends_at
                  )
                    return denied();
                  await this.ports.billing.assertEntitled(pin.scope.tenantId, {
                    tenant_id: pin.scope.tenantId,
                    latestEntitlement: async () => entitlement,
                  });
                  const fingerprint = digest({ input, policy: p });
                  const prior = (
                    await c.query(
                      "SELECT request_digest,document FROM servinexa_hybrid_offline_reservations WHERE tenant_id=$1 AND id=$2",
                      [pin.scope.tenantId, input.id],
                    )
                  ).rows[0];
                  if (prior) {
                    if (prior.request_digest !== fingerprint)
                      throw new ControlRejected(409, "HYBRID_OFFLINE_CONFLICT");
                    return JSON.parse(prior.document);
                  }
                  if (
                    (
                      await c.query(
                        "SELECT id FROM servinexa_billing_records WHERE customer_id=$1 AND kind='invoice' AND document::jsonb->'data'->'period'->>'id'=$2 LIMIT 1",
                        [pin.scope.tenantId, pin.periodId],
                      )
                    ).rowCount
                  )
                    throw new ControlRejected(
                      409,
                      "HYBRID_OFFLINE_PERIOD_CLOSED",
                    );
                  const totals = await tx.usageTotals!(pin.periodId);
                  const n = Number(input.units);
                  for (let i = 0; i < n; i++) {
                    const allowance = billingAllowance(plan, {
                      ...totals,
                      reserved_quantity: (
                        BigInt(totals.reserved_quantity ?? "0") + BigInt(i)
                      ).toString(),
                    });
                    if (allowance.blocker)
                      throw new ControlRejected(429, allowance.blocker);
                  }
                  const q =
                      BigInt(totals.quantity) +
                      BigInt(totals.reserved_quantity ?? "0"),
                    included = BigInt(plan.included_usage_quantity);
                  const price = (x: bigint) =>
                    roundedUsageMinor(
                      plan.usage_unit_minor,
                      x > included ? x - included : 0n,
                      plan.unit_divisor ?? "1",
                    );
                  const spend = price(q + BigInt(n)) - price(q);
                  if (spend > BigInt(p.maxReservedSpendMinor))
                    throw new ControlRejected(
                      429,
                      "HYBRID_OFFLINE_SPEND_LIMIT",
                    );
                  const expiresAt = Math.floor(
                    Math.min(
                      now + p.maxOfflineSeconds,
                      pin.expiresAt,
                      enrollment.guard.authority.payload.expiresAt,
                      enrollment.guard.authority.payload.issuedAt +
                        enrollment.enrollment.payload.maxOfflineSeconds,
                      enrollment.enrollment.payload.expiresAt,
                      enrollment.guard.active!.payload.expiresAt,
                      market.expires_at,
                    ),
                  );
                  if (expiresAt <= Math.floor(this.ports.clock()))
                    return denied();
                  const signed =
                    this.ports.hybrid.ports.signing.root<OfflineReservation>({
                      kind: "servinexa.hybrid-offline-reservation/1",
                      id: String(input.id),
                      authority: pin,
                      publicationId: business.publicationId,
                      definitionDigest: business.definitionDigest,
                      marketProfileId: p.marketProfileId,
                      units: n,
                      reservedSpendMinor: spend.toString(),
                      issuedAt: now,
                      expiresAt,
                      reconcileUntil: p.reconcileUntil,
                    });
                  await c.query(
                    `INSERT INTO servinexa_billing_usage_totals(customer_id,period_id,quantity,managed_quantity,positive_adjustments_minor,reserved_quantity)
                VALUES($1,$2,0,0,0,$3) ON CONFLICT(customer_id,period_id) DO UPDATE SET reserved_quantity=servinexa_billing_usage_totals.reserved_quantity+excluded.reserved_quantity`,
                    [pin.scope.tenantId, pin.periodId, n],
                  );
                  await c.query(
                    "INSERT INTO servinexa_hybrid_offline_reservations(tenant_id,id,request_digest,document,public_key,entitlement) VALUES($1,$2,$3,$4,$5,$6)",
                    [
                      pin.scope.tenantId,
                      input.id,
                      fingerprint,
                      canonicalJson(signed),
                      collector.publicKey,
                      canonicalJson(entitlement),
                    ],
                  );
                  return signed;
                },
              );
            }),
          undefined,
          "admitted_conversation",
        );
      }),
    );
  }
  async reconcile(actor: ControlIdentity, input: unknown) {
    if (!isHybridEnvelope(input)) return denied();
    const report = input.payload as OfflineExport;
    if (
      !report ||
      typeof report !== "object" ||
      report.kind !== "servinexa.hybrid-offline-export/1" ||
      !isHybridEnvelope(report.reservation) ||
      !Array.isArray(report.receipts) ||
      !report.receipts.length ||
      report.receipts.length > 256
    )
      return denied();
    exact(report, "kind,reservation,receipts,receiptSignatures");
    if (
      !report.receiptSignatures ||
      typeof report.receiptSignatures !== "object" ||
      Array.isArray(report.receiptSignatures) ||
      Object.keys(report.receiptSignatures).length !== report.receipts.length
    )
      return denied();
    const grant = report.reservation.payload,
      pin =
        grant &&
        typeof grant === "object" &&
        isHybridConversationAuthority(grant.authority) &&
        typeof grant.id === "string" &&
        grant.kind === "servinexa.hybrid-offline-reservation/1"
          ? this.ports.config.pins.find(
              (p) => p.authority.reference === grant.authority.reference,
            )
          : undefined;
    if (!pin) return denied();
    this.collector(actor, pin);
    const a = pin.authority,
      now = Math.floor(this.ports.clock());
    if (canonicalJson(a) !== canonicalJson(grant.authority)) return denied();
    return this.transaction(actor, (c) =>
      this.ports.repository.withClient(c, a.scope.tenantId, async (tx) => {
        const row = (
          await c.query(
            "SELECT * FROM servinexa_hybrid_offline_reservations WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
            [a.scope.tenantId, grant.id],
          )
        ).rows[0];
        if (
          !row ||
          canonicalJson(JSON.parse(row.document)) !==
            canonicalJson(report.reservation) ||
          input.keyId !== a.machineKeyId ||
          !verify(
            null,
            Buffer.from(canonicalJson(report)),
            createPublicKey(row.public_key),
            Buffer.from(input.signature, "base64url"),
          )
        )
          return denied();
        const hash = digest(input),
          previous = (
            await c.query(
              "SELECT document FROM servinexa_hybrid_offline_acks WHERE tenant_id=$1 AND export_digest=$2",
              [a.scope.tenantId, hash],
            )
          ).rows[0];
        if (previous) return JSON.parse(previous.document);
        const accepted: number[] = [],
          quarantined: number[] = [],
          seen = new Set<number>();
        for (const receipt of report.receipts) {
          exact(
            receipt,
            "slot,conversationId,startedAt,definitionDigest,reservationDigest",
          );
          if (
            !Number.isSafeInteger(receipt.slot) ||
            receipt.slot < 0 ||
            receipt.slot >= grant.units ||
            seen.has(receipt.slot) ||
            receipt.conversationId !==
              offlineConversationId(grant.id, receipt.slot) ||
            !Number.isSafeInteger(receipt.startedAt) ||
            receipt.startedAt < grant.issuedAt ||
            receipt.startedAt >= grant.expiresAt ||
            receipt.startedAt > now ||
            receipt.definitionDigest !== grant.definitionDigest ||
            receipt.reservationDigest !== digest(report.reservation) ||
            typeof report.receiptSignatures[String(receipt.slot)] !==
              "string" ||
            !verify(
              null,
              Buffer.from(canonicalJson(receipt)),
              createPublicKey(row.public_key),
              Buffer.from(
                report.receiptSignatures[String(receipt.slot)]!,
                "base64url",
              ),
            )
          )
            return denied();
          seen.add(receipt.slot);
          const old = (
            await c.query(
              "SELECT event_digest FROM servinexa_hybrid_offline_receipts WHERE tenant_id=$1 AND reservation_id=$2 AND slot=$3",
              [a.scope.tenantId, grant.id, receipt.slot],
            )
          ).rows[0];
          const changed = old && old.event_digest !== digest(receipt);
          if (old && !changed) {
            accepted.push(receipt.slot);
            continue;
          }
          const closed = (
            await c.query(
              "SELECT id FROM servinexa_billing_records WHERE customer_id=$1 AND kind='invoice' AND document::jsonb->'data'->'period'->>'id'=$2 LIMIT 1",
              [a.scope.tenantId, a.periodId],
            )
          ).rowCount;
          if (
            changed ||
            (row.quarantined && !old) ||
            now >= grant.reconcileUntil ||
            (!old && closed)
          ) {
            quarantined.push(receipt.slot);
            row.quarantined = true;
            await c.query(
              "UPDATE servinexa_hybrid_offline_reservations SET quarantined=true WHERE tenant_id=$1 AND id=$2",
              [a.scope.tenantId, grant.id],
            );
            await c.query(
              "INSERT INTO servinexa_hybrid_offline_conflicts VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
              [
                a.scope.tenantId,
                grant.id,
                digest(receipt),
                canonicalJson({
                  receipt,
                  detectedAt: now,
                  reason: changed
                    ? "fork"
                    : closed
                      ? "closed-period-correction-required"
                      : "quarantined-or-late",
                  amountMinor: null,
                }),
              ],
            );
            continue;
          }
          if (!old) {
            await c.query(
              "UPDATE servinexa_billing_usage_totals SET reserved_quantity=reserved_quantity-1 WHERE customer_id=$1 AND period_id=$2",
              [a.scope.tenantId, a.periodId],
            );
            const source: ManagedConversation = {
              tenant_id: a.scope.tenantId,
              application_id: a.scope.applicationId,
              binding_id: a.bindingId,
              version_id: grant.publicationId,
              conversation_id: offlineConversationId(grant.id, receipt.slot),
              channel: "web_chat",
              surface: "hybrid",
            };
            await new RuntimeConversationMeter(() => receipt.startedAt).admit(
              {
                ...tx,
                tenant_id: a.scope.tenantId,
                usageTotals: tx.usageTotals!,
                latestEntitlement: async () =>
                  JSON.parse(row.entitlement) as WorkspaceEntitlement,
              },
              source,
            );
            await c.query(
              "INSERT INTO servinexa_hybrid_offline_receipts VALUES($1,$2,$3,$4,$5)",
              [
                a.scope.tenantId,
                grant.id,
                receipt.slot,
                digest(receipt),
                canonicalJson({
                  receipt,
                  acceptedAt: now,
                  latePeriod:
                    now >=
                    (JSON.parse(row.entitlement) as WorkspaceEntitlement).period
                      .ends_at,
                }),
              ],
            );
          }
          accepted.push(receipt.slot);
        }
        const ack =
          this.ports.hybrid.ports.signing.root<OfflineAcknowledgement>({
            kind: "servinexa.hybrid-offline-ack/1",
            reservationDigest: digest(report.reservation),
            exportDigest: hash,
            acceptedSlots: accepted,
            quarantinedSlots: quarantined,
            acceptedAt: now,
          });
        await c.query(
          "INSERT INTO servinexa_hybrid_offline_acks VALUES($1,$2,$3)",
          [a.scope.tenantId, hash, canonicalJson(ack)],
        );
        return ack;
      }),
    );
  }
}

import type { Pool, PoolClient } from "pg";
import {
  canonicalJson,
  digest,
  parseJson,
  type CommercialPlan,
  type ControlIdentity,
} from "@servinexa/contracts";
import {
  authorizeHybridExecution,
  type HybridBillableAcknowledgement,
  type HybridConversationAuthority,
  type HybridEnvelope,
} from "@servinexa/runtime";
import type { HybridSettlementRepository } from "../application/hybrid-settlement.js";
import type { HybridDeliveryService } from "../application/hybrid-delivery.js";
import { ProductionService } from "../application/production.js";
import { RuntimeConversationMeter } from "../application/runtime-meter.js";
import { ControlRejected } from "../application/control-policy.js";
import { PostgresProductionRepository } from "./production-repository.js";
import { FileHybridDeliveryRepository } from "./hybrid-repository.js";
import type { PostgresBillingRepository } from "./billing-repository.js";
import type { CommercialMarketPolicyCatalog } from "../application/commercial-market-catalog.js";

export class PostgresHybridSettlementRepository implements HybridSettlementRepository {
  constructor(
    private readonly ports: {
      pool: Pool;
      deployment: string;
      production: ProductionService;
      hybrid: HybridDeliveryService;
      billing: PostgresBillingRepository;
      marketCatalog: CommercialMarketPolicyCatalog;
      validateActor: (
        actor: ControlIdentity,
        client: PoolClient,
      ) => Promise<void>;
      clock: () => number;
    },
  ) {
    if (
      !(ports.production.repository instanceof PostgresProductionRepository) ||
      !(
        ports.hybrid.ports.repository instanceof FileHybridDeliveryRepository
      ) ||
      !ports.hybrid.ports.business
    )
      throw new Error(
        "Actual scoped Production and governed hybrid repositories required",
      );
  }
  async run<T>(
    actor: ControlIdentity,
    pin: HybridConversationAuthority,
    authorize: () => void,
    work: Parameters<HybridSettlementRepository["run"]>[3],
  ): Promise<T> {
    if (pin.deployment !== this.ports.deployment)
      throw new ControlRejected(403, "HYBRID_SETTLEMENT_REFUSED");
    const { production, hybrid } = this.ports;
    const repository = production.repository as PostgresProductionRepository;
    const files = hybrid.ports.repository as FileHybridDeliveryRepository;
    const client = await this.ports.pool.connect();
    let committed = false;
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='3s'");
      await client.query("SET LOCAL statement_timeout='5s'");
      return await repository.withClient<T>(
        client,
        pin.scope.tenantId,
        async (record) => {
          await this.ports.validateActor(actor, client);
          const publication = record.publications.find(
            (p) =>
              p.application_id === pin.scope.applicationId &&
              p.binding.id === pin.bindingId,
          );
          if (!publication)
            throw new ControlRejected(403, "HYBRID_SETTLEMENT_REFUSED");
          const scoped = new ProductionService(
            {
              guard: async (_tenant, action) => action(record),
              transaction: async () => {
                throw new Error("Read-only settlement guard");
              },
            },
            production.clock,
            production.requirements,
            production.validateActor,
            production.billingAdmission,
            production.isCredential,
          );
          return scoped.executeApprovedPublication(
            publication,
            () =>
              files.guard(pin.scope, async (enrollment) => {
                authorize();
                if (
                  !enrollment ||
                  enrollment.revoked ||
                  !enrollment.payload?.business ||
                  enrollment.payload.business.phonePolicy !== "no-end-user-authority" ||
                  enrollment.payload.capabilities.length !== 0 ||
                  enrollment.runtimeKeyId !== pin.machineKeyId ||
                  enrollment.enrollment.payload.enrollmentId !==
                    pin.enrollmentId ||
                  enrollment.enrollment.payload.runtimeDigest !==
                    pin.runtimeDigest ||
                  enrollment.guard.active?.payload.releaseId !==
                    pin.releaseId ||
                  enrollment.bindingId !== pin.bindingId ||
                  pin.approvedAt < enrollment.payload.business.approvedAt ||
                  pin.expiresAt > enrollment.payload.business.expiresAt ||
                  digest(enrollment.payload.business) !== pin.businessDigest ||
                  canonicalJson(
                    hybrid.ports.business!.approve(
                      enrollment,
                      publication,
                      record,
                      pin.businessApprovalRef,
                    ),
                  ) !== canonicalJson(enrollment.payload.business)
                )
                  throw new ControlRejected(403, "HYBRID_SETTLEMENT_REFUSED");
                authorizeHybridExecution(
                  enrollment.enrollment,
                  enrollment.guard,
                  enrollment.payload,
                  hybrid.ports.signing.trust(pin.scope, pin.runtimeDigest),
                  Math.floor(this.ports.clock()),
                  pin.machineKeyId,
                );
                return this.ports.billing.withClient(
                  client,
                  pin.scope.tenantId,
                  async (tx) => {
                    const now = Math.floor(this.ports.clock());
                    const entitlement = await tx.latestEntitlement();
                    const plan = (
                      await tx.get<CommercialPlan>("plan", pin.planId)
                    )?.data;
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
                      entitlement.state !== "active" ||
                      digest(entitlement) !== pin.entitlementDigest ||
                      entitlement.period.id !== pin.periodId ||
                      entitlement.period.plan_id !== pin.planId ||
                      now < entitlement.period.starts_at ||
                      now >= entitlement.period.ends_at ||
                      pin.approvedAt < entitlement.period.starts_at ||
                      pin.expiresAt > entitlement.period.ends_at ||
                      !plan ||
                      plan.usage_metric !== "conversation" ||
                      digest(plan) !== pin.planDigest ||
                      plan.currency !== market.defaults.currency ||
                      plan.minor_unit_exponent !==
                        market.defaults.minor_unit_exponent ||
                      !tx.usageTotals
                    )
                      throw new ControlRejected(
                        403,
                        "HYBRID_SETTLEMENT_COMMERCIAL_REFUSED",
                      );
                    const result = await work(async (report, acknowledge) => {
                      authorize();
                      const scope = [
                        this.ports.deployment,
                        pin.scope.tenantId,
                        pin.scope.applicationId,
                        pin.scope.runtimeId,
                      ];
                      const exportDigest = digest(report);
                      const previous = (
                        await client.query(
                          `SELECT document FROM servinexa_hybrid_settlement_receipts
                   WHERE deployment=$1 AND tenant_id=$2 AND application_id=$3 AND runtime_id=$4 AND export_digest=$5`,
                          [...scope, exportDigest],
                        )
                      ).rows[0];
                      if (previous)
                        return parseJson(
                          previous.document,
                        ) as unknown as HybridEnvelope<HybridBillableAcknowledgement>;
                      for (const event of report.payload.events) {
                        const fingerprint = digest({
                          authority: report.payload.authority,
                          event,
                        });
                        const existing = (
                          await client.query(
                            `SELECT event_digest,event_id,execution_id FROM servinexa_hybrid_settlement_events
                     WHERE deployment=$1 AND tenant_id=$2 AND application_id=$3 AND runtime_id=$4
                     AND (event_id=$5 OR execution_id=$6)`,
                            [...scope, event.eventId, event.executionId],
                          )
                        ).rows;
                        if (existing.length) {
                          if (
                            existing.length !== 1 ||
                            existing[0].event_digest !== fingerprint ||
                            existing[0].event_id !== event.eventId ||
                            existing[0].execution_id !== event.executionId
                          )
                            throw new ControlRejected(
                              409,
                              "HYBRID_SETTLEMENT_CONFLICT",
                            );
                          continue;
                        }
                        const source = {
                          tenant_id: pin.scope.tenantId,
                          application_id: pin.scope.applicationId,
                          binding_id: pin.bindingId,
                          version_id:
                            enrollment.payload!.business!.publicationId,
                          conversation_id: digest([
                            pin.scope,
                            event.executionId,
                          ]),
                          channel: "web_chat" as const,
                          surface: "hybrid" as const,
                        };
                        const billed = await new RuntimeConversationMeter(
                          () => event.startedAt,
                        ).admit(
                          {
                            ...tx,
                            tenant_id: pin.scope.tenantId,
                            usageTotals: tx.usageTotals!,
                          },
                          source,
                        );
                        await client.query(
                          `INSERT INTO servinexa_hybrid_settlement_events
                     (deployment,tenant_id,application_id,runtime_id,event_id,execution_id,event_digest,billing_id,document)
                     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
                          [
                            ...scope,
                            event.eventId,
                            event.executionId,
                            fingerprint,
                            billed.id,
                            canonicalJson({
                              authority: report.payload.authority,
                              event,
                            }),
                          ],
                        );
                      }
                      const ack = acknowledge();
                      await client.query(
                        `INSERT INTO servinexa_hybrid_settlement_receipts
                   (deployment,tenant_id,application_id,runtime_id,export_digest,document)
                   VALUES($1,$2,$3,$4,$5,$6)`,
                        [...scope, exportDigest, canonicalJson(ack)],
                      );
                      return ack;
                    });
                    authorize();
                    // Keep both the actual Production row locks and enrolled-file lock until commit.
                    await client.query("COMMIT");
                    committed = true;
                    return result as T;
                  },
                );
              }),
            undefined,
            "admitted_conversation",
          );
        },
      );
    } catch (error) {
      if (!committed) await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

import type { Pool, PoolClient } from "pg";
import {
  applicationEnvironment,
  canonicalJson,
  digest,
  parseJson,
  type ControlIdentity,
  type StudioApplication,
} from "@servinexa/contracts";
import type { HybridEnvelope } from "@servinexa/runtime";
import type {
  HybridUsageAcknowledgement,
  HybridUsageExport,
  HybridUsagePin,
  HybridUsageRepository,
} from "../application/hybrid-usage.js";
import { ControlRejected } from "../application/control-policy.js";

export class PostgresHybridUsageRepository implements HybridUsageRepository {
  constructor(
    private readonly pool: Pool,
    private readonly deployment: string,
    private readonly validateActor: (
      actor: ControlIdentity,
      client: PoolClient,
    ) => Promise<void>,
  ) {}

  async accept(
    actor: ControlIdentity,
    pin: HybridUsagePin,
    report: HybridEnvelope<HybridUsageExport>,
    acknowledge: () => HybridEnvelope<HybridUsageAcknowledgement>,
    authorize: () => void,
  ) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='3s'");
      await client.query("SET LOCAL statement_timeout='5s'");
      const { tenantId, applicationId, runtimeId } = pin.scope;
      const scope = [
        this.deployment,
        tenantId,
        applicationId,
        runtimeId,
        pin.scope.environment,
      ];
      const lock = BigInt.asIntN(
        64,
        BigInt("0x" + digest(["hybrid-usage", ...scope]).slice(0, 16)),
      ).toString();
      await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [lock]);
      await this.validateActor(actor, client);
      const app = (
        await client.query(
          `SELECT a.document FROM studio_applications a JOIN connect_bindings b ON b.application_id=a.id
         WHERE a.id=$1 AND a.tenant_id=$2 AND b.tenant_id=$2 AND b.id=$3 FOR SHARE OF a,b`,
          [applicationId, tenantId, pin.bindingId],
        )
      ).rows[0];
      if (
        !app ||
        applicationEnvironment(
          parseJson(app.document) as unknown as StudioApplication,
        ) !== pin.scope.environment
      )
        throw new ControlRejected(403, "HYBRID_USAGE_REFUSED");
      authorize();
      const exportDigest = digest(report);
      const previous = (
        await client.query(
          `SELECT document,binding_id FROM servinexa_hybrid_usage_receipts
         WHERE deployment=$1 AND tenant_id=$2 AND application_id=$3 AND runtime_id=$4 AND environment=$5 AND export_digest=$6`,
          [...scope, exportDigest],
        )
      ).rows[0];
      if (previous) {
        if (previous.binding_id !== pin.bindingId)
          throw new ControlRejected(409, "HYBRID_USAGE_CONFLICT");
        await client.query("COMMIT");
        return parseJson(
          previous.document,
        ) as unknown as HybridEnvelope<HybridUsageAcknowledgement>;
      }
      const events = report.payload.events;
      const eventDigest = (event: HybridUsageExport["events"][number]) =>
        digest({
          enrollmentId: pin.enrollmentId,
          bindingId: pin.bindingId,
          event,
        });
      if (events.length) {
        await client.query(
          `INSERT INTO servinexa_hybrid_usage_events
           (deployment,tenant_id,application_id,runtime_id,environment,event_id,execution_id,event_digest)
           SELECT $1,$2,$3,$4,$5,* FROM unnest($6::text[],$7::text[],$8::text[])
           ON CONFLICT DO NOTHING`,
          [
            ...scope,
            events.map((e) => e.eventId),
            events.map((e) => e.executionId),
            events.map(eventDigest),
          ],
        );
        const rows = (
          await client.query<{
            event_id: string;
            execution_id: string;
            event_digest: string;
          }>(
            `SELECT event_id,execution_id,event_digest FROM servinexa_hybrid_usage_events
           WHERE deployment=$1 AND tenant_id=$2 AND application_id=$3 AND runtime_id=$4 AND environment=$5
           AND (event_id=ANY($6::text[]) OR execution_id=ANY($7::text[]))`,
            [
              ...scope,
              events.map((e) => e.eventId),
              events.map((e) => e.executionId),
            ],
          )
        ).rows;
        const stored = new Map(rows.map((row) => [row.event_id, row]));
        if (
          rows.length !== events.length ||
          events.some((event) => {
            const row = stored.get(event.eventId);
            return (
              !row ||
              row.execution_id !== event.executionId ||
              row.event_digest !== eventDigest(event)
            );
          })
        )
          throw new ControlRejected(409, "HYBRID_USAGE_CONFLICT");
      }
      const ack = acknowledge();
      await client.query(
        `INSERT INTO servinexa_hybrid_usage_receipts
         (deployment,tenant_id,application_id,runtime_id,environment,binding_id,export_digest,document) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [...scope, pin.bindingId, exportDigest, canonicalJson(ack)],
      );
      await client.query("COMMIT");
      return ack;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

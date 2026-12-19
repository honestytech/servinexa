import type { Pool } from "pg";
import type { ConversationRow } from "../application/journal.js";
import type { RetentionInvocation } from "../application/runtime-retention-eligibility.js";
import type {
  RuntimeRetentionCatalog,
  RuntimeRetentionMaintainer,
  RuntimeRetentionResult,
} from "../application/runtime-retention.js";
import { advisoryLockId } from "./postgres-journal.js";
import {
  operationConversation,
  operationRetentionAssociation,
  RetentionJournalEligibility,
  type OperationRetentionAudit,
} from "./operation-retention.js";

type Candidate = Pick<
  ConversationRow,
  "id" | "actor_id" | "updated_at" | "state"
> & {
  simulation_id: string | null;
  audit_id: string | null;
  audit_document: string | null;
};
/**
 * Unattributed/channel histories are deliberately unsupported: channel receipt,
 * usage and provider reconciliation retention needs its own proven replay model.
 */
export class PostgresRuntimeRetention implements RuntimeRetentionMaintainer {
  private nextScope = 0;
  private readonly cursors = new Map<number, [number, string]>();
  private readonly eligibility: RetentionJournalEligibility;
  constructor(
    private readonly pool: Pool,
    private readonly catalog: RuntimeRetentionCatalog,
    private readonly clock: () => number,
    key?: Uint8Array,
  ) {
    this.eligibility = new RetentionJournalEligibility(key);
  }

  async purge(): Promise<RuntimeRetentionResult> {
    const result: RuntimeRetentionResult = {
      examined: 0,
      purged: 0,
      deletedRows: 0,
      replayFences: 0,
      capacityReached: false,
    };
    const now = this.clock();
    if (!Number.isFinite(now) || now < 0)
      throw new Error("Invalid retention clock");
    const scopes = this.catalog.markets.flatMap((market) =>
      market.assignments.map((assignment) => ({ market, assignment })),
    );
    let selected = -1;
    for (let offset = 0; offset < scopes.length; offset++) {
      const index = this.nextScope++ % scopes.length;
      const { market, assignment } = scopes[index]!;
      if (
        !market.legalHold &&
        !assignment.legalHold &&
        market.approval.approvedAt <= now &&
        market.approval.expiresAt > now
      ) {
        selected = index;
        break;
      }
    }
    if (selected < 0) return result;
    const { market, assignment } = scopes[selected]!;
    const cutoff = now - market.retentionSeconds;
    const cursor = this.cursors.get(selected) ?? [-Number.MAX_VALUE, ""];
    const client = await this.pool.connect();
    let nextCursor: [number, string] | undefined;
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='1s'");
      await client.query("SET LOCAL statement_timeout='5s'");
      if (
        !(await client.query("SELECT pg_try_advisory_xact_lock(770623) locked"))
          .rows[0].locked
      ) {
        await client.query("ROLLBACK");
        return result;
      }
      const privacy = await client.query(
        "SELECT to_regclass('servinexa_privacy_requests') marker",
      );
      if (
        privacy.rows[0].marker &&
        (
          await client.query(
            `
        SELECT 1 FROM servinexa_privacy_requests
        WHERE tenant_id=$1 AND application_id=$2 AND document::jsonb->>'hold'='true' LIMIT 1`,
            [assignment.tenantId, assignment.applicationId],
          )
        ).rowCount
      ) {
        await client.query("COMMIT");
        return result;
      }
      const candidates = await client.query<Candidate>(
        `
        SELECT c.id,c.actor_id,c.updated_at,c.state,s.id AS simulation_id,
          a.id AS audit_id,a.document AS audit_document FROM (
          SELECT * FROM runtime_conversations
          WHERE tenant_id=$1 AND updated_at<$2 AND (updated_at,id)>($3,$4)
          ORDER BY updated_at,id LIMIT $5
        ) c LEFT JOIN studio_simulations s
          ON s.id=CASE WHEN c.id LIKE 'preview.%' THEN substring(c.id FROM 9) ELSE c.id END
          AND s.application_id=$6
          AND (c.id=s.id OR c.id='preview.'||s.id)
          AND s.document::jsonb->>'actor_id'=c.actor_id
        LEFT JOIN studio_audit a ON a.id=substring(c.id FROM 12 FOR 32)
          AND c.id ~ '^operations\\.[a-f0-9]{48}$' AND a.application_id=$6
        ORDER BY c.updated_at,c.id`,
        [
          assignment.tenantId,
          cutoff,
          cursor[0],
          cursor[1],
          this.catalog.batchSize,
          assignment.applicationId,
        ],
      );
      for (const candidate of candidates.rows) {
        result.examined++;
        nextCursor = [candidate.updated_at, candidate.id];
        const operation = operationConversation(candidate.id);
        const audit: OperationRetentionAudit | undefined =
          candidate.audit_id && candidate.audit_document
            ? {
                id: candidate.audit_id,
                application_id: assignment.applicationId,
                document: candidate.audit_document,
              }
            : undefined;
        if (
          (operation
            ? !audit ||
              !!candidate.simulation_id ||
              !operationRetentionAssociation(
                audit,
                candidate,
                assignment.applicationId,
              )
            : !candidate.simulation_id) ||
          !this.eligibility.completed(candidate.id, candidate.state)
        )
          continue;
        if (
          !(
            await client.query(
              "SELECT pg_try_advisory_xact_lock($1::bigint) locked",
              [advisoryLockId("canonical:" + candidate.id).toString()],
            )
          ).rows[0].locked
        )
          continue;
        const application = await client.query(
          `
          SELECT id FROM studio_applications
          WHERE id=$1 AND tenant_id=$2
          AND coalesce(document::jsonb->>'environment','production')=$3
          FOR UPDATE SKIP LOCKED`,
          [
            assignment.applicationId,
            assignment.tenantId,
            assignment.environment,
          ],
        );
        if (application.rowCount !== 1) continue;
        // Never delete routing, channel replay, billing, audit or publication data.
        const protectedApp = await client.query(
          `
          SELECT EXISTS(SELECT 1 FROM connect_bindings WHERE application_id=$1)
            OR EXISTS(SELECT 1 FROM connect_channel_sessions WHERE application_id=$1)
            OR EXISTS(SELECT 1 FROM connect_ussd_sessions WHERE application_id=$1) protected`,
          [assignment.applicationId],
        );
        if (protectedApp.rows[0].protected) continue;
        const locked = await client.query<
          Pick<
            ConversationRow,
            "id" | "actor_id" | "execution_id" | "created_at" | "state"
          >
        >(
          `
          SELECT id,actor_id,execution_id,created_at,state FROM runtime_conversations
          WHERE id=$1 AND tenant_id=$2
          AND updated_at<$3 FOR UPDATE SKIP LOCKED`,
          [candidate.id, assignment.tenantId, cutoff],
        );
        const conversation = locked.rows[0];
        if (
          !conversation ||
          conversation.created_at >= cutoff ||
          !this.eligibility.completed(conversation.id, conversation.state) ||
          (operation &&
            !operationRetentionAssociation(
              audit!,
              conversation,
              assignment.applicationId,
            ))
        )
          continue;
        const remaining = this.catalog.rowBudget - result.deletedRows;
        if (remaining < 1) break;
        const invocations = await client.query<RetentionInvocation>(
          `
          SELECT id,idempotency_key,tenant_id,status,attempts,last_error,
            dispatch_started_at,result,result_digest,created_at,updated_at,lease_until
          FROM runtime_invocations WHERE conversation_id=$1 ORDER BY id
          LIMIT $2 FOR UPDATE`,
          [conversation.id, remaining + 1],
        );
        if (
          invocations.rows.length >= remaining ||
          invocations.rows.some(
            (invocation) =>
              !this.eligibility.known(conversation.id, invocation) ||
              invocation.updated_at >= cutoff ||
              invocation.created_at >= cutoff ||
              (invocation.lease_until !== null &&
                invocation.lease_until > now) ||
              invocation.tenant_id !== assignment.tenantId,
          )
        )
          continue;
        const confirmations = await client.query<{
          id: string;
          expires_at: number;
          created_at: number;
        }>(
          `
          SELECT f.id,f.expires_at,f.created_at FROM runtime_confirmations f
          JOIN runtime_invocations i ON i.id=f.invocation_id
          WHERE i.conversation_id=$1 ORDER BY f.id LIMIT $2 FOR UPDATE OF f`,
          [conversation.id, remaining + 1],
        );
        if (
          confirmations.rows.length > remaining ||
          confirmations.rows.some(
            (confirmation) =>
              confirmation.expires_at > now ||
              confirmation.created_at >= cutoff,
          )
        )
          continue;
        const turns = await client.query<{ id: string; created_at: number }>(
          `
          SELECT id,created_at FROM runtime_turns WHERE conversation_id=$1
          ORDER BY id LIMIT $2 FOR UPDATE`,
          [conversation.id, remaining + 1],
        );
        const rows =
          1 +
          invocations.rows.length +
          confirmations.rows.length +
          turns.rows.length;
        if (
          rows > remaining ||
          turns.rows.some((turn) => turn.created_at >= cutoff)
        )
          continue;
        const fences = [
          ["c", conversation.id],
          ["e", conversation.execution_id],
          ...invocations.rows.flatMap((invocation) => [
            ["i", invocation.id],
            ["k", invocation.idempotency_key],
          ]),
        ];
        let identitiesLocked = true;
        for (const [kind, id] of fences) {
          if (
            !(
              await client.query(
                `SELECT pg_try_advisory_xact_lock(
            hashtextextended($1,0)) locked`,
                [`servinexa.retention:${kind}:${id}`],
              )
            ).rows[0].locked
          ) {
            identitiesLocked = false;
            break;
          }
        }
        if (!identitiesLocked) continue;
        const authorizationTime = this.clock();
        if (
          !Number.isFinite(authorizationTime) ||
          authorizationTime < now ||
          authorizationTime >= market.approval.expiresAt
        )
          break;
        const capacity = await client.query(
          `
          UPDATE servinexa_runtime_retention_capacity SET used=used+$1
          WHERE singleton=true AND used+$1<=$2 RETURNING used`,
          [fences.length, this.catalog.tombstoneCapacity],
        );
        if (capacity.rowCount !== 1) {
          result.capacityReached = true;
          break;
        }
        await client.query(
          `
          INSERT INTO servinexa_runtime_replay_fences(kind,id)
          SELECT * FROM unnest($1::char(1)[],$2::varchar(64)[])`,
          [fences.map(([kind]) => kind), fences.map(([, id]) => id)],
        );
        await client.query(
          `DELETE FROM runtime_confirmations
          WHERE invocation_id=ANY($1::varchar[])`,
          [invocations.rows.map(({ id }) => id)],
        );
        await client.query(
          "DELETE FROM runtime_turns WHERE conversation_id=$1",
          [conversation.id],
        );
        await client.query(
          "DELETE FROM runtime_invocations WHERE conversation_id=$1",
          [conversation.id],
        );
        await client.query("DELETE FROM runtime_conversations WHERE id=$1", [
          conversation.id,
        ]);
        result.purged++;
        result.deletedRows += rows;
        result.replayFences += fences.length;
      }
      await client.query("COMMIT");
      if (candidates.rows.length < this.catalog.batchSize)
        this.cursors.delete(selected);
      else if (nextCursor) this.cursors.set(selected, nextCursor);
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

import {
  digest,
  parseJson,
  type PrivacyReport,
  type PrivacyRequest,
} from "@servinexa/contracts";
import type { PoolClient } from "pg";
import {
  PrivacyRejected,
  privacyDataInventory,
  type PrivacyPolicy,
} from "../application/privacy.js";
import type {
  ConfirmationRow,
  ConversationRow,
  InvocationRow,
  TurnRow,
} from "../application/journal.js";
import {
  retentionCompleted,
  retentionKnown,
} from "../application/runtime-retention-eligibility.js";
import { advisoryLockId } from "./postgres-journal.js";

interface Preview {
  simulation: { id: string; application_id: string; document: string };
  conversation: ConversationRow;
  invocations: InvocationRow[];
  confirmations: ConfirmationRow[];
  turns: TurnRow[];
}
export interface PreviewDeletion {
  previews: Preview[];
  fingerprint: string;
  report: PrivacyReport;
}

/** Fully bounded, fail-closed eligibility shared by dry-run and exact-plan application. */
export async function inspectPrivacyPreviews(
  client: PoolClient,
  request: PrivacyRequest,
  policy: PrivacyPolicy,
  cutoff: number,
  now: number,
): Promise<PreviewDeletion> {
  const application = await client.query(
    `
    SELECT id FROM studio_applications WHERE id=$1 AND tenant_id=$2
    AND coalesce(document::jsonb->>'environment','production')=$3 FOR UPDATE`,
    [request.applicationId, request.tenantId, request.environment],
  );
  if (application.rowCount !== 1) throw new PrivacyRejected("scope_mismatch");
  const channel = await client.query(
    `
    SELECT EXISTS(SELECT 1 FROM connect_bindings WHERE application_id=$1)
      OR EXISTS(SELECT 1 FROM connect_channel_sessions WHERE application_id=$1)
      OR EXISTS(SELECT 1 FROM connect_ussd_sessions WHERE application_id=$1) protected`,
    [request.applicationId],
  );
  if (channel.rows[0].protected)
    throw new PrivacyRejected("channel_scope_unsupported");
  const simulations = await client.query<Preview["simulation"]>(
    `
    SELECT id,application_id,document FROM studio_simulations
    WHERE application_id=$1 ORDER BY id LIMIT $2 FOR UPDATE`,
    [request.applicationId, policy.retention.batchSize + 1],
  );
  if (simulations.rows.length > policy.retention.batchSize)
    throw new PrivacyRejected("scope_exceeds_bounded_batch");
  const previews: Preview[] = [];
  const observations: unknown[] = [];
  const report: PrivacyReport = {
    scope: "application-preview-retention",
    deleteCounts: {
      conversations: 0,
      invocations: 0,
      confirmations: 0,
      turns: 0,
      simulations: 0,
    },
    retained: privacyDataInventory.retained,
    unsupported: privacyDataInventory.unsupported,
    youngerPreviews: 0,
    replayFences: 0,
  };
  let rows = simulations.rows.length;
  for (const simulation of simulations.rows) {
    const identities = [simulation.id, "preview." + simulation.id];
    for (const id of identities)
      if (
        !(
          await client.query(
            "SELECT pg_try_advisory_xact_lock($1::bigint) locked",
            [advisoryLockId("canonical:" + id).toString()],
          )
        ).rows[0].locked
      )
        throw new PrivacyRejected("runtime_busy");
    const conversations = await client.query<ConversationRow>(
      `
      SELECT * FROM runtime_conversations WHERE id=ANY($1::varchar[]) ORDER BY id FOR UPDATE`,
      [identities],
    );
    if (conversations.rows.length !== 1)
      throw new PrivacyRejected("preview_mapping_unsupported");
    const conversation = conversations.rows[0]!;
    const document: unknown = parseJson(simulation.document);
    if (
      !document ||
      typeof document !== "object" ||
      (document as Record<string, unknown>).actor_id !==
        conversation.actor_id ||
      conversation.tenant_id !== request.tenantId
    )
      throw new PrivacyRejected("preview_mapping_unsupported");
    const bound = policy.retention.rowBudget + 1;
    const invocations = await client.query<InvocationRow>(
      `
      SELECT * FROM runtime_invocations WHERE conversation_id=$1 ORDER BY id LIMIT $2 FOR UPDATE`,
      [conversation.id, bound],
    );
    const confirmations = await client.query<ConfirmationRow>(
      `
      SELECT f.* FROM runtime_confirmations f JOIN runtime_invocations i ON i.id=f.invocation_id
      WHERE i.conversation_id=$1 ORDER BY f.id LIMIT $2 FOR UPDATE OF f`,
      [conversation.id, bound],
    );
    const turns = await client.query<TurnRow>(
      `
      SELECT * FROM runtime_turns WHERE conversation_id=$1 ORDER BY id LIMIT $2 FOR UPDATE`,
      [conversation.id, bound],
    );
    rows +=
      1 +
      invocations.rows.length +
      confirmations.rows.length +
      turns.rows.length;
    if (rows > policy.retention.rowBudget)
      throw new PrivacyRejected("scope_exceeds_row_budget");
    if (
      !retentionCompleted(conversation.state) ||
      invocations.rows.some(
        (invocation) =>
          !retentionKnown(invocation) ||
          invocation.tenant_id !== request.tenantId ||
          (invocation.lease_until !== null && invocation.lease_until > now),
      ) ||
      confirmations.rows.some(
        (confirmation) =>
          confirmation.tenant_id !== request.tenantId ||
          confirmation.expires_at > now,
      )
    )
      throw new PrivacyRejected("pending_unknown_or_active_history");
    const preview = {
      simulation,
      conversation,
      invocations: invocations.rows,
      confirmations: confirmations.rows,
      turns: turns.rows,
    };
    observations.push(preview);
    if (
      conversation.created_at >= cutoff ||
      conversation.updated_at >= cutoff ||
      invocations.rows.some(
        (invocation) =>
          invocation.created_at >= cutoff || invocation.updated_at >= cutoff,
      ) ||
      confirmations.rows.some(
        (confirmation) => confirmation.created_at >= cutoff,
      ) ||
      turns.rows.some((turn) => turn.created_at >= cutoff)
    ) {
      report.youngerPreviews++;
      continue;
    }
    previews.push(preview);
    report.deleteCounts.conversations++;
    report.deleteCounts.simulations++;
    report.deleteCounts.invocations += invocations.rows.length;
    report.deleteCounts.confirmations += confirmations.rows.length;
    report.deleteCounts.turns += turns.rows.length;
    report.replayFences += 2 + 2 * invocations.rows.length;
  }
  return { previews, fingerprint: digest(observations), report };
}

export async function erasePrivacyPreviews(
  client: PoolClient,
  deletion: PreviewDeletion,
  capacity: number,
): Promise<void> {
  const fences: string[][] = deletion.previews.flatMap(
    ({ conversation, invocations }) => [
      ["c", conversation.id],
      ["e", conversation.execution_id],
      ...invocations.flatMap((invocation) => [
        ["i", invocation.id],
        ["k", invocation.idempotency_key],
      ]),
    ],
  );
  for (const [kind, id] of fences)
    if (
      !(
        await client.query(
          `SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) locked`,
          [`servinexa.retention:${kind}:${id}`],
        )
      ).rows[0].locked
    )
      throw new PrivacyRejected("runtime_busy");
  const reserved = await client.query(
    `
    UPDATE servinexa_runtime_retention_capacity SET used=used+$1
    WHERE singleton=true AND used+$1<=$2 RETURNING used`,
    [fences.length, capacity],
  );
  if (reserved.rowCount !== 1)
    throw new PrivacyRejected("replay_capacity_exhausted");
  await client.query(
    `
    INSERT INTO servinexa_runtime_replay_fences(kind,id)
    SELECT * FROM unnest($1::char(1)[],$2::varchar(64)[])`,
    [fences.map(([kind]) => kind), fences.map(([, id]) => id)],
  );
  for (const { simulation, conversation, invocations } of deletion.previews) {
    await client.query(
      "DELETE FROM runtime_confirmations WHERE invocation_id=ANY($1::varchar[])",
      [invocations.map(({ id }) => id)],
    );
    await client.query("DELETE FROM runtime_turns WHERE conversation_id=$1", [
      conversation.id,
    ]);
    await client.query(
      "DELETE FROM runtime_invocations WHERE conversation_id=$1",
      [conversation.id],
    );
    await client.query("DELETE FROM runtime_conversations WHERE id=$1", [
      conversation.id,
    ]);
    await client.query(
      "DELETE FROM studio_simulations WHERE id=$1 AND application_id=$2",
      [simulation.id, simulation.application_id],
    );
  }
}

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
import { advisoryLockId } from "./postgres-journal.js";
import {
  operationConversation,
  operationRetentionAssociation,
  RetentionJournalEligibility,
  type OperationRetentionAudit,
} from "./operation-retention.js";

interface Preview {
  simulation: { id: string; application_id: string; document: string } | null;
  audit: OperationRetentionAudit | null;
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
  key?: Uint8Array,
): Promise<PreviewDeletion> {
  const eligibility = new RetentionJournalEligibility(key);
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
  const simulations = await client.query<NonNullable<Preview["simulation"]>>(
    `
    SELECT id,application_id,document FROM studio_simulations
    WHERE application_id=$1 ORDER BY id LIMIT $2 FOR UPDATE`,
    [request.applicationId, policy.retention.batchSize + 1],
  );
  if (simulations.rows.length > policy.retention.batchSize)
    throw new PrivacyRejected("scope_exceeds_bounded_batch");
  const operations = await client.query<OperationRetentionAudit>(
    `
    SELECT a.id,a.application_id,a.document FROM studio_audit a
    JOIN runtime_conversations c ON c.id=a.document::jsonb->>'resource_id'
    WHERE a.application_id=$1 AND a.document::jsonb->>'action'='operation.test.created'
    ORDER BY a.id LIMIT $2 FOR UPDATE OF c`,
    [request.applicationId, policy.retention.batchSize + 1],
  );
  if (
    simulations.rows.length + operations.rows.length >
    policy.retention.batchSize
  )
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
  const sources = [
    ...simulations.rows.map((simulation) => ({ simulation, audit: null })),
    ...operations.rows.map((audit) => ({ simulation: null, audit })),
  ];
  const seen = new Set<string>();
  for (const { simulation, audit } of sources) {
    const identities = simulation
      ? [simulation.id, "preview." + simulation.id]
      : [
          String(
            (parseJson(audit!.document) as Record<string, unknown>).resource_id,
          ),
        ];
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
    const document: unknown = simulation
      ? parseJson(simulation.document)
      : null;
    if (
      seen.has(conversation.id) ||
      (simulation
        ? !document ||
          typeof document !== "object" ||
          operationConversation(conversation.id) ||
          (document as Record<string, unknown>).actor_id !==
            conversation.actor_id
        : !operationRetentionAssociation(
            audit!,
            conversation,
            request.applicationId,
          )) ||
      conversation.tenant_id !== request.tenantId
    )
      throw new PrivacyRejected("preview_mapping_unsupported");
    seen.add(conversation.id);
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
      !eligibility.completed(conversation.id, conversation.state) ||
      invocations.rows.some(
        (invocation) =>
          !eligibility.known(conversation.id, invocation) ||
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
      audit,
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
    if (simulation) report.deleteCounts.simulations++;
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
    if (simulation)
      await client.query(
        "DELETE FROM studio_simulations WHERE id=$1 AND application_id=$2",
        [simulation.id, simulation.application_id],
      );
  }
}

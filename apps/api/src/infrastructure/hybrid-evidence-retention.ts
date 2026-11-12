import {
  createDecipheriv,
  createCipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import {
  canonicalJson,
  digest,
  parseInvocationResult,
} from "@servinexa/contracts";
import type { Pool } from "pg";
import type { RuntimeRetentionCatalog } from "../application/runtime-retention.js";

export function hybridBrokerCodec(key: Uint8Array) {
  const secret = Buffer.from(
    hkdfSync("sha256", key, "", "servinexa.hybrid-web-chat.sessions.v1", 32),
  );
  return {
    open(id: string, value: string): Record<string, unknown> {
      if (value.length > 350000) throw new Error("Oversized hybrid evidence");
      const body = Buffer.from(value, "base64");
      const decipher = createDecipheriv(
        "aes-256-gcm",
        secret,
        body.subarray(0, 12),
      );
      decipher.setAAD(Buffer.from(id));
      decipher.setAuthTag(body.subarray(-16));
      return JSON.parse(
        Buffer.concat([
          decipher.update(body.subarray(12, -16)),
          decipher.final(),
        ]).toString("utf8"),
      ) as Record<string, unknown>;
    },
    seal(id: string, value: unknown): string {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", secret, iv);
      cipher.setAAD(Buffer.from(id));
      return Buffer.concat([
        iv,
        cipher.update(Buffer.from(canonicalJson(value))),
        cipher.final(),
        cipher.getAuthTag(),
      ]).toString("base64");
    },
  };
}

export type HybridRetentionCursor = {
  assignment: number;
  expiresAt: number;
  id: string;
};
/** Explicit bounded operator pass. The row itself becomes a permanent replay fence. */
export async function maintainHybridBrokerEvidence(ports: {
  pool: Pool;
  key: Uint8Array;
  catalog: RuntimeRetentionCatalog;
  clock: () => number;
  cursor?: HybridRetentionCursor;
}) {
  const now = Math.floor(ports.clock());
  if (!Number.isSafeInteger(now) || now < 0)
    throw new Error("Invalid maintenance clock");
  const assignments = ports.catalog.markets.flatMap((market) =>
    market.assignments.map((assignment) => ({ market, assignment })),
  );
  const cursor = ports.cursor ?? { assignment: 0, expiresAt: 0, id: "" };
  if (
    !Number.isSafeInteger(cursor.assignment) ||
    cursor.assignment < 0 ||
    cursor.assignment >= assignments.length ||
    !Number.isSafeInteger(cursor.expiresAt) ||
    cursor.expiresAt < 0 ||
    typeof cursor.id !== "string" ||
    cursor.id.length > 128
  )
    throw new Error("Invalid maintenance cursor");
  const { market, assignment } = assignments[cursor.assignment]!;
  const result = { examined: 0, compacted: 0, next: { ...cursor } };
  if (
    market.legalHold ||
    assignment.legalHold ||
    market.approval.approvedAt > now ||
    market.approval.expiresAt <= now
  )
    return {
      ...result,
      next: {
        assignment: (cursor.assignment + 1) % assignments.length,
        expiresAt: 0,
        id: "",
      },
    };
  const codec = hybridBrokerCodec(ports.key),
    client = await ports.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='1s'");
    await client.query("SET LOCAL statement_timeout='5s'");
    const candidates = await client.query<{
      id: string;
      document: string;
      expires_at: string;
    }>(
      `SELECT s.id,s.document,s.expires_at FROM servinexa_hybrid_web_chat_sessions s
       JOIN studio_applications a ON a.id=s.application_id AND a.tenant_id=s.tenant_id
       WHERE s.tenant_id=$1 AND s.application_id=$2 AND coalesce(a.document::jsonb->>'environment','production')=$3
         AND s.lifecycle='terminal' AND NOT s.legal_hold AND s.evidence_digest IS NULL
         AND s.expires_at<$4 AND s.updated_at<$4 AND (s.expires_at,s.id)>($5,$6)
       ORDER BY s.expires_at,s.id LIMIT $7 FOR UPDATE OF s SKIP LOCKED`,
      [
        assignment.tenantId,
        assignment.applicationId,
        assignment.environment,
        now - market.retentionSeconds,
        cursor.expiresAt,
        cursor.id,
        Math.min(ports.catalog.batchSize, ports.catalog.rowBudget),
      ],
    );
    for (const row of candidates.rows) {
      result.examined++;
      result.next = {
        assignment: cursor.assignment,
        expiresAt: Number(row.expires_at),
        id: row.id,
      };
      if (
        !(
          await client.query(
            "SELECT pg_try_advisory_xact_lock(hashtextextended($1,770634)) locked",
            [row.id],
          )
        ).rows[0].locked
      )
        continue;
      const state = codec.open(row.id, row.document);
      const acknowledgement = state.acknowledgement as
        | { status?: string; result?: unknown; journalDigest?: string }
        | undefined;
      const consumption = state.consumption as
        { expiresAt?: number } | undefined;
      if (
        state.lifecycle !== "terminal" ||
        state.compacted ||
        acknowledgement?.status !== "completed" ||
        !acknowledgement.result ||
        typeof acknowledgement.journalDigest !== "string" ||
        (consumption &&
          (typeof consumption.expiresAt !== "number" ||
            consumption.expiresAt > now))
      )
        continue;
      const outcome = parseInvocationResult(acknowledgement.result);
      if (!["succeeded", "failed"].includes(outcome.status)) continue;
      const evidenceDigest = digest(state);
      const compact = {
        compacted: true,
        lifecycle: "terminal",
        expiresAt: state.expiresAt,
        secretDigest: state.secretDigest,
        authorityDigest: state.authorityDigest,
        usage: state.usage,
        sequence: state.sequence,
        requestDigest: state.requestDigest,
        acknowledgementDigest: digest(acknowledgement),
        journalDigest: acknowledgement.journalDigest,
        invocationId: outcome.invocation_id,
        resultDigest: digest(outcome),
        evidenceDigest,
        marketId: market.marketId,
        approvalRef: market.approval.reference,
        compactedAt: now,
      };
      await client.query(
        "UPDATE servinexa_hybrid_web_chat_sessions SET document=$2,evidence_digest=$3 WHERE id=$1",
        [row.id, codec.seal(row.id, compact), evidenceDigest],
      );
      result.compacted++;
    }
    if (
      candidates.rows.length <
      Math.min(ports.catalog.batchSize, ports.catalog.rowBudget)
    )
      result.next = {
        assignment: (cursor.assignment + 1) % assignments.length,
        expiresAt: 0,
        id: "",
      };
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

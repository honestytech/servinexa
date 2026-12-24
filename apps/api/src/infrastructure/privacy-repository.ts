import {
  digest,
  parseJson,
  type PrivacyLedgerExport,
  type PrivacyPlan,
  type PrivacyRequest,
} from "@servinexa/contracts";
import type { Pool, PoolClient } from "pg";
import {
  PrivacyRejected,
  privacyDataInventory,
  type PrivacyCommand,
  type PrivacyOperator,
  type PrivacyPolicy,
  type PrivacyRepository,
} from "../application/privacy.js";
import {
  erasePrivacyPreviews,
  inspectPrivacyPreviews,
} from "./privacy-preview.js";

const zeroDigest = "0".repeat(64);

function policyScope(
  policy: PrivacyPolicy,
  request: PrivacyRequest,
  now: number,
  destructive: boolean,
) {
  const found = policy.retention.markets
    .flatMap((market) =>
      market.assignments.map((assignment) => ({ market, assignment })),
    )
    .find(
      ({ assignment }) =>
        assignment.tenantId === request.tenantId &&
        assignment.applicationId === request.applicationId &&
        assignment.environment === request.environment,
    );
  if (
    !found ||
    found.market.approval.approvedAt > now ||
    found.market.approval.expiresAt <= now
  )
    throw new PrivacyRejected("approved_scope_required");
  if (
    destructive &&
    (request.hold || found.market.legalHold || found.assignment.legalHold)
  )
    throw new PrivacyRejected("legal_hold");
  return found;
}

function parseRequest(document: string): PrivacyRequest {
  parseJson(document);
  return JSON.parse(document) as PrivacyRequest;
}
function samePlan(
  plan: PrivacyPlan,
  fingerprint: string,
  policy: PrivacyPolicy,
  now: number,
) {
  if (
    plan.fingerprint !== fingerprint ||
    plan.policyDigest !== digest(policy) ||
    now >= plan.expiresAt
  )
    throw new PrivacyRejected("stale_plan");
}

export class PostgresPrivacyRepository implements PrivacyRepository {
  constructor(
    private readonly pool: Pool,
    private readonly clock: () => number,
    private readonly journalKey?: Uint8Array,
  ) {}

  async execute(
    operator: PrivacyOperator,
    policy: PrivacyPolicy,
    command: PrivacyCommand,
    now: number,
  ): Promise<PrivacyRequest | PrivacyLedgerExport> {
    const client = await this.pool.connect();
    try {
      await client.query(
        command.action === "export"
          ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"
          : "BEGIN",
      );
      await client.query("SET LOCAL lock_timeout='1s'");
      await client.query("SET LOCAL statement_timeout='5s'");
      if (command.action === "export") {
        const exported = await this.exportLedger(client, policy);
        await client.query("COMMIT");
        return exported;
      }
      // Serializes audit-head appends, holds, and other retention maintenance.
      if (
        !(await client.query("SELECT pg_try_advisory_xact_lock(770623) locked"))
          .rows[0].locked
      )
        throw new PrivacyRejected("maintenance_busy");
      const existing = await client.query<{
        tenant_id: string;
        application_id: string;
        document: string;
      }>(
        "SELECT tenant_id,application_id,document FROM servinexa_privacy_requests WHERE id=$1 FOR UPDATE",
        [command.requestId],
      );
      if (existing.rows[0]) {
        const row = existing.rows[0],
          saved = parseRequest(row.document);
        const audit = await client.query<{ document: string }>(
          `SELECT document
          FROM servinexa_privacy_events WHERE request_id=$1 ORDER BY revision DESC LIMIT 1`,
          [command.requestId],
        );
        const event = audit.rows[0]
          ? (JSON.parse(audit.rows[0].document) as { request: PrivacyRequest })
          : undefined;
        if (
          saved.requestId !== command.requestId ||
          saved.tenantId !== row.tenant_id ||
          saved.applicationId !== row.application_id ||
          !event ||
          digest(saved) !== digest(event.request)
        )
          throw new PrivacyRejected("ledger_integrity_failure");
      }
      let request: PrivacyRequest;
      if (command.action === "create") {
        if (existing.rowCount) {
          request = parseRequest(existing.rows[0]!.document);
          if (
            request.createdBy !== operator.reference ||
            request.evidenceRef !== command.evidenceRef ||
            request.tenantId !== command.scope.tenantId ||
            request.applicationId !== command.scope.applicationId ||
            request.environment !== command.scope.environment
          )
            throw new PrivacyRejected("request_identity_conflict");
          await client.query("COMMIT");
          return request;
        }
        request = {
          ...command.scope,
          requestId: command.requestId,
          evidenceRef: command.evidenceRef,
          createdBy: operator.reference,
          verifiedBy: null,
          verificationRef: null,
          revision: 1,
          hold: false,
          status: "unverified",
          plan: null,
          removed: null,
          inventory: privacyDataInventory,
        };
        policyScope(policy, request, now, false);
        const application = await client.query(
          `
          SELECT id FROM studio_applications WHERE id=$1 AND tenant_id=$2
          AND coalesce(document::jsonb->>'environment','production')=$3 FOR UPDATE`,
          [request.applicationId, request.tenantId, request.environment],
        );
        if (application.rowCount !== 1)
          throw new PrivacyRejected("scope_mismatch");
        await client.query(
          `INSERT INTO servinexa_privacy_requests(id,tenant_id,application_id,document)
          VALUES($1,$2,$3,$4)`,
          [
            request.requestId,
            request.tenantId,
            request.applicationId,
            JSON.stringify(request),
          ],
        );
      } else {
        if (existing.rowCount !== 1)
          throw new PrivacyRejected("request_not_found");
        request = parseRequest(existing.rows[0]!.document);
        if (command.action === "show") {
          await client.query("COMMIT");
          return request;
        }
        policyScope(
          policy,
          request,
          now,
          ["plan", "apply"].includes(command.action),
        );
        if (
          command.action === "apply" &&
          request.status === "partial" &&
          request.plan?.digest === command.confirmDigest
        ) {
          await client.query("COMMIT");
          return request;
        }
        if (request.revision !== command.revision)
          throw new PrivacyRejected("revision_conflict");
        if (command.action === "verify") {
          if (request.status !== "unverified")
            throw new PrivacyRejected("verification_state_conflict");
          const creator = policy.operators.find(
            ({ reference }) => reference === request.createdBy,
          );
          if (
            !creator ||
            creator.uid === operator.uid ||
            request.createdBy === operator.reference
          )
            throw new PrivacyRejected("independent_verifier_required");
          request.verifiedBy = operator.reference;
          request.verificationRef = command.evidenceRef;
          request.status = "verified";
        } else if (command.action === "hold") {
          request.hold = command.hold;
          if (request.status !== "partial") {
            request.plan = null;
            request.status = request.verifiedBy ? "verified" : "unverified";
          }
        } else {
          if (!request.verifiedBy || !request.verificationRef)
            throw new PrivacyRejected("independent_verification_required");
          if (request.status === "partial")
            throw new PrivacyRejected("new_request_required");
          const { market } = policyScope(policy, request, now, true);
          const held = await client.query(
            `SELECT 1 FROM servinexa_privacy_requests
            WHERE tenant_id=$1 AND application_id=$2 AND document::jsonb->>'hold'='true' LIMIT 1`,
            [request.tenantId, request.applicationId],
          );
          if (held.rowCount) throw new PrivacyRejected("legal_hold");
          if (command.action === "plan") {
            const cutoff = now - market.retentionSeconds;
            const inspected = await inspectPrivacyPreviews(
              client,
              request,
              policy,
              cutoff,
              now,
              this.journalKey,
            );
            const planBody = {
              fingerprint: inspected.fingerprint,
              policyDigest: digest(policy),
              cutoff,
              expiresAt: Math.min(
                now + policy.planSeconds,
                market.approval.expiresAt,
              ),
              report: inspected.report,
            };
            request.plan = {
              ...planBody,
              digest: digest({
                requestId: request.requestId,
                revision: request.revision + 1,
                tenantId: request.tenantId,
                applicationId: request.applicationId,
                environment: request.environment,
                ...planBody,
              }),
            };
            request.status = "planned";
          } else {
            if (
              request.status !== "planned" ||
              !request.plan ||
              command.confirmDigest !== request.plan.digest
            )
              throw new PrivacyRejected("exact_plan_confirmation_required");
            const inspected = await inspectPrivacyPreviews(
              client,
              request,
              policy,
              request.plan.cutoff,
              now,
              this.journalKey,
            );
            samePlan(request.plan, inspected.fingerprint, policy, now);
            if (digest(inspected.report) !== digest(request.plan.report))
              throw new PrivacyRejected("stale_plan");
            const authorizationTime = this.clock();
            if (!Number.isFinite(authorizationTime) || authorizationTime < now)
              throw new PrivacyRejected("invalid_clock");
            policyScope(policy, request, authorizationTime, true);
            samePlan(
              request.plan,
              inspected.fingerprint,
              policy,
              authorizationTime,
            );
            await erasePrivacyPreviews(
              client,
              inspected,
              policy.retention.tombstoneCapacity,
            );
            request.status = "partial";
            request.removed = inspected.report.deleteCounts;
          }
        }
        request.revision++;
        await client.query(
          "UPDATE servinexa_privacy_requests SET document=$2 WHERE id=$1",
          [request.requestId, JSON.stringify(request)],
        );
      }
      const at = this.clock();
      if (!Number.isFinite(at) || at < now)
        throw new PrivacyRejected("invalid_clock");
      const head = await client.query<{ digest: string }>(
        "SELECT digest FROM servinexa_privacy_events ORDER BY sequence DESC LIMIT 1",
      );
      const previousDigest = head.rows[0]?.digest ?? zeroDigest;
      const event = {
        request,
        action: command.action,
        operatorRef: operator.reference,
        at,
        ...("evidenceRef" in command
          ? { evidenceRef: command.evidenceRef }
          : {}),
      };
      await client.query(
        `INSERT INTO servinexa_privacy_events
        (request_id,revision,previous_digest,digest,document) VALUES($1,$2,$3,$4,$5)`,
        [
          request.requestId,
          request.revision,
          previousDigest,
          digest({ previousDigest, event }),
          JSON.stringify(event),
        ],
      );
      await client.query("COMMIT");
      return request;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async exportLedger(
    client: PoolClient,
    policy: PrivacyPolicy,
  ): Promise<PrivacyLedgerExport> {
    const limit = policy.exportLimit + 1;
    const events = await client.query<{
      sequence: string;
      request_id: string;
      revision: number;
      previous_digest: string;
      digest: string;
      document: string;
    }>("SELECT * FROM servinexa_privacy_events ORDER BY sequence LIMIT $1", [
      limit,
    ]);
    const requests = await client.query<{ id: string; document: string }>(
      "SELECT id,document FROM servinexa_privacy_requests ORDER BY id LIMIT $1",
      [limit],
    );
    const fences = await client.query<{ kind: string; id: string }>(
      "SELECT kind,id FROM servinexa_runtime_replay_fences ORDER BY kind,id LIMIT $1",
      [limit],
    );
    if ([events, requests, fences].some(({ rows }) => rows.length >= limit))
      throw new PrivacyRejected("export_exceeds_bound");
    let headDigest = zeroDigest,
      sequence = 0;
    const latest = new Map<string, PrivacyRequest>();
    for (const row of events.rows) {
      parseJson(row.document);
      const event = JSON.parse(row.document) as { request: PrivacyRequest };
      const prior = latest.get(row.request_id);
      if (
        row.previous_digest !== headDigest ||
        digest({ previousDigest: headDigest, event }) !== row.digest ||
        event.request.requestId !== row.request_id ||
        event.request.revision !== row.revision ||
        row.revision !== (prior?.revision ?? 0) + 1
      )
        throw new PrivacyRejected("ledger_integrity_failure");
      latest.set(row.request_id, event.request);
      headDigest = row.digest;
      sequence = Number(row.sequence);
      if (!Number.isSafeInteger(sequence))
        throw new PrivacyRejected("ledger_integrity_failure");
    }
    if (latest.size !== requests.rows.length)
      throw new PrivacyRejected("ledger_integrity_failure");
    const summaries = requests.rows.map((row) => {
      const request = parseRequest(row.document);
      const audited = latest.get(row.id);
      if (
        !audited ||
        request.requestId !== row.id ||
        digest(request) !== digest(audited)
      )
        throw new PrivacyRejected("ledger_integrity_failure");
      const {
        requestId,
        tenantId,
        applicationId,
        environment,
        evidenceRef,
        createdBy,
        verifiedBy,
        verificationRef,
        revision,
        hold,
        status,
        plan,
        removed,
        inventory,
      } = request;
      return {
        requestId,
        tenantId,
        applicationId,
        environment,
        evidenceRef,
        createdBy,
        verifiedBy,
        verificationRef,
        revision,
        hold,
        status,
        plan,
        removed,
        inventory,
      };
    });
    const body = {
      schemaVersion: 1 as const,
      deployment: policy.deployment,
      sequence,
      headDigest,
      requests: summaries,
      replayFenceCount: fences.rows.length,
      replayFenceDigest: digest(fences.rows),
    };
    return { ...body, exportDigest: digest(body) };
  }
}

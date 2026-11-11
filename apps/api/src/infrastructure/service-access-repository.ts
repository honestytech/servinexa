import type { Pool, PoolClient } from "pg";
import type { ApplicationEnvironment } from "@servinexa/contracts";
import { ControlRejected } from "../application/control-policy.js";
import {
  serviceAudience,
  type ServiceAccessRepository,
  type ServiceCredential,
  type ServiceMetadata,
  type ServiceOwner,
} from "../application/service-access.js";
import type { GoogleControlIdentity } from "./google-identity.js";
import { PostgresGoogleAuthStore } from "./google-auth-store.js";
import { serviceTokenHash } from "./service-identity.js";

const credentialColumns =
  "id,application_id,environment,audience,created_at,expires_at,revoked_at";
type AppRow = {
  id: string;
  tenant_id: string;
  document_id: string;
  document_tenant: string;
  environment: string | null;
  status: string;
  version: number;
};
const appColumns = `id,tenant_id,document::jsonb->>'id' AS document_id,
  document::jsonb->>'tenant_id' AS document_tenant,
  document::jsonb->>'environment' AS environment,
  document::jsonb->>'status' AS status,
  document::jsonb->'version' AS version`;
function metadata(
  row: AppRow | undefined,
  environment: ApplicationEnvironment,
) {
  if (
    !row ||
    row.document_id !== row.id ||
    row.document_tenant !== row.tenant_id ||
    (row.environment ?? "production") !== environment ||
    !["active", "archived"].includes(row.status) ||
    !Number.isSafeInteger(row.version) ||
    row.version < 1
  )
    throw new ControlRejected(404, "SERVICE_SCOPE_NOT_FOUND");
  return {
    application_id: row.id,
    environment,
    status: row.status,
    version: row.version,
  } as ServiceMetadata;
}

export class PostgresServiceAccessRepository implements ServiceAccessRepository {
  private readonly sessions: PostgresGoogleAuthStore;
  constructor(
    private readonly pool: Pool,
    private readonly authority: Pick<GoogleControlIdentity, "revalidate">,
  ) {
    this.sessions = new PostgresGoogleAuthStore(pool);
  }
  async #owner<T>(
    owner: ServiceOwner,
    application: string,
    environment: ApplicationEnvironment,
    work: (client: PoolClient, identityHash: string) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='3s'");
      await client.query("SET LOCAL statement_timeout='5s'");
      // One tenant lock fences issuance quotas and lifecycle audit growth.
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,770628))",
        [owner.tenant_id],
      );
      const current = (
        await client.query(
          `SELECT identity FROM customer_members
          WHERE id=$1 AND customer_id=$2 AND role='admin' FOR SHARE`,
          [owner.member_id, owner.tenant_id],
        )
      ).rows[0] as { identity: string | null } | undefined;
      if (!current?.identity?.startsWith("https://accounts.google.com|"))
        throw new ControlRejected(403, "SERVICE_OWNER_REQUIRED");
      await this.authority.revalidate(owner.actor, {
        session: (hash, now) => this.sessions.session(hash, now, client),
      });
      const app = (
        await client.query<AppRow>(
          `SELECT ${appColumns} FROM studio_applications
          WHERE id=$1 AND tenant_id=$2 FOR SHARE`,
          [application, owner.tenant_id],
        )
      ).rows[0];
      metadata(app, environment);
      const result = await work(client, serviceTokenHash(current.identity));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async issue(
    owner: ServiceOwner,
    credential: ServiceCredential,
    tokenHash: string,
  ) {
    await this.#owner(
      owner,
      credential.application_id,
      credential.environment,
      async (client, identityHash) => {
        const counts = (
          await client.query<{
            total: number;
            active: number;
            unrevoked: number;
          }>(
            `SELECT count(*)::int AS total,
            count(*) FILTER(WHERE revoked_at IS NULL)::int AS unrevoked,
            count(*) FILTER(WHERE application_id=$2 AND revoked_at IS NULL AND expires_at>$3)::int AS active
            FROM servinexa_service_credentials WHERE tenant_id=$1`,
            [owner.tenant_id, credential.application_id, credential.created_at],
          )
        ).rows[0]!;
        if (counts.total >= 100 || counts.active >= 10)
          throw new ControlRejected(429, "SERVICE_CREDENTIAL_LIMIT");
        const auditCount = (
          await client.query<{ total: number }>(
            "SELECT count(*)::int AS total FROM servinexa_service_audit WHERE tenant_id=$1",
            [owner.tenant_id],
          )
        ).rows[0]!.total;
        // Reserve room for one future revocation per issued credential.
        if (auditCount + counts.unrevoked + 2 > 200)
          throw new ControlRejected(429, "SERVICE_CREDENTIAL_LIMIT");
        await client.query(
          `INSERT INTO servinexa_service_credentials
          (id,tenant_id,application_id,owner_member_id,owner_identity_hash,environment,audience,
           token_hash,created_at,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            credential.id,
            owner.tenant_id,
            credential.application_id,
            owner.member_id,
            identityHash,
            credential.environment,
            credential.audience,
            tokenHash,
            credential.created_at,
            credential.expires_at,
          ],
        );
        await this.#audit(
          client,
          owner,
          credential,
          "issued",
          credential.created_at,
        );
      },
    );
  }
  async #audit(
    client: PoolClient,
    owner: ServiceOwner,
    credential: Pick<
      ServiceCredential,
      "id" | "application_id" | "environment"
    >,
    action: "issued" | "revoked",
    now: number,
  ) {
    await client.query(
      `INSERT INTO servinexa_service_audit
      (tenant_id,credential_id,application_id,owner_member_id,environment,action,created_at)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [
        owner.tenant_id,
        credential.id,
        credential.application_id,
        owner.member_id,
        credential.environment,
        action,
        now,
      ],
    );
  }
  async list(
    owner: ServiceOwner,
    application: string,
    environment: ApplicationEnvironment,
    _now: number,
  ) {
    return this.#owner(
      owner,
      application,
      environment,
      async (client) =>
        (
          await client.query<ServiceCredential>(
            `SELECT ${credentialColumns} FROM servinexa_service_credentials
        WHERE tenant_id=$1 AND application_id=$2 AND owner_member_id=$3 AND environment=$4
        ORDER BY created_at DESC,id LIMIT 100`,
            [owner.tenant_id, application, owner.member_id, environment],
          )
        ).rows,
    );
  }
  async revoke(
    owner: ServiceOwner,
    application: string,
    environment: ApplicationEnvironment,
    id: string,
    now: number,
  ) {
    await this.#owner(owner, application, environment, async (client) => {
      const result = await client.query<ServiceCredential>(
        `SELECT ${credentialColumns} FROM servinexa_service_credentials
        WHERE id=$1 AND tenant_id=$2 AND application_id=$3 AND owner_member_id=$4 AND environment=$5 FOR UPDATE`,
        [id, owner.tenant_id, application, owner.member_id, environment],
      );
      const row = result.rows[0];
      if (!row) throw new ControlRejected(404, "SERVICE_SCOPE_NOT_FOUND");
      if (row.revoked_at !== null) return;
      await client.query(
        "UPDATE servinexa_service_credentials SET revoked_at=$2 WHERE id=$1",
        [id, now],
      );
      await this.#audit(client, owner, row, "revoked", now);
    });
  }
  async read(
    tokenHash: string,
    application: string,
    environment: ApplicationEnvironment,
    now: number,
  ) {
    const result = await this.pool.query<AppRow & { credential_id: string }>(
      `SELECT a.id,a.tenant_id,a.document::jsonb->>'id' AS document_id,
      a.document::jsonb->>'tenant_id' AS document_tenant,
      a.document::jsonb->>'environment' AS environment,
      a.document::jsonb->>'status' AS status,a.document::jsonb->'version' AS version,
      c.id AS credential_id
      FROM servinexa_service_credentials c
      JOIN customer_members m ON m.id=c.owner_member_id AND m.customer_id=c.tenant_id
      JOIN studio_applications a ON a.id=c.application_id AND a.tenant_id=c.tenant_id
      WHERE c.token_hash=$1 AND c.application_id=$2 AND c.environment=$3
      AND c.audience=$4 AND c.revoked_at IS NULL AND c.expires_at>$5 AND c.created_at<=$5
      AND m.role='admin' AND m.identity LIKE 'https://accounts.google.com|%'
      AND encode(sha256(convert_to(m.identity,'UTF8')),'hex')=c.owner_identity_hash`,
      [tokenHash, application, environment, serviceAudience, now],
    );
    const row = result.rows[0];
    if (!row) return undefined;
    let safe: ServiceMetadata;
    try {
      safe = metadata(row, environment);
    } catch {
      return undefined;
    }
    return {
      identity: {
        kind: "service" as const,
        actor_id: "service." + row.credential_id,
        tenant_id: row.tenant_id,
        application_id: application,
        environment,
        audience: serviceAudience,
      },
      metadata: safe,
    };
  }
}

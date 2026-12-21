import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  applicationEnvironment,
  digest,
  parseCapability,
  parseJson,
  type ConnectIntegration,
  type ControlIdentity,
  type SandboxHttpPolicy,
  type SandboxHttpTestResult,
  type StudioApplication,
  type StudioVersion,
} from "@servinexa/contracts";
import { ControlRejected, requireRole } from "../application/control-policy.js";
import { availabilityOf } from "../application/application-lifecycle.js";

export const sandboxHttpLimits: SandboxHttpPolicy["limits"] = Object.freeze({
  tests_per_day: 100,
  tests_per_minute: 10,
  stored_tests: 1000,
  storage_bytes: 20 * 1024 * 1024,
  credentials: 64,
});

export interface SandboxHttpScope {
  actor: ControlIdentity;
  app: string;
  integration: string;
}
type StoredTest = {
  application_id: string;
  integration_id: string;
  fingerprint: string;
  status: SandboxHttpTestResult["status"];
};

export class PostgresSandboxHttpStore {
  readonly #key: Buffer;
  constructor(
    private readonly pool: Pool,
    key: Uint8Array,
    private readonly clock: () => number,
    private readonly revalidate: (
      actor: ControlIdentity,
      client: PoolClient,
    ) => Promise<void>,
    readonly limits = sandboxHttpLimits,
  ) {
    if (key.length !== 32)
      throw new Error("Independent Sandbox encryption key required");
    this.#key = Buffer.from(key);
    for (const [name, maximum] of Object.entries(sandboxHttpLimits)) {
      const value = limits[name as keyof typeof limits];
      if (!Number.isSafeInteger(value) || value < 1 || value > maximum)
        throw new Error("Sandbox HTTP limits may only lower bounded defaults");
    }
  }
  private async appScoped<T>(
    scope: Pick<SandboxHttpScope, "actor" | "app">,
    work: (client: PoolClient, tenant: string) => Promise<T>,
  ): Promise<T> {
    const tenant = requireRole(scope.actor, true);
    if (
      scope.actor.development ||
      (scope.actor.session_expires_at ?? 0) <= this.clock()
    )
      throw new ControlRejected(403, "AUTH_REQUIRED");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout='3s'");
      await client.query("SET LOCAL lock_timeout='3s'");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 770620))",
        ["sandbox.http." + tenant],
      );
      await this.revalidate(scope.actor, client);
      const app = await client.query(
        "SELECT document FROM studio_applications WHERE tenant_id=$1 AND id=$2 FOR SHARE",
        [tenant, scope.app],
      );
      if (!app.rows[0]) throw new ControlRejected(404, "NOT_FOUND");
      const application = JSON.parse(app.rows[0].document) as StudioApplication;
      if (
        applicationEnvironment(application) !== "sandbox" ||
        application.status === "archived"
      )
        throw new ControlRejected(403, "SANDBOX_ONLY");
      const value = await work(client, tenant);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  private scoped<T>(
    scope: SandboxHttpScope,
    work: (
      client: PoolClient,
      tenant: string,
      integration: ConnectIntegration,
    ) => Promise<T>,
  ) {
    return this.appScoped(scope, async (client, tenant) => {
      const result = await client.query(
        "SELECT document FROM connect_integrations WHERE application_id=$1 AND id=$2 FOR SHARE",
        [scope.app, scope.integration],
      );
      if (!result.rows[0]) throw new ControlRejected(404, "NOT_FOUND");
      const integration = JSON.parse(
        result.rows[0].document,
      ) as ConnectIntegration;
      if (integration.mode !== "http")
        throw new ControlRejected(422, "HTTP_INTEGRATION_REQUIRED");
      return work(client, tenant, integration);
    });
  }
  admitOrigin(actor: ControlIdentity, app: string) {
    return this.appScoped({ actor, app }, async (client, tenant) => {
      const now = this.clock(),
        day = Math.floor(now / 86400),
        minute = Math.floor(now / 60);
      await client.query(
        "INSERT INTO sandbox_http_usage VALUES($1,$2,0,$3,0,0,0) ON CONFLICT DO NOTHING",
        [tenant, day, minute],
      );
      const result = await client.query(
        `UPDATE sandbox_http_usage SET day=GREATEST(day,$2),daily=(CASE WHEN day>=$2 THEN daily ELSE 0 END)+1,
           minute=GREATEST(minute,$3),minutely=(CASE WHEN minute>=$3 THEN minutely ELSE 0 END)+1
           WHERE tenant_id=$1 AND (CASE WHEN day>=$2 THEN daily ELSE 0 END)<$4
           AND (CASE WHEN minute>=$3 THEN minutely ELSE 0 END)<$5 RETURNING tenant_id`,
        [
          tenant,
          day,
          minute,
          this.limits.tests_per_day,
          this.limits.tests_per_minute,
        ],
      );
      if (!result.rowCount)
        throw new ControlRejected(429, "SANDBOX_HTTP_LIMIT");
    });
  }
  integration(scope: SandboxHttpScope) {
    return this.scoped(
      scope,
      async (_client, _tenant, integration) => integration,
    );
  }
  async revokeApplicationCredentials(actor: ControlIdentity, app: string) {
    const tenant = requireRole(actor, true, true);
    if (actor.development || (actor.session_expires_at ?? 0) <= this.clock())
      throw new ControlRejected(403, "AUTH_REQUIRED");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout='3s'");
      await client.query("SET LOCAL lock_timeout='3s'");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 770620))",
        ["sandbox.http." + tenant],
      );
      await this.revalidate(actor, client);
      const result = await client.query(
        "SELECT document FROM studio_applications WHERE tenant_id=$1 AND id=$2 FOR SHARE",
        [tenant, app],
      );
      if (!result.rows[0]) throw new ControlRejected(404, "NOT_FOUND");
      const application = JSON.parse(
        result.rows[0].document,
      ) as StudioApplication;
      if (applicationEnvironment(application) !== "sandbox")
        throw new ControlRejected(403, "SANDBOX_ONLY");
      if (application.status !== "archived")
        throw new ControlRejected(409, "SANDBOX_OFFBOARDING_REQUIRES_ARCHIVE");
      const removed = await client.query(
        "DELETE FROM sandbox_http_credentials WHERE tenant_id=$1 AND application_id=$2",
        [tenant, app],
      );
      await client.query("COMMIT");
      return { deleted: removed.rowCount ?? 0 };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  workflow(scope: SandboxHttpScope, versionId: string) {
    return this.scoped(scope, async (client, _tenant, anchor) => {
      const application = await client.query(
        "SELECT document FROM studio_applications WHERE id=$1",
        [scope.app],
      );
      const app = JSON.parse(application.rows[0].document) as StudioApplication;
      if (
        [availabilityOf(app), availabilityOf(app, versionId)].some(
          (record) => record.state !== "active",
        )
      )
        throw new ControlRejected(409, "SANDBOX_WORKFLOW_UNAVAILABLE");
      const result = await client.query(
        "SELECT document FROM studio_versions WHERE application_id=$1 AND id=$2",
        [scope.app, versionId],
      );
      if (!result.rows[0]) throw new ControlRejected(404, "NOT_FOUND");
      const version = JSON.parse(result.rows[0].document) as StudioVersion;
      const raw = parseJson(version.capabilities);
      if (!Array.isArray(raw) || !raw.length || raw.length > 32)
        throw new ControlRejected(422, "INVALID_CAPABILITIES");
      const capabilities = raw.map(parseCapability);
      const rows = await client.query(
        "SELECT document FROM connect_integrations WHERE application_id=$1 AND document::jsonb->>'mode'='http' ORDER BY id LIMIT 129",
        [scope.app],
      );
      if (rows.rows.length > 128)
        throw new ControlRejected(422, "SANDBOX_WORKFLOW_LIMIT");
      const registry = rows.rows.map(
        (row) => JSON.parse(row.document) as ConnectIntegration,
      );
      const integrations = capabilities.map((cap) => {
        const selected =
          version.api_connections?.[`${cap.id}:${cap.contract_version}`];
        const matches = registry.filter(
          (item) =>
            item.mode === "http" &&
            (!selected || item.id === selected) &&
            digest(parseCapability(parseJson(item.capability))) === digest(cap),
        );
        if (cap.execution.kind !== "http" || matches.length !== 1)
          throw new ControlRejected(
            422,
            "SANDBOX_WORKFLOW_INTEGRATION_REQUIRED",
          );
        return matches[0]!;
      });
      if (!integrations.some((item) => item.id === anchor.id))
        throw new ControlRejected(422, "SANDBOX_WORKFLOW_INTEGRATION_REQUIRED");
      return { version, capabilities, integrations };
    });
  }
  private aad(tenant: string, scope: SandboxHttpScope, reference: string) {
    return JSON.stringify([
      "sandbox",
      tenant,
      scope.app,
      scope.integration,
      reference,
    ]);
  }
  async credential(
    scope: SandboxHttpScope,
    reference: string,
    value: string | null,
  ) {
    if (
      !/^CONNECTOR_[A-Z0-9_]{1,118}$/.test(reference) ||
      (value !== null &&
        (Buffer.byteLength(value) < 8 ||
          Buffer.byteLength(value) > 4096 ||
          /[\r\n\0]/.test(value)))
    )
      throw new ControlRejected(422, "INVALID_SANDBOX_CREDENTIAL");
    return this.scoped(scope, async (client, tenant) => {
      const keys = [tenant, scope.app, scope.integration, reference];
      if (value === null) {
        await client.query(
          "DELETE FROM sandbox_http_credentials WHERE tenant_id=$1 AND application_id=$2 AND integration_id=$3 AND reference=$4",
          keys,
        );
        return { configured: false };
      }
      const count = await client.query(
        "SELECT count(*)::integer AS count FROM sandbox_http_credentials WHERE tenant_id=$1 AND NOT(application_id=$2 AND integration_id=$3 AND reference=$4)",
        keys,
      );
      if (count.rows[0].count >= this.limits.credentials)
        throw new ControlRejected(429, "SANDBOX_CREDENTIAL_LIMIT");
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
      cipher.setAAD(Buffer.from(this.aad(tenant, scope, reference)));
      const ciphertext = Buffer.concat([
        cipher.update(value, "utf8"),
        cipher.final(),
      ]);
      const sealed = Buffer.concat([
        iv,
        cipher.getAuthTag(),
        ciphertext,
      ]).toString("base64");
      await client.query(
        `INSERT INTO sandbox_http_credentials VALUES($1,$2,$3,$4,$5)
         ON CONFLICT(tenant_id,application_id,integration_id,reference) DO UPDATE SET sealed=EXCLUDED.sealed`,
        [...keys, sealed],
      );
      return { configured: true };
    });
  }
  async resolve(
    scope: SandboxHttpScope,
    tenant: string,
    reference: string,
  ): Promise<string> {
    return this.scoped(scope, async (client, scopedTenant) => {
      if (tenant !== scopedTenant) throw new ControlRejected(403, "FORBIDDEN");
      const result = await client.query(
        "SELECT sealed FROM sandbox_http_credentials WHERE tenant_id=$1 AND application_id=$2 AND integration_id=$3 AND reference=$4",
        [tenant, scope.app, scope.integration, reference],
      );
      if (!result.rows[0])
        throw new ControlRejected(422, "SANDBOX_CREDENTIAL_UNAVAILABLE");
      const data = Buffer.from(result.rows[0].sealed, "base64");
      const decipher = createDecipheriv(
        "aes-256-gcm",
        this.#key,
        data.subarray(0, 12),
      );
      decipher.setAuthTag(data.subarray(12, 28));
      decipher.setAAD(Buffer.from(this.aad(tenant, scope, reference)));
      return Buffer.concat([
        decipher.update(data.subarray(28)),
        decipher.final(),
      ]).toString("utf8");
    });
  }
  async reserve(
    scope: SandboxHttpScope,
    test: string,
    fingerprint: string,
    bytes: number,
  ) {
    return this.scoped(scope, async (client, tenant) => {
      const previous = await client.query<StoredTest>(
        "SELECT application_id,integration_id,fingerprint,status FROM sandbox_http_tests WHERE tenant_id=$1 AND test_id=$2",
        [tenant, test],
      );
      if (previous.rows[0]) {
        const row = previous.rows[0];
        if (
          row.application_id !== scope.app ||
          row.integration_id !== scope.integration ||
          row.fingerprint !== fingerprint
        )
          throw new ControlRejected(409, "SANDBOX_TEST_CONFLICT");
        return {
          test_id: test,
          environment: "sandbox" as const,
          status: row.status,
          replay: true,
        };
      }
      const now = this.clock(),
        day = Math.floor(now / 86400),
        minute = Math.floor(now / 60);
      await client.query(
        "INSERT INTO sandbox_http_usage VALUES($1,$2,0,$3,0,0,0) ON CONFLICT DO NOTHING",
        [tenant, day, minute],
      );
      const result = await client.query(
        `UPDATE sandbox_http_usage SET day=GREATEST(day,$2),daily=(CASE WHEN day>=$2 THEN daily ELSE 0 END)+1,
         minute=GREATEST(minute,$3),minutely=(CASE WHEN minute>=$3 THEN minutely ELSE 0 END)+1,
         stored_tests=stored_tests+1,storage_bytes=storage_bytes+$4
         WHERE tenant_id=$1 AND (CASE WHEN day>=$2 THEN daily ELSE 0 END)<$5
         AND (CASE WHEN minute>=$3 THEN minutely ELSE 0 END)<$6 AND stored_tests<$7 AND storage_bytes+$4<=$8
         RETURNING tenant_id`,
        [
          tenant,
          day,
          minute,
          bytes,
          this.limits.tests_per_day,
          this.limits.tests_per_minute,
          this.limits.stored_tests,
          this.limits.storage_bytes,
        ],
      );
      if (!result.rowCount)
        throw new ControlRejected(429, "SANDBOX_HTTP_LIMIT");
      await client.query(
        "INSERT INTO sandbox_http_tests VALUES($1,$2,$3,$4,$5,'started')",
        [tenant, test, scope.app, scope.integration, fingerprint],
      );
      return {
        test_id: test,
        environment: "sandbox" as const,
        status: "started" as const,
        replay: false,
      };
    });
  }
  async finish(
    scope: SandboxHttpScope,
    test: string,
    status: SandboxHttpTestResult["status"],
  ) {
    await this.scoped(scope, async (client, tenant) => {
      await client.query(
        "UPDATE sandbox_http_tests SET status=$5 WHERE tenant_id=$1 AND test_id=$2 AND application_id=$3 AND integration_id=$4 AND status='started'",
        [tenant, test, scope.app, scope.integration, status],
      );
    });
  }
  async result(
    scope: SandboxHttpScope,
    test: string,
  ): Promise<SandboxHttpTestResult> {
    return this.scoped(scope, async (client, tenant) => {
      const result = await client.query<StoredTest>(
        "SELECT status,application_id,integration_id,fingerprint FROM sandbox_http_tests WHERE tenant_id=$1 AND test_id=$2 AND application_id=$3 AND integration_id=$4",
        [tenant, test, scope.app, scope.integration],
      );
      if (!result.rows[0]) throw new ControlRejected(404, "NOT_FOUND");
      return {
        test_id: test,
        environment: "sandbox",
        status: result.rows[0].status,
        replay: true,
      };
    });
  }
}

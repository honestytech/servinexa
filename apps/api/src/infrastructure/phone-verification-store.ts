import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type {
  ControlIdentity,
  PhoneVerificationChange,
  PhoneVerificationSettings,
} from "@servinexa/contracts";
import type {
  PhoneVerificationScope,
  PhoneVerificationStore,
  PhoneVerificationState,
} from "../application/phone-verification.js";
import { ControlRejected, requireRole } from "../application/control-policy.js";

type Configuration = {
  revision: number;
  enabled: boolean;
  account_sid: string;
  service_sid: string;
  sealed_token: string;
};
const empty: PhoneVerificationSettings = {
  available: true,
  revision: 0,
  enabled: false,
  account_sid: "",
  service_sid: "",
  credential_configured: false,
};

export class PostgresPhoneVerificationStore implements PhoneVerificationStore {
  readonly #key: Buffer;
  constructor(
    private readonly pool: Pool,
    key: Uint8Array,
    private readonly clock: () => number,
    private readonly revalidate: (
      actor: ControlIdentity,
      client: PoolClient,
    ) => Promise<void>,
  ) {
    if (key.length !== 32) throw new Error("Durable verification key required");
    this.#key = Buffer.from(
      hkdfSync("sha256", key, "", "servinexa.phone-verification.v1", 32),
    );
  }
  private encrypt(aad: string, value: unknown) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
    cipher.setAAD(Buffer.from(aad));
    return Buffer.concat([
      iv,
      cipher.update(JSON.stringify(value)),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString("base64");
  }
  private decrypt<T>(aad: string, sealed: string): T {
    try {
      if (typeof sealed !== "string" || sealed.length > 4096)
        throw new Error("Invalid proof");
      const data = Buffer.from(sealed, "base64");
      const decipher = createDecipheriv(
        "aes-256-gcm",
        this.#key,
        data.subarray(0, 12),
      );
      decipher.setAAD(Buffer.from(aad));
      decipher.setAuthTag(data.subarray(-16));
      return JSON.parse(
        Buffer.concat([
          decipher.update(data.subarray(12, -16)),
          decipher.final(),
        ]).toString("utf8"),
      ) as T;
    } catch {
      throw new ControlRejected(403, "PHONE_VERIFICATION_REQUIRED");
    }
  }
  private aad(scope: PhoneVerificationScope, request: string) {
    return JSON.stringify([
      "challenge",
      scope.tenant,
      scope.application,
      scope.binding,
      scope.conversation,
      scope.mock,
      request,
    ]);
  }
  seal(scope: PhoneVerificationScope, request: string, value: unknown) {
    return this.encrypt(this.aad(scope, request), value);
  }
  open<T>(scope: PhoneVerificationScope, request: string, value: string): T {
    return this.decrypt<T>(this.aad(scope, request), value);
  }
  private public(row?: Configuration): PhoneVerificationSettings {
    return row
      ? {
          available: true,
          revision: row.revision,
          enabled: row.enabled,
          account_sid: row.account_sid,
          service_sid: row.service_sid,
          credential_configured: !!row.sealed_token,
        }
      : { ...empty };
  }
  private async scoped<T>(
    actor: ControlIdentity,
    application: string,
    write: boolean,
    work: (client: PoolClient, tenant: string) => Promise<T>,
  ) {
    const tenant = requireRole(actor, write, write);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='3s'");
      await this.revalidate(actor, client);
      const app = await client.query(
        "SELECT id FROM studio_applications WHERE tenant_id=$1 AND id=$2 FOR SHARE",
        [tenant, application],
      );
      if (!app.rows.length) throw new ControlRejected(404, "NOT_FOUND");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,770625))",
        ["phone.configuration." + tenant + "." + application],
      );
      const result = await work(client, tenant);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  settings(actor: ControlIdentity, application: string) {
    return this.scoped(actor, application, false, async (client, tenant) => {
      const result = await client.query<Configuration>(
        "SELECT * FROM servinexa_phone_verification WHERE tenant_id=$1 AND application_id=$2",
        [tenant, application],
      );
      return this.public(result.rows[0]);
    });
  }
  configure(
    actor: ControlIdentity,
    application: string,
    change: PhoneVerificationChange,
  ) {
    if (
      !Number.isSafeInteger(change.revision) ||
      change.revision < 0 ||
      change.revision >= 2147483647 ||
      typeof change.enabled !== "boolean" ||
      !/^AC[a-fA-F0-9]{32}$(?![\s\S])/.test(change.account_sid) ||
      !/^VA[a-fA-F0-9]{32}$(?![\s\S])/.test(change.service_sid) ||
      (change.auth_token !== undefined &&
        !/^[a-fA-F0-9]{32}$(?![\s\S])/.test(change.auth_token))
    )
      throw new ControlRejected(422, "INVALID_PHONE_VERIFICATION_SETTINGS");
    return this.scoped(actor, application, true, async (client, tenant) => {
      const current = (
        await client.query<Configuration>(
          "SELECT * FROM servinexa_phone_verification WHERE tenant_id=$1 AND application_id=$2",
          [tenant, application],
        )
      ).rows[0];
      if ((current?.revision ?? 0) !== change.revision)
        throw new ControlRejected(409, "PHONE_VERIFICATION_SETTINGS_CONFLICT");
      if (
        !change.auth_token &&
        (!current || current.account_sid !== change.account_sid)
      )
        throw new ControlRejected(
          422,
          "PHONE_VERIFICATION_CREDENTIAL_REQUIRED",
        );
      const token =
        change.auth_token ??
        this.decrypt<string>(
          JSON.stringify([
            "credentials",
            tenant,
            application,
            current!.revision,
          ]),
          current!.sealed_token,
        );
      const revision = change.revision + 1;
      const sealed = this.encrypt(
        JSON.stringify(["credentials", tenant, application, revision]),
        token,
      );
      await client.query(
        `INSERT INTO servinexa_phone_verification VALUES($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT(tenant_id,application_id) DO UPDATE SET revision=EXCLUDED.revision,
         enabled=EXCLUDED.enabled,account_sid=EXCLUDED.account_sid,
         service_sid=EXCLUDED.service_sid,sealed_token=EXCLUDED.sealed_token`,
        [
          tenant,
          application,
          revision,
          change.enabled,
          change.account_sid,
          change.service_sid,
          sealed,
        ],
      );
      const id = randomBytes(16).toString("hex");
      await client.query(
        "INSERT INTO studio_audit(id,application_id,document) VALUES($1,$2,$3)",
        [
          id,
          application,
          JSON.stringify({
            id,
            action: "phone_verification.configured",
            actor_id: actor.actor_id,
            resource_id: application,
            created_at: this.clock(),
          }),
        ],
      );
      return this.public({
        ...change,
        revision,
        sealed_token: sealed,
      });
    });
  }
  async configuration(scope: PhoneVerificationScope) {
    const row = (
      await this.pool.query<Configuration>(
        `SELECT c.* FROM servinexa_phone_verification c
         JOIN studio_applications a ON a.id=c.application_id AND a.tenant_id=c.tenant_id
         WHERE c.tenant_id=$1 AND c.application_id=$2 AND a.document::jsonb->>'status'='active'`,
        [scope.tenant, scope.application],
      )
    ).rows[0];
    if (!row?.enabled)
      throw new ControlRejected(503, "PHONE_VERIFICATION_NOT_CONFIGURED");
    return {
      revision: row.revision,
      account_sid: row.account_sid,
      service_sid: row.service_sid,
      auth_token: this.decrypt<string>(
        JSON.stringify([
          "credentials",
          scope.tenant,
          scope.application,
          row.revision,
        ]),
        row.sealed_token,
      ),
    };
  }
  async limit(
    scope: PhoneVerificationScope,
    phone: string,
    operation: "send" | "check",
  ) {
    const now = Math.floor(this.clock());
    const subject = createHmac("sha256", this.#key)
      .update(JSON.stringify([scope.tenant, scope.application, phone]))
      .digest("hex");
    const buckets = [
      [
        "app",
        Math.floor(now / 86400) * 86400,
        operation === "send" ? 100 : 500,
      ],
      [subject, Math.floor(now / 600) * 600, operation === "send" ? 3 : 10],
    ] as const;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='3s'");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,770625))",
        ["phone.usage." + scope.tenant + "." + scope.application],
      );
      await client.query(
        "DELETE FROM servinexa_phone_verification_usage WHERE tenant_id=$1 AND application_id=$2 AND window_started_at<$3",
        [scope.tenant, scope.application, now - 172800],
      );
      for (const [bucket, window, maximum] of buckets) {
        const result = await client.query(
          `INSERT INTO servinexa_phone_verification_usage VALUES($1,$2,$3,$4,$5,1)
           ON CONFLICT(tenant_id,application_id,operation,subject,window_started_at)
           DO UPDATE SET used=servinexa_phone_verification_usage.used+1
           WHERE servinexa_phone_verification_usage.used<$6 RETURNING used`,
          [scope.tenant, scope.application, operation, bucket, window, maximum],
        );
        if (!result.rows.length)
          throw new ControlRejected(429, "PHONE_VERIFICATION_LIMIT");
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async test<T>(
    actor: ControlIdentity,
    application: string,
    id: string,
    work: (
      scope: PhoneVerificationScope,
      state: PhoneVerificationState | undefined,
      save: (state: PhoneVerificationState) => Promise<void>,
    ) => Promise<T>,
  ) {
    const tenant = requireRole(actor, true, true);
    const client = await this.pool.connect();
    const lock = "phone.tests." + tenant + "." + application;
    let locked = false;
    try {
      await client.query("SET lock_timeout='3s'");
      locked = (
        await client.query(
          "SELECT pg_try_advisory_lock(hashtextextended($1,770625)) locked",
          [lock],
        )
      ).rows[0].locked;
      if (!locked)
        throw new ControlRejected(409, "PHONE_VERIFICATION_TEST_BUSY");
      await this.revalidate(actor, client);
      const owner = await client.query(
        "SELECT id FROM studio_applications WHERE tenant_id=$1 AND id=$2 AND document::jsonb->>'status'='active'",
        [tenant, application],
      );
      if (!owner.rows.length) throw new ControlRejected(404, "NOT_FOUND");
      await client.query(
        "DELETE FROM servinexa_phone_verification_tests WHERE tenant_id=$1 AND application_id=$2 AND expires_at<$3",
        [tenant, application, this.clock() - 86400],
      );
      const existing = (
        await client.query<{ actor_id: string; state: PhoneVerificationState }>(
          "SELECT actor_id,state FROM servinexa_phone_verification_tests WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
          [tenant, application, id],
        )
      ).rows[0];
      if (existing && existing.actor_id !== actor.actor_id)
        throw new ControlRejected(404, "NOT_FOUND");
      if (!existing) {
        const count = await client.query(
          "SELECT count(*)::integer count FROM servinexa_phone_verification_tests WHERE tenant_id=$1 AND application_id=$2",
          [tenant, application],
        );
        if (count.rows[0].count >= 100)
          throw new ControlRejected(429, "PHONE_VERIFICATION_LIMIT");
      }
      return await work(
        {
          tenant,
          application,
          binding: "connection_test",
          conversation: id,
          mock: false,
        },
        existing?.state,
        async (state) => {
          // Each checkpoint commits before provider dispatch, even if the request is interrupted.
          await client.query(
            `INSERT INTO servinexa_phone_verification_tests VALUES($1,$2,$3,$4,$5,$6)
             ON CONFLICT(tenant_id,application_id,id) DO UPDATE SET state=EXCLUDED.state,expires_at=EXCLUDED.expires_at`,
            [tenant, application, id, actor.actor_id, state, state.expires_at],
          );
        },
      );
    } finally {
      try {
        if (locked) {
          await client.query(
            "SELECT pg_advisory_unlock(hashtextextended($1,770625))",
            [lock],
          );
          locked = false;
        }
        await client.query("RESET lock_timeout");
      } finally {
        client.release(locked);
      }
    }
  }
  async purge() {
    const now = this.clock();
    const tests = await this.pool.query(
      `WITH expired AS (
             SELECT tenant_id,application_id,id FROM servinexa_phone_verification_tests
             WHERE expires_at<$1 ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED
           )
           DELETE FROM servinexa_phone_verification_tests t USING expired e
           WHERE t.tenant_id=e.tenant_id AND t.application_id=e.application_id AND t.id=e.id`,
      [now - 86400],
    );
    const usage = await this.pool.query(
      `WITH expired AS (
             SELECT tenant_id,application_id,operation,subject,window_started_at
             FROM servinexa_phone_verification_usage
             WHERE window_started_at<$1 ORDER BY window_started_at LIMIT 1000 FOR UPDATE SKIP LOCKED
           )
           DELETE FROM servinexa_phone_verification_usage t USING expired e
           WHERE t.tenant_id=e.tenant_id AND t.application_id=e.application_id
             AND t.operation=e.operation AND t.subject=e.subject AND t.window_started_at=e.window_started_at`,
      [Math.floor(now - 172800)],
    );
    return { tests: tests.rowCount ?? 0, usage: usage.rowCount ?? 0 };
  }
}

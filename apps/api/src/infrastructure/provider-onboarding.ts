import { createCipheriv, hkdfSync, randomBytes } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  applicationEnvironment,
  type ChannelProvider,
  type ControlIdentity,
  type ProviderConnection,
  type ProviderConnectionChange,
  type StudioApplication,
} from "@servinexa/contracts";
import { ControlRejected, requireRole } from "../application/control-policy.js";
import { assertPublicContent } from "../application/public-content.js";

export const providerSlots: Record<ChannelProvider, string[]> = {
  ussd_xmlrpc: ["gateway_secret"],
  meta_cloud: ["app_secret", "verify_token", "access_token"],
  whatsapp_bsp: ["api_key", "webhook_secret"],
};
export const requiredProviderSlots = (
  connection: Pick<ProviderConnection, "provider" | "assets">,
) =>
  connection.provider === "whatsapp_bsp" &&
  connection.assets.provider_id === "twilio"
    ? ["webhook_secret"]
    : providerSlots[connection.provider];
const assetPatterns: Record<ChannelProvider, Record<string, RegExp>> = {
  ussd_xmlrpc: { service_key: /^[0-9]{1,16}$/ },
  meta_cloud: {
    app_id: /^[1-9][0-9]{0,31}$/,
    waba_id: /^[1-9][0-9]{0,31}$/,
    phone_number_id: /^[1-9][0-9]{0,31}$/,
    graph_version: /^v[1-9][0-9]{0,2}\.0$/,
  },
  whatsapp_bsp: {
    provider_id: /^[a-z][a-z0-9-]{0,63}$/,
    account_id: /^[A-Za-z0-9_.:-]{1,128}$/,
  },
};
const fail = (status: number, code: string): never => {
  throw new ControlRejected(status, code);
};

export class ProviderOnboarding {
  readonly #key: Buffer;
  constructor(
    private readonly pool: Pool,
    key: Uint8Array,
    private readonly clock: () => number,
    private readonly revalidate: (
      actor: ControlIdentity,
      client: PoolClient,
    ) => Promise<void>,
    private readonly isCredential: (value: string) => boolean,
  ) {
    if (key.length !== 32) throw new Error("Durable provider key required");
    this.#key = Buffer.from(
      hkdfSync("sha256", key, "", "servinexa.provider-credentials.v1", 32),
    );
  }
  private async scoped<T>(
    actor: ControlIdentity,
    application: string,
    write: boolean,
    work: (
      client: PoolClient,
      tenant: string,
      app: StudioApplication,
    ) => Promise<T>,
    allowArchived = false,
  ) {
    const tenant = requireRole(actor, write, write);
    if (actor.development || (actor.session_expires_at ?? 0) <= this.clock())
      fail(403, "AUTH_REQUIRED");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout='3s'");
      await client.query("SET LOCAL lock_timeout='3s'");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,770621))",
        ["provider.onboarding." + tenant],
      );
      await this.revalidate(actor, client);
      const result = await client.query(
        "SELECT document FROM studio_applications WHERE tenant_id=$1 AND id=$2 FOR SHARE",
        [tenant, application],
      );
      if (!result.rows[0]) fail(404, "NOT_FOUND");
      const app = JSON.parse(result.rows[0].document) as StudioApplication;
      if (write && app.status === "archived" && !allowArchived)
        fail(403, "APP_ARCHIVED");
      const value = await work(client, tenant, app);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  list(actor: ControlIdentity, application: string) {
    return this.scoped(actor, application, false, async (client, tenant) => {
      const result = await client.query<{ document: ProviderConnection }>(
        "SELECT document FROM servinexa_provider_connections WHERE tenant_id=$1 AND application_id=$2 ORDER BY id LIMIT 20",
        [tenant, application],
      );
      return { items: result.rows.map((row) => row.document) };
    });
  }
  readiness(actor: ControlIdentity, application: string, id: string) {
    return this.scoped(
      actor,
      application,
      false,
      async (client, tenant, app) => {
        const document = (
          await client.query<{ document: ProviderConnection }>(
            "SELECT document FROM servinexa_provider_connections WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
            [tenant, application, id],
          )
        ).rows[0]?.document;
        if (!document) fail(404, "NOT_FOUND");
        const slots = (
          await client.query<{ slot: string }>(
            "SELECT slot FROM servinexa_provider_credentials WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3",
            [tenant, application, id],
          )
        ).rows.map((row) => row.slot);
        const missing = requiredProviderSlots(document!).filter(
          (slot) => !slots.includes(slot),
        );
        const issues = [
          ...(app.status !== "active" ? ["application_archived"] : []),
          ...(document!.environment !== applicationEnvironment(app)
            ? ["environment_mismatch"]
            : []),
          ...(document!.expires_at <= this.clock()
            ? ["configuration_expired"]
            : []),
          ...(!document!.provider_approved
            ? ["provider_approval_required"]
            : []),
          ...(missing.length ? ["credentials_required"] : []),
        ];
        return {
          connection_id: id,
          revision: document!.revision,
          environment: applicationEnvironment(app),
          configuration_ready: issues.length === 0,
          missing_credentials: missing,
          issues,
          execution_enabled: false as const,
        };
      },
    );
  }
  private validate(change: ProviderConnectionChange) {
    const fields = [
      "revision",
      "name",
      "provider",
      "assets",
      "provider_reference",
      "provider_approved",
      "expires_at",
    ];
    if (
      !change ||
      typeof change !== "object" ||
      Array.isArray(change) ||
      Object.keys(change).length !== fields.length ||
      Object.keys(change).some((key) => !fields.includes(key)) ||
      !Number.isSafeInteger(change.revision) ||
      change.revision < 0 ||
      change.revision >= 2147483647 ||
      typeof change.name !== "string" ||
      !change.name.trim() ||
      !change.name.isWellFormed() ||
      /\p{Cc}/u.test(change.name) ||
      change.name.length > 120 ||
      !Object.hasOwn(assetPatterns, change.provider) ||
      typeof change.provider_reference !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(change.provider_reference) ||
      typeof change.provider_approved !== "boolean" ||
      !Number.isFinite(change.expires_at) ||
      change.expires_at <= this.clock() ||
      change.expires_at > this.clock() + 365 * 86400 ||
      !change.assets ||
      typeof change.assets !== "object" ||
      Array.isArray(change.assets)
    )
      fail(422, "INVALID_PROVIDER_CONFIGURATION");
    const patterns = assetPatterns[change.provider];
    if (
      Object.keys(change.assets).length !== Object.keys(patterns).length ||
      Object.entries(patterns).some(
        ([key, pattern]) =>
          typeof change.assets[key] !== "string" ||
          !pattern.test(change.assets[key]!),
      )
    )
      fail(422, "INVALID_PROVIDER_ASSETS");
    assertPublicContent(change.name, this.isCredential);
    assertPublicContent(change.provider_reference, this.isCredential);
    for (const asset of Object.values(change.assets))
      assertPublicContent(asset, this.isCredential);
  }
  async save(
    actor: ControlIdentity,
    application: string,
    id: string,
    change: ProviderConnectionChange,
  ) {
    if (!/^[a-f0-9]{32}$/.test(id)) fail(422, "INVALID_PROVIDER_CONFIGURATION");
    this.validate(change);
    return this.scoped(
      actor,
      application,
      true,
      async (client, tenant, app) => {
        const current = (
          await client.query<{ document: ProviderConnection }>(
            "SELECT document FROM servinexa_provider_connections WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
            [tenant, application, id],
          )
        ).rows[0]?.document;
        if ((current?.revision ?? 0) !== change.revision)
          fail(409, "PROVIDER_REVISION_CONFLICT");
        if (current && current.provider !== change.provider)
          fail(409, "PROVIDER_KIND_IMMUTABLE");
        if (!current) {
          const count = await client.query(
            "SELECT count(*)::integer count FROM servinexa_provider_connections WHERE tenant_id=$1",
            [tenant],
          );
          if (count.rows[0].count >= 20) fail(409, "PROVIDER_CONNECTION_LIMIT");
        }
        const document: ProviderConnection = {
          ...structuredClone(change),
          id,
          application_id: application,
          environment: applicationEnvironment(app),
          revision: change.revision + 1,
          changed_at: this.clock(),
          changed_by: actor.actor_id,
          credential_slots: current?.credential_slots ?? [],
          execution_enabled: false,
        };
        await client.query(
          "INSERT INTO servinexa_provider_connections VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,application_id,id) DO UPDATE SET document=EXCLUDED.document",
          [tenant, application, id, document],
        );
        await this.event(client, tenant, document, "configuration");
        return document;
      },
    );
  }
  private async event(
    client: PoolClient,
    tenant: string,
    document: ProviderConnection,
    action: string,
  ) {
    await client.query(
      "INSERT INTO servinexa_provider_events(tenant_id,application_id,connection_id,revision,actor_id,changed_at,action) VALUES($1,$2,$3,$4,$5,$6,$7)",
      [
        tenant,
        document.application_id,
        document.id,
        document.revision,
        document.changed_by,
        document.changed_at,
        action,
      ],
    );
  }
  credential(
    actor: ControlIdentity,
    application: string,
    id: string,
    revision: number,
    slot: string,
    value: string | null,
  ) {
    if (value !== null && this.isCredential(value)) fail(422, "SECRET_PAYLOAD");
    if (
      !Number.isSafeInteger(revision) ||
      revision < 1 ||
      revision >= 2147483647 ||
      (value !== null &&
        (typeof value !== "string" ||
          Buffer.byteLength(value) < 8 ||
          Buffer.byteLength(value) > 4096 ||
          /[\r\n\0]/.test(value)))
    )
      fail(422, "INVALID_PROVIDER_CREDENTIAL");
    return this.scoped(
      actor,
      application,
      true,
      async (client, tenant) => {
        const document = (
          await client.query<{ document: ProviderConnection }>(
            "SELECT document FROM servinexa_provider_connections WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
            [tenant, application, id],
          )
        ).rows[0]?.document;
        if (!document) fail(404, "NOT_FOUND");
        if (document!.revision !== revision)
          fail(409, "PROVIDER_REVISION_CONFLICT");
        if (!providerSlots[document!.provider].includes(slot))
          fail(422, "INVALID_PROVIDER_CREDENTIAL");
        const keys = [tenant, application, id, slot];
        if (value === null)
          await client.query(
            "DELETE FROM servinexa_provider_credentials WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND slot=$4",
            keys,
          );
        else {
          const iv = randomBytes(12);
          const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
          cipher.setAAD(
            Buffer.from(
              JSON.stringify(["providers.v1", document!.environment, ...keys]),
            ),
          );
          const ciphertext = Buffer.concat([
            iv,
            cipher.update(value, "utf8"),
            cipher.final(),
            cipher.getAuthTag(),
          ]);
          await client.query(
            "INSERT INTO servinexa_provider_credentials VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,application_id,connection_id,slot) DO UPDATE SET ciphertext=EXCLUDED.ciphertext",
            [...keys, ciphertext],
          );
        }
        const updated: ProviderConnection = {
          ...document!,
          revision: revision + 1,
          changed_at: this.clock(),
          changed_by: actor.actor_id,
          credential_slots:
            value === null
              ? document!.credential_slots.filter((item) => item !== slot)
              : [...new Set([...document!.credential_slots, slot])].sort(),
          execution_enabled: false,
        };
        await client.query(
          "UPDATE servinexa_provider_connections SET document=$4 WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
          [tenant, application, id, updated],
        );
        await this.event(
          client,
          tenant,
          updated,
          value === null ? "credential_revoked" : "credential_rotated",
        );
        return updated;
      },
      value === null,
    );
  }
}

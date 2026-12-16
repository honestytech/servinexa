import { createDecipheriv, hkdfSync } from "node:crypto";
import type { Pool } from "pg";
import {
  applicationEnvironment,
  canonicalJson,
  type ApplicationEnvironment,
  type ChannelProvider,
  type ProviderConnection,
  type StudioApplication,
} from "@servinexa/contracts";
import { ControlRejected } from "../application/control-policy.js";
import type {
  MetaConnection,
  MetaSecretResolver,
} from "../application/meta-whatsapp.js";
import { providerSlots, requiredProviderSlots } from "./provider-onboarding.js";

export interface ProviderSecretScope {
  tenant: string;
  application: string;
  connection: string;
  environment: ApplicationEnvironment;
  revision: number;
}

export class PostgresProviderSecrets {
  readonly #key: Buffer;
  constructor(
    private readonly pool: Pool,
    key: Uint8Array,
    private readonly clock: () => number,
  ) {
    if (key.length !== 32) throw new Error("Durable provider key required");
    this.#key = Buffer.from(
      hkdfSync("sha256", key, "", "servinexa.provider-credentials.v1", 32),
    );
  }
  async resolve(
    scope: ProviderSecretScope,
    slot: string,
    expected: {
      provider: ChannelProvider;
      assets: Record<string, string>;
      requiredSlots?: readonly string[];
    },
  ): Promise<string> {
    if (
      !/^[A-Za-z0-9_-]{1,64}$(?![\s\S])/.test(scope.tenant) ||
      ![scope.application, scope.connection].every((id) =>
        /^[a-f0-9]{32}$(?![\s\S])/.test(id),
      ) ||
      !["sandbox", "production"].includes(scope.environment) ||
      !Number.isSafeInteger(scope.revision) ||
      scope.revision < 1 ||
      !Object.hasOwn(providerSlots, expected.provider) ||
      !providerSlots[expected.provider].includes(slot) ||
      (expected.requiredSlots !== undefined &&
        (!expected.requiredSlots.includes(slot) ||
          expected.requiredSlots.some(
            (name) => !providerSlots[expected.provider].includes(name),
          )))
    )
      throw new ControlRejected(403, "PROVIDER_RUNTIME_SCOPE_DENIED");
    const row = (
      await this.pool.query<{
        document: ProviderConnection;
        application: string;
        ciphertext: Buffer;
      }>(
        `SELECT c.document,a.document application,s.ciphertext
         FROM servinexa_provider_connections c
         JOIN studio_applications a ON a.id=c.application_id AND a.tenant_id=c.tenant_id
         JOIN servinexa_provider_credentials s ON s.tenant_id=c.tenant_id
           AND s.application_id=c.application_id AND s.connection_id=c.id AND s.slot=$4
         WHERE c.tenant_id=$1 AND c.application_id=$2 AND c.id=$3`,
        [scope.tenant, scope.application, scope.connection, slot],
      )
    ).rows[0];
    if (!row) throw new ControlRejected(503, "PROVIDER_CREDENTIAL_UNAVAILABLE");
    const application = JSON.parse(row.application) as StudioApplication;
    const document = row.document;
    if (
      application.status !== "active" ||
      applicationEnvironment(application) !== scope.environment ||
      document.environment !== scope.environment ||
      document.application_id !== scope.application ||
      document.id !== scope.connection ||
      document.revision !== scope.revision ||
      document.provider !== expected.provider ||
      canonicalJson(document.assets) !== canonicalJson(expected.assets) ||
      !document.provider_approved ||
      document.expires_at <= this.clock() ||
      !(expected.requiredSlots ?? requiredProviderSlots(document)).every(
        (name) => document.credential_slots.includes(name),
      )
    )
      throw new ControlRejected(403, "PROVIDER_RUNTIME_SCOPE_DENIED");
    try {
      const sealed = row.ciphertext;
      if (
        !Buffer.isBuffer(sealed) ||
        sealed.length < 36 ||
        sealed.length > 4124
      )
        throw new Error("Invalid provider credential");
      const cipher = createDecipheriv(
        "aes-256-gcm",
        this.#key,
        sealed.subarray(0, 12),
      );
      cipher.setAAD(
        Buffer.from(
          JSON.stringify([
            "providers.v1",
            scope.environment,
            scope.tenant,
            scope.application,
            scope.connection,
            slot,
          ]),
        ),
      );
      cipher.setAuthTag(sealed.subarray(-16));
      return new TextDecoder("utf-8", { fatal: true }).decode(
        Buffer.concat([
          cipher.update(sealed.subarray(12, -16)),
          cipher.final(),
        ]),
      );
    } catch {
      throw new ControlRejected(503, "PROVIDER_CREDENTIAL_UNAVAILABLE");
    }
  }
}

export class ProviderMetaSecrets implements MetaSecretResolver {
  constructor(
    private readonly store: PostgresProviderSecrets,
    private readonly connection: string,
    private readonly revision: number,
  ) {}
  resolve(connection: MetaConnection, reference: string) {
    const slot = Object.entries(connection.secrets).find(
      ([, value]) => value === reference,
    )?.[0];
    if (connection.id !== this.connection || !slot)
      throw new ControlRejected(403, "PROVIDER_RUNTIME_SCOPE_DENIED");
    return this.store.resolve(
      {
        tenant: connection.tenant_id,
        application: connection.application_id,
        connection: connection.id,
        environment: "production",
        revision: this.revision,
      },
      slot,
      {
        provider: "meta_cloud",
        assets: {
          app_id: connection.app_id,
          waba_id: connection.waba_id,
          phone_number_id: connection.phone_number_id,
          graph_version: connection.graph_version,
        },
      },
    );
  }
}

import type { PoolClient } from "pg";
import {
  applicationEnvironment,
  type MetaOnboardingAssets,
  type ProviderConnection,
  type StudioApplication,
} from "@servinexa/contracts";
import {
  onboardingFail,
  type MetaOnboardingBinding,
} from "../application/meta-onboarding.js";
import type { MetaWebhookAccount } from "../application/meta-webhook-ingress.js";
import { MetaProtection } from "./meta-graph.js";
import {
  metaOnboardingCredentialScope,
  type MetaOnboardingConnectionWriter,
  type VerifiedMetaOnboardingCommit,
} from "./meta-onboarding.js";
import { ProviderCredentialCipher } from "./provider-credential-cipher.js";

export interface MetaOnboardingRouteWriter {
  /** Must reserve/fence static and managed ownership for the same configured Meta app. */
  registerRoute(client: PoolClient, account: MetaWebhookAccount): Promise<void>;
}
export class PostgresMetaOnboardingWriter implements MetaOnboardingConnectionWriter {
  private readonly protection: MetaProtection;
  private readonly credentials: ProviderCredentialCipher;
  constructor(
    executionKey: Uint8Array,
    private readonly clock: () => number,
    private readonly registry: MetaOnboardingRouteWriter,
    private readonly revalidateDeveloper: (
      binding: MetaOnboardingBinding,
      client: PoolClient,
    ) => Promise<void>,
  ) {
    this.credentials = new ProviderCredentialCipher(executionKey);
    this.protection = new MetaProtection(executionKey);
  }
  async commitVerified(
    client: PoolClient,
    input: VerifiedMetaOnboardingCommit,
  ): Promise<void> {
    const { binding, sessionId, assets, proof } = input;
    const now = this.clock();
    if (
      !/^[a-f0-9]{32}$(?![\s\S])/.test(sessionId) ||
      !/^[a-f0-9]{32}$(?![\s\S])/.test(binding.applicationId) ||
      !/^[A-Za-z0-9_-]{1,64}$(?![\s\S])/.test(binding.tenantId) ||
      !binding.actorId ||
      binding.actorId.length > 256 ||
      !Number.isFinite(now) ||
      now < 0 ||
      !Number.isSafeInteger(assets.expiresAt) ||
      assets.expiresAt <= now ||
      assets.expiresAt > now + 365 * 86400 ||
      ![assets.metaAppId, assets.wabaId, assets.phoneNumberId].every(
        (value) =>
          typeof value === "string" &&
          /^[1-9][0-9]{0,31}$(?![\s\S])/.test(value),
      ) ||
      !/^v[1-9][0-9]{0,2}\.0$(?![\s\S])/.test(assets.graphVersion) ||
      input.credentialScope !==
        metaOnboardingCredentialScope(binding, sessionId) ||
      proof.tokenAppMatches !== true ||
      proof.tokenType !== "SYSTEM_USER" ||
      proof.managementAndMessagingTargetMatch !== true ||
      proof.phoneBelongsToWaba !== true ||
      proof.webhookSubscriptionConfirmed !== true
    )
      onboardingFail(409, "META_ONBOARDING_ASSET_PROOF_REJECTED");
    const protectedValue = this.protection.open<{
      token: string;
      assets: MetaOnboardingAssets;
    }>(input.credentialScope, input.encryptedCredential);
    if (
      !protectedValue ||
      typeof protectedValue.token !== "string" ||
      !/^[A-Za-z0-9_-]{16,4096}$(?![\s\S])/.test(protectedValue.token) ||
      !protectedValue.assets ||
      ![
        "metaAppId",
        "wabaId",
        "phoneNumberId",
        "graphVersion",
        "expiresAt",
      ].every(
        (field) =>
          protectedValue.assets[field as keyof MetaOnboardingAssets] ===
          assets[field as keyof MetaOnboardingAssets],
      )
    )
      onboardingFail(409, "META_ONBOARDING_ASSET_PROOF_REJECTED");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1,770621))",
      ["provider.onboarding." + binding.tenantId],
    );
    // Exact request-session authorization already ran in the repository; recheck current membership.
    await this.revalidateDeveloper(binding, client);
    const row = (
      await client.query<{ document: string }>(
        "SELECT document FROM studio_applications WHERE tenant_id=$1 AND id=$2 FOR SHARE",
        [binding.tenantId, binding.applicationId],
      )
    ).rows[0];
    if (!row) onboardingFail(404, "META_ONBOARDING_APPLICATION_NOT_FOUND");
    const application = JSON.parse(row!.document) as StudioApplication;
    if (
      application.id !== binding.applicationId ||
      application.tenant_id !== binding.tenantId ||
      application.status !== "active" ||
      application.offboarding ||
      applicationEnvironment(application) !== "production"
    )
      onboardingFail(403, "META_ONBOARDING_APPLICATION_DENIED");
    const existing = await client.query(
      "SELECT id FROM servinexa_provider_connections WHERE tenant_id=$1 ORDER BY application_id,id LIMIT 20",
      [binding.tenantId],
    );
    if (existing.rows.length >= 20)
      onboardingFail(409, "PROVIDER_CONNECTION_LIMIT");
    const document: ProviderConnection = {
      id: sessionId,
      application_id: binding.applicationId,
      environment: "production",
      name: "WhatsApp",
      provider: "meta_cloud",
      assets: {
        app_id: assets.metaAppId,
        waba_id: assets.wabaId,
        phone_number_id: assets.phoneNumberId,
        graph_version: assets.graphVersion,
      },
      provider_reference: "meta-embedded-signup:" + sessionId,
      provider_approved: false,
      execution_enabled: false,
      expires_at: assets.expiresAt,
      revision: 1,
      credential_slots: ["access_token"],
      changed_at: now,
      changed_by: binding.actorId,
    };
    await client.query(
      "INSERT INTO servinexa_provider_connections(tenant_id,application_id,id,document) VALUES($1,$2,$3,$4)",
      [binding.tenantId, binding.applicationId, sessionId, document],
    );
    const ciphertext = this.credentials.seal(
      {
        tenant: binding.tenantId,
        application: binding.applicationId,
        connection: sessionId,
        environment: "production",
        slot: "access_token",
      },
      protectedValue.token,
    );
    await client.query(
      "INSERT INTO servinexa_provider_credentials(tenant_id,application_id,connection_id,slot,ciphertext) VALUES($1,$2,$3,'access_token',$4)",
      [binding.tenantId, binding.applicationId, sessionId, ciphertext],
    );
    await client.query(
      "INSERT INTO servinexa_provider_events(tenant_id,application_id,connection_id,revision,actor_id,changed_at,action) VALUES($1,$2,$3,1,$4,$5,'embedded_signup')",
      [
        binding.tenantId,
        binding.applicationId,
        sessionId,
        binding.actorId,
        now,
      ],
    );
    await this.registry.registerRoute(client, {
      tenantId: binding.tenantId,
      applicationId: binding.applicationId,
      connectionId: sessionId,
      revision: 1,
      wabaId: assets.wabaId,
      phoneNumberId: assets.phoneNumberId,
    });
  }
}

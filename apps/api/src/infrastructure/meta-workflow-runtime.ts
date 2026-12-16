import { createHash, createHmac } from "node:crypto";
import type { Pool } from "pg";
import {
  applicationEnvironment,
  canonicalJson,
  digest,
  parseCapability,
  parseJson,
  type ChannelConversation,
  type StudioApplication,
} from "@servinexa/contracts";
import {
  type ChannelPublication,
  type ChannelsOptions,
  validateChannelPresentation,
} from "../application/channels.js";
import {
  ControlRejected,
  type ControlPlane,
} from "../application/control-plane.js";
import {
  productionPublication,
  type ProductionService,
} from "../application/production.js";
import type { CommercialMarketPolicyCatalog } from "../application/commercial-market-catalog.js";
import type {
  MetaWorkflowConfiguration,
  MetaWorkflowConnection,
} from "../config/meta-workflow.js";
import { NativeChannelRuntime } from "./native-channel-runtime.js";
import { PostgresInvocationJournal } from "./postgres-journal.js";
import { PostgresProviderSecrets } from "./provider-secrets.js";
import {
  EnvironmentSecrets,
  HttpCapabilityExecutor,
} from "./http-capabilities.js";
import { verifyMetaWorkflowSchema } from "./meta-workflow-schema.js";

const fail = (status: number, code: string): never => {
  throw new ControlRejected(status, code);
};
export function createMetaWorkflowRuntime(options: {
  pool: Pool;
  control: ControlPlane;
  production: ProductionService;
  configuration: MetaWorkflowConfiguration;
  key: Uint8Array;
  clock: () => number;
  marketCatalog?: CommercialMarketPolicyCatalog;
  fixtureCertificate?: string;
}) {
  if (options.fixtureCertificate && process.env.NODE_ENV !== "test")
    throw new Error("Owned Meta workflow fixture only");
  const { pool, control, production, key, clock } = options;
  const connections = structuredClone(options.configuration.connections);
  const providers = new PostgresProviderSecrets(pool, key, clock);
  const credentials = new Set<string>();
  const secretHash = (value: string) => {
    credentials.add(createHash("sha256").update(value).digest("hex"));
    return value;
  };
  for (const item of connections)
    for (const secret of item.secrets) {
      const value = process.env[secret.environment];
      if (value) secretHash(value);
    }
  const credential = async (item: MetaWorkflowConnection) =>
    secretHash(
      await providers.resolve(
        {
          tenant: item.tenant_id,
          application: item.application_id,
          connection: item.provider_connection_id,
          revision: item.provider_revision,
          environment: "production",
        },
        "access_token",
        {
          provider: "meta_cloud",
          assets: {
            app_id: item.app_id,
            waba_id: item.waba_id,
            phone_number_id: item.phone_number_id,
            graph_version: item.graph_version,
          },
          requiredSlots: ["access_token"],
        },
      ),
    );
  const publication = async (
    item: MetaWorkflowConnection,
  ): Promise<ChannelPublication> => {
    if (clock() < item.approved_at || clock() >= item.expires_at)
      fail(403, "META_WORKFLOW_APPROVAL_EXPIRED");
    if (!options.marketCatalog) fail(503, "COMMERCIAL_POLICY_UNCONFIGURED");
    options.marketCatalog!.assertEligible(
      {
        tenant_id: item.tenant_id,
        application_id: item.application_id,
        environment: "production",
      },
      item.market_id,
      item.eligibility,
      clock(),
    );
    const row = (
      await pool.query<{ app: string; binding: string; version: string }>(
        `SELECT a.document app,b.document binding,v.document version FROM studio_applications a
       JOIN connect_bindings b ON b.application_id=a.id AND b.tenant_id=a.tenant_id
       JOIN studio_versions v ON v.application_id=a.id AND v.id=b.version_id
       WHERE a.tenant_id=$1 AND a.id=$2 AND b.id=$3 AND v.id=$4`,
        [item.tenant_id, item.application_id, item.binding_id, item.version_id],
      )
    ).rows[0];
    if (!row) return fail(403, "META_WORKFLOW_PUBLICATION_CHANGED");
    const app = JSON.parse(row.app) as StudioApplication;
    const result: ChannelPublication = {
      tenant_id: item.tenant_id,
      application_id: item.application_id,
      binding: JSON.parse(row.binding),
      version: JSON.parse(row.version),
    };
    if (
      app.status !== "active" ||
      app.offboarding ||
      applicationEnvironment(app) !== "production" ||
      result.binding.account_id !== item.provider_connection_id ||
      result.binding.account_mode !== "business_owned" ||
      result.binding.sandbox_test_routing ||
      result.binding.channel !== "whatsapp" ||
      digest({ binding: result.binding, version: result.version }) !==
        item.fingerprint
    )
      fail(403, "META_WORKFLOW_PUBLICATION_CHANGED");
    productionPublication(result);
    validateChannelPresentation(
      result.version,
      result.binding.translations ?? {},
    );
    await control.lifecycle.assertServing(
      item.tenant_id,
      item.application_id,
      item.version_id,
      true,
      "production",
    );
    return result;
  };
  const executorFor = (
    item: MetaWorkflowConnection,
    pinned: ChannelPublication,
  ) => {
    const raw = parseJson(pinned.version.capabilities);
    if (!Array.isArray(raw)) return fail(422, "INVALID_CAPABILITIES");
    const capabilities = raw.map(parseCapability);
    if (
      capabilities.some(
        (cap) =>
          !item.integrations.some(
            (registration) =>
              registration.capability_id === cap.id &&
              registration.version === cap.contract_version,
          ),
      )
    )
      fail(409, "NATIVE_INTEGRATION_NOT_APPROVED");
    const secrets = new EnvironmentSecrets(
      item.secrets.map((secret) => ({ ...secret, tenant: item.tenant_id })),
    );
    for (const secret of item.secrets)
      secretHash(
        secrets.resolve(item.tenant_id, secret.revision, secret.reference),
      );
    if (
      item.integrations.some(
        (registration) => registration.egress.local_fixture,
      ) &&
      !options.fixtureCertificate
    )
      throw new Error("Approved public Meta workflow HTTPS pins required");
    return new HttpCapabilityExecutor({
      capabilities,
      integrations: item.integrations,
      secrets,
      resultKey: key,
      enableNonproduction: true,
      ...(options.fixtureCertificate
        ? { fixtureCertificate: options.fixtureCertificate }
        : {}),
    });
  };
  const runtimes = new Map(
    connections.map((item) => [
      item.binding_id,
      new NativeChannelRuntime({
        channel: "whatsapp",
        journal: new PostgresInvocationJournal(pool),
        key,
        clock,
        grants: item.grants,
        publication: () => publication(item),
        executor: {
          kind: "secure_http",
          enabled: true,
          forClaim: (service, token, claim) => ({
            execute: async (request) => {
              await credential(item);
              return executorFor(item, await publication(item))
                .forClaim(service, token, claim)
                .execute(request);
            },
          }),
        },
      }),
    ]),
  );
  const port: NonNullable<ChannelsOptions["production"]>["nativeWhatsApp"] = {
    validateCandidate: async (tenant, application, connection) => {
      const row = (
        await pool.query(
          `SELECT id FROM servinexa_provider_connections
        WHERE tenant_id=$1 AND application_id=$2 AND id=$3
          AND document->>'environment'='production' AND document->>'provider'='meta_cloud'`,
          [tenant, application, connection],
        )
      ).rows[0];
      if (!row) fail(403, "CHANNEL_ACCOUNT_DENIED");
    },
    runtime: (binding) =>
      runtimes.get(binding) ?? fail(403, "NATIVE_EXECUTION_DENIED"),
    authorize: async (candidate, work, admitted) => {
      const item = connections.find(
        (item) => item.binding_id === candidate.binding.id,
      );
      if (!item || digest(await publication(item)) !== digest(candidate))
        return fail(403, "NATIVE_EXECUTION_DENIED");
      await credential(item);
      return production.executeApprovedPublication(
        candidate,
        work,
        undefined,
        admitted ? "admitted_conversation" : "new_conversation",
      );
    },
  };
  return {
    connections,
    port,
    publication,
    credential,
    confirmation: (item: MetaWorkflowConnection, view: ChannelConversation) =>
      (item.locale === "fr" ? "CONFIRMER " : "CONFIRM ") +
      createHmac("sha256", key)
        .update(
          canonicalJson({
            kind: "meta.workflow.confirmation.v1",
            connection: item.provider_connection_id,
            binding: view.binding_id,
            conversation: view.id,
            sequence: view.sequence,
            fingerprint: view.fingerprint,
          }),
        )
        .digest("hex")
        .slice(0, 24),
    isCredential: (value: string) =>
      credentials.has(createHash("sha256").update(value).digest("hex")),
    schemaReady: () => verifyMetaWorkflowSchema(pool, key),
    ready: async () => {
      await verifyMetaWorkflowSchema(pool, key);
      for (const item of connections) {
        const pinned = await publication(item);
        executorFor(item, pinned);
        await credential(item);
        await production.executeApprovedPublication(
          pinned,
          async () => undefined,
          undefined,
          "admitted_conversation",
        );
      }
    },
  };
}
export type MetaWorkflowRuntime = ReturnType<typeof createMetaWorkflowRuntime>;

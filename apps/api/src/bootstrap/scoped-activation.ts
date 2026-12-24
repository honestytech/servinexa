import type { Pool, PoolClient } from "pg";
import { applicationEnvironment, type ControlIdentity, type StudioApplication } from "@servinexa/contracts";
import { ControlRejected } from "../application/control-policy.js";
import { ScopedProductionGrantService } from "../application/scoped-production-grants.js";
import { ProductionMarketService } from "../application/production-market.js";
import { MetaOnboardingService, type MetaOnboardingScope } from "../application/meta-onboarding.js";
import { metaOnboardingSettings } from "../config/meta-onboarding.js";
import type { ProductionConfig } from "../config/production.js";
import { PostgresProductionGrantAuthority } from "../infrastructure/production-grant-authority.js";
import { PostgresProductionMarketRepository } from "../infrastructure/production-market-repository.js";
import { PostgresScopedProductionGrantRepository } from "../infrastructure/scoped-production-grants.js";
import { PostgresManagedMetaRegistry } from "../infrastructure/managed-meta-registry.js";
import type { PostgresProductionRepository } from "../infrastructure/production-repository.js";
import { scopedProductionAdmission } from "../infrastructure/scoped-production-admission.js";
import { PostgresMetaOnboardingRepository, metaOnboardingCryptography } from "../infrastructure/meta-onboarding.js";
import { PostgresMetaOnboardingWriter } from "../infrastructure/meta-onboarding-writer.js";
import { MetaOnboardingGraphClient } from "../infrastructure/meta-onboarding-graph.js";
import { ManagedMetaCommerceBindings, ManagedMetaCommerceProposals } from "../infrastructure/managed-meta-commerce.js";
import type { PostgresMetaNumberTransfers } from "../infrastructure/meta-number-transfer.js";
import { MetaCatalogGraphClient } from "../infrastructure/meta-catalog-graph.js";
import { PostgresProviderSecrets } from "../infrastructure/provider-secrets.js";

export function createScopedActivation(options: {
  pool: Pool; config: ProductionConfig; legacy: PostgresProductionRepository; clock(): number;
  revalidate(actor: ControlIdentity, client?: PoolClient): Promise<void>;
  isCredential(value: string): boolean;
  numberTransfers?: Pick<PostgresMetaNumberTransfers, "route">;
}) {
  const {pool, config, clock, revalidate} = options;
  if (!config.scopedActivation) return undefined;
  const catalog = config.commercialPolicies?.marketCatalog;
  if (!catalog?.profiles || !catalog.forAssignment)
    throw new Error("Approved reusable market catalog required");
  const managed = config.managedMeta ? new PostgresManagedMetaRegistry(
    pool, config.managedMeta.app_slot, config.managedMeta.app_id, catalog, clock,
    config.metaWebhookIngress?.accounts,
    options.numberTransfers,
  ) : undefined;
  const commerceProposals = managed ? new ManagedMetaCommerceProposals(config.managedMeta!.app_slot, config.executionKey) : undefined;
  const commerceBindings = managed && commerceProposals ? new ManagedMetaCommerceBindings({
    pool, proposals: commerceProposals, registry: managed, appId: config.managedMeta!.app_id,
    graphVersion: config.managedMeta!.graph_version, appSlot: config.managedMeta!.app_slot,
    clock, revalidate,
    staticConnection: scope => !!config.metaWorkflow?.connections.some(item => item.tenant_id === scope.tenantId &&
      item.application_id === scope.applicationId && item.provider_connection_id === scope.connectionId),
    discoverCatalog: async (scope, context) => {
      // The customer's own saved connection credential; no operator credential or grant is borrowed.
      const token = await new PostgresProviderSecrets(pool, config.executionKey, clock).resolve({
        tenant: scope.tenantId, application: scope.applicationId, connection: scope.connectionId,
        revision: context.provider_revision, environment: "production",
      }, "access_token", {
        provider: "meta_cloud", requiredSlots: ["access_token"],
        assets: {app_id: context.app_id, waba_id: context.waba_id,
          phone_number_id: context.phone_number_id, graph_version: context.graph_version},
      });
      const found = await new MetaCatalogGraphClient({
        graphVersion: context.graph_version, graphAddresses: config.managedMeta!.graph_addresses,
        approvalReference: "managed-meta-commerce-discovery",
      }).discoverLinkedCatalog(context.waba_id, token);
      return {catalogId: found.catalogId, name: found.name};
    },
  }) : undefined;
  const authority = new PostgresProductionGrantAuthority({
    pool, catalog, staticConnections: config.metaWorkflow?.connections ?? [], clock, revalidate,
    ...(options.numberTransfers ? {numberTransfers: options.numberTransfers} : {}),
    ...(config.metaWorkflow ? {staticAppSlot: config.metaWebhookIngress!.appSlot} : {}),
    ...(config.nativeUssd ? {nativeUssd: config.nativeUssd} : {}),
    ...(managed ? {managed: {configuration: config.managedMeta!, registry: managed,
      ...(commerceProposals ? {commerce: commerceProposals} : {})}} : {}),
  });
  const grants = new ScopedProductionGrantService(
    new PostgresScopedProductionGrantRepository(pool), authority, clock,
    {enabled: true, schema_qualified: true},
    options.isCredential,
  );
  const markets = new ProductionMarketService(
    new PostgresProductionMarketRepository(pool), authority, (now) => catalog.profiles!(now), clock,
    options.isCredential,
  );
  const requireDeveloper = async (actor: ControlIdentity, scope: MetaOnboardingScope, transaction?: unknown) => {
    if (actor.development || actor.role !== "admin" || actor.tenant_id !== scope.tenantId ||
      (actor.session_expires_at ?? 0) <= clock()) throw new ControlRejected(403, "META_ONBOARDING_FORBIDDEN");
    const client = transaction as PoolClient | undefined;
    await revalidate(actor, client);
    const row = (await (client ?? pool).query<{document: string}>(
      "SELECT document FROM studio_applications WHERE tenant_id=$1 AND id=$2 FOR SHARE",
      [scope.tenantId, scope.applicationId],
    )).rows[0];
    if (!row) throw new ControlRejected(404, "META_ONBOARDING_APPLICATION_NOT_FOUND");
    const app = JSON.parse(row.document) as StudioApplication;
    if (app.status !== "active" || app.offboarding || applicationEnvironment(app) !== "production")
      throw new ControlRejected(403, "META_ONBOARDING_APPLICATION_DENIED");
    return {actorId: actor.actor_id};
  };
  const onboarding = config.metaOnboarding && managed ? new MetaOnboardingService(
    metaOnboardingSettings(config.metaOnboarding), {requireDeveloper},
    new PostgresMetaOnboardingRepository(pool, config.executionKey, new PostgresMetaOnboardingWriter(
      config.executionKey, clock, managed, async (binding, client) => {
        if (!binding.actorId.startsWith("member.")) throw new ControlRejected(403, "META_ONBOARDING_FORBIDDEN");
        const member = (await client.query(
          "SELECT id FROM customer_members WHERE customer_id=$1 AND id=$2 AND role='admin' FOR SHARE",
          [binding.tenantId, binding.actorId.slice(7)],
        )).rows[0];
        if (!member) throw new ControlRejected(403, "META_ONBOARDING_FORBIDDEN");
      },
    )),
    new MetaOnboardingGraphClient(config.metaOnboarding), metaOnboardingCryptography, clock,
  ) : undefined;
  return {
    grants, markets, managed, onboarding, commerceBindings,
    qualifyCommerce: async () => { await commerceProposals?.available(pool); },
    admission: scopedProductionAdmission(grants, options.legacy, (actor, client) => revalidate(actor, client), managed,
      config.metaWorkflow ? {appSlot: config.metaWebhookIngress!.appSlot, connections: config.metaWorkflow.connections, catalog} : undefined),
  };
}

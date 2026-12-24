import type { Pool, PoolClient } from "pg";
import {
  applicationEnvironment, canonicalJson, digest, parseExperience, parseJson,
  type CommercialMarketScope, type ControlIdentity, type ProductionMarketQualification,
  type ProviderConnection, type ScopedProductionGrant, type ScopedProductionTarget, type ProductionGrantDecision,
  type StudioApplication, type WorkspaceApproval, type ChannelBinding,
} from "@servinexa/contracts";
import type { CommercialMarketPolicyCatalog } from "../application/commercial-market-catalog.js";
import { validateChannelPresentation, type ChannelPublication } from "../application/channels.js";
import { availabilityOf } from "../application/application-lifecycle.js";
import { ControlRejected } from "../application/control-policy.js";
import { grantFor, productionPublication } from "../application/production.js";
import { approvedMenuOperations, menuIntegrations, menuSensitiveInputs, mergeMenuSensitiveInputs,
  maxMenuPrivacyFields, maxMenuPrivacyPolicies } from "../application/channel-menu-authority.js";
import type { ProductionMarketWorkspace } from "../application/production-market.js";
import type { ScopedGrantTransaction, ScopedProductionGrantAuthority } from "../application/scoped-production-grants.js";
import type { ManagedMetaConfiguration } from "../config/managed-meta.js";
import type { MetaWorkflowConnection } from "../config/meta-workflow.js";
import type { NativeUssdConfiguration } from "../config/native-ussd.js";
import type { ProductionGrantContext } from "../application/scoped-production-grants.js";
import type { PostgresManagedMetaRegistry } from "./managed-meta-registry.js";
import { verifyProductionWorkspaceIndexes } from "./scoped-production-indexes.js";
import { prospectiveUssdPrivacyEligible, retainedUssdMenuPrivacy } from "./ussd-menu-privacy.js";
import { effectiveMetaWebhookOwner, type PostgresMetaNumberTransfers } from "./meta-number-transfer.js";
import { managedCommerceContext, managedCommerceMatches, type ManagedMetaCommerceProposals } from "./managed-meta-commerce.js";
import { verifyMetaCommerceSchema } from "./meta-workflow-schema.js";

const fail = (code: string): never => { throw new ControlRejected(409, code); };
const clientFor = (transaction: unknown) => transaction as PoolClient;
export class PostgresProductionGrantAuthority implements ScopedProductionGrantAuthority {
  async menuSelections(tenant: string, application: string, tx: ScopedGrantTransaction) {
    const client = clientFor(tx.authority);
    if (!(await client.query("SELECT 1 FROM studio_applications WHERE tenant_id=$1 AND id=$2",
      [tenant, application])).rows.length) throw new ControlRejected(404, "NOT_FOUND");
    const items: import("../application/scoped-production-grants.js").ProductionMenuSelection[] = [];
    if (this.options.nativeUssd) {
      const heads = (await client.query(
        "SELECT service_key,binding_id,publication_id FROM servinexa_ussd_menu_heads WHERE tenant_id=$1 AND application_id=$2",
        [tenant, application],
      )).rows;
      for (const template of this.options.nativeUssd.connections.filter(item =>
        item.tenant_id === tenant && item.application_id === application)) {
        const head = heads.find(item => item.service_key === template.service_key);
        items.push({channel: "ussd", service_key: template.service_key,
          binding_id: head?.binding_id ?? template.binding_id,
          publication_id: head?.publication_id ?? template.version_id});
      }
    }
    const managed = this.options.managed ? (await client.query(
      `SELECT connection_id,state,configuration FROM servinexa_managed_meta_bindings
       WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3`,
      [this.options.managed.configuration.app_slot, tenant, application],
    )).rows : [];
    for (const item of managed) if (item.state === "active")
      items.push({channel: "whatsapp", provider_connection_id: item.connection_id,
        binding_id: item.configuration.binding_id, publication_id: item.configuration.version_id});
    for (const item of this.options.staticConnections.filter(item =>
      item.tenant_id === tenant && item.application_id === application)) {
      if (!managed.some(record => record.connection_id === item.provider_connection_id))
        items.push({channel: "whatsapp", provider_connection_id: item.provider_connection_id,
          binding_id: item.binding_id, publication_id: item.version_id});
    }
    return items;
  }
  private async channelRestricted(publication: ChannelPublication, tx: ScopedGrantTransaction) {
    const control = (await clientFor(tx.authority).query(
      `SELECT restricted FROM servinexa_channel_controls
       WHERE tenant_id=$1 AND application_id=$2 AND channel=$3 AND asset=$4`,
      [publication.tenant_id, publication.application_id, publication.binding.channel,
        publication.binding.channel === "ussd" ? publication.binding.service_key : publication.binding.account_id],
    )).rows[0];
    if (control) return control.restricted;
    return (await clientFor(tx.authority).query(
      `SELECT 1 FROM servinexa_production_scoped_grants g
       JOIN connect_bindings b ON b.tenant_id=g.tenant_id AND b.application_id=g.application_id AND b.id=g.binding_id
       WHERE g.tenant_id=$1 AND g.application_id=$2 AND (g.state='revoked' OR g.document->>'operator_revoked'='true')
         AND b.document::jsonb->>'channel'=$3
         AND b.document::jsonb->>$4=$5 LIMIT 1`,
      [publication.tenant_id, publication.application_id, publication.binding.channel,
        publication.binding.channel === "ussd" ? "service_key" : "account_id",
        publication.binding.channel === "ussd" ? publication.binding.service_key : publication.binding.account_id],
    )).rows.length > 0;
  }
  constructor(private readonly options: {
    pool: Pool;
    catalog: CommercialMarketPolicyCatalog;
    staticConnections: readonly MetaWorkflowConnection[];
    staticAppSlot?: string;
    numberTransfers?: Pick<PostgresMetaNumberTransfers, "route">;
    nativeUssd?: NativeUssdConfiguration;
    managed?: {configuration: ManagedMetaConfiguration; registry: PostgresManagedMetaRegistry; commerce?: ManagedMetaCommerceProposals};
    revalidate(actor: ControlIdentity, client?: PoolClient): Promise<void>;
    clock(): number;
  }) {}
  async operator(actor: ControlIdentity, transaction: unknown) {
    if (actor.development || actor.role !== "operator") fail("OPERATOR_REQUIRED");
    await this.options.revalidate(actor, transaction ? clientFor(transaction) : undefined);
  }
  async validateActor(actor: ControlIdentity, _tenant: string, tx: ScopedGrantTransaction) {
    await this.options.revalidate(actor, clientFor(tx.authority));
  }
  async validateOperator(actor: ControlIdentity, _tenant: string, tx: ScopedGrantTransaction) {
    await this.operator(actor, tx.authority);
  }
  async validateGlobalOperator(actor: ControlIdentity, tx: ScopedGrantTransaction) {
    await this.operator(actor, tx.authority);
  }
  async validateMarketProfile(profile: string, market: CommercialMarketScope, _tx: ScopedGrantTransaction) {
    const selected = this.options.catalog.profiles?.(this.options.clock())
      .find((item) => item.id === profile);
    if (!selected?.scopes.some((scope) => canonicalJson(scope) === canonicalJson(market)))
      fail("COMMERCIAL_MARKET_PROFILE_MISMATCH");
  }
  async workspace(tenant: string, transaction: unknown): Promise<ProductionMarketWorkspace> {
    const client = clientFor(transaction);
    const source = (await client.query(
      "SELECT profile,status FROM customer_onboarding WHERE customer_id=$1 FOR SHARE", [tenant],
    )).rows[0];
    if (!source) return fail("ONBOARDING_NOT_FOUND");
    const profile = JSON.parse(source.profile) as {country: string};
    const row = (await client.query(
      "SELECT document FROM servinexa_production_activations WHERE customer_id=$1 FOR SHARE", [tenant],
    )).rows[0];
    const approval = (row ? JSON.parse(row.document).workspace_approval : undefined) as WorkspaceApproval | undefined;
    const admin = (await client.query(
      `SELECT id FROM customer_members WHERE customer_id=$1 AND role='admin'
       AND identity ~ '^https://accounts[.]google[.]com[|][^|[:space:]]{1,255}$'
       ORDER BY id LIMIT 1 FOR SHARE`, [tenant],
    )).rows[0];
    const now = this.options.clock();
    return {
      country: profile.country, profile_digest: digest(profile),
      verification_revision: approval?.revision ?? 0,
      verification_digest: digest({mode: "external", approval: approval ?? null}),
      verification_expires_at: approval?.expires_at ?? 0,
      verified: !!admin && source.status !== "suspended" && !!approval &&
        approval.state === "approved" && Number.isSafeInteger(approval.revision) && approval.revision >= 1 &&
        typeof approval.reference === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$(?![\s\S])/.test(approval.reference) &&
        !!approval.approved_by && Number.isFinite(approval.approved_at) && approval.approved_at <= now &&
        Number.isFinite(approval.expires_at) && approval.expires_at > now,
    };
  }
  async validateWorkspace(tenant: string, tx: ScopedGrantTransaction) {
    await this.workspace(tenant, tx.authority);
  }
  private async publication(target: ScopedProductionTarget, client: PoolClient): Promise<{
    publication: ChannelPublication; application: StudioApplication;
  }> {
    const row = (await client.query(
      `SELECT a.document app,b.document binding,v.document version FROM studio_applications a
       JOIN connect_bindings b ON b.application_id=a.id AND b.tenant_id=a.tenant_id
       JOIN studio_versions v ON v.application_id=a.id AND v.id=b.version_id
       WHERE a.tenant_id=$1 AND a.id=$2 AND b.id=$3 AND v.id=$4 FOR SHARE OF a,b,v`,
      [target.tenant_id, target.application_id, target.binding_id, target.publication_id],
    )).rows[0];
    if (!row) return fail("PRODUCTION_PUBLICATION_CHANGED");
    return {
      application: JSON.parse(row.app),
      publication: {
        tenant_id: target.tenant_id, application_id: target.application_id,
        binding: JSON.parse(row.binding), version: JSON.parse(row.version),
      },
    };
  }
  private async resolved(target: ScopedProductionTarget, tx: ScopedGrantTransaction, changing = false) {
    const client = clientFor(tx.authority), now = this.options.clock();
    const workspace = await this.workspace(target.tenant_id, client);
    const {publication, application} = await this.publication(target, client);
    const fixed = this.options.staticConnections.find((item) => item.tenant_id === target.tenant_id &&
      item.application_id === target.application_id && item.provider_connection_id === publication.binding.account_id &&
      (!!this.options.managed || (item.binding_id === target.binding_id && item.version_id === target.publication_id)));
    if (publication.binding.channel !== "whatsapp" || !publication.binding.account_id ||
      publication.binding.account_mode !== "business_owned") return fail("SCOPED_PRODUCTION_CHANNEL_NOT_QUALIFIED");
    const provider = (await client.query<{document: ProviderConnection}>(
      "SELECT document FROM servinexa_provider_connections WHERE tenant_id=$1 AND application_id=$2 AND id=$3 FOR SHARE",
      [target.tenant_id, target.application_id, publication.binding.account_id],
    )).rows[0]?.document;
    if (!provider || provider.provider !== "meta_cloud") return fail("PROVIDER_INELIGIBLE");
    const qualification = (await client.query<{document: ProductionMarketQualification}>(
      "SELECT document FROM servinexa_production_market_qualifications WHERE tenant_id=$1 FOR SHARE", [target.tenant_id],
    )).rows[0]?.document;
    const assigned = {tenant_id: target.tenant_id, application_id: target.application_id, environment: "production" as const};
    const marketId = qualification?.profile_id ?? fixed?.market_id;
    if (!marketId || !this.options.catalog.forAssignment) return fail("MARKET_QUALIFICATION_REQUIRED");
    const catalog = fixed && !qualification ? this.options.catalog : this.options.catalog.forAssignment(assigned, marketId);
    const selected = catalog.select(assigned, now);
    const market = fixed && !qualification ? fixed.eligibility : selected.defaults.eligibility.find((scope) =>
      scope.country === workspace.country && scope.sector === qualification?.sector &&
      scope.channel === "whatsapp" && scope.provider === "meta_cloud" && scope.runtime_placement === "managed_gcp" &&
      scope.processing_region === (fixed?.eligibility.processing_region ?? this.options.managed?.configuration.processing_region));
    if (!market) return fail("MARKET_QUALIFICATION_REQUIRED");
    const window = catalog.assertEligible(assigned, marketId, market, now);
    if (!window.approval_identity) return fail("MARKET_QUALIFICATION_REQUIRED");
    const original = !!fixed && fixed.binding_id === target.binding_id && fixed.version_id === target.publication_id;
    const qualificationCurrent = !qualification ? original : qualification.state === "approved" &&
      qualification.country === workspace.country && qualification.profile_digest === workspace.profile_digest &&
      qualification.verification_revision === workspace.verification_revision &&
      qualification.verification_digest === workspace.verification_digest && qualification.approved_at <= now &&
      qualification.expires_at > now;
    const channelUntil = Math.min(window.expires_at, fixed?.expires_at ?? Infinity,
      qualification?.expires_at ?? Infinity, provider.expires_at);
    const approvedUntil = Math.min(channelUntil, workspace.verification_expires_at);
    const assets = provider.assets;
    const expectedApp = fixed?.app_id ?? this.options.managed?.configuration.app_id;
    const credentials = (await client.query(
      `SELECT slot FROM servinexa_provider_credentials
       WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND slot='access_token' FOR SHARE`,
      [target.tenant_id, target.application_id, provider.id],
    )).rows.length === 1;
    const effectiveOwner = fixed && this.options.staticAppSlot ? await effectiveMetaWebhookOwner(client, {
      appSlot: this.options.staticAppSlot, appId: expectedApp!, wabaId: assets.waba_id!,
      phoneNumberId: assets.phone_number_id!,
    }, this.options.numberTransfers) : undefined;
    const route = fixed ? effectiveOwner?.tenant_id === target.tenant_id &&
      effectiveOwner.application_id === target.application_id && effectiveOwner.connection_id === provider.id : (await client.query(
      `SELECT connection_id FROM servinexa_managed_meta_routes
       WHERE app_slot=$1 AND app_id=$2 AND tenant_id=$3 AND application_id=$4 AND connection_id=$5
         AND waba_id=$6 AND phone_number_id=$7 AND state='active' FOR SHARE`,
      [this.options.managed?.configuration.app_slot, expectedApp, target.tenant_id, target.application_id,
        provider.id, assets.waba_id, assets.phone_number_id],
    )).rows.length === 1;
    let supported = true;
    try {
      productionPublication(publication);
      const definition = parseExperience(parseJson(publication.version.definition));
      validateChannelPresentation(publication.version, publication.binding.translations ?? {},
        Object.fromEntries(Object.keys(definition.nodes).map(id => [id, 4096])), 2048,
        {confirmationInputs: false});
    }
    catch (error) { if (error instanceof ControlRejected) supported = false; else throw error; }
    const capabilityFree = canonicalJson(parseJson(publication.version.capabilities)) === "[]" &&
      !Object.keys(parseExperience(parseJson(publication.version.definition)).capability_refs).length;
    const previous = this.options.managed ? (await client.query<{configuration: MetaWorkflowConnection}>(
      `SELECT configuration FROM servinexa_managed_meta_bindings
       WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 FOR SHARE`,
      [this.options.managed.configuration.app_slot, target.tenant_id, target.application_id, provider.id],
    )).rows[0]?.configuration : undefined;
    const proposal = await this.options.managed?.commerce?.current(client, {
      tenantId: target.tenant_id, applicationId: target.application_id, connectionId: provider.id,
    }, changing);
    const providerContext = managedCommerceContext(provider);
    const proposalCurrent = !proposal || !!providerContext && managedCommerceMatches(proposal, {
      ...providerContext, binding_id: target.binding_id, publication_id: target.publication_id,
    });
    const staticInputs = fixed?.privacy_inputs ?? fixed?.integrations.filter(item => item.sensitive_inputs?.length).map(item => ({
      capability_digest: item.capability_digest, fields: [...(item.sensitive_inputs ?? [])],
    })) ?? [];
    let previousInputs = previous?.privacy_inputs ?? previous?.integrations.filter(item => item.sensitive_inputs?.length).map(item => ({
        capability_digest: item.capability_digest, fields: [...(item.sensitive_inputs ?? [])],
      })) ?? [];
    if (previous && previousInputs.some(item => "publication_digest" in item) &&
      (previous.binding_id !== target.binding_id || previous.version_id !== target.publication_id)) {
      const pending = (await client.query<{pending: boolean}>(
        `SELECT EXISTS(SELECT 1 FROM servinexa_meta_workflow_queue
          WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4
            AND state IN ('pending','blocked'))
          OR EXISTS(SELECT 1 FROM servinexa_meta_workflow_outbox
          WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4
            AND state IN ('queued','unknown')) AS pending`,
        [this.options.managed!.configuration.app_slot, target.tenant_id, target.application_id, provider.id],
      )).rows[0]!.pending;
      if (!pending) {
        const live = (await client.query<{definition: string}>(
          `SELECT DISTINCT v.document::jsonb->>'definition' AS definition FROM connect_bindings b
           JOIN connect_channel_sessions s ON s.binding_id=b.id
             AND s.tenant_id=b.tenant_id AND s.application_id=b.application_id
           JOIN studio_versions v ON v.id=b.version_id AND v.application_id=b.application_id
           WHERE b.tenant_id=$1 AND b.application_id=$2 AND b.document::jsonb->>'account_id'=$3
             AND (s.document::jsonb->>'expires_at')::double precision>$4
             AND s.document::jsonb->'last'->'interaction'->>'type' IS DISTINCT FROM 'end'`,
          [target.tenant_id, target.application_id, provider.id, now],
        )).rows;
        const liveDigests = new Set(live.map(row => digest(parseJson(row.definition))));
        previousInputs = previousInputs.filter(item =>
          "capability_digest" in item || liveDigests.has(item.publication_digest));
      }
    }
    const approvedVersions = [...new Set([fixed?.version_id, previous?.version_id].filter((id): id is string => !!id))];
    const retainedDigests = mergeMenuSensitiveInputs(staticInputs, previousInputs)
      .flatMap(input => "publication_digest" in input ? [input.publication_digest] : []);
    const approvedDefinitions = approvedVersions.length || retainedDigests.length ? (await client.query<{document: string}>(
      `SELECT document FROM studio_versions WHERE application_id=$1 AND id=ANY($2::text[])
       UNION ALL SELECT retained.document FROM unnest($3::text[]) AS hashes(publication_digest)
       CROSS JOIN LATERAL (
         SELECT document FROM studio_versions WHERE application_id=$1 AND
           studio_publication_privacy_digest(document::jsonb->>'definition')=hashes.publication_digest LIMIT 1
       ) retained`,
      [target.application_id, approvedVersions, retainedDigests],
    )).rows.map(row => parseExperience(parseJson(JSON.parse(row.document).definition))) : [];
    const operationsApproved = approvedMenuOperations(publication, fixed?.integrations ?? [], fixed?.grants ?? [],
      mergeMenuSensitiveInputs(staticInputs, previousInputs).filter(input =>
        !("publication_digest" in input) || input.publication_digest !== digest(parseJson(publication.version.definition))),
      approvedDefinitions);
    const privacyInputs = mergeMenuSensitiveInputs(staticInputs, previousInputs,
      menuSensitiveInputs(publication, fixed?.integrations ?? []));
    const eligibilityDigest = digest({
      workspace_profile: workspace.profile_digest, qualification: qualification ?? null,
      market: {id: marketId, scope: market, approval_ref: window.approval_ref,
        approved_at: window.approved_at, expires_at: window.expires_at, approval_identity: window.approval_identity},
      provider: {revision: provider.revision, assets, expires_at: provider.expires_at, approved: provider.provider_approved},
      fixed: fixed ?? null,
      ...(fixed ? {} : {managed_template: this.options.managed?.configuration ?? null}),
      ...(proposal ? {
        configuration_proposal: proposal,
        configuration_publication_fingerprint: grantFor(publication).fingerprint,
      } : {}),
    });
    const exactApproval = !!proposal || !!previous?.commerce;
    return {
      publication, fixed, workspace, marketId, market, qualification, approvedUntil,
      provider, capabilityFree, window, privacyInputs, proposal, proposalCurrent,
      context: {
        target, fingerprint: grantFor(publication).fingerprint, market, market_profile_id: marketId,
        production: applicationEnvironment(application) === "production",
        workspace_verified: workspace.verified,
        verification_revision: workspace.verification_revision, verification_digest: workspace.verification_digest,
        verification_expires_at: workspace.verification_expires_at,
        channel_eligibility_expires_at: channelUntil,
        eligibility_digest: eligibilityDigest,
        operator_approval_required: exactApproval,
        ...(proposal ? {approval_context: {
          eligibility_digest: eligibilityDigest, provider_connection_id: provider.id,
          configuration_revision: proposal?.revision ?? 0,
        }} : {}),
        tenant_suspended: (await tx.suspension(target.tenant_id))?.state === "suspended",
        application_active: application.status === "active" && !application.offboarding &&
          availabilityOf(application).state !== "unpublished" &&
          availabilityOf(application, publication.version.id).state !== "unpublished",
        publication_current: supported && proposalCurrent && !publication.binding.sandbox_test_routing &&
          operationsApproved &&
          (!fixed?.commerce || (fixed.binding_id === target.binding_id && fixed.version_id === target.publication_id)),
        privacy_policy_eligible: !this.options.managed || privacyInputs.length <= maxMenuPrivacyPolicies &&
          privacyInputs.reduce((count, input) => count + input.fields.length, 0) <= maxMenuPrivacyFields,
        privacy_policy_static_only: !!fixed && !previous &&
          fixed.binding_id === target.binding_id && fixed.version_id === target.publication_id,
        provider_eligible: provider.environment === "production" && provider.provider_approved && credentials &&
          provider.expires_at > now && assets.app_id === expectedApp && (!!fixed || !!route) &&
          (fixed ? provider.revision === fixed.provider_revision &&
            assets.waba_id === fixed.waba_id && assets.phone_number_id === fixed.phone_number_id &&
            assets.graph_version === fixed.graph_version && fixed.approved_at <= now && fixed.expires_at > now
            : assets.graph_version === this.options.managed?.configuration.graph_version && capabilityFree),
        market_eligible: qualificationCurrent && approvedUntil > now,
        capability_free: capabilityFree, low_risk: capabilityFree,
        channel_restricted: changing && await this.channelRestricted(publication, tx),
        customer_owned: !!this.options.managed && !fixed?.commerce && !exactApproval && !!route &&
          (!fixed || (fixed.app_id === this.options.managed.configuration.app_id &&
            this.options.staticAppSlot === this.options.managed.configuration.app_slot)) && operationsApproved,
      },
    };
  }
  async context(target: ScopedProductionTarget, tx: ScopedGrantTransaction, changing = false) {
    if (this.options.nativeUssd) {
      const source = await this.publication(target, clientFor(tx.authority));
      if (source.publication.binding.channel === "ussd")
        return this.ussdContext(target, tx, source, changing);
    }
    return (await this.resolved(target, tx, changing)).context;
  }
  private async ussdContext(
    target: ScopedProductionTarget, tx: ScopedGrantTransaction,
    source: { publication: ChannelPublication; application: StudioApplication },
    changing: boolean,
  ): Promise<ProductionGrantContext> {
    const { publication, application } = source;
    const configuration = this.options.nativeUssd!;
    const templates = configuration.connections.filter(item =>
      item.tenant_id === target.tenant_id && item.application_id === target.application_id &&
      item.service_key === publication.binding.service_key);
    if (templates.length !== 1) return fail("SCOPED_PRODUCTION_CHANNEL_NOT_QUALIFIED");
    const template = templates[0]!;
    const gateway = template.gateway_id
      ? configuration.gateways?.find(item => item.id === template.gateway_id) : template;
    if (!gateway) return fail("PROVIDER_INELIGIBLE");
    const client = clientFor(tx.authority), now = this.options.clock();
    const workspace = await this.workspace(target.tenant_id, client);
    const provider = (await client.query<{ document: ProviderConnection }>(
      "SELECT document FROM servinexa_provider_connections WHERE tenant_id=$1 AND application_id=$2 AND id=$3 FOR SHARE",
      [gateway.tenant_id, gateway.application_id, gateway.provider_connection_id],
    )).rows[0]?.document;
    if (!provider) return fail("PROVIDER_INELIGIBLE");
    const credentials = (await client.query(
      "SELECT slot FROM servinexa_provider_credentials WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND slot='gateway_secret' FOR SHARE",
      [gateway.tenant_id, gateway.application_id, gateway.provider_connection_id],
    )).rows.length === 1;
    const assignment = { tenant_id: target.tenant_id, application_id: target.application_id, environment: "production" as const };
    const window = this.options.catalog.assertEligible(assignment, template.market_id, template.eligibility, now);
    const qualification = (await client.query<{document: ProductionMarketQualification}>(
      "SELECT document FROM servinexa_production_market_qualifications WHERE tenant_id=$1 FOR SHARE", [target.tenant_id],
    )).rows[0]?.document;
    const original = template.binding_id === target.binding_id && template.version_id === target.publication_id;
    const qualificationCurrent = !qualification ? original : qualification.state === "approved" &&
      qualification.profile_id === template.market_id && qualification.country === workspace.country &&
      qualification.sector === template.eligibility.sector &&
      qualification.profile_digest === workspace.profile_digest &&
      qualification.verification_revision === workspace.verification_revision &&
      qualification.verification_digest === workspace.verification_digest &&
      qualification.approved_at <= now && qualification.expires_at > now;
    const channelUntil = Math.min(window.expires_at, template.expires_at, gateway.expires_at,
      provider.expires_at, qualification?.expires_at ?? Infinity);
    const owned = provider.provider === "ussd_xmlrpc" && provider.environment === "production" &&
      provider.provider_approved && credentials && provider.revision === gateway.provider_revision &&
      provider.assets.service_key === gateway.service_key && gateway.approved_at <= now &&
      template.approved_at <= now && Math.min(template.expires_at, gateway.expires_at, provider.expires_at) > now;
    let supported = true;
    try {
      productionPublication(publication);
      const definition = parseExperience(parseJson(publication.version.definition));
      validateChannelPresentation(publication.version, publication.binding.translations ?? {},
        Object.fromEntries(Object.keys(definition.nodes).map(id => [id, 4096])), 256,
        {confirmationInputs: !menuSensitiveInputs(publication, template.integrations).some(input => input.fields.length)});
    }
    catch (error) { if (error instanceof ControlRejected) supported = false; else throw error; }
    const retainedPrivacy = await retainedUssdMenuPrivacy(client, publication, template, now, this.options.pool, changing);
    const operationsApproved = approvedMenuOperations(publication, template.integrations, template.grants,
      retainedPrivacy.inputs.filter(input => !("publication_digest" in input) ||
        input.publication_digest !== digest(parseJson(publication.version.definition))),
      retainedPrivacy.definitions);
    const capabilityFree = canonicalJson(parseJson(publication.version.capabilities)) === "[]";
    const head = changing ? (await client.query(
      `SELECT h.channel_revision,h.binding_id,h.publication_id,g.state,g.expires_at
       FROM servinexa_ussd_menu_heads h JOIN servinexa_production_scoped_grants g
         ON g.tenant_id=h.tenant_id AND g.application_id=h.application_id
           AND g.binding_id=h.binding_id AND g.publication_id=h.publication_id
       WHERE h.tenant_id=$1 AND h.application_id=$2 AND h.service_key=$3 FOR UPDATE OF h`,
      [target.tenant_id, target.application_id, template.service_key],
    )).rows[0] : undefined;
    const renewal = head?.binding_id === target.binding_id && head?.publication_id === target.publication_id &&
      head?.state === "active" && Number(head.expires_at) > now;
    const nextRevision = changing ? Number(head?.channel_revision ?? 0) + (renewal ? 0 : 1) : undefined;
    return {
      target, fingerprint: grantFor(publication).fingerprint,
      market: template.eligibility, market_profile_id: template.market_id,
      production: applicationEnvironment(application) === "production",
      workspace_verified: workspace.verified, verification_revision: workspace.verification_revision,
      verification_digest: workspace.verification_digest, verification_expires_at: workspace.verification_expires_at,
      channel_eligibility_expires_at: channelUntil,
      eligibility_digest: digest({ template, gateway, qualification: qualification ?? null,
        workspace_profile: workspace.profile_digest, provider: {
        revision: provider.revision, assets: provider.assets, approved: provider.provider_approved,
        expires_at: provider.expires_at,
      }, market: {id: template.market_id, scope: template.eligibility,
        approval_ref: window.approval_ref, approved_at: window.approved_at,
        expires_at: window.expires_at, approval_identity: window.approval_identity} }),
      tenant_suspended: (await tx.suspension(target.tenant_id))?.state === "suspended",
      application_active: application.status === "active" && !application.offboarding &&
        availabilityOf(application).state !== "unpublished" &&
        availabilityOf(application, publication.version.id).state !== "unpublished",
      publication_current: supported && !publication.binding.sandbox_test_routing &&
        operationsApproved,
      privacy_policy_eligible: prospectiveUssdPrivacyEligible(retainedPrivacy, publication, template.integrations),
      provider_eligible: owned, market_eligible: qualificationCurrent && channelUntil > now &&
        template.eligibility.country === workspace.country,
      capability_free: capabilityFree, low_risk: capabilityFree,
      customer_owned: owned && operationsApproved,
      ...(nextRevision === undefined ? {} : {next_channel_revision: nextRevision}),
      channel_restricted: changing && await this.channelRestricted(publication, tx),
    };
  }
  async commitWorkspaceSuspension(suspension: {tenant_id: string}, tx: ScopedGrantTransaction) {
    const client = clientFor(tx.authority), scope = [suspension.tenant_id];
    const tables = (await client.query(
      `SELECT to_regclass('servinexa_meta_workflow_queue') queue,
         to_regclass('servinexa_meta_workflow_outbox') outbox,
         to_regclass('servinexa_provider_connections') providers,
         to_regclass('servinexa_managed_meta_bindings') bindings,
         to_regclass('servinexa_managed_meta_work') work`,
    )).rows[0];
    if (!!tables.queue !== !!tables.outbox)
      throw new ControlRejected(503, "META_WORKFLOW_SCHEMA_NOT_APPROVED");
    if (!tables.queue && !tables.bindings && !tables.work) return;
    await verifyProductionWorkspaceIndexes(client);
    // Match ingress ordering: provider, managed binding, then pending/queued work.
    if (tables.providers) await client.query(
      `SELECT count(*) FROM (
         SELECT id FROM servinexa_provider_connections WHERE tenant_id=$1
         ORDER BY application_id,id FOR UPDATE
       ) locked`, scope,
    );
    if (tables.bindings) await client.query(
      `SELECT count(*) FROM (
         SELECT connection_id FROM servinexa_managed_meta_bindings WHERE tenant_id=$1
         ORDER BY app_slot,application_id,connection_id FOR UPDATE
       ) locked`, scope,
    );
    if (tables.queue) {
      await client.query(
        `UPDATE servinexa_meta_workflow_queue SET state='quarantined',code='META_WORKFLOW_EXECUTION_CHANGED'
         WHERE tenant_id=$1 AND state='pending'`, scope,
      );
      await client.query(
        `UPDATE servinexa_meta_workflow_outbox SET state='failed',code='META_WORKFLOW_EXECUTION_CHANGED'
         WHERE tenant_id=$1 AND state='queued'`, scope,
      );
    }
    if (tables.work) await client.query(
      "DELETE FROM servinexa_managed_meta_work WHERE tenant_id=$1", scope,
    );
  }
  private async invalidateStatic(client: PoolClient, tenant: string, item?: MetaWorkflowConnection) {
    const slot = this.options.staticAppSlot;
    if (!slot) return fail("META_WORKFLOW_EXECUTION_SCOPE_REQUIRED");
    const connections = item ? [item] : this.options.staticConnections
      .filter((source) => source.tenant_id === tenant)
      .sort((a, b) => a.application_id.localeCompare(b.application_id) ||
        a.provider_connection_id.localeCompare(b.provider_connection_id));
    // Static ingress holds these rows FOR SHARE until its queue insert commits.
    for (const connection of connections) await client.query(
      `SELECT id FROM servinexa_provider_connections
       WHERE tenant_id=$1 AND application_id=$2 AND id=$3 FOR UPDATE`,
      [tenant, connection.application_id, connection.provider_connection_id],
    );
    const scope = item ? [slot, tenant, item.application_id, item.provider_connection_id] : [slot, tenant];
    const where = "app_slot=$1 AND tenant_id=$2" +
      (item ? " AND application_id=$3 AND connection_id=$4" : "");
    await client.query(
      `UPDATE servinexa_meta_workflow_queue SET state='quarantined',code='META_WORKFLOW_EXECUTION_CHANGED'
       WHERE ${where} AND state='pending'`, scope,
    );
    await client.query(
      `UPDATE servinexa_meta_workflow_outbox SET state='failed',code='META_WORKFLOW_EXECUTION_CHANGED'
       WHERE ${where} AND state='queued'`, scope,
    );
  }
  async commitGrant(grant: ScopedProductionGrant, tx: ScopedGrantTransaction, decision?: ProductionGrantDecision) {
    if (decision && (grant.state === "revoked" && decision.operation === "revoke" ||
      grant.state === "active" && decision.operation === "approve" && grant.authorization === "operator")) {
      const client = clientFor(tx.authority);
      const bindingRow = (await client.query(
        "SELECT document FROM connect_bindings WHERE tenant_id=$1 AND application_id=$2 AND id=$3 FOR SHARE",
        [grant.tenant_id, grant.application_id, grant.binding_id],
      )).rows[0];
      const binding = bindingRow ? JSON.parse(bindingRow.document) as ChannelBinding : undefined;
      const fixed = this.options.staticConnections.find(item =>
        item.tenant_id === grant.tenant_id && item.application_id === grant.application_id &&
        item.binding_id === grant.binding_id && item.version_id === grant.publication_id);
      const native = this.options.nativeUssd?.connections.find(item =>
        item.tenant_id === grant.tenant_id && item.application_id === grant.application_id &&
        item.binding_id === grant.binding_id && item.version_id === grant.publication_id);
      let asset = binding?.channel === grant.market.channel
        ? binding.channel === "ussd" ? binding.service_key : binding.account_id
        : grant.market.channel === "ussd" ? native?.service_key : fixed?.provider_connection_id;
      if (!asset && grant.market.channel === "ussd") {
        const heads = (await client.query(
          `SELECT service_key FROM servinexa_ussd_menu_heads
           WHERE tenant_id=$1 AND application_id=$2 AND binding_id=$3 AND publication_id=$4 FOR SHARE`,
          [grant.tenant_id, grant.application_id, grant.binding_id, grant.publication_id],
        )).rows;
        if (heads.length === 1) asset = heads[0].service_key;
      }
      if (!asset && grant.market.channel === "whatsapp" && this.options.managed) {
        const projections = (await client.query(
          `SELECT connection_id FROM servinexa_managed_meta_bindings
           WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3
             AND configuration->>'binding_id'=$4 AND configuration->>'version_id'=$5 FOR SHARE`,
          [this.options.managed.configuration.app_slot, grant.tenant_id, grant.application_id,
            grant.binding_id, grant.publication_id],
        )).rows;
        if (projections.length === 1) asset = projections[0].connection_id;
      }
      if (!asset && grant.state === "active") fail("PRODUCTION_PUBLICATION_CHANGED");
      if (asset) {
      const control = (await client.query(
        `INSERT INTO servinexa_channel_controls VALUES($1,$2,$3,$4,1,$5,$6)
         ON CONFLICT(tenant_id,application_id,channel,asset) DO UPDATE
           SET revision=servinexa_channel_controls.revision+1,restricted=EXCLUDED.restricted,
             decision_id=EXCLUDED.decision_id RETURNING *`,
        [grant.tenant_id, grant.application_id, grant.market.channel, asset,
          grant.state === "revoked", decision.id],
      )).rows[0];
      await client.query("INSERT INTO servinexa_channel_control_events VALUES($1,$2,$3,$4,$5,$6,$7)",
        [control.tenant_id, control.application_id, control.channel, control.asset,
          control.revision, control.restricted, control.decision_id]);
      }
    }
    if (grant.market.channel === "ussd") {
      if (grant.state === "active" && grant.channel_revision) {
        const client = clientFor(tx.authority);
        const {publication} = await this.publication(grant, client);
        const result = await client.query(
          `INSERT INTO servinexa_ussd_menu_heads VALUES($1,$2,$3,$4,$5,$6)
           ON CONFLICT(tenant_id,application_id,service_key) DO UPDATE
             SET binding_id=EXCLUDED.binding_id,publication_id=EXCLUDED.publication_id,
               channel_revision=EXCLUDED.channel_revision
             WHERE servinexa_ussd_menu_heads.channel_revision<EXCLUDED.channel_revision
               OR (servinexa_ussd_menu_heads.channel_revision=EXCLUDED.channel_revision
                 AND servinexa_ussd_menu_heads.binding_id=EXCLUDED.binding_id
                 AND servinexa_ussd_menu_heads.publication_id=EXCLUDED.publication_id)
           RETURNING 1`,
          [grant.tenant_id, grant.application_id, publication.binding.service_key,
            grant.binding_id, grant.publication_id, grant.channel_revision],
        );
        if (!result.rows.length) fail("PRODUCTION_GRANT_CONFLICT");
      }
      return;
    }
    const managed = this.options.managed;
    const client = clientFor(tx.authority);
    const fixed = this.options.staticConnections.find((item) =>
      item.tenant_id === grant.tenant_id && item.application_id === grant.application_id &&
      item.binding_id === grant.binding_id && item.version_id === grant.publication_id);
    if (fixed && (!managed || (grant.authorization !== "channel_owner" && !await managed.registry.hasBinding?.({
      tenantId: grant.tenant_id, applicationId: grant.application_id, connectionId: fixed.provider_connection_id,
    }, client)))) {
      await this.invalidateStatic(client, grant.tenant_id, fixed);
      return;
    }
    if (!managed) return;
    if (grant.state !== "active") {
      await managed.registry.revoke(client, grant);
      return;
    }
    const source = await this.resolved(grant, tx);
    if (source.context.approval_context && (grant.authorization !== "operator" ||
      grant.eligibility_digest !== source.context.eligibility_digest || !source.proposalCurrent))
      return fail("PRODUCTION_ELIGIBILITY_CHANGED");
    if (source.proposal?.configuration?.accept_order_requests) {
      const receipts = (await client.query(`SELECT to_regclass('servinexa_meta_commerce_metadata') metadata,
        to_regclass('servinexa_meta_commerce_requests') requests`)).rows[0];
      if (!receipts.metadata || !receipts.requests)
        throw new ControlRejected(503, "META_COMMERCE_SCHEMA_NOT_APPROVED");
      await verifyMetaCommerceSchema(client);
    }
    if (source.fixed && (source.fixed.commerce || source.fixed.app_id !== managed.configuration.app_id ||
      this.options.staticAppSlot !== managed.configuration.app_slot))
      return fail("SCOPED_PRODUCTION_CHANNEL_NOT_QUALIFIED");
    if (grant.expires_at > source.approvedUntil || grant.expires_at - grant.updated_at > 30 * 86400)
      return fail("PRODUCTION_ELIGIBILITY_WINDOW_EXCEEDED");
    const locale = parseExperience(parseJson(source.publication.version.definition)).default_locale;
    if (!["en", "fr"].includes(locale)) return fail("META_WORKFLOW_LOCALE_NOT_QUALIFIED");
    if (source.fixed) await this.invalidateStatic(client, grant.tenant_id, source.fixed);
    const revision = (await client.query(
      `SELECT revision FROM servinexa_managed_meta_bindings
       WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 FOR UPDATE`,
      [managed.configuration.app_slot, grant.tenant_id, grant.application_id, source.provider.id],
    )).rows[0]?.revision ?? 0;
    if (source.fixed) await managed.registry.registerRoute(client, {
      tenantId: grant.tenant_id, applicationId: grant.application_id,
      connectionId: source.provider.id, revision: source.provider.revision,
      wabaId: source.provider.assets.waba_id!, phoneNumberId: source.provider.assets.phone_number_id!,
    });
    await managed.registry.bind(client, {
      market_id: source.marketId, eligibility: source.market,
      tenant_id: grant.tenant_id, application_id: grant.application_id,
      provider_connection_id: source.provider.id, provider_revision: source.provider.revision,
      binding_id: grant.binding_id, version_id: grant.publication_id, fingerprint: grant.fingerprint,
      approval_ref: "scoped-grant:" + grant.revision, approved_at: grant.updated_at, expires_at: grant.expires_at,
      app_id: source.fixed?.app_id ?? managed.configuration.app_id, waba_id: source.provider.assets.waba_id!,
      phone_number_id: source.provider.assets.phone_number_id!,
      graph_version: source.fixed?.graph_version ?? managed.configuration.graph_version,
      graph_addresses: source.fixed?.graph_addresses ?? managed.configuration.graph_addresses,
      locale: locale as "en" | "fr",
      integrations: menuIntegrations(source.publication, source.fixed?.integrations ?? []),
      privacy_inputs: source.privacyInputs,
      grants: source.fixed?.grants ?? [], secrets: source.fixed?.secrets ?? [],
      ...(source.proposal?.configuration ? {commerce: {...source.proposal.configuration, presentations: {}}} : {}),
    }, revision);
  }
}

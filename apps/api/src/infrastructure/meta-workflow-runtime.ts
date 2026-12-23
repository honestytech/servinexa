import { createHash, createHmac } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Pool, PoolClient } from "pg";
import {
  applicationEnvironment,
  canonicalJson,
  digest,
  parseCapability,
  parseJson,
  parseExperience,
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
  type ProductionExecutionFence,
  type ProductionAuthorityRecord,
} from "../application/production.js";
import type { CommercialMarketPolicyCatalog } from "../application/commercial-market-catalog.js";
import type {
  MetaWorkflowConfiguration,
  MetaWorkflowConnection,
} from "../config/meta-workflow.js";
import { NativeChannelRuntime } from "./native-channel-runtime.js";
import { NonRetainingJournalValues } from "./non-retaining-journal.js";
import { nativeChannelContext } from "./native-channel-context.js";
import type { VerifiedChannelIdentity } from "../application/channel-execution.js";
import { PostgresInvocationJournal } from "./postgres-journal.js";
import { PostgresProviderSecrets } from "./provider-secrets.js";
import {
  EnvironmentSecrets,
  HttpCapabilityExecutor,
} from "./http-capabilities.js";
import { verifyConfiguredMetaWorkflowSchemas, verifyMetaWorkflowInputAuthority } from "./meta-workflow-schema.js";
import type { ManagedMetaRegistry } from "../application/managed-meta.js";
import { staticMetaExecutionProof } from "./static-meta-execution-proof.js";
import { MetaCatalogGraphClient, MetaCatalogGraphError } from "./meta-catalog-graph.js";
import { CommerceGateway } from "./commerce-gateway.js";
import { CommerceDispatchNotStarted, type CommerceGatewayConfiguration, type CommerceGatewayRequest } from "../application/commerce-checkout.js";
import type { MetaStockPort } from "../application/meta-stock.js";
import type { MetaCommerceSettingsPort } from "../application/meta-commerce-settings.js";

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
  managed?: ManagedMetaRegistry<never, MetaWorkflowConnection>;
}) {
  if (options.fixtureCertificate && process.env.NODE_ENV !== "test")
    throw new Error("Owned Meta workflow fixture only");
  const { pool, control, production, key, clock } = options;
  const connections = structuredClone(options.configuration.connections);
  const turnAuthorization = new AsyncLocalStorage<ProductionExecutionFence>();
  const providers = new PostgresProviderSecrets(pool, key, clock);
  const credentials = new Set<string>();
  const recentCredentials = new Set<string>();
  const secretHash = (value: string, permanent = false) => {
    const fingerprint = createHash("sha256").update(value).digest("hex");
    if (permanent) credentials.add(fingerprint);
    else {
      recentCredentials.delete(fingerprint);
      recentCredentials.add(fingerprint);
      while (recentCredentials.size > 4096)
        recentCredentials.delete(recentCredentials.values().next().value!);
    }
    return value;
  };
  for (const item of connections)
    for (const secret of item.secrets) {
      const value = process.env[secret.environment];
      if (value) secretHash(value, true);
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
      connections.some((source) => source.provider_connection_id === item.provider_connection_id),
    );
  const publication = async (
    item: MetaWorkflowConnection,
  ): Promise<ChannelPublication> => {
    if (clock() < item.approved_at || clock() >= item.expires_at)
      fail(403, "META_WORKFLOW_APPROVAL_EXPIRED");
    const isStatic = connections.some((source) => canonicalJson(source) === canonicalJson(item));
    const market = isStatic
      ? options.marketCatalog
      : await options.managed?.market(item);
    if (!market) fail(503, "COMMERCIAL_POLICY_UNCONFIGURED");
    market!.assertEligible(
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
    if (item.commerce) {
      const definition = parseExperience(parseJson(result.version.definition));
      for (const id of Object.keys(item.commerce.presentations)) {
        const node = Object.hasOwn(definition.nodes, id) ? definition.nodes[id] : undefined;
        if (!node || !["menu", "collect", "end"].includes(node.type))
          fail(422, "META_COMMERCE_NODE_INVALID");
      }
    }
    validateChannelPresentation(
      result.version,
      result.binding.translations ?? {},
      Object.fromEntries(Object.keys(item.commerce?.presentations ?? {}).map((id) => [id, 1024])),
    );
    await control.lifecycle.assertServing(
      item.tenant_id,
      item.application_id,
      item.version_id,
      true,
      "production",
    );
    await runtimeFor(item);
    return result;
  };
  const executorFor = (
    item: MetaWorkflowConnection,
    pinned: ChannelPublication,
    identity?: VerifiedChannelIdentity,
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
      clock,
      verifiedContext: nativeChannelContext({
        ...item, channel: "whatsapp", key,
      }, identity),
      enableNonproduction: true,
      ...(options.fixtureCertificate
        ? { fixtureCertificate: options.fixtureCertificate }
        : {}),
    });
  };
  type CachedRuntime = {
    fingerprint: string; runtime: NativeChannelRuntime; users: number; privateValues: NonRetainingJournalValues;
  };
  const runtimes = new Map<string, CachedRuntime>();
  const retainedValues = new Map<string, NonRetainingJournalValues>();
  let reservation: Promise<unknown> = Promise.resolve();
  const runtimeFor = (item: MetaWorkflowConnection, borrow = false): Promise<CachedRuntime> => {
    const result = reservation.then(async () => {
    const fingerprint = digest(item);
    const cached = runtimes.get(item.binding_id);
    if (cached?.fingerprint === fingerprint) {
      runtimes.delete(item.binding_id);
      runtimes.set(item.binding_id, cached);
      if (borrow) cached.users++;
      return cached;
    }
    if (cached?.users) fail(503, "META_WORKFLOW_RUNTIME_CAPACITY");
    for (const [id, values] of retainedValues)
      if (!values.hasPrivateState()) retainedValues.delete(id);
    if (!cached && runtimes.size >= 128) {
      for (const [id, retained] of runtimes) {
        if (retained.users) continue;
        if (retained.privateValues.hasPrivateState()) {
          if (retainedValues.size >= 128 && !retainedValues.has(item.binding_id)) continue;
          retainedValues.set(id, retained.privateValues);
        }
        runtimes.delete(id);
        break;
      }
      if (runtimes.size >= 128) fail(503, "META_WORKFLOW_RUNTIME_CAPACITY");
    }
    for (const secret of item.secrets) {
      const value = process.env[secret.environment];
      if (value) secretHash(value);
    }
    const privateValues = cached?.privateValues ?? retainedValues.get(item.binding_id) ?? new NonRetainingJournalValues(key, clock);
    const runtime = new NativeChannelRuntime({
        channel: "whatsapp",
        journal: new PostgresInvocationJournal(pool),
        key,
        clock,
        grants: item.grants,
        verifiedPhoneCapabilities: item.integrations
          .filter(integration => Object.values(integration.context_headers ?? {}).includes("verified_phone"))
          .map(integration => integration.capability_digest),
        privateValues,
        sensitiveInputs: item.privacy_inputs ?? item.integrations.map((binding) => ({
          capability_digest: binding.capability_digest,
          fields: binding.sensitive_inputs ?? [],
        })),
        publication: () => publication(item),
        executor: (identity) => ({
          kind: "secure_http",
          enabled: true,
          forClaim: (service, token, claim) => ({
            execute: async (request) => {
              await credential(item);
              return executorFor(item, await publication(item), identity)
                .forClaim(service, token, claim)
                .execute(request);
            },
          }),
        }),
      });
    retainedValues.delete(item.binding_id);
    runtimes.delete(item.binding_id);
    const entry = {fingerprint, runtime, users: 0, privateValues};
    if (borrow) entry.users++;
    runtimes.set(item.binding_id, entry);
    return entry;
    });
    reservation = result.catch(() => undefined);
    return result;
  };
  const requiresInputProof = (item: MetaWorkflowConnection) =>
    !!production.scopedAdmission && connections.some((source) => canonicalJson(source) === canonicalJson(item));
  const executionFence = (item: MetaWorkflowConnection): ProductionExecutionFence | undefined => {
    const fixed = connections.some((source) => canonicalJson(source) === canonicalJson(item));
    if (fixed ? !production.scopedAdmission : !options.managed) return undefined;
    if (fixed) return staticMetaExecutionProof(item, options.marketCatalog, clock());
    return {
      provider_connection_id: item.provider_connection_id,
      provider_revision: item.provider_revision,
      configuration_digest: digest(item),
    };
  };
  const authorize = async <T>(
    candidate: ChannelPublication,
    work: (authority: ProductionAuthorityRecord) => Promise<T>,
    admitted?: boolean,
  ) => {
    if (!candidate.binding.account_id) return fail(403, "NATIVE_EXECUTION_DENIED");
    const originalFence = turnAuthorization.getStore();
    const scope = {
      tenantId: candidate.tenant_id,
      applicationId: candidate.application_id,
      connectionId: candidate.binding.account_id,
    };
    const item = await options.managed?.connection(scope) ??
      (!await options.managed?.hasBinding?.(scope)
        ? connections.find((item) => item.binding_id === candidate.binding.id) : undefined);
    const currentFence = item ? executionFence(item) : undefined;
    if (originalFence && (!currentFence ||
      originalFence.source !== currentFence.source ||
      originalFence.provider_connection_id !== currentFence.provider_connection_id ||
      originalFence.provider_revision !== currentFence.provider_revision ||
      originalFence.configuration_digest !== currentFence.configuration_digest))
      return fail(409, "META_WORKFLOW_EXECUTION_CHANGED");
    if (!item || digest(await publication(item)) !== digest(candidate))
      return fail(403, "NATIVE_EXECUTION_DENIED");
    if (currentFence && !originalFence)
      return fail(409, "META_WORKFLOW_EXECUTION_CHANGED");
    await credential(item);
    return production.executeApprovedPublication(
      candidate,
      work,
      undefined,
      admitted ? "admitted_conversation" : "new_conversation",
      undefined,
      originalFence ?? currentFence,
    );
  };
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
    runtime: (binding, identity) =>
      (runtimes.get(binding)?.runtime ?? fail(403, "NATIVE_EXECUTION_DENIED")).forIdentity(identity),
    authorize: (candidate, work, admitted) => authorize(candidate, work, admitted),
  };
  return {
    connections,
    managed: options.managed,
    port,
    publication,
    credential,
    requiresInputProof,
    executionFence,
    authorizeRequest: <T>(candidate: ChannelPublication, work: (client?: PoolClient) => Promise<T>, admitted = false) =>
      authorize(candidate, (authority) => work(authority.transaction as PoolClient | undefined), admitted),
    runTurn: async <T>(item: MetaWorkflowConnection, eventKey: string, work: () => Promise<T>): Promise<T> => {
      const entry = await runtimeFor(item, true);
      try {
        const fence = executionFence(item);
        return await (fence
          ? turnAuthorization.run({...fence, pending_event_key: eventKey}, work)
          : work());
      } finally { entry.users--; }
    },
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
      credentials.has(createHash("sha256").update(value).digest("hex")) ||
      recentCredentials.has(createHash("sha256").update(value).digest("hex")),
    schemaReady: async () => {
      await verifyConfiguredMetaWorkflowSchemas(pool, key, connections);
      if (production.scopedAdmission) await verifyMetaWorkflowInputAuthority(pool);
    },
    ready: async () => {
      await verifyConfiguredMetaWorkflowSchemas(pool, key, connections);
      if (production.scopedAdmission) await verifyMetaWorkflowInputAuthority(pool);
      for (const item of connections) {
        if (await options.managed?.hasBinding?.({
          tenantId: item.tenant_id, applicationId: item.application_id, connectionId: item.provider_connection_id,
        })) continue;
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
    settingsOperation: async <T>(item: MetaWorkflowConnection,
      work: (phone: string, port: MetaCommerceSettingsPort) => Promise<T>,
      validate?: (authority: ProductionAuthorityRecord) => Promise<void>): Promise<T> => {
      if (!item.commerce) return fail(403, "META_SETTINGS_DISABLED");
      const pinned = await publication(item), token = await credential(item);
      const graph = new MetaCatalogGraphClient({
        graphVersion: item.graph_version, graphAddresses: item.graph_addresses, approvalReference: "meta-commerce-settings",
      });
      const guarded = <R>(action: () => Promise<R>) => production.executeApprovedPublication(
        pinned, action, validate, "admitted_conversation", validate, executionFence(item));
      return work(item.phone_number_id, {
        read: () => guarded(async () => {
          try { return await graph.readCommerceSettings(item.waba_id, item.phone_number_id, token); }
          catch { return fail(502, "META_SETTINGS_PROVIDER_REJECTED"); }
        }),
        update: async input => {
          if (!item.commerce?.manage_settings) return "not_sent";
          let entered = false;
          try {
            return await guarded(() => {
              entered = true;
              return graph.updateCommerceSettings(item.waba_id, item.phone_number_id, input, token);
            });
          } catch (error) {
            if (!entered) return "not_sent";
            throw error;
          }
        },
      });
    },
    inventoryOperation: async <T>(item: MetaWorkflowConnection,work: (catalog:string,port:MetaStockPort)=>Promise<T>,
      validate?: (authority:ProductionAuthorityRecord)=>Promise<void>): Promise<T>=>{
      if(!item.commerce?.manage_availability)return fail(403,"META_STOCK_DISABLED");
      const pinned=await publication(item),token=await credential(item),catalog=item.commerce.catalog_id;
      const graph=new MetaCatalogGraphClient({
        graphVersion:item.graph_version,graphAddresses:item.graph_addresses,approvalReference:"meta-stock",
      });
      const guarded=<R>(action:()=>Promise<R>)=>production.executeApprovedPublication(pinned,action,
        validate,"admitted_conversation",validate,executionFence(item));
      return work(catalog,{
        update:async(product,input)=>{
          let entered=false;
          try{return await guarded(()=>{
            entered=true;
            return graph.updateAvailability(item.waba_id,catalog,product,input,token);
          });}catch(error){
            if(!entered)return {state:"not_sent"};
            throw error;
          }
        },
        observe:(product,retailer)=>guarded(async()=>{
          try{return await graph.observeAvailability(item.waba_id,catalog,product,retailer,token);}
          catch{return fail(502,"META_CATALOG_PROVIDER_REJECTED");}
        }),
      });
    },
    commerceOperation: async <T>(item: MetaWorkflowConnection, work: (
      config: CommerceGatewayConfiguration, catalog: string, send: (request: CommerceGatewayRequest)=>Promise<unknown>,
    )=>Promise<T>, validate?: (authority:ProductionAuthorityRecord)=>Promise<void>): Promise<T> => {
      if (!item.commerce?.checkout) return fail(403,"COMMERCE_CHECKOUT_DISABLED");
      const pinned=await publication(item);
      await credential(item);
      const config=item.commerce.checkout;
      const gateway=new CommerceGateway(config);
      const secrets=new EnvironmentSecrets(item.secrets.map((secret)=>({...secret,tenant:item.tenant_id})));
      const token=secretHash(secrets.resolve(item.tenant_id,config.secret_revision,config.secret_reference),true);
      CommerceGateway.assertCredential(token);
      return work(config,item.commerce.catalog_id,async(request)=>{
        let entered=false;
        try {
          return await production.executeApprovedPublication(pinned,()=>{
            entered=true;
            return gateway.request(request,token);
          },validate,"admitted_conversation",validate,executionFence(item));
        } catch(error) {
          if(!entered)throw new CommerceDispatchNotStarted();
          throw error;
        }
      });
    },
    catalog: async (item: MetaWorkflowConnection, after?: string,
      validate?: (authority:ProductionAuthorityRecord)=>Promise<void>) => {
      if (!item.commerce) return fail(403, "META_COMMERCE_DISABLED");
      const pinned = await publication(item);
      const token = await credential(item);
      try {
        return await production.executeApprovedPublication(pinned, () => new MetaCatalogGraphClient({
          graphVersion: item.graph_version, graphAddresses: item.graph_addresses,
          approvalReference: "meta-commerce",
        }).listProducts(item.waba_id, item.commerce!.catalog_id, token, {limit: 25, ...(after ? {after} : {})}),
          validate, "admitted_conversation", validate, executionFence(item));
      } catch (error) {
        if (error instanceof MetaCatalogGraphError) return fail(502, error.code);
        throw error;
      }
    },
  };
}
export type MetaWorkflowRuntime = ReturnType<typeof createMetaWorkflowRuntime>;

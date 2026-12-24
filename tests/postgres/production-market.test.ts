import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PoolClient } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canonicalJson, digest,
  type ChannelBinding, type ControlIdentity, type ScopedProductionTarget, type StudioVersion,
} from "@servinexa/contracts";
import { createProductionPlatform } from "../../apps/api/src/bootstrap/production.js";
import type { ProductionConfig } from "../../apps/api/src/config/production.js";
import { CommercialMarketCatalog, type CommercialMarketCatalogDocument, type CommercialMarketPolicyCatalog } from "../../apps/api/src/application/commercial-market-catalog.js";
import { CanonicalChannels, type ChannelPublication } from "../../apps/api/src/application/channels.js";
import { PostgresChannelStore } from "../../apps/api/src/infrastructure/channel-store.js";
import { PostgresGoogleAuthStore, googleIssuer } from "../../apps/api/src/infrastructure/google-auth-store.js";
import type { CustomerControlIdentity } from "../../apps/api/src/infrastructure/customer-control-identity.js";
import { advisoryLockId, PostgresInvocationJournal } from "../../apps/api/src/infrastructure/postgres-journal.js";
import { ProductionRuntime } from "../../apps/api/src/infrastructure/production-runtime.js";
import { PostgresProductionGrantAuthority } from "../../apps/api/src/infrastructure/production-grant-authority.js";
import { ProductionService } from "../../apps/api/src/application/production.js";
import { privateChannelRuntime } from "../../apps/api/src/application/channel-execution.js";
import { ScopedProductionGrantService } from "../../apps/api/src/application/scoped-production-grants.js";
import { scopedProductionAdmission } from "../../apps/api/src/infrastructure/scoped-production-admission.js";
import { PostgresProductionRepository } from "../../apps/api/src/infrastructure/production-repository.js";
import type { MetaWorkflowConnection } from "../../apps/api/src/config/meta-workflow.js";
import { ProviderOnboarding } from "../../apps/api/src/infrastructure/provider-onboarding.js";
import {
  PostgresProductionMarketRepository, provisionProductionMarketSchema, verifyProductionMarketSchema,
} from "../../apps/api/src/infrastructure/production-market-repository.js";
import {
  PostgresScopedProductionGrantRepository, provisionScopedProductionGrantSchema, verifyScopedProductionGrantSchema,
} from "../../apps/api/src/infrastructure/scoped-production-grants.js";
import {
  PostgresManagedMetaRegistry, provisionManagedMetaSchema,
} from "../../apps/api/src/infrastructure/managed-meta-registry.js";
import {
  PostgresMetaWebhookIngress, provisionMetaWebhookSchema,
} from "../../apps/api/src/infrastructure/meta-webhook-ingress.js";
import { provisionMetaWorkflowSchema, verifyMetaWorkflowSchema } from "../../apps/api/src/infrastructure/meta-workflow-schema.js";
import { createMetaWorkflowRuntime } from "../../apps/api/src/infrastructure/meta-workflow-runtime.js";
import { MetaWorkflowWorker } from "../../apps/api/src/infrastructure/meta-workflow-worker.js";
import { PostgresNativeWhatsAppStore } from "../../apps/api/src/infrastructure/native-whatsapp-store.js";
import { controlSystem } from "../control/support.js";
import { CONTROL_TOKENS } from "../control/fixture-data.js";
import { metaWebhookBody, metaWebhookFixture, metaWebhookSignature } from "../fixtures/meta-webhook.js";
import { ControlRejected } from "../../apps/api/src/application/control-policy.js";
import { metaCommerceMessage } from "../../apps/api/src/application/meta-commerce.js";
import { CanonicalUssd } from "../../apps/api/src/application/ussd.js";
import { createNativeUssd } from "../../apps/api/src/infrastructure/native-ussd.js";
import { MetaProtection } from "../../apps/api/src/infrastructure/meta-graph.js";
import type { NativeUssdConfiguration } from "../../apps/api/src/config/native-ussd.js";
import { PrivateJournalValues } from "../../apps/api/src/infrastructure/private-invocation-journal.js";
import { retainedJournalFallback } from "../../apps/api/src/infrastructure/non-retaining-journal.js";
import {
  metaNumberTransferManifest, PostgresMetaNumberTransfers,
} from "../../apps/api/src/infrastructure/meta-number-transfer.js";
import {
  ManagedMetaCommerceBindings, ManagedMetaCommerceProposals,
  provisionManagedMetaCommerceSchema, verifyManagedMetaCommerceSchema,
} from "../../apps/api/src/infrastructure/managed-meta-commerce.js";
import { MetaCatalogGraphClient, MetaCatalogGraphError } from "../../apps/api/src/infrastructure/meta-catalog-graph.js";
import { MetaCommerce } from "../../apps/api/src/infrastructure/meta-commerce.js";

describe("owned PostgreSQL workspace market and managed Production integration", () => {
  let fixture: Awaited<ReturnType<typeof controlSystem>>;
  let system: ReturnType<typeof createProductionPlatform>;
  let admin: ControlIdentity, operator: ControlIdentity, seed: ControlIdentity;
  let providers: ProviderOnboarding, managed: PostgresManagedMetaRegistry;
  let channels: CanonicalChannels, runtime: ReturnType<typeof createMetaWorkflowRuntime>;
  let worker: MetaWorkflowWorker, ingress: PostgresMetaWebhookIngress;
  let config: ProductionConfig, webhook: ReturnType<typeof metaWebhookFixture>;
  let marketDocument: CommercialMarketCatalogDocument;
  let now: number, time: number, message: number;
  let throttled: boolean, uncertain: boolean;
  let sends: { text: string; token: string }[];
  const key = randomBytes(32);
  const tokens = {
    admin: "svx_session_" + randomBytes(32).toString("base64url"),
    operator: "svx_session_" + randomBytes(32).toString("base64url"),
  };
  const market = {
    country: "CD", sector: "generic", channel: "whatsapp", provider: "meta_cloud",
    runtime_placement: "managed_gcp" as const, processing_region: "owned-region",
  };
  const profile = {
    name: "Synthetic workspace", country: "CD", registration_number: "synthetic-registration",
    business_address: "Synthetic address", representative_name: "Synthetic representative",
    representative_email: "representative@example.test", service_description: "Synthetic intake",
  };
  const definition = {
    schema_version: "1.1", id: "synthetic.market.menu", name: "Owned authored menu",
    default_locale: "en", entry: "start",
    messages: {start: "Choose your synthetic request.", end: "Synthetic request recorded."},
    variables: {}, capability_refs: {},
    nodes: {
      start: {type: "menu", message: "start", choices: [{id: "1", label: "Record request", target: "end"}]},
      end: {type: "end", message: "end"},
    },
  };
  type Candidate = {
    target: ScopedProductionTarget;
    publication: ChannelPublication;
    account: ReturnType<typeof metaWebhookFixture>["accounts"][number];
  };
  const request = (
    url: string, role: keyof typeof tokens = "operator",
    payload?: object, method?: "PUT" | "POST",
  ) => system.app.inject({
    url: "/control/api" + url,
    method: method ?? (payload ? "POST" : "GET"),
    headers: {authorization: "Bearer " + tokens[role]},
    ...(payload ? {payload} : {}),
  });
    describe("managed commerce proposal governance", () => {
      const root = (item: Candidate) =>
        `/connect/apps/${item.target.application_id}/providers/${item.account.connectionId}/commerce`;
      const inspection = (item: Candidate) => `/workspaces/default/apps/${item.target.application_id}` +
        `/production-grants/bindings/${item.target.binding_id}/publications/${item.target.publication_id}`;
      const commerceConfiguration = {catalog_id: "12345", accept_order_requests: true};
      async function setup() {
        await provisionManagedMetaCommerceSchema(fixture.pool, key, "managed-meta-commerce-additive-v1");
        expect(await verifyManagedMetaCommerceSchema(fixture.pool, key)).toBe(true);
        expect((await qualification()).statusCode).toBe(200);
        return candidate();
      }
      async function input(item: Candidate, expected_revision = 0, configuration: typeof commerceConfiguration | null = commerceConfiguration) {
        const current = await request(root(item) + "/binding", "admin");
        expect(current.statusCode, current.body).toBe(200);
        return {expected_revision, acknowledge_pause: true, configuration,
          context: {...current.json().context, binding_id: item.target.binding_id, publication_id: item.target.publication_id}};
      }
      const save = async (item: Candidate, expected_revision = 0, configuration: typeof commerceConfiguration | null = commerceConfiguration) =>
        request(root(item) + "/binding", "admin", await input(item, expected_revision, configuration), "PUT");
      const review = async (item: Candidate) => {
        const result = await request(inspection(item), "operator");
        expect(result.statusCode, result.body).toBe(200);
        return result.json().approval_context as {eligibility_digest: string; configuration_revision: number; provider_connection_id: string};
      };
      async function approve(item: Candidate, expected_revision = 0) {
        const context = await review(item);
        const result = await grant(item, {expected_revision, expected_eligibility_digest: context.eligibility_digest}, "approve");
        expect(result.statusCode, result.body).toBe(200);
        expect(result.json(), result.body).toMatchObject({outcome: "active", grant: {authorization: "operator"}});
        time = Math.max(time, Math.ceil(Date.now() / 1000));
        return result.json();
      }
      it("keeps optional schema absent without breaking status, then exposes scoped setup and CAS history", async () => {
        const item = await candidate();
        expect((await request(root(item), "admin")).json()).toMatchObject({
          configured: false, binding: {configured: false, can_save: false, proposal: null},
        });
        expect((await save(item)).json()).toMatchObject({error: "MANAGED_META_COMMERCE_DISABLED"});
        await provisionManagedMetaCommerceSchema(fixture.pool, key, "managed-meta-commerce-additive-v1");
        await provisionManagedMetaCommerceSchema(fixture.pool, key, "managed-meta-commerce-additive-v1");
        expect((await request(root(item), "admin")).json()).toMatchObject({
          binding: {configured: true, can_save: true, proposal: null, has_active_binding: false},
        });
        const body = await input(item);
        const saved = await request(root(item) + "/binding", "admin", body, "PUT");
        expect(saved.json(), saved.body).toMatchObject({proposal: {revision: 1, configuration: commerceConfiguration}});
        expect((await request(root(item) + "/binding", "admin", body, "PUT")).json())
          .toMatchObject({error: "MANAGED_META_COMMERCE_REVISION_CONFLICT"});
        expect((await request(root(item) + "/binding/history?limit=10&sort=revision&order=asc", "admin")).json())
          .toMatchObject({total: 1, items: [{revision: 1, configuration: commerceConfiguration}]});
        expect((await request(root(item) + "/binding/history?sort=configuration", "admin")).statusCode).toBe(422);
        expect((await request(root(item) + "/binding/history?limit=1000", "admin")).statusCode).toBe(422);
        await expect(fixture.pool.query(`UPDATE servinexa_managed_meta_commerce_history SET document='{}'`))
          .rejects.toThrow();
      });
      it("enforces tenant/app/Developer scope and genuine operator session revalidation", async () => {
        const item = await setup();
        const body = await input(item);
        const operatorUrl = `/operator/workspaces/default/apps/${item.target.application_id}/providers/${item.account.connectionId}/commerce/binding`;
        expect((await request(operatorUrl, "operator")).json()).toMatchObject({configured: true, can_save: false});
        expect((await request(operatorUrl + "/history", "operator")).json()).toEqual({items: [], total: 0});
        expect((await request(operatorUrl, "admin")).statusCode).toBe(403);
        expect((await request(root(item) + "/binding", "operator")).statusCode).toBe(403);
        expect((await request(root(item).replace(item.target.application_id, "0".repeat(32)) + "/binding", "admin")).statusCode).toBe(404);
        expect((await request(operatorUrl.replace("/default/", "/other-tenant/"), "operator")).statusCode).toBe(404);
        for (const role of ["editor", "viewer"]) {
          await fixture.pool.query("UPDATE customer_members SET role=$1 WHERE id=$2", [role, "1".repeat(32)]);
          expect((await request(root(item) + "/binding", "admin", body, "PUT")).statusCode).toBe(403);
          expect((await request(root(item) + "/binding", "admin")).json()).toMatchObject({can_save: false});
        }
        await fixture.pool.query("DELETE FROM servinexa_auth_sessions WHERE subject='90001'");
        expect((await request(operatorUrl, "operator")).statusCode).toBe(401);
      });
      it("rejects stale provider/assets/publication context, revoked routes and archived apps without writing", async () => {
        const item = await setup(), body = await input(item);
        for (const field of ["provider_revision", "waba_id", "phone_number_id", "publication_id", "binding_id"]) {
          const context = {...body.context, [field]: field === "provider_revision" ? 999 : field.endsWith("_id") && field !== "waba_id" &&
            field !== "phone_number_id" ? "0".repeat(32) : "999"};
          expect((await request(root(item) + "/binding", "admin", {...body, context}, "PUT")).json())
            .toMatchObject({error: "MANAGED_META_COMMERCE_CONTEXT_CHANGED"});
        }
        await fixture.pool.query(`UPDATE servinexa_managed_meta_routes SET state='disabled' WHERE connection_id=$1`, [item.account.connectionId]);
        expect((await save(item)).json()).toMatchObject({error: "MANAGED_META_COMMERCE_CONTEXT_CHANGED"});
        await fixture.pool.query(`UPDATE servinexa_managed_meta_routes SET state='active' WHERE connection_id=$1`, [item.account.connectionId]);
        await fixture.pool.query(`UPDATE studio_applications SET document=jsonb_set(document::jsonb,'{status}','"archived"')::text WHERE id=$1`,
          [item.target.application_id]);
        expect((await save(item)).json()).toMatchObject({error: "MANAGED_META_COMMERCE_CONTEXT_CHANGED"});
        expect((await request(root(item) + "/binding/history", "admin")).json()).toEqual({items: [], total: 0});
      });
      it("requires the exact reviewed approval digest and projects only the approved local catalog configuration", async () => {
        const item = await setup();
        expect((await save(item)).statusCode).toBe(200);
        const first = await review(item);
        expect(first).toMatchObject({provider_connection_id: item.account.connectionId, configuration_revision: 1});
        expect((await grant(item, {}, "approve")).json()).toMatchObject({error: "PRODUCTION_ELIGIBILITY_CONFIRMATION_REQUIRED"});
        const bindingDocument = (await fixture.pool.query("SELECT document FROM connect_bindings WHERE id=$1", [item.target.binding_id])).rows[0].document;
        await fixture.pool.query(`UPDATE connect_bindings SET document=jsonb_set(document::jsonb,'{name}','"Unreviewed fixture binding change"')::text
          WHERE id=$1`, [item.target.binding_id]);
        expect((await grant(item, {expected_eligibility_digest: first.eligibility_digest}, "approve")).json())
          .toMatchObject({error: "PRODUCTION_ELIGIBILITY_CHANGED"});
        await fixture.pool.query("UPDATE connect_bindings SET document=$2 WHERE id=$1", [item.target.binding_id, bindingDocument]);
        expect((await save(item, 1, {...commerceConfiguration, catalog_id: "67890"})).statusCode).toBe(200);
        expect((await grant(item, {expected_eligibility_digest: first.eligibility_digest}, "approve")).json())
          .toMatchObject({error: "PRODUCTION_ELIGIBILITY_CHANGED"});
        expect((await fixture.pool.query("SELECT count(*)::integer n FROM servinexa_production_scoped_grants")).rows[0].n).toBe(0);
        await approve(item);
        expect(await managed.connection(item.account)).toMatchObject({
          commerce: {catalog_id: "67890", accept_order_requests: true, presentations: {}},
        });
        const status = (await request(root(item), "admin")).json();
        expect(status).toMatchObject({configured: true, catalog_id: "67890", checkout_configured: false,
          availability_configured: false, settings_configured: false, settings_write_configured: false,
          binding: {proposal: {revision: 2}, has_active_binding: true}});
        for (const field of ["checkout", "manage_availability", "manage_settings", "presentations", "secrets"]) {
          expect((await request(root(item) + "/binding", "admin", {
            ...await input(item, 2), configuration: {...commerceConfiguration, [field]: {}},
          }, "PUT")).json()).toMatchObject({error: "INVALID_MANAGED_META_COMMERCE_BINDING"});
        }
      });
        it.each(["servinexa_meta_commerce_metadata", "servinexa_meta_commerce_requests"])(
          "rejects cart-collection activation atomically when %s is unprovisioned", async table => {
            const item = await setup();
            expect((await save(item)).statusCode).toBe(200);
            const context = await review(item);
            await fixture.pool.query(`ALTER TABLE ${table} RENAME TO owned_unprovisioned_commerce`);
            try {
              const result = await grant(item, {expected_eligibility_digest: context.eligibility_digest}, "approve");
              expect(result.statusCode, result.body).toBe(503);
              expect(result.json()).toMatchObject({error: "META_COMMERCE_SCHEMA_NOT_APPROVED"});
              expect(await managed.connection(item.account)).toBeUndefined();
              expect(await count("servinexa_production_scoped_grants")).toBe(0);
              expect(await count("servinexa_production_activation_requests")).toBe(0);
              expect((await request(root(item) + "/binding/history", "admin")).json()).toMatchObject({
                total: 1, items: [{revision: 1, configuration: {accept_order_requests: true}}],
              });
            } finally {
              await fixture.pool.query(`ALTER TABLE owned_unprovisioned_commerce RENAME TO ${table}`);
            }
            await approve(item);
          },
        );
        it("preserves catalog-only managed activation without the optional cart-receipt schema", async () => {
          const item = await setup();
          expect((await save(item, 0, {...commerceConfiguration, accept_order_requests: false})).statusCode).toBe(200);
          await fixture.pool.query("ALTER TABLE servinexa_meta_commerce_metadata RENAME TO owned_unprovisioned_commerce_metadata");
          await fixture.pool.query("ALTER TABLE servinexa_meta_commerce_requests RENAME TO owned_unprovisioned_commerce_requests");
          try {
            await approve(item);
            expect(await managed.connection(item.account)).toMatchObject({
              commerce: {catalog_id: "12345", accept_order_requests: false, presentations: {}},
            });
          } finally {
            await fixture.pool.query("ALTER TABLE owned_unprovisioned_commerce_metadata RENAME TO servinexa_meta_commerce_metadata");
            await fixture.pool.query("ALTER TABLE owned_unprovisioned_commerce_requests RENAME TO servinexa_meta_commerce_requests");
          }
        });
      it("denies channel-owner and standing-rule shortcuts even with an otherwise reusable market approval", async () => {
        const item = await setup();
        expect((await rule()).statusCode).toBe(200);
        expect((await save(item)).statusCode).toBe(200);
        const result = await grant(item);
        expect(result.json(), result.body).toMatchObject({outcome: "denied", blockers: ["EXACT_OPERATOR_APPROVAL_REQUIRED"]});
        expect(await managed.connection(item.account)).toBeUndefined();
        await approve(item, 1);
        expect(await assertAdmitted(item)).toBe("admitted");
        const head = await fixture.pool.query("SELECT document FROM servinexa_production_scoped_grants WHERE tenant_id='default'");
        const document = {...head.rows[0].document, authorization: "channel_owner"};
        await fixture.pool.query("UPDATE servinexa_production_scoped_grants SET document=$1", [document]);
        await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
      });
      it("retains tombstones and monotonic reverts without reviving approval or static fallback", async () => {
        const item = await setup();
        expect((await save(item)).statusCode).toBe(200);
        const initial = await approve(item);
        expect((await save(item, 1, null)).json()).toMatchObject({proposal: {revision: 2, configuration: null}, has_active_binding: false});
        await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
        const fixed = staticConnection(item);
        fixed.commerce = {catalog_id: "99999", accept_order_requests: true, presentations: {}};
        const service = new MetaCommerce(fixture.pool, {schema_version: 1, connections: [fixed]}, key,
          async () => {}, () => time, undefined, undefined, undefined, undefined, {registry: managed});
        expect(await service.status(admin, item.target.application_id, item.account.connectionId)).toMatchObject({configured: false, catalog_id: null});
        expect((await save(item, 2)).json()).toMatchObject({proposal: {revision: 3}});
        const context = await review(item);
        expect(context.eligibility_digest).not.toBe(initial.grant.eligibility_digest);
        await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
        await approve(item, 1);
        expect((await save(item, 3, null)).statusCode).toBe(200);
        await approve(item, 2);
        expect(await managed.connection(item.account)).not.toHaveProperty("commerce");
        const history = await request(root(item) + "/binding/history?limit=10&offset=1&order=asc&sort=revision", "admin");
        expect(history.json()).toMatchObject({total: 4, items: [{revision: 2}, {revision: 3}, {revision: 4}]});
      });
      it("makes remapped provider revisions stale and keeps static configured connections read-only", async () => {
        const item = await setup();
        expect((await save(item)).statusCode).toBe(200);
        await fixture.pool.query(`UPDATE servinexa_provider_connections SET document=jsonb_set(document,'{revision}',to_jsonb(3)) WHERE id=$1`,
          [item.account.connectionId]);
        const context = await review(item);
        expect((await grant(item, {expected_eligibility_digest: context.eligibility_digest}, "approve")).json())
          .toMatchObject({outcome: "denied", blockers: expect.arrayContaining(["PUBLICATION_CHANGED"])});
        const identity = system.control.options.identity as CustomerControlIdentity;
        const service = new ManagedMetaCommerceBindings({
          pool: fixture.pool, proposals: new ManagedMetaCommerceProposals(webhook.appSlot, key), registry: managed,
          appId: webhook.appId, graphVersion: "v27.0", appSlot: webhook.appSlot, clock: () => time,
          revalidate: (actor, client) => identity.revalidate(actor, client), staticConnection: () => true,
        });
        expect(await service.view(admin, item.account)).toMatchObject({configured: false, can_save: false});
        await expect(service.save(admin, item.account, await input(item, 1)))
          .rejects.toMatchObject({code: "MANAGED_META_COMMERCE_READ_ONLY"});
      });
      it("discovers the linked catalog only after confirmation, with the connection's own scope, persisting nothing", async () => {
        const item = await setup();
        const identity = system.control.options.identity as CustomerControlIdentity;
        const calls: unknown[] = [];
        let answer: () => Promise<{catalogId: string; name: string | null}> =
          async () => ({catalogId: "12345", name: "Synthetic catalog"});
        const service = (staticConnection = false) => new ManagedMetaCommerceBindings({
          pool: fixture.pool, proposals: new ManagedMetaCommerceProposals(webhook.appSlot, key), registry: managed,
          appId: webhook.appId, graphVersion: "v27.0", appSlot: webhook.appSlot, clock: () => time,
          revalidate: (actor, client) => identity.revalidate(actor, client), staticConnection: () => staticConnection,
          discoverCatalog: async (scope, context) => { calls.push({scope, context}); return answer(); },
        });
        const confirm = {confirmProviderCalls: true};
        for (const value of [undefined, {}, {confirmProviderCalls: "true"}, {...confirm, catalog_id: "1"}])
          await expect(service().discoverCatalog(admin, item.account, value))
            .rejects.toMatchObject({code: "META_COMMERCE_CONFIRMATION_REQUIRED"});
        await expect(service(true).discoverCatalog(admin, item.account, confirm))
          .rejects.toMatchObject({code: "MANAGED_META_COMMERCE_READ_ONLY"});
        await expect(service().discoverCatalog(admin, {...item.account, tenantId: "other-tenant"}, confirm))
          .rejects.toMatchObject({status: 403});
        await expect(service().discoverCatalog({...admin, role: "viewer"}, item.account, confirm))
          .rejects.toMatchObject({status: 403});
        // Connection review is reported independently of the viewer's role.
        await fixture.pool.query("UPDATE customer_members SET role='viewer' WHERE id=$1", ["1".repeat(32)]);
        expect((await request(root(item) + "/binding", "admin")).json())
          .toMatchObject({can_save: false, connection_ready: true});
        await fixture.pool.query("UPDATE customer_members SET role='admin' WHERE id=$1", ["1".repeat(32)]);
        await fixture.pool.query(`UPDATE servinexa_managed_meta_routes SET state='disabled' WHERE connection_id=$1`, [item.account.connectionId]);
        expect(await service().view(admin, item.account)).toMatchObject({can_save: false, connection_ready: false});
        await expect(service().discoverCatalog(admin, item.account, confirm))
          .rejects.toMatchObject({code: "MANAGED_META_COMMERCE_NOT_READY"});
        await fixture.pool.query(`UPDATE servinexa_managed_meta_routes SET state='active' WHERE connection_id=$1`, [item.account.connectionId]);
        expect(calls).toEqual([]);

        const found = await service().discoverCatalog(admin, item.account, confirm);
        const current = (await request(root(item) + "/binding", "admin")).json();
        expect(found).toEqual({context: current.context, catalog: {id: "12345", name: "Synthetic catalog"}, observed_at: time});
        expect(calls).toEqual([{scope: item.account, context: current.context}]);
        expect((await request(root(item) + "/binding/history", "admin")).json()).toEqual({items: [], total: 0});
        expect(current).toMatchObject({proposal: null});

        for (const [code, status] of [["META_CATALOG_NOT_LINKED", 409], ["META_CATALOG_MULTIPLE_LINKED", 409],
          ["META_CATALOG_PERMISSION_DENIED", 403], ["META_CATALOG_PROVIDER_REJECTED", 502],
          ["META_CATALOG_ASSET_PROOF_REJECTED", 502]] as const) {
          answer = async () => { throw new MetaCatalogGraphError(code); };
          await expect(service().discoverCatalog(admin, item.account, confirm)).rejects.toMatchObject({
            status, code: code === "META_CATALOG_ASSET_PROOF_REJECTED" ? "META_CATALOG_PROVIDER_REJECTED" : code,
          });
        }
        answer = async () => { throw new Error("synthetic transport failure with secret detail"); };
        await expect(service().discoverCatalog(admin, item.account, confirm))
          .rejects.toMatchObject({status: 502, code: "META_CATALOG_PROVIDER_REJECTED"});

        // A provider remap while Meta is answering discards the observation.
        answer = async () => {
          await fixture.pool.query(`UPDATE servinexa_provider_connections SET document=jsonb_set(document,'{revision}',to_jsonb(9)) WHERE id=$1`,
            [item.account.connectionId]);
          return {catalogId: "12345", name: null};
        };
        await expect(service().discoverCatalog(admin, item.account, confirm)).rejects.toMatchObject({
          code: expect.stringMatching(/^MANAGED_META_COMMERCE_(CONTEXT_CHANGED|NOT_READY)$/),
        });
        expect((await request(root(item) + "/binding/history", "admin")).json()).toEqual({items: [], total: 0});
        // A remap during a failed read also discards the old account's diagnosis.
        answer = async () => {
          await fixture.pool.query(`UPDATE servinexa_provider_connections SET document=jsonb_set(document,'{revision}',to_jsonb(10)) WHERE id=$1`,
            [item.account.connectionId]);
          throw new MetaCatalogGraphError("META_CATALOG_NOT_LINKED");
        };
        await expect(service().discoverCatalog(admin, item.account, confirm)).rejects.toMatchObject({
          code: expect.stringMatching(/^MANAGED_META_COMMERCE_(CONTEXT_CHANGED|NOT_READY)$/),
        });
        // The HTTP adapter requires the same explicit confirmation before any provider call.
        expect((await request(root(item) + "/binding/catalog/discover", "admin", {})).json())
          .toMatchObject({error: "META_COMMERCE_CONFIRMATION_REQUIRED"});
      });
      it("serves managed catalog reads and submitted carts without enabling settings, stock or checkout", async () => {
        const item = await setup();
        expect((await save(item)).statusCode).toBe(200);
        await approve(item);
        const graph = vi.spyOn(MetaCatalogGraphClient.prototype, "listProducts")
          .mockResolvedValue({products: [], hasMore: false});
        const service = new MetaCommerce(fixture.pool, {schema_version: 1, connections: []}, key,
          (actor, client) => (system.control.options.identity as CustomerControlIdentity).revalidate(actor, client), () => time,
          async (_tenant, _app, _connection, after, validate) => runtime.catalog((await managed.connection(item.account))!, after, validate),
          undefined, undefined, undefined, {registry: managed});
        try {
          await expect(service.catalog(admin, item.target.application_id, item.account.connectionId, {confirmProviderCalls: true}))
            .resolves.toEqual({products: [], hasMore: false});
          expect(graph).toHaveBeenCalledOnce();
          await expect(service.settings(admin, item.target.application_id, item.account.connectionId, {confirmProviderCalls: true}, true))
            .rejects.toMatchObject({code: "META_SETTINGS_DISABLED"});
          const value = JSON.parse(metaWebhookBody([item.account], {id: "owned-managed-cart"}).toString());
          Object.assign(value.entry[0].changes[0].value.messages[0], {type: "order", timestamp: String(Math.ceil(Date.now() / 1000)),
            order: {catalog_id: "12345", product_items: [{product_retailer_id: "owned-product", quantity: 1, item_price: "19.99", currency: "CDF"}]}});
          const bytes = Buffer.from(JSON.stringify(value));
          await ingress.receive(metaWebhookSignature(webhook, bytes), bytes);
          expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
          expect(await service.requests(admin, item.target.application_id, item.account.connectionId)).toMatchObject({items: [expect.any(Object)]});
        } finally { graph.mockRestore(); }
      });
      it("serializes saves behind ingress and cancels only pending/queued work while retaining unknown outcomes", async () => {
        const item = await setup(), other = await candidate();
        expect((await save(item)).statusCode).toBe(200);
        await approve(item);
        expect((await grant(other)).json()).toMatchObject({outcome: "active"});
        uncertain = true;
        await receive(item);
        expect(await worker.runOnce()).toMatchObject({processed: 1});
        expect((await fixture.pool.query("SELECT state FROM servinexa_meta_workflow_outbox WHERE connection_id=$1",
          [item.account.connectionId])).rows).toEqual([{state: "unknown"}]);
        uncertain = false;
        throttled = true;
        await receive(item, "START", "15550000888");
        expect(await worker.runOnce()).toMatchObject({processed: 1});
        throttled = false;
        await receive(other);
        const body = await input(item, 1);
        const paused = await pauseAt("enqueue");
        let ingressPromise: Promise<unknown> | undefined, savePromise: Promise<unknown> | undefined;
        try {
          ingressPromise = receive(item, "1", "15550000777");
          const ingressPid = await blockedBy(paused.pid, "INSERT INTO servinexa_meta_workflow_queue");
          savePromise = request(root(item) + "/binding", "admin", body, "PUT");
          await blockedBy(ingressPid, "servinexa_managed_meta_bindings");
          await paused.release();
          await ingressPromise;
          const result = await savePromise as Awaited<ReturnType<typeof request>>;
          expect(result.statusCode, result.body).toBe(200);
        } finally {
          await paused.release();
          await Promise.allSettled([ingressPromise, savePromise]);
        }
        expect((await fixture.pool.query("SELECT state FROM servinexa_meta_workflow_outbox WHERE connection_id=$1 ORDER BY state",
          [item.account.connectionId])).rows).toEqual([{state: "failed"}, {state: "unknown"}]);
        expect((await fixture.pool.query("SELECT state FROM servinexa_meta_workflow_queue WHERE connection_id=$1 ORDER BY ordinal",
          [item.account.connectionId])).rows).toEqual([{state: "done"}, {state: "done"}, {state: "quarantined"}]);
        expect((await fixture.pool.query("SELECT state FROM servinexa_meta_workflow_queue WHERE connection_id=$1",
          [other.account.connectionId])).rows).toEqual([{state: "pending"}]);
      });
      it("serializes concurrent initial CAS saves and rejects a valid connection under a different app", async () => {
        const item = await setup(), other = await candidate(), body = await input(item);
        const results = await Promise.all([
          request(root(item) + "/binding", "admin", body, "PUT"),
          request(root(item) + "/binding", "admin", body, "PUT"),
        ]);
        expect(results.map(result => result.statusCode).sort()).toEqual([200, 409]);
        expect(results.find(result => result.statusCode === 409)!.json()).toMatchObject({error: "MANAGED_META_COMMERCE_REVISION_CONFLICT"});
        expect((await request(root(item) + "/binding/history", "admin")).json()).toMatchObject({total: 1, items: [{revision: 1}]});
        const wrongApp = root(item).replace(item.target.application_id, other.target.application_id);
        expect((await request(wrongApp + "/binding", "admin", body, "PUT")).statusCode).toBe(404);
      });
      async function pauseCommerce(stage: "proposal" | "projection") {
        const lock = randomBytes(8).readBigInt64BE().toString();
        const holder = await fixture.pool.connect();
        await holder.query("SELECT pg_advisory_lock($1)", [lock]);
        const pid = Number((await holder.query("SELECT pg_backend_pid() pid")).rows[0].pid);
        try {
          await fixture.pool.query(`CREATE FUNCTION fixture_pause_commerce() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN PERFORM pg_advisory_xact_lock(${lock}::bigint); RETURN NEW; END $$;
            CREATE TRIGGER fixture_pause_commerce BEFORE INSERT ON ${stage === "proposal"
              ? "servinexa_managed_meta_commerce_history" : "servinexa_managed_meta_bindings"}
            FOR EACH ROW EXECUTE FUNCTION fixture_pause_commerce()`);
        } catch (error) {
          await holder.query("SELECT pg_advisory_unlock($1)", [lock]);
          holder.release();
          throw error;
        }
        let released = false;
        return {pid, async release() {
          if (released) return;
          released = true;
          try { await holder.query("SELECT pg_advisory_unlock($1)", [lock]); }
          finally { holder.release(); }
        }};
      }
      it.each(["proposal", "projection"] as const)("serializes save/approve at the %s fence without approving unseen content", async stage => {
        const item = await setup();
        expect((await save(item)).statusCode).toBe(200);
        const context = await review(item);
        const body = await input(item, 1, {...commerceConfiguration, catalog_id: "67890"});
        const paused = await pauseCommerce(stage);
        const change = () => request(root(item) + "/binding", "admin", body, "PUT");
        const approval = () => grant(item, {expected_eligibility_digest: context.eligibility_digest}, "approve");
        let first: Promise<Awaited<ReturnType<typeof request>>> | undefined;
        let second: Promise<Awaited<ReturnType<typeof request>>> | undefined;
        try {
          first = stage === "proposal" ? change() : approval();
          const firstPid = await blockedBy(paused.pid, stage === "proposal"
            ? "INSERT INTO servinexa_managed_meta_commerce_history" : "INSERT INTO servinexa_managed_meta_bindings");
          second = stage === "proposal" ? approval() : change();
          await blockedBy(firstPid, "pg_advisory_xact_lock");
          await paused.release();
          const [firstResult, secondResult] = await Promise.all([first, second]);
          expect(firstResult.statusCode, firstResult.body).toBe(200);
          if (stage === "proposal") {
            expect(secondResult.statusCode, secondResult.body).toBe(409);
            expect(secondResult.json()).toMatchObject({error: "PRODUCTION_ELIGIBILITY_CHANGED"});
          } else {
            expect(firstResult.json()).toMatchObject({outcome: "active", grant: {eligibility_digest: context.eligibility_digest}});
            expect(secondResult.statusCode, secondResult.body).toBe(200);
          }
        } finally {
          await paused.release();
          await Promise.allSettled([first, second]);
        }
        expect(await managed.connection(item.account)).toBeUndefined();
        expect((await request(root(item) + "/binding", "admin")).json()).toMatchObject({
          proposal: {revision: 2, configuration: {catalog_id: "67890"}}, has_active_binding: false,
        });
        await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
      });
      it("requires a fresh exact proposal when rebinding a publication and never carries its former commerce forward", async () => {
        const item = await setup();
        expect((await save(item)).statusCode).toBe(200);
        await approve(item);
        const successor = structuredClone(definition);
        successor.messages.start = "A different immutable menu.";
        const draft = await fixture.control.saveDraft(seed, item.target.application_id, {
          definition: canonicalJson(successor), capabilities: "[]", canvas: {positions: {}, names: {}},
          title: "Commerce successor", base_version: 1,
        });
        const version = await fixture.control.publish(seed, item.target.application_id, draft.id, draft.revision);
        const binding = await channels.bind(admin, item.target.application_id, {
          channel: "whatsapp", account_id: item.account.connectionId, version_id: version.id, name: "Commerce successor",
        });
        const next = {...item, target: {...item.target, binding_id: binding.id, publication_id: version.id},
          publication: {...item.publication, binding, version}};
        const stale = await review(next);
        expect((await grant(next, {expected_eligibility_digest: stale.eligibility_digest}, "approve")).json())
          .toMatchObject({outcome: "denied", blockers: expect.arrayContaining(["PUBLICATION_CHANGED"])});
        expect(await managed.connection(item.account)).toMatchObject({version_id: item.target.publication_id, commerce: commerceConfiguration});
        expect((await save(next, 1, null)).statusCode).toBe(200);
        await approve(next, 1);
        const projected = await managed.connection(next.account);
        expect(projected).toMatchObject({binding_id: binding.id, version_id: version.id});
        expect(projected).not.toHaveProperty("commerce");
        await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
      });
    });
  const qualification = (changes: object = {}, role: keyof typeof tokens = "operator") =>
    request("/operator/workspaces/default/production-market-qualification", role, {
      expected_revision: 0, profile_id: "owned-market", sector: "generic",
      state: "approved", expires_at: now + 600, reason: "Synthetic market evidence reviewed",
      ...changes,
    }, "PUT");
  const rule = (changes: object = {}) => request("/operator/production-standing-rule", "operator", {
    market_profile_id: "owned-market", market, expected_revision: 0, state: "approved",
    expires_at: now + 900, max_grant_seconds: 900, reason: "Synthetic reusable market approval",
    ...changes,
  }, "PUT");
  const suspension = (state: "active" | "suspended", expected_revision: number) =>
    request("/operator/workspaces/default/production-suspension", "operator", {
      expected_revision, state, reason: "Synthetic Operator workspace decision",
    }, "PUT");
  const grant = (candidate: Candidate, changes: object = {}, operation = "request") => {
    const target = candidate.target;
    return request(
      `/workspaces/default/apps/${target.application_id}/production-grants/bindings/${target.binding_id}/publications/${target.publication_id}/${operation}`,
      operation === "request" ? "admin" : "operator",
      {request_id: randomBytes(16).toString("hex"), expected_revision: 0,
        expires_at: now + 300, reason: "Synthetic explicit activation request", ...changes},
    );
  };
  const approved = async () => {
    expect((await qualification()).statusCode).toBe(200);
    expect((await rule()).statusCode).toBe(200);
  };
  const assertAdmitted = (candidate: Candidate) =>
    system.production.executeApprovedPublication(candidate.publication, async () => "admitted");
  const count = async (table: string) => Number((await fixture.pool.query(`SELECT count(*) n FROM ${table}`)).rows[0].n);
  const makeWorker = (pool = fixture.pool, production = system.production) => new MetaWorkflowWorker({
    pool, key, clock: () => time, ingress: webhook,
    runtime, channels, production, managed,
    sender: async (_item, payload, token) => {
      sends.push({text: (payload.text as {body: string}).body, token});
      if (uncertain) return {kind: "unknown"};
      return throttled ? {kind: "rejected", retry_after: 5} :
        {kind: "accepted", provider_id: "wamid.synthetic.reply." + sends.length};
    },
  });

  beforeEach(async () => {
    now = Math.floor(Date.now() / 1000);
    time = now;
    message = 0;
    throttled = false;
    uncertain = false;
    sends = [];
    fixture = await controlSystem();
    for (const migration of [
      "auth/0001_google_sessions", "production/0001_activation", "providers/0001_onboarding",
    ]) await fixture.pool.query(readFileSync(`apps/api/migrations/${migration}.sql`, "utf8"));
    await provisionProductionMarketSchema(fixture.pool, key, "production-market-qualifications-additive-v1");
    await provisionScopedProductionGrantSchema(fixture.pool, "scoped-production-grants-additive-v1");
    await provisionMetaWebhookSchema(fixture.pool, key, "meta-webhook-ingress-additive-v1");
    await provisionMetaWorkflowSchema(fixture.pool, key, "meta-studio-workflow-additive-v1");
    await provisionManagedMetaSchema(fixture.pool, key, "managed-meta-registry-additive-v1");
    await fixture.pool.query(
      "INSERT INTO customer_members(id,customer_id,email,role,identity,created_at) VALUES($1,'default','developer@example.test','admin',$2,$3)",
      ["1".repeat(32), googleIssuer + "|91001", now],
    );
    await fixture.pool.query(
      "INSERT INTO customer_onboarding(customer_id,profile,status,revision,updated_at) VALUES('default',$1,'draft',1,$2)",
      [JSON.stringify(profile), now],
    );
    const approval = {
      revision: 1, state: "approved", reference: "synthetic-external-decision",
      approved_by: "google.90001", approved_at: now - 60, expires_at: now + 1200,
      reason: "Synthetic independent evidence reviewed",
    };
    await fixture.pool.query("INSERT INTO servinexa_production_activations VALUES('default',$1)", [
      JSON.stringify({workspace_approval: approval}),
    ]);
    const store = new PostgresGoogleAuthStore(fixture.pool);
    for (const role of ["admin", "operator"] as const) await store.issue({
      token_hash: createHash("sha256").update(tokens[role]).digest("hex"),
      member_id: role === "admin" ? "1".repeat(32) : null,
      subject: role === "admin" ? "91001" : "90001",
      operator_domain: role === "operator" ? "honestytech.cd" : null,
      created_at: now, expires_at: now + 3600,
    });
    const window = {
      status: "approved" as const, approval_ref: "synthetic-market-approval",
      approved_at: now - 60, expires_at: now + 1000,
    };
    marketDocument = {
      schema_version: 2, assignments: [], profiles: [{
        id: "owned-market", ...window,
        defaults: {
          seller: null, buyer_jurisdiction: "CD", currency: "CDF", minor_unit_exponent: 2,
          fx: null, tax: null, payment_terms: "Owned fixture", eligibility: [market],
          retention_profile_ref: "synthetic-retention",
        },
        invoice: null,
        commercial: {...window, version: "owned-policy", markets: [{...window, ...market}], qualifications: []},
      }],
    };
    const catalog = new CommercialMarketCatalog(marketDocument);
    webhook = {...metaWebhookFixture(), accounts: []};
    config = {
      scopedActivation: true, commercialPolicies: {marketCatalog: catalog},
      managedMeta: {
        schema_version: 1, app_slot: webhook.appSlot, app_id: webhook.appId,
        graph_version: "v27.0", graph_addresses: ["157.240.1.1"], processing_region: market.processing_region,
      },
      google: {
        clientId: "owned.apps.googleusercontent.com", clientSecret: "synthetic-unused-secret",
        redirects: {customer: "https://studio.example.test", operator: "https://admin.example.test"},
        operatorSubjects: ["90001"], operatorDomains: ["honestytech.cd"], sessionSeconds: 300,
      },
      executionKey: key, whatsappKey: randomBytes(32), deployment: "owned-market-fixture",
      database: {host: "database", port: 5432, database: "servinexa_demo", user: "servinexa_demo", password: "synthetic-unused"},
    };
    // The production bootstrap's real sender is deliberately not started.
    // All serving adapters below are real; only the final provider write is replaced.
    system = createProductionPlatform(fixture.pool, config);
    const identity = system.control.options.identity as CustomerControlIdentity;
    admin = await identity.verify(tokens.admin);
    operator = await identity.verify(tokens.operator);
    seed = await fixture.identity.verify(CONTROL_TOKENS.admin);
    providers = new ProviderOnboarding(
      fixture.pool, key, () => time, (actor, client) => identity.revalidate(actor, client),
      (value) => identity.isCredential(value),
    );
    managed = new PostgresManagedMetaRegistry(fixture.pool, webhook.appSlot, webhook.appId, catalog, () => time);
    runtime = createMetaWorkflowRuntime({
      pool: fixture.pool, control: system.control, production: system.production,
      configuration: {schema_version: 1, connections: []}, key, clock: () => time, managed,
    });
    channels = new CanonicalChannels({
      control: system.control, store: new PostgresChannelStore(fixture.pool, "production"),
      clock: () => time, identify: (purpose, value) => digest([purpose, value]).slice(0, 32),
      isCredential: runtime.isCredential, accounts: new Map(),
      provider: {localOnly: true, send: async () => { throw new Error("Manual provider send forbidden"); }},
      production: {
        service: system.production, nativeWhatsApp: runtime.port,
        runtime: new ProductionRuntime(new PostgresInvocationJournal(fixture.pool), key, () => time),
      },
    });
    worker = makeWorker();
    ingress = new PostgresMetaWebhookIngress(
      fixture.pool, webhook, key, () => time, (client, source) => worker.enqueue(client, source), managed,
    );
  });
  afterEach(async () => {
    await system?.app.close();
    await fixture?.app.close();
    await fixture?.pool.end();
  });

  async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
    const client = await fixture.pool.connect();
    try {
      await client.query("BEGIN");
      const value = await work(client);
      await client.query("COMMIT");
      return value;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  async function candidate(registerRoute = true, experience: unknown = definition): Promise<Candidate> {
    const app = await fixture.control.createApplication(seed, "Owned Production menu", "", "production");
    const draft = await fixture.control.saveDraft(seed, app.id, {
      definition: canonicalJson(experience), capabilities: "[]", canvas: {positions: {}, names: {}},
      title: "Synthetic authored menu", base_version: 0,
    });
    const version = await fixture.control.publish(seed, app.id, draft.id, draft.revision);
    const connection = randomBytes(16).toString("hex");
    const asset = () => String(BigInt("0x" + randomBytes(8).toString("hex")) + 1n);
    const account = {
      tenantId: "default", applicationId: app.id, connectionId: connection,
      revision: 2, wabaId: asset(), phoneNumberId: asset(),
    };
    await providers.save(admin, app.id, connection, {
      revision: 0, name: "Owned Meta fixture", provider: "meta_cloud",
      assets: {app_id: webhook.appId, waba_id: account.wabaId, phone_number_id: account.phoneNumberId, graph_version: "v27.0"},
      provider_reference: "synthetic-provider-review", provider_approved: true, expires_at: now + 1000,
    });
    await providers.credential(admin, app.id, connection, 1, "access_token", "synthetic-owned-meta-token");
    if (registerRoute) await transaction((client) => managed.registerRoute(client, account));
    const binding = await channels.bind(admin, app.id, {
      channel: "whatsapp", account_id: connection, version_id: version.id, name: "Owned WhatsApp menu",
    });
    return {
      target: {tenant_id: "default", application_id: app.id, binding_id: binding.id, publication_id: version.id},
      publication: {tenant_id: "default", application_id: app.id, binding, version}, account,
    };
  }
  async function receive(item: Candidate, text = "START", peer = "15550000123") {
    time = Math.max(time, Math.ceil(Date.now() / 1000));
    const value = JSON.parse(metaWebhookBody([item.account], {
      id: "wamid.synthetic." + ++message, text,
    }).toString());
    const event = value.entry[0].changes[0].value.messages[0];
    event.timestamp = String(time);
    event.from = peer;
    const bytes = Buffer.from(JSON.stringify(value));
    await ingress.receive(metaWebhookSignature(webhook, bytes), bytes);
    return bytes;
  }
  const staticConnection = (item: Candidate): MetaWorkflowConnection => ({
    tenant_id: "default", application_id: item.target.application_id,
    provider_connection_id: item.account.connectionId, provider_revision: item.account.revision,
    binding_id: item.target.binding_id, version_id: item.target.publication_id,
    fingerprint: digest({binding: item.publication.binding, version: item.publication.version}),
    market_id: "owned-market", eligibility: market,
    approval_ref: "synthetic-static-approval", approved_at: now - 1, expires_at: now + 500,
    app_id: webhook.appId, waba_id: item.account.wabaId, phone_number_id: item.account.phoneNumberId,
    graph_version: "v27.0", graph_addresses: ["157.240.1.1"], locale: "en",
    integrations: [], grants: [], secrets: [],
  });
  function makeStatic(connections: MetaWorkflowConnection[], catalog: CommercialMarketPolicyCatalog, enabled = true,
    billingAdmission?: ProductionService["billingAdmission"], customerManaged = false) {
    const identity = system.control.options.identity as CustomerControlIdentity;
    const authority = new PostgresProductionGrantAuthority({
      pool: fixture.pool, catalog, clock: () => time, staticConnections: connections, staticAppSlot: webhook.appSlot,
      revalidate: (actor, client) => identity.revalidate(actor, client),
      ...(customerManaged ? {managed: {configuration: config.managedMeta!, registry: managed}} : {}),
    });
    const grants = new ScopedProductionGrantService(
      new PostgresScopedProductionGrantRepository(fixture.pool), authority, () => time,
      {enabled: true, schema_qualified: true},
    );
    const base = system.production;
    const production = new ProductionService(
      base.repository, () => time, base.requirements, base.validateActor, billingAdmission ?? base.billingAdmission, base.isCredential,
      enabled ? scopedProductionAdmission(grants, base.repository as PostgresProductionRepository,
        (actor, client) => identity.revalidate(actor, client), customerManaged ? managed : undefined,
        {appSlot: webhook.appSlot, connections, catalog}) : undefined,
    );
    runtime = createMetaWorkflowRuntime({
      pool: fixture.pool, control: system.control, production, key, clock: () => time, marketCatalog: catalog,
      configuration: {schema_version: 1, connections},
      ...(customerManaged ? {managed} : {}),
    });
    channels = new CanonicalChannels({...channels.options, production: {
      ...channels.options.production!, service: production, nativeWhatsApp: runtime.port,
    }});
    worker = makeWorker(fixture.pool, production);
    return production;
  }
  it.each(["end", "collect"])("retires reconstructible runtimes with %s unexpired sessions without deleting them", async interaction => {
    const item = await candidate();
    await fixture.pool.query(`INSERT INTO connect_bindings
      SELECT (jsonb_populate_record(NULL::connect_bindings, to_jsonb(b)||jsonb_build_object(
        'id',lpad(to_hex(i),32,'0'),
        'account_id',lpad(to_hex(i),32,'0'),
        'document',jsonb_set(jsonb_set(b.document::jsonb,'{id}',to_jsonb(lpad(to_hex(i),32,'0'))),
          '{account_id}',to_jsonb(lpad(to_hex(i),32,'0')))::text))).*
      FROM connect_bindings b CROSS JOIN generate_series(0,127) i WHERE b.id=$1`, [item.target.binding_id]);
    await fixture.pool.query(`INSERT INTO connect_channel_sessions
      SELECT id,id,application_id,tenant_id,$2 FROM connect_bindings
      WHERE application_id=$1 AND id IN (SELECT lpad(to_hex(i),32,'0') FROM generate_series(0,127) i)`,
      [item.target.application_id, canonicalJson({expires_at: time + 604800, last: {interaction: {type: interaction}}})]);
    const cache = createMetaWorkflowRuntime({pool: fixture.pool, control: system.control, production: system.production,
      configuration: {schema_version: 1, connections: []}, key, clock: () => time});
    const connection = (id: number) => ({...staticConnection(item),
      binding_id: id.toString(16).padStart(32, "0"), provider_connection_id: id.toString(16).padStart(32, "0")});
    for (let id = 0; id < 128; id++) await cache.runTurn(connection(id), String(id), async () => undefined);
    await expect(cache.runTurn(connection(128), "next", async () => undefined)).resolves.toBeUndefined();
    expect(() => cache.port.runtime!(connection(0).binding_id)).toThrow();
    expect(await count("connect_channel_sessions")).toBe(128);
  });
  it("denies a sensitive-default WhatsApp successor without replacing its working projection", async () => {
    expect((await qualification()).statusCode).toBe(200);
    const current = await candidate();
    expect((await grant(current)).json()).toMatchObject({outcome: "active"});
    const bad = {...structuredClone(definition), variables: {private_value: {
      type: "string", sensitivity: "sensitive", persistence: "conversation", max_length: 64,
      default: "Synthetic unsupported private default",
    }}};
    const draft = await fixture.control.saveDraft(seed, current.target.application_id, {
      definition: canonicalJson(bad), capabilities: "[]", canvas: {positions: {}, names: {}},
      title: "Unsupported sensitive default", base_version: 1,
    });
    const version = await fixture.control.publish(seed, current.target.application_id, draft.id, draft.revision);
    const binding = await channels.bind(admin, current.target.application_id, {
      channel: "whatsapp", account_id: current.account.connectionId, version_id: version.id, name: "Unsupported successor",
    });
    const successor = {...current, target: {...current.target, binding_id: binding.id, publication_id: version.id},
      publication: {...current.publication, binding, version}};
    expect((await grant(successor)).json()).toMatchObject({outcome: "denied"});
    expect(await managed.connection({tenantId: "default", applicationId: current.target.application_id,
      connectionId: current.account.connectionId})).toMatchObject({version_id: current.target.publication_id});
    expect(await assertAdmitted(current)).toBe("admitted");
  });
  it("switches an authenticated owned USSD service by durable revision, even when successive activations have the same timestamp", async () => {
    const item = await candidate();
    const bindingService = new CanonicalUssd({...fixture.ussd.options, control: system.control, production: {
      authorize: (publication, work) => system.production.executeApprovedPublication(publication, work),
      runtime: () => fixture.ussd.options.runtime,
    }});
    const original = await bindingService.bind(admin, item.target.application_id, {
      service_key: "779", version_id: item.target.publication_id, name: "Owned service",
    });
    const providerId = randomBytes(16).toString("hex");
    await providers.save(admin, item.target.application_id, providerId, {
      revision: 0, name: "Owned carrier", provider: "ussd_xmlrpc", assets: {service_key: "779"},
      provider_reference: "synthetic-carrier-contract", provider_approved: true, expires_at: now + 1000,
    });
    const secret = "synthetic-carrier-" + randomBytes(24).toString("hex");
    await providers.credential(admin, item.target.application_id, providerId, 1, "gateway_secret", secret);
    const ussdMarket = {...market, channel: "ussd", provider: "ussd_xmlrpc"};
    const document = structuredClone(marketDocument);
    document.profiles[0]!.defaults.eligibility = [ussdMarket];
    document.profiles[0]!.commercial!.markets = [{
      ...document.profiles[0]!.commercial!.markets[0]!, ...ussdMarket,
    }];
    const catalog = new CommercialMarketCatalog(document).forAssignment({
      tenant_id: "default", application_id: item.target.application_id, environment: "production",
    }, "owned-market");
    const configuration: NativeUssdConfiguration = {schema_version: 1, connections: [{
      tenant_id: "default", application_id: item.target.application_id, service_key: "779",
      provider_connection_id: providerId, provider_revision: 2,
      binding_id: original.id, version_id: item.target.publication_id,
      fingerprint: digest({binding: original, version: item.publication.version}),
      market_id: "owned-market", eligibility: ussdMarket, approval_ref: "synthetic-shortcode-ownership",
      approved_at: now - 1, expires_at: now + 500, integrations: [{
        tenant_id: "default", capability_id: "removed-sensitive-operation", version: "1",
        integration_revision: "retained-template", capability_digest: "a".repeat(64),
        sensitive_inputs: ["phone"], success_contract: "unused-synthetic-contract",
        egress: {origin: "https://provider.example.com", addresses: ["8.8.8.8"]},
        connector: {name: "Unused approved operation", base_url: "https://provider.example.com",
          auth_type: "none", auth_secret: null, auth_username_secret: null, auth_header: "Authorization",
          auth_location: "header", headers: {}, header_secrets: {}, query_params: {}, timeout_seconds: 5},
      }], grants: [], secrets: [],
    }]};
    const authority = new PostgresProductionGrantAuthority({
      pool: fixture.pool, catalog, clock: () => time, staticConnections: [], nativeUssd: configuration,
      revalidate: (actor, client) => (system.control.options.identity as CustomerControlIdentity).revalidate(actor, client),
    });
    const grants = new ScopedProductionGrantService(new PostgresScopedProductionGrantRepository(fixture.pool),
      authority, () => time, {enabled: true, schema_qualified: true});
    const base = system.production;
    const production = new ProductionService(base.repository, () => time, base.requirements, base.validateActor,
      base.billingAdmission, base.isCredential, scopedProductionAdmission(grants, base.repository as PostgresProductionRepository,
        (actor, client) => (system.control.options.identity as CustomerControlIdentity).revalidate(actor, client)));
    const native = createNativeUssd({pool: fixture.pool, control: system.control, production,
      configuration, key, clock: () => time, marketCatalog: catalog});
    time = Math.max(time, Math.ceil(Date.now() / 1000));
    const target = {...item.target, binding_id: original.id};
    const input = {request_id: randomBytes(16).toString("hex"), expected_revision: 0,
      expires_at: now + 300, reason: "Customer activates their shortcode menu"};
    await expect(grants.change(admin, target, input)).resolves.toMatchObject({outcome: "active", grant: {channel_revision: 1}});
    const originalFields = {SEQUENCE: "0", END_OF_SESSION: "FALSE", LANGUAGE: "ENG",
      SESSION_ID: "owned-original-session", SERVICE_KEY: "779", USSD_BODY: "", MOBILE_NUMBER: "000000079"};
    const firstSession = await native.ussd.process(original.id, originalFields);
    const legacyFields = {...originalFields, SESSION_ID: "owned-legacy-adoption"};
    const legacySession = await native.ussd.process(original.id, legacyFields);
    await fixture.pool.query(
      "UPDATE connect_ussd_sessions SET document=(document::jsonb-'channel_revision')::text WHERE id=$1",
      [legacySession.id],
    );
    await expect(native.ussd.process(original.id, {...legacyFields, SEQUENCE: "1", USSD_BODY: "1"}))
      .resolves.toMatchObject({response: {END_OF_SESSION: "TRUE"}});
    expect(JSON.parse((await fixture.pool.query(
      "SELECT document FROM connect_ussd_sessions WHERE id=$1", [legacySession.id],
    )).rows[0].document)).toMatchObject({channel_revision: 1});
    const appDocument = (await fixture.pool.query(
      "SELECT document FROM studio_applications WHERE id=$1", [target.application_id],
    )).rows[0].document;
    for (const lifecycle of ["archived", "offboarding"]) {
      const app = JSON.parse(appDocument);
      if (lifecycle === "archived") app.status = "archived";
      else app.offboarding = {state: "pending"};
      await fixture.pool.query("UPDATE studio_applications SET document=$2 WHERE id=$1",
        [target.application_id, canonicalJson(app)]);
      const inactive = createNativeUssd({pool: fixture.pool, control: system.control, production,
        configuration, key, clock: () => time, marketCatalog: catalog});
      await expect(inactive.ready()).resolves.toBeUndefined();
      await expect(inactive.ussd.process(original.id, {...originalFields, SESSION_ID: lifecycle + "-session"}))
        .rejects.toMatchObject({code: "NATIVE_USSD_PUBLICATION_CHANGED"});
    }
    await fixture.pool.query("UPDATE studio_applications SET document=$2 WHERE id=$1", [target.application_id, appDocument]);
    const bindingDocument = (await fixture.pool.query(
      "SELECT document FROM connect_bindings WHERE id=$1", [original.id],
    )).rows[0].document;
    await fixture.pool.query("UPDATE connect_bindings SET document=$2 WHERE id=$1",
      [original.id, canonicalJson({...JSON.parse(bindingDocument), name: "Unapproved active binding change"})]);
    await expect(native.ready()).rejects.toMatchObject({code: "NATIVE_USSD_PUBLICATION_CHANGED"});
    await fixture.pool.query("UPDATE connect_bindings SET document=$2 WHERE id=$1", [original.id, bindingDocument]);
    const restarted = createNativeUssd({pool: fixture.pool, control: system.control, production,
      configuration, key, clock: () => time, marketCatalog: catalog});
    await expect(restarted.ussd.inspect(admin, target.application_id, firstSession.id))
      .resolves.toMatchObject({inspection: "protected_session", version_id: target.publication_id, last_sequence: 0});
    const successor = structuredClone(definition);
    successor.messages.start = "Votre nouveau menu.";
    const draft = await fixture.control.saveDraft(seed, target.application_id, {
      definition: canonicalJson(successor), capabilities: "[]", canvas: {positions: {}, names: {}},
      title: "USSD successor", base_version: 1,
    });
    const version = await fixture.control.publish(seed, target.application_id, draft.id, draft.revision);
    const binding = await bindingService.bind(admin, target.application_id, {
      service_key: "779", version_id: version.id, name: "USSD successor",
    });
    const next = {...target, binding_id: binding.id, publication_id: version.id};
    expect((await grants.change(admin, next, {...input, request_id: randomBytes(16).toString("hex")})).outcome)
      .toBe("denied");
    expect((await fixture.pool.query(
      "SELECT publication_id FROM servinexa_ussd_menu_heads WHERE application_id=$1", [target.application_id],
    )).rows).toEqual([{publication_id: target.publication_id}]);
    await expect(native.ussd.process(original.id, {...originalFields, SESSION_ID: "unqualified-successor-session"}))
      .resolves.toMatchObject({response: {USSD_BODY: expect.any(String)}});
    expect((await qualification()).statusCode).toBe(200);
    time = Math.max(time, Math.ceil(Date.now() / 1000));
    await expect(grants.change(admin, next, {...input, expected_revision: 1, request_id: randomBytes(16).toString("hex")}))
      .resolves.toMatchObject({outcome: "active", grant: {channel_revision: 2, updated_at: time}});
    const usageBeforeRetry = await native.ussd.options.store.usage("default", target.application_id);
    await expect(native.ussd.process(original.id, originalFields)).rejects.toMatchObject({code: 409});
    expect(await native.ussd.options.store.usage("default", target.application_id)).toEqual(usageBeforeRetry);
    await expect(native.carrier.verify("Bearer " + secret)).resolves.toBe(original.id);
    const routing = original.id;
    const fields = {SEQUENCE: "0", END_OF_SESSION: "FALSE", LANGUAGE: "ENG",
      SESSION_ID: "owned-new-menu-session", SERVICE_KEY: "779", USSD_BODY: "", MOBILE_NUMBER: "243000000079"};
    await expect(native.ussd.process(routing, fields)).resolves.toMatchObject({
      response: {USSD_BODY: expect.stringContaining("Votre nouveau menu.")},
    });
    const badDefault = {...structuredClone(successor), variables: {private_value: {
      type: "string", sensitivity: "sensitive", persistence: "conversation", max_length: 64,
      default: "Synthetic unsupported private default",
    }}};
    const badDraft = await fixture.control.saveDraft(seed, target.application_id, {
      definition: canonicalJson(badDefault), capabilities: "[]", canvas: {positions: {}, names: {}},
      title: "Unsupported USSD default", base_version: 2,
    });
    const badVersion = await fixture.control.publish(seed, target.application_id, badDraft.id, badDraft.revision);
    const badBinding = await bindingService.bind(admin, target.application_id, {
      service_key: "779", version_id: badVersion.id, name: "Unsupported USSD successor",
    });
    expect((await grants.change(admin, {...target, binding_id: badBinding.id, publication_id: badVersion.id},
      {...input, request_id: randomBytes(16).toString("hex")})).outcome).toBe("denied");
    expect((await fixture.pool.query(
      "SELECT publication_id FROM servinexa_ussd_menu_heads WHERE application_id=$1", [target.application_id],
    )).rows).toEqual([{publication_id: next.publication_id}]);
    const waitingFields = {...fields, SESSION_ID: "owned-waiting-session"};
    const waitingId = native.ussd.options.identify("session", original.id + ":" + waitingFields.SESSION_ID);
    const lock = advisoryLockId("ussd:" + waitingId).toString();
    const locker = await fixture.pool.connect();
    let waiting: Promise<unknown> | undefined;
    try {
      await locker.query("SELECT pg_advisory_lock($1::bigint)", [lock]);
      waiting = native.ussd.process(routing, waitingFields);
      await vi.waitFor(async () => expect((await fixture.pool.query(
        "SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT pg_advisory_lock(%'",
      )).rows.length).toBeGreaterThan(0), {timeout: 1500});
      await expect(grants.change(operator, target, {...input, request_id: randomBytes(16).toString("hex"),
        expected_revision: 1}, "approve")).resolves.toMatchObject({outcome: "active", grant: {channel_revision: 3}});
      const rejection = expect(waiting).rejects.toMatchObject({code: "NATIVE_USSD_PUBLICATION_CHANGED"});
      await locker.query("SELECT pg_advisory_unlock($1::bigint)", [lock]);
      await rejection;
    } finally {
      await locker.query("SELECT pg_advisory_unlock($1::bigint)", [lock]);
      locker.release();
      await waiting?.catch(() => undefined);
    }
    expect((await fixture.pool.query("SELECT 1 FROM connect_ussd_sessions WHERE id=$1", [waitingId])).rows).toEqual([]);
    await expect(native.ussd.process(routing, originalFields)).resolves.toEqual(firstSession);
    const originalSession = (await fixture.pool.query(
      "SELECT document FROM connect_ussd_sessions WHERE id=$1", [firstSession.id],
    )).rows[0].document;
    expect(JSON.parse(originalSession)).toMatchObject({channel_revision: 1});
    const rolledBack = createNativeUssd({pool: fixture.pool, control: system.control, production,
      configuration, key, clock: () => time, marketCatalog: catalog});
    await expect(rolledBack.ussd.process(routing, originalFields)).resolves.toEqual(firstSession);
    const usageBeforeStaleTurn = await native.ussd.options.store.usage("default", target.application_id);
    await expect(rolledBack.ussd.process(routing, {...originalFields, SEQUENCE: "1", USSD_BODY: "1"}))
      .rejects.toMatchObject({code: 409});
    expect(await native.ussd.options.store.usage("default", target.application_id)).toEqual(usageBeforeStaleTurn);
    expect((await fixture.pool.query("SELECT document FROM connect_ussd_sessions WHERE id=$1", [firstSession.id]))
      .rows[0].document).toBe(originalSession);
    const freshSession = await native.ussd.process(routing, {...originalFields, SESSION_ID: "owned-rollback-session"});
    expect(JSON.parse((await fixture.pool.query(
      "SELECT document FROM connect_ussd_sessions WHERE id=$1", [freshSession.id],
    )).rows[0].document)).toMatchObject({channel_revision: 3});
    await expect(native.ussd.process(routing, {...originalFields, SESSION_ID: "owned-rollback-session", SEQUENCE: "1", USSD_BODY: "1"}))
      .resolves.toMatchObject({response: {END_OF_SESSION: "TRUE"}});
    await expect(grants.change(operator, next, {...input, request_id: randomBytes(16).toString("hex"),
      expected_revision: 2}, "approve")).resolves.toMatchObject({outcome: "active", grant: {channel_revision: 4}});
    await system.control.lifecycle.change(admin, target.application_id, {version_id: next.publication_id,
      revision: 0, state: "unpublished", reason: "Withdraw selected successor"});
    await expect(native.ready()).resolves.toBeUndefined();
    await expect(native.ussd.process(routing, {...fields, SESSION_ID: "unpublished-menu-session"}))
      .rejects.toMatchObject({code: "APP_UNPUBLISHED"});
    await system.control.lifecycle.change(admin, target.application_id, {version_id: next.publication_id,
      revision: 1, state: "active", reason: "Restore selected successor"});
    expect((await grants.change(admin, next, {...input, request_id: randomBytes(16).toString("hex"),
      expected_revision: 3, expires_at: now + 700})).outcome).toBe("denied");
    await expect(native.ready()).resolves.toBeUndefined();
    await expect(native.ussd.process(routing, {...fields, SESSION_ID: "denied-menu-session"}))
      .rejects.toMatchObject({code: "NATIVE_USSD_PUBLICATION_CHANGED"});
    expect((await grants.change(admin, next, {...input, request_id: randomBytes(16).toString("hex"),
      expected_revision: 4})).outcome).toBe("active");
    await grants.change(operator, next, {...input, request_id: randomBytes(16).toString("hex"), expected_revision: 5}, "revoke");
    await expect(native.ready()).resolves.toBeUndefined();
    await expect(native.ussd.process(routing, {...fields, SESSION_ID: "revoked-menu-session"}))
      .rejects.toMatchObject({code: "NATIVE_USSD_PUBLICATION_CHANGED"});
    await fixture.pool.query(`UPDATE servinexa_production_scoped_grants SET document=document-'operator_revoked'
      WHERE tenant_id='default' AND application_id=$1 AND binding_id=$2 AND publication_id=$3`,
    [next.application_id, next.binding_id, next.publication_id]);
    expect((await grants.change(admin, target, {...input, request_id: randomBytes(16).toString("hex"), expected_revision: 2})).blockers)
      .toContain("OPERATOR_REVOKED");
    const revoked = (await fixture.pool.query(
      "SELECT * FROM servinexa_production_scoped_grants WHERE binding_id=$1", [next.binding_id],
    )).rows;
    await system.control.lifecycle.change(admin, target.application_id, {version_id: next.publication_id,
      revision: 2, state: "unpublished", reason: "Retire revoked successor"});
    const cleared = await grants.change(operator, target, {...input, request_id: randomBytes(16).toString("hex"),
      expected_revision: 3, reason: "Approve eligible replacement and clear channel restriction"}, "approve");
    expect(cleared.outcome).toBe("active");
    expect((await fixture.pool.query(
      "SELECT * FROM servinexa_production_scoped_grants WHERE binding_id=$1", [next.binding_id],
    )).rows).toEqual(revoked);
    expect((await fixture.pool.query(
      "SELECT restricted,decision_id FROM servinexa_channel_controls WHERE channel='ussd'",
    )).rows).toEqual([{restricted: false, decision_id: cleared.id}]);
    expect((await grants.change(admin, target, {...input, request_id: randomBytes(16).toString("hex"),
      expected_revision: 4})).outcome).toBe("active");
    await expect(native.ussd.process(routing, {...fields, SESSION_ID: "restored-channel-session"})).resolves
      .toMatchObject({response: {USSD_BODY: expect.any(String)}});
    const unsupportedCapability = {
      id: "unapproved.read", contract_version: "1.0",
      inputs: {type: "object", properties: {}, required: [], additionalProperties: false},
      outputs: {type: "object", properties: {}, required: [], additionalProperties: false},
      execution: {kind: "generic_operation", operation_id: "unapproved.read", operation_version: "1.0"},
      policy: {effect: "read", risk: "R0", confirmation_required: false},
    };
    const unsupportedDraft = await fixture.control.saveDraft(seed, target.application_id, {
      definition: canonicalJson(definition), capabilities: canonicalJson([unsupportedCapability]),
      canvas: {positions: {}, names: {}}, title: "Unsupported successor", base_version: badVersion.version,
    });
    const unsupportedVersion = await fixture.control.publish(seed, target.application_id,
      unsupportedDraft.id, unsupportedDraft.revision);
    const unsupportedBinding = await bindingService.bind(admin, target.application_id, {
      service_key: "779", version_id: unsupportedVersion.id, name: "Unsupported successor",
    });
    const unsupportedTarget = {...target, binding_id: unsupportedBinding.id, publication_id: unsupportedVersion.id};
    expect((await grants.change(operator, unsupportedTarget, {...input,
      request_id: randomBytes(16).toString("hex")}, "approve")).outcome).toBe("denied");
    await expect(native.ready()).resolves.toBeUndefined();
    const privateDefinition = {...structuredClone(definition), entry: "collect",
      variables: {entry_value: {type: "string", sensitivity: "sensitive", persistence: "conversation", max_length: 64}},
      nodes: {end: definition.nodes.end, collect: {type: "collect", message: "start", variable: "entry_value", next: "end"}}};
    const privateDraft = await fixture.control.saveDraft(seed, target.application_id, {
      definition: canonicalJson(privateDefinition), capabilities: "[]", canvas: {positions: {}, names: {}},
      title: "Protected collect without executor", base_version: unsupportedVersion.version,
    });
    const privateVersion = await fixture.control.publish(seed, target.application_id, privateDraft.id, privateDraft.revision);
    const privateBinding = await bindingService.bind(admin, target.application_id, {
      service_key: "779", version_id: privateVersion.id, name: "Protected collect",
    });
    const privateTarget = {...target, binding_id: privateBinding.id, publication_id: privateVersion.id};
    expect((await grants.change(admin, privateTarget, {...input,
      request_id: randomBytes(16).toString("hex")})).outcome).toBe("active");
    const privateFields = {...fields, SESSION_ID: "private-collect-session", MOBILE_NUMBER: "000000079"};
    const collecting = await native.ussd.process(routing, privateFields);
    const privateHead = (await fixture.pool.query(
      "SELECT channel_revision FROM servinexa_ussd_menu_heads WHERE application_id=$1", [target.application_id],
    )).rows[0].channel_revision;
    expect((await grants.change(admin, privateTarget, {...input, expected_revision: 1,
      expires_at: now + 350, request_id: randomBytes(16).toString("hex")}))).toMatchObject({
        outcome: "active", grant: {channel_revision: privateHead},
      });
    const renewedNative = createNativeUssd({pool: fixture.pool, control: system.control, production,
      configuration, key, clock: () => time, marketCatalog: catalog});
    await expect(renewedNative.ussd.process(routing, privateFields)).resolves.toEqual(collecting);
    const privateValue = "synthetic-private-collect-value";
    await renewedNative.ussd.process(routing, {...privateFields, SEQUENCE: "1", USSD_BODY: privateValue});
    const retained = (await fixture.pool.query(
      "SELECT document FROM connect_ussd_sessions WHERE id=$1", [collecting.id],
    )).rows;
    expect(JSON.stringify(retained)).not.toContain(privateValue);
    expect(JSON.stringify((await fixture.pool.query(
      "SELECT state FROM runtime_conversations WHERE tenant_id='default'",
    )).rows)).not.toContain(privateValue);
    const withoutIntegrations = structuredClone(configuration);
    withoutIntegrations.connections[0]!.integrations = [];
    const privacyAuthority = new PostgresProductionGrantAuthority({
      pool: fixture.pool, catalog, clock: () => time, staticConnections: [], nativeUssd: withoutIntegrations,
      revalidate: (actor, client) => (system.control.options.identity as CustomerControlIdentity).revalidate(actor, client),
    });
    const privacyGrants = new ScopedProductionGrantService(new PostgresScopedProductionGrantRepository(fixture.pool),
      privacyAuthority, () => time, {enabled: true, schema_qualified: true});
    const protectedHead = (await fixture.pool.query(
      "SELECT * FROM servinexa_ussd_menu_heads WHERE application_id=$1", [target.application_id],
    )).rows;
    const publicTargets: ScopedProductionTarget[] = [];
    let privacyVersion = privateVersion.version;
    for (const name of ["entry_value", "renamed_value"]) {
      const publicDefinition = {...privateDefinition,
        variables: {[name]: {...privateDefinition.variables.entry_value, sensitivity: "public"}},
        nodes: {...privateDefinition.nodes, collect: {...privateDefinition.nodes.collect, variable: name}}};
      const saved = await fixture.control.saveDraft(seed, target.application_id, {
        definition: canonicalJson(publicDefinition), capabilities: "[]", canvas: {positions: {}, names: {}},
        title: "Reject privacy downgrade", base_version: privacyVersion,
      });
      const version = await fixture.control.publish(seed, target.application_id, saved.id, saved.revision);
      privacyVersion = version.version;
      const binding = await bindingService.bind(admin, target.application_id, {
        service_key: "779", version_id: version.id, name: "Public downgrade",
      });
      const publicTarget = {...target, binding_id: binding.id, publication_id: version.id};
      publicTargets.push(publicTarget);
      expect((await privacyGrants.change(admin, publicTarget, {...input,
        request_id: randomBytes(16).toString("hex")})).outcome).toBe("denied");
    }
    expect((await fixture.pool.query(
      "SELECT * FROM servinexa_ussd_menu_heads WHERE application_id=$1", [target.application_id],
    )).rows).toEqual(protectedHead);
    await renewedNative.ussd.process(routing, {...privateFields, SESSION_ID: "retained-private-policy"});
    const safeDraft = await fixture.control.saveDraft(seed, target.application_id, {
      definition: canonicalJson(definition), capabilities: "[]", canvas: {positions: {}, names: {}},
      title: "No collect successor", base_version: privacyVersion,
    });
    const safeVersion = await fixture.control.publish(seed, target.application_id, safeDraft.id, safeDraft.revision);
    const safeBinding = await bindingService.bind(admin, target.application_id, {
      service_key: "779", version_id: safeVersion.id, name: "No collect successor",
    });
    const safeTarget = {...target, binding_id: safeBinding.id, publication_id: safeVersion.id};
    expect((await privacyGrants.change(admin, safeTarget, {...input,
      request_id: randomBytes(16).toString("hex")})).outcome).toBe("active");
    for (const publicTarget of publicTargets)
      expect((await privacyGrants.change(admin, publicTarget, {...input, expected_revision: 1,
        request_id: randomBytes(16).toString("hex")})).outcome).toBe("denied");
    const privacyProduction = new ProductionService(base.repository, () => time, base.requirements, base.validateActor,
      base.billingAdmission, base.isCredential, scopedProductionAdmission(privacyGrants, base.repository as PostgresProductionRepository,
        (actor, client) => (system.control.options.identity as CustomerControlIdentity).revalidate(actor, client)));
    const privacyNative = createNativeUssd({pool: fixture.pool, control: system.control, production: privacyProduction,
      configuration: withoutIntegrations, key, clock: () => time, marketCatalog: catalog});
    await privacyNative.ready();
    expect(privateChannelRuntime(privacyNative.ussd.options.production!.runtime(safeBinding.id))).toBe(true);
    const originalRevision = (await fixture.pool.query(
      "SELECT revision FROM servinexa_production_scoped_grants WHERE binding_id=$1", [original.id],
    )).rows[0].revision;
    expect((await grants.change(admin, target, {...input, expected_revision: originalRevision,
      request_id: randomBytes(16).toString("hex")})).outcome).toBe("active");
    await native.ready();
    expect(privateChannelRuntime(native.ussd.options.production!.runtime(original.id))).toBe(true);
    expect((await grants.change(admin, privateTarget, {...input, expected_revision: 2,
      request_id: randomBytes(16).toString("hex")})).outcome).toBe("active");
    let presentationVersion = safeVersion.version;
    for (const [index, character] of ["x", "y"].entries()) {
      const large = {...definition, variables: Object.fromEntries(Array.from({length: 34}, (_, variable) => [
        "budget_" + variable, {type: "string", max_length: 4096, sensitivity: "public",
          persistence: "conversation", default: character.repeat(4096)},
      ]))};
      const saved = await fixture.control.saveDraft(seed, target.application_id, {
        definition: canonicalJson(large), capabilities: "[]", canvas: {positions: {}, names: {}},
        title: "Bounded privacy snapshot", base_version: presentationVersion,
      });
      const version = await fixture.control.publish(seed, target.application_id, saved.id, saved.revision);
      presentationVersion = version.version;
      const binding = await bindingService.bind(admin, target.application_id, {
        service_key: "779", version_id: version.id, name: "Bounded snapshot",
      });
      const before = (await fixture.pool.query(
        "SELECT * FROM servinexa_ussd_menu_heads WHERE application_id=$1", [target.application_id],
      )).rows;
      const decision = await grants.change(admin, {...target, binding_id: binding.id, publication_id: version.id},
        {...input, request_id: randomBytes(16).toString("hex")});
      expect(decision.outcome).toBe(index === 0 ? "active" : "denied");
      if (index === 1) {
        expect(decision.blockers).toContain("PRIVACY_POLICY_LIMIT_EXCEEDED");
        expect((await fixture.pool.query(
          "SELECT * FROM servinexa_ussd_menu_heads WHERE application_id=$1", [target.application_id],
        )).rows).toEqual(before);
      }
      await expect(native.ready()).resolves.toBeUndefined();
    }
    expect((await grants.change(admin, privateTarget, {...input, expected_revision: 3,
      request_id: randomBytes(16).toString("hex")})).outcome).toBe("active");
    const selected = (await fixture.pool.query(
      "SELECT * FROM servinexa_ussd_menu_heads WHERE tenant_id='default' AND application_id=$1",
      [target.application_id],
    )).rows;
    const boundedCollect = {...privateDefinition, variables: {entry_value: {
      ...privateDefinition.variables.entry_value, min_length: 256, max_length: 300,
    }}};
    const incompatible = [
      {...boundedCollect, variables: {entry_value: {...boundedCollect.variables.entry_value, min_length: 257}}},
      {...boundedCollect, nodes: {...boundedCollect.nodes, collect: {
        ...boundedCollect.nodes.collect, validation: {min_length: 257},
      }}},
      {...structuredClone(definition), schema_version: "1.2", variables: {body: {
        type: "string", sensitivity: "public", persistence: "conversation",
        max_length: 300, default: "x".repeat(300),
      }}, messages: {...definition.messages, start: "{body}".repeat(16)}},
    ];
    const listDefinition = {...structuredClone(definition), schema_version: "1.3",
      messages: {...definition.messages, start: "x".repeat(400)},
      variables: {
        selected: {type: "string", max_length: 120, sensitivity: "public", persistence: "conversation"},
        entries: {type: "array", items: {type: "string", maxLength: 120}, max_items: 30,
          sensitivity: "public", persistence: "conversation",
          default: Array.from({length: 30}, (_, index) => String(index).padEnd(120, "x"))},
      },
      nodes: {...definition.nodes, start: {type: "menu", message: "start", choices: [], list: {
        variable: "entries", selected_variable: "selected", target: "end", empty_target: "end",
      }}},
    };
    for (const [index, source] of [...incompatible, {...incompatible[2]!, schema_version: "1.3"}, listDefinition].entries()) {
      const saved = await fixture.control.saveDraft(seed, target.application_id, {
        definition: canonicalJson(source), capabilities: "[]", canvas: {positions: {}, names: {}},
        title: "Incompatible USSD presentation", base_version: presentationVersion,
      });
      const version = await fixture.control.publish(seed, target.application_id, saved.id, saved.revision);
      presentationVersion = version.version;
      const binding = await bindingService.bind(admin, target.application_id, {
        service_key: "779", version_id: version.id, name: "Incompatible USSD presentation",
      });
      expect((await grants.change(index === 1 ? operator : admin,
        {...target, binding_id: binding.id, publication_id: version.id}, {
          ...input, request_id: randomBytes(16).toString("hex"),
        }, index === 1 ? "approve" : "request")).outcome).toBe("denied");
      expect((await fixture.pool.query(
        "SELECT * FROM servinexa_ussd_menu_heads WHERE tenant_id='default' AND application_id=$1",
        [target.application_id],
      )).rows).toEqual(selected);
    }
    const boundedDraft = await fixture.control.saveDraft(seed, target.application_id, {
      definition: canonicalJson(boundedCollect), capabilities: "[]", canvas: {positions: {}, names: {}},
      title: "Carrier input boundary", base_version: presentationVersion,
    });
    const boundedVersion = await fixture.control.publish(seed, target.application_id, boundedDraft.id, boundedDraft.revision);
    const boundedBinding = await bindingService.bind(admin, target.application_id, {
      service_key: "779", version_id: boundedVersion.id, name: "Carrier input boundary",
    });
    expect((await grants.change(admin, {...target, binding_id: boundedBinding.id, publication_id: boundedVersion.id},
      {...input, request_id: randomBytes(16).toString("hex")})).outcome).toBe("active");
    const boundedFields = {...privateFields, SESSION_ID: "bounded-private-collect"};
    await native.ussd.process(routing, boundedFields);
    await expect(native.ussd.process(routing, {...boundedFields, SEQUENCE: "1", USSD_BODY: "z".repeat(256)}))
      .resolves.toMatchObject({response: {END_OF_SESSION: "TRUE"}});
    expect((await qualification({state: "revoked", expected_revision: 1})).statusCode).toBe(200);
    time = Math.max(time, Math.ceil(Date.now() / 1000));
    await expect(native.ussd.process(routing, {...fields, SESSION_ID: "revoked-market-session"})).rejects.toThrow();
  });
  it("lets the verified phone owner switch and roll back immutable menus without repeated Operator decisions", async () => {
    expect((await qualification()).statusCode).toBe(200);
    const first = await candidate();
    expect((await grant(first)).json()).toMatchObject({outcome: "active", grant: {authorization: "channel_owner"}});
    const nextDefinition = structuredClone(definition);
    nextDefinition.default_locale = "fr";
    nextDefinition.messages.start = "Choisissez votre demande.";
    const draft = await fixture.control.saveDraft(seed, first.target.application_id, {
      definition: canonicalJson(nextDefinition), capabilities: "[]", canvas: {positions: {}, names: {}},
      title: "French successor", base_version: 1,
    });
    const version = await fixture.control.publish(seed, first.target.application_id, draft.id, draft.revision);
    const binding = await channels.bind(admin, first.target.application_id, {
      channel: "whatsapp", account_id: first.account.connectionId, version_id: version.id, name: "French menu",
    });
    const next: Candidate = {account: first.account,
      target: {...first.target, binding_id: binding.id, publication_id: version.id},
      publication: {...first.publication, binding, version},
    };
    expect((await grant(next)).json()).toMatchObject({outcome: "active", grant: {authorization: "channel_owner"}});
    await receive(next);
    expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
    expect(sends.at(-1)!.text).toContain("Choisissez votre demande.");
    expect((await grant(first, {expected_revision: 1})).json()).toMatchObject({outcome: "active"});
    await receive(first, "START", "15550000999");
    expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
    expect(sends.at(-1)!.text).toContain("Choose your synthetic request.");
    expect(await count("studio_versions")).toBe(2);
  });
  it("serves a capability-free mixed public and private menu without treating its own policy as a downgrade", async () => {
    expect((await qualification()).statusCode).toBe(200);
    const first = await candidate();
    const mixed = {...structuredClone(definition), entry: "public_collect", variables: {
      contact: {type: "string", sensitivity: "public", persistence: "conversation", max_length: 64},
      private_value: {type: "string", sensitivity: "sensitive", persistence: "conversation", max_length: 64},
    }, nodes: {end: definition.nodes.end,
      public_collect: {type: "collect", message: "start", variable: "contact", next: "private_collect"},
      private_collect: {type: "collect", message: "start", variable: "private_value", next: "end"},
    }};
    const draft = await fixture.control.saveDraft(seed, first.target.application_id, {
      definition: canonicalJson(mixed), capabilities: "[]", canvas: {positions: {}, names: {}},
      title: "Mixed privacy", base_version: 1,
    });
    const version = await fixture.control.publish(seed, first.target.application_id, draft.id, draft.revision);
    const binding = await channels.bind(admin, first.target.application_id, {
      channel: "whatsapp", account_id: first.account.connectionId, version_id: version.id, name: "Mixed privacy",
    });
    const next: Candidate = {account: first.account, target: {...first.target,
      binding_id: binding.id, publication_id: version.id}, publication: {...first.publication, binding, version}};
    expect((await grant(next)).json()).toMatchObject({outcome: "active"});
    expect((await managed.connection(first.account))!.privacy_inputs).toEqual([{
      publication_digest: digest(JSON.parse(version.definition)), fields: ["private_value"],
    }]);
    ingress = new PostgresMetaWebhookIngress(fixture.pool, webhook, key, () => time,
      (client, source) => worker.enqueue(client, source), managed,
      (client, source, payload) => worker.protectIngress(client, source, payload));
    for (const value of ["START", "synthetic-public-contact", "synthetic-mixed-private-value"]) {
      time += 1;
      await receive(next, value);
      expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
    }
    const state = JSON.stringify((await fixture.pool.query<{id: string; state: string}>(
      "SELECT id,state FROM runtime_conversations WHERE tenant_id='default'",
    )).rows.map(row => retainedJournalFallback(new PrivateJournalValues(key), row.id, "state", row.state)));
    expect(state).toContain("synthetic-public-contact");
    expect(state).not.toContain("synthetic-mixed-private-value");
    time += 1;
    await receive(next, "START", "15550000999");
    expect(await worker.runOnce()).toMatchObject({accepted: 1});
    const edited = structuredClone(mixed);
    edited.messages.end = "Edited mixed menu end";
    const editedDraft = await fixture.control.saveDraft(seed, first.target.application_id, {
      definition: canonicalJson(edited), capabilities: "[]", canvas: {positions: {}, names: {}},
      title: "Mixed privacy edit", base_version: version.version,
    });
    const editedVersion = await fixture.control.publish(seed, first.target.application_id, editedDraft.id, editedDraft.revision);
    const editedBinding = await channels.bind(admin, first.target.application_id, {
      channel: "whatsapp", account_id: first.account.connectionId, version_id: editedVersion.id, name: "Mixed privacy edit",
    });
    const successor = {...next, target: {...next.target, binding_id: editedBinding.id, publication_id: editedVersion.id},
      publication: {...next.publication, binding: editedBinding, version: editedVersion}};
    expect((await grant(successor)).json()).toMatchObject({outcome: "active"});
    time += 1;
    await receive(successor, "START", "15550000888");
    expect(await worker.runOnce()).toMatchObject({accepted: 1});
  });
  it.each(["list", "assign", "assign_from"] as const)(
    "rejects public %s menu destinations while an older private menu remains live", async kind => {
      expect((await qualification()).statusCode).toBe(200);
      const first = await candidate();
      const connection = staticConnection(first);
      const catalog = config.commercialPolicies!.marketCatalog!.forAssignment!(
        {tenant_id: "default", application_id: first.target.application_id, environment: "production"}, "owned-market");
      const authority = new PostgresProductionGrantAuthority({
        pool: fixture.pool, catalog, clock: () => time, staticConnections: [connection], staticAppSlot: webhook.appSlot,
        managed: {configuration: config.managedMeta!, registry: managed},
        revalidate: (actor, client) => (system.control.options.identity as CustomerControlIdentity).revalidate(actor, client),
      });
      const service = new ScopedProductionGrantService(new PostgresScopedProductionGrantRepository(fixture.pool),
        authority, () => time, {enabled: true, schema_qualified: true});
      let baseVersion = 1;
      const publish = async (source: unknown): Promise<Candidate> => {
        const saved = await fixture.control.saveDraft(seed, first.target.application_id, {
          definition: canonicalJson(source), capabilities: "[]",
          canvas: {positions: {}, names: {}}, title: "Retained menu writes", base_version: baseVersion,
        });
        const version = await fixture.control.publish(seed, first.target.application_id, saved.id, saved.revision);
        baseVersion = version.version;
        const binding = await channels.bind(admin, first.target.application_id, {
          channel: "whatsapp", account_id: first.account.connectionId, version_id: version.id, name: "Retained menu writes",
        });
        return {...first, target: {...first.target, binding_id: binding.id, publication_id: version.id},
          publication: {...first.publication, binding, version}};
      };
      const change = (item: Candidate) => {
        time = Math.max(time, Math.ceil(Date.now() / 1000));
        return service.change(admin, item.target, {
          request_id: randomBytes(16).toString("hex"), expected_revision: 0,
          expires_at: now + 300, reason: "Owner changes approved menu destinations",
        });
      };
      const privateDefinition = {...definition, schema_version: "1.3", variables: {
        private_value: {type: "string", max_length: 64, sensitivity: "sensitive", persistence: "conversation"},
        source: {type: "string", max_length: 64, sensitivity: "public", persistence: "conversation", default: "Synthetic value"},
        entries: {type: "array", items: {type: "string", maxLength: 64}, max_items: 4,
          sensitivity: "public", persistence: "conversation", default: ["Synthetic value"]},
      }, nodes: {end: definition.nodes.end, start: {type: "menu", message: "start",
        choices: kind === "list" ? [] : [{id: "choose", label: "Choose", target: "end",
          [kind]: {private_value: kind === "assign" ? "Synthetic value" : "source"}}],
        ...(kind === "list" ? {list: {
          variable: "entries", selected_variable: "private_value", target: "end", empty_target: "end",
        }} : {}),
      }}};
      const privateMenu = await publish(privateDefinition);
      expect((await change(privateMenu)).outcome).toBe("active");
      await fixture.pool.query("INSERT INTO connect_channel_sessions VALUES($1,$2,$3,'default',$4)",
        [randomBytes(16).toString("hex"), privateMenu.target.binding_id, first.target.application_id,
          canonicalJson({expires_at: now + 600, last: {interaction: {type: "input"}}})]);
      const noWrite = await publish(definition);
      expect((await change(noWrite)).outcome).toBe("active");
      for (const variable of ["private_value", "renamed_value"]) {
        const source = JSON.parse(canonicalJson(privateDefinition));
        source.variables[variable] = {...source.variables.private_value, sensitivity: "public"};
        if (kind === "list") source.nodes.start.list.selected_variable = variable;
        else source.nodes.start.choices[0][kind] = {[variable]: kind === "assign" ? "Synthetic value" : "source"};
        const publicMenu = await publish(source);
        expect((await change(publicMenu)).outcome).toBe("denied");
        expect(await managed.connection(first.account)).toMatchObject({version_id: noWrite.target.publication_id});
      }
    },
  );
  it.each([false, true])("retains older sensitive output authority across an action-free menu, pending=%s", async pending => {
    expect((await qualification()).statusCode).toBe(200);
    const first = await candidate();
    const capability = {
      id: "owned.result", contract_version: "1.0",
      inputs: {type: "object", properties: {}, required: [], additionalProperties: false},
      outputs: {type: "object", properties: {result: {type: "string", maxLength: 64}},
        required: ["result"], additionalProperties: false},
      execution: {kind: "generic_operation", operation_id: "owned.result", operation_version: "1.0"},
      policy: {effect: "read", risk: "R0", confirmation_required: false},
    };
    const connection = staticConnection(first);
    connection.integrations = [{
      tenant_id: "default", capability_id: capability.id, version: capability.contract_version,
      integration_revision: "approved-output-operation", capability_digest: digest(capability),
      success_contract: "synthetic-output-contract", egress: {origin: "https://provider.example.com", addresses: ["8.8.8.8"]},
      connector: {name: "Approved output operation", base_url: "https://provider.example.com", auth_type: "none",
        auth_secret: null, auth_username_secret: null, auth_header: "Authorization", auth_location: "header",
        headers: {}, header_secrets: {}, query_params: {}, timeout_seconds: 5},
    }];
    connection.grants = [{capability_id: capability.id, version: capability.contract_version,
      permission: "owned.result", risks: ["R0"]}];
    const catalog = config.commercialPolicies!.marketCatalog!.forAssignment!(
      {tenant_id: "default", application_id: first.target.application_id, environment: "production"}, "owned-market");
    const authority = new PostgresProductionGrantAuthority({
      pool: fixture.pool, catalog, clock: () => time, staticConnections: [connection], staticAppSlot: webhook.appSlot,
      managed: {configuration: config.managedMeta!, registry: managed},
      revalidate: (actor, client) => (system.control.options.identity as CustomerControlIdentity).revalidate(actor, client),
    });
    const service = new ScopedProductionGrantService(new PostgresScopedProductionGrantRepository(fixture.pool),
      authority, () => time, {enabled: true, schema_qualified: true});
    let baseVersion = 1;
    const publish = async (source: unknown, capabilities: unknown[]): Promise<Candidate> => {
      const saved = await fixture.control.saveDraft(seed, first.target.application_id, {
        definition: canonicalJson(source), capabilities: canonicalJson(capabilities),
        canvas: {positions: {}, names: {}}, title: "Retained output policy", base_version: baseVersion,
      });
      const version = await fixture.control.publish(seed, first.target.application_id, saved.id, saved.revision);
      baseVersion = version.version;
      const binding = await channels.bind(admin, first.target.application_id, {
        channel: "whatsapp", account_id: first.account.connectionId, version_id: version.id, name: "Retained output policy",
      });
      return {...first, target: {...first.target, binding_id: binding.id, publication_id: version.id},
        publication: {...first.publication, binding, version}};
    };
    const change = (item: Candidate) => {
      time = Math.max(time, Math.ceil(Date.now() / 1000));
      return service.change(admin, item.target, {
        request_id: randomBytes(16).toString("hex"), expected_revision: 0,
        expires_at: now + 300, reason: "Owner changes approved output menu",
      });
    };
    const privateDefinition = {...definition, entry: "read", variables: {
      private_result: {type: "string", max_length: 64, sensitivity: "sensitive", persistence: "conversation"},
    }, capability_refs: {read: {id: capability.id, version: capability.contract_version}},
    nodes: {end: definition.nodes.end, read: {type: "action", message: "start", capability: "read",
      inputs: {}, outputs: {result: "private_result"}, authorization: {permission: "owned.result"},
      confirmation_required: false, success: "end", failure: "end"}}};
    const privateMenu = await publish(privateDefinition, [capability]);
    const privateDecision = await change(privateMenu);
    expect(privateDecision.outcome, canonicalJson(privateDecision)).toBe("active");
    const session = randomBytes(16).toString("hex");
    await fixture.pool.query("INSERT INTO connect_channel_sessions VALUES($1,$2,$3,'default',$4)",
      [session, privateMenu.target.binding_id, first.target.application_id,
        canonicalJson({expires_at: now + 600, last: {interaction: {type: "input"}}})]);
    const noAction = await publish(definition, []);
    expect((await change(noAction)).outcome).toBe("active");
    if (pending) {
      await fixture.pool.query("UPDATE connect_channel_sessions SET document=$2 WHERE id=$1",
        [session, canonicalJson({expires_at: now + 600, last: {interaction: {type: "end"}}})]);
      time += 1;
      await receive(noAction);
      expect((await fixture.pool.query(
        "SELECT 1 FROM servinexa_meta_workflow_queue WHERE connection_id=$1 AND state='pending'",
        [first.account.connectionId],
      )).rows).toHaveLength(1);
    }
    const publicDefinition = {...privateDefinition, variables: {
      public_result: {...privateDefinition.variables.private_result, sensitivity: "public"},
    }, nodes: {...privateDefinition.nodes, read: {...privateDefinition.nodes.read, outputs: {result: "public_result"}}}};
    const publicMenu = await publish(publicDefinition, [capability]);
    expect((await change(publicMenu)).outcome).toBe("denied");
    expect(await managed.connection(first.account)).toMatchObject({version_id: noAction.target.publication_id});
  });
  it("retains authenticated status callbacks after the managed menu is revoked", async () => {
    expect((await qualification()).statusCode).toBe(200);
    const item = await candidate();
    expect((await grant(item)).json()).toMatchObject({outcome: "active"});
    ingress = new PostgresMetaWebhookIngress(fixture.pool, webhook, key, () => time,
      (client, source) => worker.enqueue(client, source), managed,
      (client, source, payload) => worker.protectIngress(client, source, payload));
    expect((await grant(item, {expected_revision: 1}, "revoke")).json()).toMatchObject({outcome: "revoked"});
    expect(await managed.hasBinding(item.account)).toBe(true);
    expect(await managed.connection(item.account)).toBeUndefined();
    const bytes = metaWebhookBody([item.account], {id: "wamid.previous-send", status: "delivered"});
    await ingress.receive(metaWebhookSignature(webhook, bytes), bytes);
    const stored = (await fixture.pool.query(
      "SELECT payload,event_key FROM servinexa_meta_webhook_inbox WHERE connection_id=$1", [item.account.connectionId],
    )).rows[0];
    const payload = new MetaProtection(key).open<string>("webhook-ingress.payload.v1:" +
      canonicalJson([webhook.appSlot, "default", item.target.application_id, item.account.connectionId, stored.event_key]), stored.payload);
    expect(payload).toContain("delivered");
    expect(payload).not.toContain("protected_input_dropped");
  });
  it("uses the immutable transfer destination for owner activation and managed routing", async () => {
    expect((await qualification()).statusCode).toBe(200);
    const source = await candidate(false), destination = await candidate(false);
    destination.account.wabaId = source.account.wabaId;
    destination.account.phoneNumberId = source.account.phoneNumberId;
    await fixture.pool.query(`UPDATE servinexa_provider_connections SET
      document=jsonb_set(jsonb_set(document,'{assets,waba_id}',to_jsonb($2::text)),
        '{assets,phone_number_id}',to_jsonb($3::text)) WHERE id=$1`,
    [destination.account.connectionId, source.account.wabaId, source.account.phoneNumberId]);
    await fixture.pool.query("INSERT INTO servinexa_meta_webhook_accounts VALUES($1,$2,'default')",
      [webhook.appId, source.account.wabaId]);
    await fixture.pool.query("INSERT INTO servinexa_meta_webhook_routes VALUES($1,$2,$3,'default',$4,$5)",
      [webhook.appId, source.account.wabaId, source.account.phoneNumberId,
        source.account.applicationId, source.account.connectionId]);
    await fixture.pool.query(readFileSync("apps/api/migrations/meta-number-transfer/0001_transfer.sql", "utf8"));
    const manifest = metaNumberTransferManifest({
      schema_version: 1, purpose: "meta-number-transfer", deployment: "servinexa-demo-owned",
      appSlot: webhook.appSlot, appId: webhook.appId, source: source.account, destination: destination.account,
      sourceProviderDigest: "a".repeat(64), destinationProviderDigest: "b".repeat(64),
      destinationBinding: {bindingId: destination.target.binding_id, versionId: destination.target.publication_id,
        fingerprint: digest({binding: destination.publication.binding, version: destination.publication.version})},
      approval: {reference: "owned-completed-transfer", approvedAt: now - 60, expiresAt: now + 60},
      minimumHeadroom: {events: 1, bytes: 1},
    });
    await fixture.pool.query(`INSERT INTO servinexa_meta_number_transfers VALUES
      ($1,$2,$3,$4,'default',$5,$6,$7,$8,$9,$10,$11,$12,0,0)`,
    [source.account.phoneNumberId, webhook.appId, source.account.wabaId, webhook.appSlot,
      source.target.application_id, source.account.connectionId, destination.target.application_id,
      destination.account.connectionId, manifest, digest(manifest), "c".repeat(64), now]);
    const transfers = new PostgresMetaNumberTransfers(fixture.pool, key, () => time);
    const registry = new PostgresManagedMetaRegistry(fixture.pool, webhook.appSlot, webhook.appId,
      config.commercialPolicies!.marketCatalog!, () => time, [destination.account], transfers);
    const connection = staticConnection(destination);
    const catalog = config.commercialPolicies!.marketCatalog!.forAssignment!(
      {tenant_id: "default", application_id: destination.target.application_id, environment: "production"}, "owned-market");
    const authority = (numberTransfers?: PostgresMetaNumberTransfers, fixed = connection) =>
      new PostgresProductionGrantAuthority({
        pool: fixture.pool, catalog, clock: () => time, staticConnections: [fixed],
        staticAppSlot: webhook.appSlot, ...(numberTransfers ? {numberTransfers} : {}),
        managed: {configuration: config.managedMeta!, registry},
        revalidate: (actor, client) => (system.control.options.identity as CustomerControlIdentity).revalidate(actor, client),
      });
    const repository = new PostgresScopedProductionGrantRepository(fixture.pool);
    const immutableBefore = (await fixture.pool.query("SELECT * FROM servinexa_meta_webhook_routes ORDER BY phone_number_id")).rows;
    const unrestrictedRegistry = new PostgresManagedMetaRegistry(fixture.pool, webhook.appSlot, webhook.appId,
      config.commercialPolicies!.marketCatalog!, () => time, [], transfers);
    await expect(transaction(client => unrestrictedRegistry.registerRoute(client, source.account)))
      .rejects.toMatchObject({code: "META_ROUTE_OWNERSHIP_CONFLICT"});
    await expect(repository.guard("default", tx => authority().context(destination.target, tx)))
      .resolves.toMatchObject({customer_owned: false});
    const service = new ScopedProductionGrantService(repository, authority(transfers), () => time,
      {enabled: true, schema_qualified: true});
    time = Math.max(time, Math.ceil(Date.now() / 1000));
    const decision = await service.change(admin, destination.target, {
      request_id: randomBytes(16).toString("hex"), expected_revision: 0, expires_at: now + 300,
      reason: "Verified transfer owner selects an approved menu",
    });
    expect(decision).toMatchObject({outcome: "active", grant: {authorization: "channel_owner"}});
    expect(await registry.connection(destination.account)).toMatchObject({version_id: destination.target.publication_id});
    expect((await fixture.pool.query("SELECT * FROM servinexa_meta_webhook_routes ORDER BY phone_number_id")).rows)
      .toEqual(immutableBefore);
    await expect(transaction(client => registry.registerRoute(client, {...destination.account,
      applicationId: source.account.applicationId}))).rejects.toMatchObject({code: "META_STATIC_ACCOUNT_MIGRATION_REQUIRED"});
  });
  it.each([false, true])("preserves static takeover fences and Graph pins, rejecting unsupported commerce=%s", async commerce => {
    expect((await rule()).statusCode).toBe(200);
    const item = await candidate(false);
    const connection = staticConnection(item);
    connection.graph_version = "v25.0";
    connection.graph_addresses = ["8.8.8.8"];
    if (commerce) connection.commerce = {catalog_id: "12345", accept_order_requests: true, manage_availability: true,
      presentations: {browse: {type: "catalog"}}};
    await fixture.pool.query(`UPDATE servinexa_provider_connections
      SET document=jsonb_set(document,'{assets,graph_version}','"v25.0"'::jsonb)
      WHERE tenant_id='default' AND application_id=$1 AND id=$2`, [item.target.application_id, item.account.connectionId]);
    const catalog = config.commercialPolicies!.marketCatalog!.forAssignment!(
      {tenant_id: "default", application_id: item.target.application_id, environment: "production"}, "owned-market");
    const production = makeStatic([connection], catalog, true, undefined, true);
    const identity = system.control.options.identity as CustomerControlIdentity;
    const authority = new PostgresProductionGrantAuthority({
      pool: fixture.pool, catalog, clock: () => time, staticConnections: [connection], staticAppSlot: webhook.appSlot,
      managed: {configuration: config.managedMeta!, registry: managed},
      revalidate: (actor, client) => identity.revalidate(actor, client),
    });
    const grants = new ScopedProductionGrantService(new PostgresScopedProductionGrantRepository(fixture.pool),
      authority, () => time, {enabled: true, schema_qualified: true});
    time = Math.max(time, Math.ceil(Date.now() / 1000));
    expect((await grants.change(operator, item.target, {request_id: randomBytes(16).toString("hex"),
      expected_revision: 0, expires_at: now + 300, reason: "Configured static channel before first webhook"}, "approve")))
      .toMatchObject({outcome: "active", blockers: []});
    await transaction(client => managed.registerRoute(client, item.account));
    await receive(item);
    await fixture.pool.query(`INSERT INTO servinexa_meta_workflow_outbox
      (app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,scope_digest,payload,state,received_at)
      SELECT app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,$2,
        'synthetic old queued output','queued',$3 FROM servinexa_meta_workflow_queue WHERE connection_id=$1`,
    [item.account.connectionId, "a".repeat(64), time]);
    const nextDefinition = structuredClone(definition);
    nextDefinition.messages.start = "Customer replacement menu.";
    const draft = await fixture.control.saveDraft(seed, item.target.application_id, {
      definition: canonicalJson(nextDefinition), capabilities: "[]", canvas: {positions: {}, names: {}},
      title: "Customer replacement", base_version: 1,
    });
    const version = await fixture.control.publish(seed, item.target.application_id, draft.id, draft.revision);
    const binding = await channels.bind(admin, item.target.application_id, {
      channel: "whatsapp", account_id: item.account.connectionId, version_id: version.id, name: "Replacement",
    });
    const next: Candidate = {account: item.account, target: {...item.target, binding_id: binding.id, publication_id: version.id},
      publication: {...item.publication, binding, version}};
    const input = {request_id: randomBytes(16).toString("hex"), expected_revision: 0,
      expires_at: now + 300, reason: "Owner changes their menu"};
    if (!commerce) {
      const staticOnly = new PostgresProductionGrantAuthority({
        pool: fixture.pool, catalog, clock: () => time, staticConnections: [connection], staticAppSlot: webhook.appSlot,
        revalidate: (actor, client) => identity.revalidate(actor, client),
      });
      const unsupported = new ScopedProductionGrantService(new PostgresScopedProductionGrantRepository(fixture.pool),
        staticOnly, () => time, {enabled: true, schema_qualified: true});
      await expect(unsupported.change(operator, next.target, {...input, request_id: randomBytes(16).toString("hex")}, "approve"))
        .rejects.toMatchObject({code: "MARKET_QUALIFICATION_REQUIRED"});
      expect((await grants.change(admin, next.target, input)).outcome).toBe("denied");
      expect(await managed.hasBinding({tenantId: "default", applicationId: item.target.application_id,
        connectionId: item.account.connectionId})).toBe(false);
      expect((await fixture.pool.query(
        "SELECT state FROM servinexa_meta_workflow_queue WHERE connection_id=$1", [item.account.connectionId],
      )).rows).toEqual([{state: "pending"}]);
      expect((await fixture.pool.query(
        "SELECT state FROM servinexa_meta_workflow_outbox WHERE connection_id=$1", [item.account.connectionId],
      )).rows).toEqual([{state: "queued"}]);
      input.expected_revision = 1;
      input.request_id = randomBytes(16).toString("hex");
    }
    expect((await qualification()).statusCode).toBe(200);
    time = Math.max(time, Math.ceil(Date.now() / 1000));
    const changed = await grants.change(admin, next.target, input);
    if (commerce) {
      expect(changed.outcome).toBe("denied");
      expect((await fixture.pool.query(
        "SELECT state FROM servinexa_meta_workflow_queue WHERE connection_id=$1", [item.account.connectionId],
      )).rows).toEqual([{state: "pending"}]);
      expect((await fixture.pool.query(
        "SELECT state FROM servinexa_meta_workflow_outbox WHERE connection_id=$1", [item.account.connectionId],
      )).rows).toEqual([{state: "queued"}]);
      expect(await managed.hasBinding({tenantId: "default", applicationId: item.target.application_id,
        connectionId: item.account.connectionId})).toBe(false);
      return;
    }
    expect(changed.outcome).toBe("active");
    const projection = (await fixture.pool.query(
      "SELECT configuration FROM servinexa_managed_meta_bindings WHERE tenant_id='default' AND application_id=$1 AND connection_id=$2",
      [item.target.application_id, item.account.connectionId],
    )).rows;
    const oversizedDefinition = {...structuredClone(definition), schema_version: "1.3",
      variables: {body: {type: "string", max_length: 300, default: "x".repeat(300),
        sensitivity: "public", persistence: "conversation"}},
      messages: {...definition.messages, start: "{body}".repeat(16)},
    };
    const oversizedDraft = await fixture.control.saveDraft(seed, item.target.application_id, {
      definition: canonicalJson(oversizedDefinition), capabilities: "[]", canvas: {positions: {}, names: {}},
      title: "Oversized WhatsApp successor", base_version: version.version,
    });
    const oversizedVersion = await fixture.control.publish(seed, item.target.application_id, oversizedDraft.id, oversizedDraft.revision);
    const oversizedBinding = await channels.bind(admin, item.target.application_id, {
      channel: "whatsapp", account_id: item.account.connectionId, version_id: oversizedVersion.id, name: "Oversized successor",
    });
    for (const [revision, actor] of [admin, operator].entries()) {
      expect((await grants.change(actor, {...next.target, binding_id: oversizedBinding.id, publication_id: oversizedVersion.id},
        {...input, expected_revision: revision, request_id: randomBytes(16).toString("hex")},
        revision ? "approve" : "request")).outcome).toBe("denied");
      expect((await fixture.pool.query(
        "SELECT configuration FROM servinexa_managed_meta_bindings WHERE tenant_id='default' AND application_id=$1 AND connection_id=$2",
        [item.target.application_id, item.account.connectionId],
      )).rows).toEqual(projection);
    }
    await expect(production.executeApprovedPublication(next.publication, async () => "retained-menu"))
      .resolves.toBe("retained-menu");
    expect((await fixture.pool.query(
      "SELECT state FROM servinexa_meta_workflow_queue WHERE connection_id=$1", [item.account.connectionId],
    )).rows).toEqual([{state: "quarantined"}]);
    expect((await fixture.pool.query(
      "SELECT state FROM servinexa_meta_workflow_outbox WHERE connection_id=$1", [item.account.connectionId],
    )).rows).toEqual([{state: "failed"}]);
    await receive(next);
    expect(await worker.runOnce()).toMatchObject({accepted: 1});
    expect(sends.at(-1)!.text).toContain("Customer replacement menu.");
    await grants.change(operator, next.target, {...input, request_id: randomBytes(16).toString("hex"),
      expected_revision: changed.grant!.revision}, "revoke");
    const sent = sends.length;
    await receive(item, "START", "15550000888");
    expect(await worker.runOnce()).toMatchObject({accepted: 0});
    expect(sends.length).toBe(sent);
    await expect(production.executeApprovedPublication(next.publication, async () => "should-not-run"))
      .rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
  });
  it.each([true, false])("preserves managed collect privacy independently of executor integrations, explicit policy=%s", async explicit => {
    await approved();
    const item = await candidate(false), connection = staticConnection(item);
    connection.integrations = [{
      tenant_id: "default", capability_id: "removed-sensitive-operation", version: "1",
      integration_revision: "retained-template", capability_digest: "a".repeat(64), sensitive_inputs: ["pin"],
      success_contract: "unused-synthetic-contract",
      egress: {origin: "https://provider.example.com", addresses: ["8.8.8.8"]},
      connector: {name: "Unused approved operation", base_url: "https://provider.example.com",
        auth_type: "none", auth_secret: null, auth_username_secret: null, auth_header: "Authorization",
        auth_location: "header", headers: {}, header_secrets: {}, query_params: {}, timeout_seconds: 5},
    }];
    const explicitPolicy = {publication_digest: digest(JSON.parse(item.publication.version.definition)), fields: ["policy_only"]};
    const policies = [explicitPolicy, ...Array.from({length: 63}, (_, id) => ({
      publication_digest: (id + 1).toString(16).padStart(64, "0"), fields: ["retained_policy_" + id],
    }))];
    if (explicit) connection.privacy_inputs = policies;
    const retainedPolicies = explicit ? policies : [{capability_digest: "a".repeat(64), fields: ["pin"]}];
    const catalog = config.commercialPolicies!.marketCatalog!.forAssignment!(
      {tenant_id: "default", application_id: item.target.application_id, environment: "production"}, "owned-market");
    makeStatic([connection], catalog, true, undefined, true);
    const authority = new PostgresProductionGrantAuthority({
      pool: fixture.pool, catalog, clock: () => time, staticConnections: [connection], staticAppSlot: webhook.appSlot,
      managed: {configuration: config.managedMeta!, registry: managed},
      revalidate: (actor, client) => (system.control.options.identity as CustomerControlIdentity).revalidate(actor, client),
    });
    const grants = new ScopedProductionGrantService(new PostgresScopedProductionGrantRepository(fixture.pool),
      authority, () => time, {enabled: true, schema_qualified: true});
    time = Math.max(time, Math.ceil(Date.now() / 1000));
    const input = {request_id: randomBytes(16).toString("hex"), expected_revision: 0,
      expires_at: now + 300, reason: "Owned static channel"};
    expect((await grants.change(operator, item.target, input, "approve")).outcome).toBe("active");
    await transaction(client => managed.registerRoute(client, item.account));
    expect((await grants.change(admin, item.target, {...input, expected_revision: 1,
      request_id: randomBytes(16).toString("hex")})).outcome).toBe("active");
    expect(await managed.connection(item.account)).toMatchObject({privacy_inputs: retainedPolicies});
    ingress = new PostgresMetaWebhookIngress(fixture.pool, webhook, key, () => time,
      (client, source) => worker.enqueue(client, source), managed,
      (client, source, payload) => worker.protectIngress(client, source, payload));
    const policyValue = "synthetic-explicit-policy-input";
    await receive(item, policyValue);
    const stored = (await fixture.pool.query(
      "SELECT event_key,payload FROM servinexa_meta_webhook_inbox WHERE connection_id=$1", [item.account.connectionId],
    )).rows[0];
    const durableOnly = new MetaProtection(key).open<string>("webhook-ingress.payload.v1:" +
      canonicalJson([webhook.appSlot, "default", item.target.application_id, item.account.connectionId, stored.event_key]), stored.payload);
    expect(JSON.parse(durableOnly)).toHaveProperty("protected_input");
    expect(durableOnly).not.toContain(policyValue);
    expect(await worker.runOnce()).toMatchObject({accepted: 1});
    const unsupportedCapability = {
      id: "unapproved.read", contract_version: "1.0",
      inputs: {type: "object", properties: {}, required: [], additionalProperties: false},
      outputs: {type: "object", properties: {}, required: [], additionalProperties: false},
      execution: {kind: "generic_operation", operation_id: "unapproved.read", operation_version: "1.0"},
      policy: {effect: "read", risk: "R0", confirmation_required: false},
    };
    const unsupportedDraft = await fixture.control.saveDraft(seed, item.target.application_id, {
      definition: canonicalJson(definition), capabilities: canonicalJson([unsupportedCapability]),
      canvas: {positions: {}, names: {}}, title: "Unsupported successor", base_version: 1,
    });
    const unsupportedVersion = await fixture.control.publish(seed, item.target.application_id,
      unsupportedDraft.id, unsupportedDraft.revision);
    const unsupportedBinding = await channels.bind(admin, item.target.application_id, {
      channel: "whatsapp", account_id: item.account.connectionId, version_id: unsupportedVersion.id, name: "Unsupported",
    });
    expect((await grants.change(operator, {...item.target, binding_id: unsupportedBinding.id,
      publication_id: unsupportedVersion.id}, {...input, request_id: randomBytes(16).toString("hex")}, "approve")).outcome)
      .toBe("denied");
    expect(await managed.connection(item.account)).toMatchObject({version_id: item.target.publication_id});
    const privateDefinition = {...structuredClone(definition), entry: "collect",
      variables: {entry_value: {type: "string", sensitivity: "sensitive", persistence: "conversation", max_length: 64}},
      nodes: {end: definition.nodes.end, collect: {type: "collect", message: "start", variable: "entry_value", next: "end"}}};
    const saved = await fixture.control.saveDraft(seed, item.target.application_id, {
      definition: canonicalJson(privateDefinition), capabilities: "[]", canvas: {positions: {}, names: {}},
      title: "Protected successor", base_version: 2,
    });
    const version = await fixture.control.publish(seed, item.target.application_id, saved.id, saved.revision);
    const binding = await channels.bind(admin, item.target.application_id, {
      channel: "whatsapp", account_id: item.account.connectionId, version_id: version.id, name: "Protected successor",
    });
    const next: Candidate = {account: item.account, target: {...item.target, binding_id: binding.id, publication_id: version.id},
      publication: {...item.publication, binding, version}};
    expect((await grants.change(admin, next.target, {...input,
      request_id: randomBytes(16).toString("hex")})).outcome).toBe("active");
    const projection = await managed.connection(item.account);
    expect(projection).toMatchObject({integrations: [], privacy_inputs: [
      ...(explicit ? policies : []),
      {capability_digest: "a".repeat(64), fields: ["pin"]},
      {publication_digest: digest(JSON.parse(version.definition)), fields: ["entry_value"]},
    ]});
    expect((await grants.menuSelections(admin, next.target.tenant_id, next.target.application_id)).items)
      .toContainEqual({channel: "whatsapp", provider_connection_id: item.account.connectionId,
        binding_id: binding.id, publication_id: version.id});
    const downgraded = {...privateDefinition,
      variables: {renamed_input: {...privateDefinition.variables.entry_value, sensitivity: "public"}},
      nodes: {...privateDefinition.nodes, collect: {...privateDefinition.nodes.collect, variable: "renamed_input"}},
    };
    const downgradedDraft = await fixture.control.saveDraft(seed, item.target.application_id, {
      definition: canonicalJson(downgraded), capabilities: "[]", canvas: {positions: {}, names: {}},
      title: "Public PIN downgrade", base_version: version.version,
    });
    const downgradedVersion = await fixture.control.publish(seed, item.target.application_id, downgradedDraft.id, downgradedDraft.revision);
    const downgradedBinding = await channels.bind(admin, item.target.application_id, {
      channel: "whatsapp", account_id: item.account.connectionId, version_id: downgradedVersion.id, name: "Public PIN downgrade",
    });
    for (const [revision, actor] of [admin, operator].entries()) {
      expect((await grants.change(actor, {...next.target, binding_id: downgradedBinding.id, publication_id: downgradedVersion.id},
        {...input, expected_revision: revision, request_id: randomBytes(16).toString("hex")},
        revision ? "approve" : "request")).outcome).toBe("denied");
      expect(await managed.connection(item.account)).toEqual(projection);
    }
    for (const [sourceIndex, staticConnections] of [[{...connection, integrations: [], privacy_inputs: retainedPolicies}], []].entries()) {
      const retainedAuthority = new PostgresProductionGrantAuthority({
        pool: fixture.pool, catalog, clock: () => time, staticConnections, staticAppSlot: webhook.appSlot,
        managed: {configuration: config.managedMeta!, registry: managed},
        revalidate: (actor, client) => (system.control.options.identity as CustomerControlIdentity).revalidate(actor, client),
      });
      const retainedGrants = new ScopedProductionGrantService(new PostgresScopedProductionGrantRepository(fixture.pool),
        retainedAuthority, () => time, {enabled: true, schema_qualified: true});
      for (const [revision, actor] of [admin, operator].entries()) {
        expect((await retainedGrants.change(actor,
          {...next.target, binding_id: downgradedBinding.id, publication_id: downgradedVersion.id},
          {...input, expected_revision: 2 + sourceIndex * 2 + revision, request_id: randomBytes(16).toString("hex")},
          revision ? "approve" : "request"))).toMatchObject({
            outcome: "denied", blockers: expect.arrayContaining(["PUBLICATION_CHANGED"]),
          });
        expect(await managed.connection(item.account)).toEqual(projection);
      }
    }
    ingress = new PostgresMetaWebhookIngress(fixture.pool, webhook, key, () => time,
      (client, source) => worker.enqueue(client, source), managed,
      (client, source, payload) => worker.protectIngress(client, source, payload));
    await receive(next);
    expect(await worker.runOnce()).toMatchObject({accepted: 1});
    const privateValue = "synthetic-private-managed-value";
    await receive(next, privateValue);
    vi.spyOn(runtime, "runTurn").mockRejectedValueOnce(new ControlRejected(503, "META_WORKFLOW_RUNTIME_CAPACITY"));
    expect(await worker.runOnce()).toMatchObject({accepted: 0});
    expect((await fixture.pool.query(
      "SELECT state,code FROM servinexa_meta_workflow_queue WHERE state='pending'",
    )).rows).toEqual([{state: "pending", code: "META_WORKFLOW_RUNTIME_CAPACITY"}]);
    time += 31;
    expect(await worker.runOnce()).toMatchObject({accepted: 1});
    expect(JSON.stringify((await fixture.pool.query(
      "SELECT state FROM runtime_conversations WHERE tenant_id='default'",
    )).rows)).not.toContain(privateValue);
    time += 1;
    await receive(next, "START", "15550000888");
    expect(await worker.runOnce()).toMatchObject({accepted: 1});
    expect(JSON.parse((await fixture.pool.query(
      "SELECT document FROM connect_channel_sessions WHERE binding_id=$1 ORDER BY id", [binding.id],
    )).rows.find(row => JSON.parse(row.document).last.interaction.type === "collect").document).last.interaction.type)
      .toBe("collect");
    expect((await grants.change(admin, item.target, {...input, expected_revision: 2,
      request_id: randomBytes(16).toString("hex")})).outcome).toBe("active");
    expect(await managed.connection(item.account)).toMatchObject({privacy_inputs: projection!.privacy_inputs});
    time += 1;
    const lateValue = "synthetic-sensitive-reply-after-menu-switch";
    await receive(item, lateValue, "15550000888");
    const late = (await fixture.pool.query(
      "SELECT event_key,payload FROM servinexa_meta_webhook_inbox WHERE connection_id=$1 AND received_at=$2",
      [item.account.connectionId, time],
    )).rows[0];
    const lateDurable = new MetaProtection(key).open<string>("webhook-ingress.payload.v1:" +
      canonicalJson([webhook.appSlot, "default", item.target.application_id, item.account.connectionId, late.event_key]), late.payload);
    expect(JSON.parse(lateDurable)).toHaveProperty("protected_input");
    expect(lateDurable).not.toContain(lateValue);
  });
  it.each(["policies", "fields"])("records a clear denial when projected privacy exceeds the %s budget", async mode => {
    await approved();
    const item = await candidate(false, {...structuredClone(definition), variables: {private_value: {
      type: "string", sensitivity: "sensitive", persistence: "conversation", max_length: 64,
    }}}), connection = staticConnection(item);
    connection.privacy_inputs = mode === "policies" ? Array.from({length: 129}, (_, id) => ({
      publication_digest: (id + 1).toString(16).padStart(64, "0"), fields: ["retained"],
    })) : [{publication_digest: "a".repeat(64), fields: Array.from({length: 18688}, (_, id) => "field_" + id)}];
    const catalog = config.commercialPolicies!.marketCatalog!.forAssignment!(
      {tenant_id: "default", application_id: item.target.application_id, environment: "production"}, "owned-market");
    const production = makeStatic([connection], catalog, true, undefined, true);
    const authority = new PostgresProductionGrantAuthority({
      pool: fixture.pool, catalog, clock: () => time, staticConnections: [connection], staticAppSlot: webhook.appSlot,
      managed: {configuration: config.managedMeta!, registry: managed},
      revalidate: (actor, client) => (system.control.options.identity as CustomerControlIdentity).revalidate(actor, client),
    });
    const grants = new ScopedProductionGrantService(new PostgresScopedProductionGrantRepository(fixture.pool),
      authority, () => time, {enabled: true, schema_qualified: true});
    time = Math.max(time, Math.ceil(Date.now() / 1000));
    const input = {request_id: randomBytes(16).toString("hex"), expected_revision: 0,
      expires_at: now + 300, reason: "Privacy budget fixture"};
    expect((await grants.change(operator, item.target, input, "approve")).outcome).toBe("active");
    await transaction(client => managed.registerRoute(client, item.account));
    await expect(production.executeApprovedPublication(item.publication, async () => "admitted"))
      .resolves.toBe("admitted");
    const draft = await fixture.control.saveDraft(seed, item.target.application_id, {
      definition: canonicalJson({...structuredClone(definition), variables: {private_value: {
        type: "string", sensitivity: "sensitive", persistence: "conversation", max_length: 64,
      }}}), capabilities: "[]", canvas: {positions: {}, names: {}}, title: "Budget successor", base_version: 1,
    });
    const version = await fixture.control.publish(seed, item.target.application_id, draft.id, draft.revision);
    const binding = await channels.bind(admin, item.target.application_id, {
      channel: "whatsapp", account_id: item.account.connectionId, version_id: version.id, name: "Budget successor",
    });
    expect(await grants.change(admin, {...item.target, binding_id: binding.id, publication_id: version.id}, {
      ...input, request_id: randomBytes(16).toString("hex"),
    })).toMatchObject({outcome: "denied", blockers: ["PRIVACY_POLICY_LIMIT_EXCEEDED"]});
    expect(await managed.hasBinding(item.account)).toBe(false);
    expect((await fixture.pool.query(
      "SELECT state FROM servinexa_production_scoped_grants WHERE binding_id=$1", [item.target.binding_id],
    )).rows).toEqual([{state: "active"}]);
  });
  it("retires historical publication policies while retaining live and pending sensitive replies", async () => {
    await approved();
    const first = await candidate();
    ingress = new PostgresMetaWebhookIngress(fixture.pool, webhook, key, () => time,
      (client, source) => worker.enqueue(client, source), managed,
      (client, source, payload) => worker.protectIngress(client, source, payload));
    let base = 1;
    const publish = async (): Promise<Candidate> => {
      const source = {...structuredClone(definition), entry: "collect", messages: {
        ...definition.messages, start: "Synthetic private revision " + base,
      }, variables: {entry_value: {
        type: "string", sensitivity: "sensitive", persistence: "conversation", max_length: 64,
      }}, nodes: {end: definition.nodes.end,
        collect: {type: "collect", message: "start", variable: "entry_value", next: "end"}}};
      const draft = await fixture.control.saveDraft(seed, first.target.application_id, {
        definition: canonicalJson(source), capabilities: "[]", canvas: {positions: {}, names: {}},
        title: "Private revision", base_version: base,
      });
      const version = await fixture.control.publish(seed, first.target.application_id, draft.id, draft.revision);
      base = version.version;
      const binding = await channels.bind(admin, first.target.application_id, {
        channel: "whatsapp", account_id: first.account.connectionId, version_id: version.id, name: "Private revision",
      });
      const next = {account: first.account, target: {...first.target,
        binding_id: binding.id, publication_id: version.id},
      publication: {...first.publication, binding, version}};
      expect((await grant(next)).json()).toMatchObject({outcome: "active"});
      return next;
    };
    const privateMenu = await publish();
    const livePolicy = digest(JSON.parse(privateMenu.publication.version.definition));
    await receive(privateMenu);
    expect(await worker.runOnce()).toMatchObject({accepted: 1});
    for (let index = 0; index < 130; index++) {
      await publish();
      const policies = (await managed.connection(first.account))!.privacy_inputs!;
      expect(policies).toHaveLength(2);
      expect(policies).toContainEqual({publication_digest: livePolicy, fields: ["entry_value"]});
    }
    await fixture.pool.query(
      "UPDATE connect_channel_sessions SET document=jsonb_set(document::jsonb,'{expires_at}',to_jsonb($2::integer))::text WHERE binding_id=$1",
      [privateMenu.target.binding_id, now - 1],
    );
    await receive(privateMenu, "synthetic-pending-private-reply");
    await publish();
    expect((await managed.connection(first.account))!.privacy_inputs)
      .toContainEqual({publication_digest: livePolicy, fields: ["entry_value"]});
    expect((await fixture.pool.query(
      "SELECT state FROM servinexa_meta_workflow_queue WHERE connection_id=$1 ORDER BY ordinal",
      [first.account.connectionId],
    )).rows.at(-1)).toEqual({state: "quarantined"});
    await publish();
    expect((await managed.connection(first.account))!.privacy_inputs).toHaveLength(1);
    expect((await fixture.pool.query(
      "SELECT count(*)::integer n FROM connect_channel_sessions WHERE binding_id=$1",
      [privateMenu.target.binding_id],
    )).rows).toEqual([{n: 1}]);
  }, 120_000);
  it("returns authenticated scoped disabled commerce status for managed-only connections without commerce tables", async () => {
    const item = await candidate();
    const url = `/connect/apps/${item.target.application_id}/providers/${item.account.connectionId}/commerce`;
    await fixture.pool.query("ALTER TABLE servinexa_meta_commerce_requests RENAME TO owned_hidden_commerce_requests");
    try {
      expect((await request(url, "admin")).json()).toEqual({
        binding: {configured: false, can_save: false, proposal: null, has_active_binding: false,
          context: {provider_revision: item.account.revision, app_id: webhook.appId,
            waba_id: item.account.wabaId, phone_number_id: item.account.phoneNumberId, graph_version: "v27.0"}},
        configured: false, has_requests: false, catalog_id: null,
        accepts_order_requests: false, checkout_configured: false, availability_configured: false,
        settings_configured: false, settings_write_configured: false,
        settings_context: {phone_number_id: item.account.phoneNumberId, provider_revision: item.account.revision},
        settings_history: {items: [], total: 0},
        settings_observations: {items: [], total: 0},
      });
      expect((await system.app.inject({url: "/control/api" + url})).statusCode).toBe(401);
      expect((await request(url.replace(item.target.application_id, "0".repeat(32)), "admin")).statusCode).toBe(404);
      const catalog = await request(url + "/catalog", "admin", {confirmProviderCalls: true});
      expect(catalog.statusCode).toBe(503);
      expect(catalog.json()).toMatchObject({error: "META_COMMERCE_DISABLED"});
    } finally {
      await fixture.pool.query("ALTER TABLE owned_hidden_commerce_requests RENAME TO servinexa_meta_commerce_requests");
    }
  });
  it("keeps authored native node IDs after an approved phone-verification projection", async () => {
    await approved();
    const item = await candidate();
    await system.production.change(operator,"default",{
      revision:0,state:"active",reason:"Owned legacy publication approval",
      evidence_ref:"synthetic-legacy-decision",expires_at:now+300,
      grants:[{binding_id:item.target.binding_id,version_id:item.target.publication_id}],
    });
    const connection=staticConnection(item);
    const catalog=config.commercialPolicies!.marketCatalog!.forAssignment!(
      {tenant_id:"default",application_id:item.target.application_id,environment:"production"},"owned-market");
    makeStatic([connection],catalog);
    await receive(item);
    const first=await worker.runOnce();
    expect(first,JSON.stringify((await fixture.pool.query("SELECT state,code,input_configuration_digest FROM servinexa_meta_workflow_queue")).rows))
      .toMatchObject({processed:1,accepted:1});
    await fixture.pool.query(
      `UPDATE connect_channel_sessions SET document=jsonb_set(document::jsonb,'{phone_verification}',$2::jsonb)::text
       WHERE application_id=$1`,
      [item.target.application_id,JSON.stringify({request:"owned-already-verified",revision:1,step:"approved",
        expires_at:time+300,attempts:0})],
    );
    await receive(item,"1");
    expect(await worker.runOnce()).toMatchObject({processed:1,accepted:1});
    const session=JSON.parse((await fixture.pool.query(
      "SELECT document FROM connect_channel_sessions WHERE application_id=$1",[item.target.application_id],
    )).rows[0].document);
    expect(session.last.node_id).toBe("end");
    expect(metaCommerceMessage({catalog_id:"12345",accept_order_requests:true,presentations:{end:{type:"catalog"}}},
      session.last,"en",()=>"" )).toMatchObject({type:"interactive",interactive:{type:"catalog_message"}});
  });
  it("admits carts on an existing conversation after billing admission closes but rejects a new peer", async () => {
    await approved();
    const item=await candidate();
    await system.production.change(operator,"default",{
      revision:0,state:"active",reason:"Owned legacy publication approval",
      evidence_ref:"synthetic-legacy-decision",expires_at:now+300,
      grants:[{binding_id:item.target.binding_id,version_id:item.target.publication_id}],
    });
    const connection=staticConnection(item);
    connection.commerce={catalog_id:"12345",accept_order_requests:true,presentations:{}};
    let allowNew=true;
    const billing=vi.fn(async()=>{if(!allowNew)throw new ControlRejected(403,"BILLING_ADMISSION_CLOSED");});
    const catalog=config.commercialPolicies!.marketCatalog!.forAssignment!(
      {tenant_id:"default",application_id:item.target.application_id,environment:"production"},"owned-market");
    makeStatic([connection],catalog,true,billing);
    await receive(item);
    const first=await worker.runOnce();
    expect(first,JSON.stringify((await fixture.pool.query("SELECT state,code,input_configuration_digest FROM servinexa_meta_workflow_queue")).rows))
      .toMatchObject({processed:1,accepted:1});
    expect(billing).toHaveBeenCalledOnce();
    allowNew=false;
    const cart=async(peer:string)=>{
      const value=JSON.parse(metaWebhookBody([item.account],{id:"owned-cart-"+ ++message}).toString());
      Object.assign(value.entry[0].changes[0].value.messages[0],{type:"order",from:peer,timestamp:String(time),
        order:{catalog_id:"12345",product_items:[{product_retailer_id:"dress-red-M",quantity:1,item_price:"19.99",currency:"USD"}]}});
      const bytes=Buffer.from(JSON.stringify(value));
      await ingress.receive(metaWebhookSignature(webhook,bytes),bytes);
    };
    await cart("15550000123");
    expect(await worker.runOnce()).toMatchObject({processed:1,accepted:1});
    expect(await count("servinexa_meta_commerce_requests")).toBe(1);
    expect(billing).toHaveBeenCalledOnce();
    await cart("15550000999");
    expect(await worker.runOnce()).toMatchObject({processed:0,accepted:0});
    expect(await count("servinexa_meta_commerce_requests")).toBe(1);
    expect(billing).toHaveBeenCalledTimes(2);
  });
  async function pauseAt(stage: "enqueue" | "completion") {
    const lock = randomBytes(8).readBigInt64BE().toString();
    const holder = await fixture.pool.connect();
    await holder.query("SELECT pg_advisory_lock($1)", [lock]);
    const pid = Number((await holder.query("SELECT pg_backend_pid() pid")).rows[0].pid);
    try {
      await fixture.pool.query(`
        CREATE FUNCTION fixture_pause_meta() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock(${lock}::bigint); RETURN NEW; END $$;
        CREATE TRIGGER fixture_pause_meta ${stage === "enqueue"
          ? "BEFORE INSERT ON servinexa_meta_workflow_queue FOR EACH ROW"
          : "BEFORE UPDATE OF response ON servinexa_meta_workflow_events FOR EACH ROW WHEN (NEW.response IS NOT NULL AND OLD.response IS NULL)"}
        EXECUTE FUNCTION fixture_pause_meta()`);
    } catch (error) {
      await holder.query("SELECT pg_advisory_unlock($1)", [lock]);
      holder.release();
      throw error;
    }
    let released = false;
    return {
      pid,
      async release() {
        if (released) return;
        released = true;
        try { await holder.query("SELECT pg_advisory_unlock($1)", [lock]); }
        finally { holder.release(); }
      },
    };
  }
  async function blockedBy(pid: number, query: string) {
    const waiting = async () => (await fixture.pool.query<{pid: number}>(
      `SELECT pid FROM pg_stat_activity WHERE datname=current_database()
       AND $1::integer=ANY(pg_blocking_pids(pid)) AND query LIKE $2`,
      [pid, "%" + query + "%"],
    )).rows;
    await expect.poll(async () => (await waiting()).length, {timeout: 2500, interval: 10}).toBe(1);
    return (await waiting())[0]!.pid;
  }

  it.each(["missing", "wrong-shape"])("rejects %s cancellation indexes without persisting suspension or rewriting immutable metadata", async (mode) => {
    await approved();
    const item = await candidate();
    expect((await grant(item)).json()).toMatchObject({outcome: "active"});
    await receive(item);
    const tables = [
      "servinexa_scoped_production_metadata", "servinexa_production_suspension_metadata",
      "servinexa_production_global_rule_metadata", "servinexa_meta_workflow_metadata", "servinexa_managed_meta_metadata",
    ];
    const metadata = () => Promise.all(tables.map(async (table) => (await fixture.pool.query(`SELECT * FROM ${table}`)).rows));
    const original = await metadata();
    const queue = (await fixture.pool.query("SELECT * FROM servinexa_meta_workflow_queue")).rows;
    await fixture.pool.query("DROP INDEX servinexa_meta_workflow_queue_workspace_pending");
    if (mode === "wrong-shape") await fixture.pool.query(
      `CREATE INDEX servinexa_meta_workflow_queue_workspace_pending
       ON servinexa_meta_workflow_queue(connection_id) WHERE state='pending'`,
    );
    await expect(verifyScopedProductionGrantSchema(fixture.pool))
      .rejects.toMatchObject({code: "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED"});
    expect((await suspension("suspended", 0)).statusCode).toBe(503);
    expect(await count("servinexa_production_workspace_suspensions")).toBe(0);
    expect(await count("servinexa_production_workspace_suspension_events")).toBe(0);
    expect((await fixture.pool.query("SELECT * FROM servinexa_meta_workflow_queue")).rows).toEqual(queue);
    if (mode === "wrong-shape") {
      await expect(provisionScopedProductionGrantSchema(fixture.pool, "scoped-production-grants-additive-v1"))
        .rejects.toMatchObject({code: "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED"});
      await fixture.pool.query("DROP INDEX servinexa_meta_workflow_queue_workspace_pending");
    }
    await provisionScopedProductionGrantSchema(fixture.pool, "scoped-production-grants-additive-v1");
    await fixture.pool.query(
      "DROP INDEX servinexa_meta_workflow_queue_peer_recovery; DROP INDEX servinexa_meta_workflow_outbox_peer_unresolved",
    );
    await provisionMetaWorkflowSchema(fixture.pool, key, "meta-studio-workflow-additive-v1");
    await fixture.pool.query(
      "DROP INDEX servinexa_managed_meta_bindings_workspace; DROP INDEX servinexa_managed_meta_work_workspace",
    );
    await provisionManagedMetaSchema(fixture.pool, key, "managed-meta-registry-additive-v1");
    await verifyScopedProductionGrantSchema(fixture.pool);
    expect(await metadata()).toEqual(original);
    expect((await suspension("suspended", 0)).statusCode).toBe(200);
  });

  it("uses indexed workspace cancellation and native cleanup over owned cross-workspace and retained peer history", async () => {
    await approved();
    const item = await candidate();
    expect((await grant(item)).json()).toMatchObject({outcome: "active"});
    const nativeTurn = channels.publishedNativeTurn.bind(channels);
    channels.publishedNativeTurn = async () => { throw new Error("Owned unstarted interruption"); };
    try {
      await receive(item);
      expect(await worker.runOnce()).toMatchObject({processed: 0, accepted: 0});
    } finally { channels.publishedNativeTurn = nativeTurn; }
    const old = (await fixture.pool.query("SELECT * FROM servinexa_meta_workflow_events")).rows[0];
    await fixture.pool.query("INSERT INTO customers VALUES('owned-index-other','Owned synthetic workspace')");
    await fixture.pool.query(
      "INSERT INTO studio_applications VALUES($1,'owned-index-other','{}')", ["e".repeat(32)],
    );
    await fixture.pool.query(
      `INSERT INTO servinexa_provider_connections
       SELECT 'owned-index-other',$1,md5(n::text),'{}'::jsonb FROM generate_series(1,2000) n`, ["e".repeat(32)],
    );
    await fixture.pool.query(
      `INSERT INTO servinexa_meta_webhook_budgets(app_slot,tenant_id,application_id,connection_id,events)
       SELECT 'owned-shadow-'||row_number() OVER(),'owned-index-other',application_id,id,1
       FROM servinexa_provider_connections WHERE tenant_id='owned-index-other'`,
    );
    await fixture.pool.query(
      `INSERT INTO servinexa_meta_webhook_inbox
       SELECT app_slot,tenant_id,application_id,connection_id,repeat(md5(app_slot),2),repeat('0',64),repeat('0',64),
         'message','pending',$1,'owned-inactive-synthetic'
       FROM servinexa_meta_webhook_budgets WHERE tenant_id='owned-index-other'`, [time],
    );
    await fixture.pool.query(
      `INSERT INTO servinexa_meta_workflow_queue
         (app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,state,due_at)
       SELECT app_slot,tenant_id,application_id,connection_id,event_key,repeat('0',64),'pending',$1
       FROM servinexa_meta_webhook_inbox WHERE tenant_id='owned-index-other'`, [time],
    );
    await fixture.pool.query(
      `INSERT INTO servinexa_managed_meta_bindings
       SELECT app_slot,tenant_id,application_id,connection_id,md5(app_slot),1,'active','{}'::jsonb,$1
       FROM servinexa_meta_webhook_budgets WHERE tenant_id='owned-index-other'`, [time],
    );
    await fixture.pool.query(
      `INSERT INTO servinexa_managed_meta_work SELECT app_slot,tenant_id,application_id,connection_id,$1
       FROM servinexa_meta_webhook_budgets WHERE tenant_id='owned-index-other'`, [time],
    );
    await fixture.pool.query(
      `INSERT INTO servinexa_meta_webhook_inbox
       SELECT i.app_slot,i.tenant_id,i.application_id,i.connection_id,repeat(md5('owned-history-'||n),2),
         i.content_digest,i.route_digest,'message','pending',i.received_at,i.payload
       FROM servinexa_meta_webhook_inbox i CROSS JOIN generate_series(1,2000) n
       WHERE i.tenant_id='default' AND i.event_key=$1`, [old.message_id],
    );
    await fixture.pool.query(
      `INSERT INTO servinexa_meta_workflow_queue
         (app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,state,due_at)
       SELECT app_slot,tenant_id,application_id,connection_id,event_key,$2,'done',$3
       FROM servinexa_meta_webhook_inbox WHERE tenant_id='default' AND event_key<>$1`, [old.message_id, old.peer_hash, time],
    );
    await fixture.pool.query(
      `INSERT INTO servinexa_meta_workflow_outbox
         (app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,scope_digest,payload,state,received_at)
       SELECT app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,$1,'owned-retained-reply',
         CASE WHEN tenant_id='default' THEN 'accepted' ELSE 'queued' END,$2
       FROM servinexa_meta_workflow_queue WHERE event_key<>$3`, [old.scope_digest, time, old.message_id],
    );
    await fixture.pool.query(
      `UPDATE servinexa_meta_workflow_outbox SET peer_hash=repeat('f',64),
         state=CASE WHEN event_key=repeat(md5('owned-history-1'),2) THEN 'queued' ELSE 'unknown' END
       WHERE tenant_id='default' AND event_key IN (repeat(md5('owned-history-1'),2),repeat(md5('owned-history-2'),2))`,
    );
    await fixture.pool.query("UPDATE servinexa_meta_webhook_budgets SET events=2001 WHERE tenant_id='default'");
    await fixture.pool.query(
      `ANALYZE servinexa_provider_connections; ANALYZE servinexa_meta_workflow_queue;
       ANALYZE servinexa_meta_workflow_outbox; ANALYZE servinexa_managed_meta_bindings; ANALYZE servinexa_managed_meta_work`,
    );
    const queries: {text: string; values: unknown[]}[] = [];
    const observe = (client: PoolClient) => new Proxy(client, {get(target, property) {
      if (property === "query") return (text: string, values: unknown[] = []) => {
        queries.push({text, values});
        return target.query(text, values);
      };
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    }});
    const commit = PostgresProductionGrantAuthority.prototype.commitWorkspaceSuspension;
    const spy = vi.spyOn(PostgresProductionGrantAuthority.prototype, "commitWorkspaceSuspension")
      .mockImplementation(function (this: PostgresProductionGrantAuthority, source, tx) {
        return commit.call(this, source, {...tx, authority: observe(tx.authority as PoolClient)});
      });
    const unknown = (await fixture.pool.query("SELECT * FROM servinexa_meta_workflow_outbox WHERE state='unknown'")).rows;
    try { expect((await suspension("suspended", 0)).statusCode).toBe(200); }
    finally { spy.mockRestore(); }
    expect((await fixture.pool.query(
      `SELECT state,count(*)::int n FROM servinexa_meta_workflow_queue WHERE tenant_id='owned-index-other' GROUP BY state`,
    )).rows).toEqual([{state: "pending", n: 2000}]);
    expect((await fixture.pool.query(
      `SELECT state,count(*)::int n FROM servinexa_meta_workflow_outbox WHERE tenant_id='owned-index-other' GROUP BY state`,
    )).rows).toEqual([{state: "queued", n: 2000}]);
    expect((await fixture.pool.query(
      "SELECT count(*)::int n FROM servinexa_managed_meta_work WHERE tenant_id='owned-index-other'",
    )).rows).toEqual([{n: 2000}]);
    expect((await fixture.pool.query(
      "SELECT state,code FROM servinexa_meta_workflow_queue WHERE event_key=$1", [old.message_id],
    )).rows).toEqual([{state: "quarantined", code: "META_WORKFLOW_EXECUTION_CHANGED"}]);
    expect((await fixture.pool.query(
      "SELECT state,code FROM servinexa_meta_workflow_outbox WHERE tenant_id='default' AND state='failed'",
    )).rows).toEqual([{state: "failed", code: "META_WORKFLOW_EXECUTION_CHANGED"}]);
    expect((await fixture.pool.query("SELECT * FROM servinexa_meta_workflow_outbox WHERE state='unknown'")).rows).toEqual(unknown);
    expect((await suspension("active", 1)).statusCode).toBe(200);
    const observedPool = new Proxy(fixture.pool, {get(target, property) {
      if (property === "connect") return async () => observe(await target.connect());
      if (property === "query") return (text: string, values: unknown[] = []) => {
        queries.push({text, values});
        return target.query(text, values);
      };
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    }});
    worker = makeWorker(observedPool);
    await receive(item);
    expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
    expect(sends).toHaveLength(1);
    type Plan = {"Index Name"?: string; "Index Cond"?: string; Plans?: Plan[]};
    const nodes = (plan: Plan): Plan[] => [plan, ...(plan.Plans ?? []).flatMap(nodes)];
    for (const [fragment, index, conditions] of [
      ["SELECT id FROM servinexa_provider_connections WHERE tenant_id=$1", "servinexa_provider_connections_pkey", ["tenant_id"]],
      ["SELECT connection_id FROM servinexa_managed_meta_bindings WHERE tenant_id=$1", "servinexa_managed_meta_bindings_workspace", ["tenant_id"]],
      ["WHERE tenant_id=$1 AND state='pending'", "servinexa_meta_workflow_queue_workspace_pending", ["tenant_id"]],
      ["WHERE tenant_id=$1 AND state='queued'", "servinexa_meta_workflow_outbox_workspace_queued", ["tenant_id"]],
      ["DELETE FROM servinexa_managed_meta_work WHERE tenant_id=$1", "servinexa_managed_meta_work_workspace", ["tenant_id"]],
      ["SELECT 1 WHERE EXISTS(", "servinexa_meta_workflow_queue_peer_recovery", ["tenant_id", "peer_hash"]],
      ["SELECT 1 WHERE EXISTS(", "servinexa_meta_workflow_queue_pkey", ["tenant_id", "event_key"]],
      [") unsafe", "servinexa_meta_workflow_outbox_peer_unresolved", ["tenant_id", "peer_hash"]],
      [") unsafe", "servinexa_meta_workflow_outbox_pkey", ["tenant_id", "event_key"]],
      ["AND peer_hash=$5 AND state='blocked'", "servinexa_meta_workflow_queue_peer_recovery", ["tenant_id", "peer_hash"]],
    ] as const) {
      const query = queries.find((entry) => entry.text.replace(/\s+/g, " ").includes(fragment));
      expect(query, fragment).toBeDefined();
      const plan = (await fixture.pool.query("EXPLAIN (FORMAT JSON) " + query!.text, query!.values)).rows[0]["QUERY PLAN"][0].Plan;
      const access = nodes(plan).find((node) => node["Index Name"] === index);
      expect(access, JSON.stringify(plan)).toBeDefined();
      for (const column of conditions) expect(access!["Index Cond"]).toContain(column + " =");
    }
  });

  it("rejects recognized session credentials in composed grant, global rule and suspension reasons without persisting them", async () => {
    const item = await candidate();
    const responses = [
      await grant(item, {reason: tokens.admin}),
      await rule({reason: tokens.operator}),
      await request("/operator/workspaces/default/production-suspension", "operator", {
        expected_revision: 0, state: "suspended", reason: tokens.admin,
      }, "PUT"),
    ];
    expect(responses.map((response) => response.statusCode)).toEqual([422, 422, 422]);
    for (const table of [
      "servinexa_production_scoped_grants", "servinexa_production_activation_requests",
      "servinexa_production_activation_decisions", "servinexa_production_global_standing_rules",
      "servinexa_production_global_standing_rule_events", "servinexa_production_workspace_suspensions",
      "servinexa_production_workspace_suspension_events",
    ]) expect(await count(table)).toBe(0);
  });
  it("uses live Operator and verification authority, concurrent CAS, immutable evidence and original schema key", async () => {
    expect((await qualification({}, "admin")).statusCode).toBe(403);
    await fixture.pool.query("UPDATE customer_members SET identity=NULL WHERE customer_id='default'");
    expect((await qualification()).json()).toMatchObject({error: "MARKET_QUALIFICATION_PREREQUISITES_REQUIRED"});
    await fixture.pool.query("UPDATE customer_members SET identity=$1 WHERE customer_id='default'", [googleIssuer + "|91001"]);
    await fixture.pool.query(
      "UPDATE servinexa_production_activations SET document=jsonb_set(document::jsonb,'{workspace_approval,state}','\"revoked\"')::text",
    );
    expect((await qualification()).statusCode).toBe(409);
    await fixture.pool.query(
      "UPDATE servinexa_production_activations SET document=jsonb_set(document::jsonb,'{workspace_approval,state}','\"approved\"')::text",
    );
    const results = await Promise.all([qualification(), qualification()]);
    expect(results.map((result) => result.statusCode).sort()).toEqual([200, 409]);
    const stored = await new PostgresProductionMarketRepository(fixture.pool).transaction(
      "default", false, (tx) => tx.current(),
    );
    expect(stored).toMatchObject({
      revision: 1, profile_digest: digest(profile), verification_revision: 1,
      approved_by: operator.actor_id, country: "CD", sector: "generic",
    });
    expect(await count("servinexa_production_market_events")).toBe(1);
    await expect(fixture.pool.query("DELETE FROM servinexa_production_market_events")).rejects.toThrow("immutable");
    await expect(verifyProductionMarketSchema(fixture.pool, randomBytes(32))).rejects.toMatchObject({
      code: "PRODUCTION_MARKET_SCHEMA_NOT_APPROVED",
    });
    await provisionProductionMarketSchema(fixture.pool, key, "production-market-qualifications-additive-v1");
    await fixture.pool.query("DELETE FROM servinexa_auth_sessions WHERE member_id IS NULL");
    expect((await qualification({expected_revision: 1, state: "revoked"})).statusCode).toBe(401);
    expect(await count("servinexa_production_market_events")).toBe(1);
  });

  it("requires an explicit owner request, projects atomically and keeps grants independent without a standing rule", async () => {
    expect((await qualification()).statusCode).toBe(200);
    const first = await candidate(), second = await candidate();
    await expect(assertAdmitted(first)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
    expect(await count("servinexa_managed_meta_bindings")).toBe(0);
    const requestId = randomBytes(16).toString("hex");
    const decision = await grant(first, {request_id: requestId});
    expect(decision.json()).toMatchObject({outcome: "active", grant: {revision: 1, authorization: "channel_owner"}});
    expect((await grant(first, {request_id: requestId})).json()).toEqual(decision.json());
    expect(await count("servinexa_managed_meta_bindings")).toBe(1);
    expect(await assertAdmitted(first)).toBe("admitted");
    await expect(assertAdmitted(second)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
    const failed = await grant(second, {expires_at: now + 700});
    expect(failed.json()).toMatchObject({outcome: "denied", blockers: ["PRODUCTION_ELIGIBILITY_WINDOW_EXCEEDED"]});
    expect(await count("servinexa_production_scoped_grants")).toBe(2);
    expect(await count("servinexa_managed_meta_bindings")).toBe(1);
    expect((await grant(second, {expected_revision: 1})).json()).toMatchObject({outcome: "active", grant: {revision: 2}});
    expect((await grant(first, {expected_revision: 1}, "revoke")).json()).toMatchObject({outcome: "revoked"});
    await expect(assertAdmitted(first)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
    expect(await assertAdmitted(second)).toBe("admitted");
    expect(await managed.connection({
      tenantId: "default", applicationId: second.target.application_id, connectionId: second.account.connectionId,
    })).toMatchObject({version_id: second.target.publication_id, fingerprint: digest({
      binding: second.publication.binding, version: second.publication.version,
    })});
  });

  it("routes an actual signed managed event through the worker to the authored menu and next reply without a static customer map", async () => {
    await approved();
    const item = await candidate();
    expect((await grant(item)).json()).toMatchObject({outcome: "active"});
    const invalid = metaWebhookBody([item.account]);
    await expect(ingress.receive("sha256=" + "0".repeat(64), invalid)).rejects.toMatchObject({status: 401});
    expect(await count("servinexa_meta_webhook_inbox")).toBe(0);
    const bytes = await receive(item);
    await ingress.receive(metaWebhookSignature(webhook, bytes), bytes);
    expect(await count("servinexa_meta_workflow_queue")).toBe(1);
    const result = await worker.runOnce();
    const queue = (await fixture.pool.query("SELECT state,code FROM servinexa_meta_workflow_queue")).rows;
    expect({result, queue}).toMatchObject({result: {processed: 1, accepted: 1}, queue: [{state: "done", code: null}]});
    expect(sends).toEqual([{text: "Choose your synthetic request.\n1. Record request", token: "synthetic-owned-meta-token"}]);
    time += 2;
    await receive(item, "1");
    expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
    expect(sends[1]?.text).toBe("Synthetic request recorded.");
    expect(await count("runtime_conversations")).toBe(1);
  });

  it("blocks stored managed Graph pins after template rotation until explicit reapproval replaces the binding", async () => {
    await approved();
    const item = await candidate();
    expect((await grant(item)).json()).toMatchObject({outcome: "active", grant: {revision: 1}});
    const scope = {
      tenantId: item.target.tenant_id, applicationId: item.target.application_id,
      connectionId: item.account.connectionId,
    };
    const original = await managed.connection(scope);
    expect(original?.graph_addresses).toEqual(["157.240.1.1"]);
    expect(await assertAdmitted(item)).toBe("admitted");
    throttled = true;
    await receive(item);
    expect(await worker.runOnce()).toMatchObject({processed: 1});
    expect(sends).toHaveLength(1);
    config.managedMeta!.graph_addresses = ["157.240.1.2"];
    expect((await managed.connection(scope))?.graph_addresses).toEqual(["157.240.1.1"]);
    await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
    time += 10;
    throttled = false;
    await worker.runOnce();
    expect(sends).toHaveLength(1);
    expect((await grant(item, {expected_revision: 1}, "approve")).json())
      .toMatchObject({outcome: "active", grant: {revision: 2}});
    const renewed = await managed.connection(scope);
    expect(renewed?.graph_addresses).toEqual(["157.240.1.2"]);
    expect(digest(renewed)).not.toBe(digest(original));
    expect(await assertAdmitted(item)).toBe("admitted");
    expect((await fixture.pool.query("SELECT state FROM servinexa_meta_workflow_outbox")).rows)
      .toEqual([{state: "failed"}]);
    await receive(item, "START");
    expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
    expect(sends).toHaveLength(2);
  });
  it.each(["commercial.version", "commercial.approval_ref", "market.approval_ref", "unchanged"] as const)(
    "fences grants and original queued replies across %s rotation without borrowing replacement policy authority",
    async (change) => {
      await approved();
      const item = await candidate();
      expect((await grant(item)).json()).toMatchObject({outcome: "active", grant: {revision: 1}});
      const originalGrant = (await fixture.pool.query("SELECT document FROM servinexa_production_scoped_grants")).rows;
      const originalSource = structuredClone(marketDocument);
      throttled = true;
      await receive(item);
      expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 0});
      expect(sends).toHaveLength(1);
      const queued = (await fixture.pool.query("SELECT * FROM servinexa_meta_workflow_outbox")).rows[0];
      expect(queued).toMatchObject({state: "queued", attempts: 1});
      const replacement = structuredClone(marketDocument);
      const policy = replacement.profiles[0]!.commercial!;
      if (change === "commercial.version") policy.version += "-replacement";
      if (change === "commercial.approval_ref") policy.approval_ref += "-replacement";
      if (change === "market.approval_ref") policy.markets[0]!.approval_ref += "-replacement";
      expect(replacement.profiles[0]!.approval_ref).toBe(originalSource.profiles[0]!.approval_ref);
      expect([replacement.profiles[0]!.approved_at, replacement.profiles[0]!.expires_at])
        .toEqual([originalSource.profiles[0]!.approved_at, originalSource.profiles[0]!.expires_at]);
      await system.app.close();
      const catalog = new CommercialMarketCatalog(replacement);
      config.commercialPolicies = {...config.commercialPolicies, marketCatalog: catalog};
      system = createProductionPlatform(fixture.pool, config);
      await system.app.ready();
      managed = new PostgresManagedMetaRegistry(fixture.pool, webhook.appSlot, webhook.appId, catalog, () => time);
      runtime = createMetaWorkflowRuntime({
        pool: fixture.pool, control: system.control, production: system.production,
        configuration: {schema_version: 1, connections: []}, key, clock: () => time, managed,
      });
      channels = new CanonicalChannels({...channels.options, control: system.control, production: {
        ...channels.options.production!, service: system.production, nativeWhatsApp: runtime.port,
      }});
      worker = makeWorker();
      time += 10;
      throttled = false;
      if (change === "unchanged") {
        expect(await assertAdmitted(item)).toBe("admitted");
        expect(await worker.runOnce()).toMatchObject({accepted: 1});
        expect(sends).toHaveLength(2);
        expect((await fixture.pool.query("SELECT document FROM servinexa_production_scoped_grants")).rows).toEqual(originalGrant);
      } else {
        await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
        expect(await worker.runOnce()).toMatchObject({accepted: 0});
        expect(sends).toHaveLength(1);
        expect((await fixture.pool.query("SELECT * FROM servinexa_meta_workflow_outbox")).rows).toEqual([queued]);
        expect((await fixture.pool.query("SELECT document FROM servinexa_production_scoped_grants")).rows).toEqual(originalGrant);
        expect((await grant(item, {expected_revision: 1}, "approve")).json())
          .toMatchObject({outcome: "active", grant: {revision: 2}});
        expect(await assertAdmitted(item)).toBe("admitted");
        const cancelled = {...queued, state: "failed", code: "META_WORKFLOW_EXECUTION_CHANGED"};
        expect((await fixture.pool.query("SELECT * FROM servinexa_meta_workflow_outbox")).rows).toEqual([cancelled]);
        expect(await worker.runOnce()).toMatchObject({accepted: 0});
        expect(sends).toHaveLength(1);
        await receive(item, "START");
        expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
        expect(sends).toHaveLength(2);
        const replies = (await fixture.pool.query("SELECT * FROM servinexa_meta_workflow_outbox ORDER BY ordinal")).rows;
        expect(replies[0]).toEqual(cancelled);
        expect(replies[1]).toMatchObject({state: "accepted"});
        expect(replies[1].scope_digest).not.toBe(queued.scope_digest);
      }
      expect(marketDocument).toEqual(originalSource);
    },
  );
  it("resolves an approved workspace qualification against a static workflow's region without managed configuration", async () => {
    await approved();
    const item = await candidate();
    time = Math.max(time, Math.ceil(Date.now() / 1000));
    const fixed: MetaWorkflowConnection = {
      tenant_id: "default", application_id: item.target.application_id,
      provider_connection_id: item.account.connectionId, provider_revision: item.account.revision,
      binding_id: item.target.binding_id, version_id: item.target.publication_id,
      fingerprint: digest({binding: item.publication.binding, version: item.publication.version}),
      market_id: "owned-market", eligibility: market,
      approval_ref: "synthetic-static-workflow", approved_at: now - 1, expires_at: now + 500,
      app_id: webhook.appId, waba_id: item.account.wabaId, phone_number_id: item.account.phoneNumberId,
      graph_version: "v27.0", graph_addresses: ["157.240.1.1"], locale: "en",
      integrations: [], grants: [], secrets: [],
    };
    const identity = system.control.options.identity as CustomerControlIdentity;
    const authority = new PostgresProductionGrantAuthority({
      pool: fixture.pool, catalog: config.commercialPolicies!.marketCatalog!, staticConnections: [fixed],
      clock: () => time, revalidate: (actor, client) => identity.revalidate(actor, client),
    });
    const repository = new PostgresScopedProductionGrantRepository(fixture.pool);
    const context = await repository.guard("default", (tx) => authority.context(item.target, tx));
    expect(context).toMatchObject({
      target: item.target, market_profile_id: "owned-market", market,
      workspace_verified: true, market_eligible: true, provider_eligible: true,
      verification_revision: 1, capability_free: true, publication_current: true,
    });
    expect(await count("servinexa_managed_meta_bindings")).toBe(0);
  });

  it.each(["expired", "revoked", "unconfigured"] as const)(
    "commits a cross-workspace webhook batch without executing %s static authority or borrowing its later replacement",
    async (denial) => {
      await approved();
      const item = await candidate();
      await system.production.change(operator, "default", {
        revision: 0, state: "active", reason: "Synthetic grandfathered publication review",
        evidence_ref: "synthetic-legacy-decision", expires_at: now + 300,
        grants: [{binding_id: item.target.binding_id, version_id: item.target.publication_id}],
      });
      const account = metaWebhookFixture().accounts[0]!;
      const connection = staticConnection(item);
      const denied: MetaWorkflowConnection = {
        ...connection, tenant_id: account.tenantId, application_id: account.applicationId,
        provider_connection_id: account.connectionId, provider_revision: account.revision,
        waba_id: account.wabaId, phone_number_id: account.phoneNumberId,
        binding_id: randomBytes(16).toString("hex"), version_id: randomBytes(16).toString("hex"),
        market_id: "owned-denied", expires_at: denial === "expired" ? time : connection.expires_at,
      };
      await fixture.pool.query("INSERT INTO customers VALUES($1,'Owned synthetic workspace')", [account.tenantId]);
      await fixture.pool.query("INSERT INTO studio_applications VALUES($1,$2,$3)", [
        account.applicationId, account.tenantId, JSON.stringify({
          id: account.applicationId, tenant_id: account.tenantId, status: "active", environment: "production",
        }),
      ]);
      await fixture.pool.query("INSERT INTO servinexa_provider_connections VALUES($1,$2,$3,$4)", [
        account.tenantId, account.applicationId, account.connectionId, {
          id: account.connectionId, application_id: account.applicationId, provider: "meta_cloud",
          environment: "production", revision: account.revision, provider_approved: true, execution_enabled: false,
          expires_at: now + 1000, assets: {
            app_id: webhook.appId, waba_id: account.wabaId, phone_number_id: account.phoneNumberId, graph_version: "v27.0",
          },
        },
      ]);
      const document = structuredClone(marketDocument);
      const selected = {...structuredClone(document.profiles[0]!), id: denied.market_id};
      document.profiles.push(selected);
      document.assignments = [
        {tenant_id: "default", application_id: connection.application_id, environment: "production", profile_id: connection.market_id},
        {tenant_id: denied.tenant_id, application_id: denied.application_id, environment: "production", profile_id: denied.market_id},
      ];
      if (denial === "revoked") selected.status = "unapproved";
      if (denial === "unconfigured") selected.commercial = null;
      webhook.accounts = [account, item.account];
      makeStatic([denied, connection], new CommercialMarketCatalog(document));
      ingress = new PostgresMetaWebhookIngress(
        fixture.pool, webhook, key, () => time, (client, source) => worker.enqueue(client, source),
      );
      const value = JSON.parse(metaWebhookBody(webhook.accounts, {text: "START"}).toString());
      for (const entry of value.entry) entry.changes[0].value.messages[0].timestamp = String(time);
      const bytes = Buffer.from(JSON.stringify(value));
      await ingress.receive(metaWebhookSignature(webhook, bytes), bytes);
      expect(await count("servinexa_meta_webhook_inbox")).toBe(2);
      expect((await fixture.pool.query(
        "SELECT tenant_id,events FROM servinexa_meta_webhook_budgets ORDER BY tenant_id",
      )).rows).toEqual([{tenant_id: "default", events: 1}, {tenant_id: account.tenantId, events: 1}]);
      expect((await fixture.pool.query(
        "SELECT tenant_id,input_configuration_digest FROM servinexa_meta_workflow_queue",
      )).rows).toEqual([{tenant_id: "default", input_configuration_digest: runtime.executionFence(connection)!.configuration_digest}]);
      const turn = vi.spyOn(channels, "publishedNativeTurn");
      expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
      expect(turn).toHaveBeenCalledTimes(1);
      expect(turn.mock.calls[0]![0].tenant_id).toBe("default");
      expect(sends).toHaveLength(1);
      expect(await count("servinexa_production_scoped_grants")).toBe(0);
      selected.status = "approved";
      selected.commercial = structuredClone(marketDocument.profiles[0]!.commercial);
      makeStatic([{...denied, expires_at: connection.expires_at}, connection], new CommercialMarketCatalog(document));
      await ingress.receive(metaWebhookSignature(webhook, bytes), bytes);
      expect(await count("servinexa_meta_workflow_queue")).toBe(1);
      expect(await worker.runOnce()).toMatchObject({processed: 0, accepted: 0});
      expect(sends).toHaveLength(1);
    },
  );
  it.each([
    ["pins", "pending"], ["approval", "pending"], ["unchanged", "pending"], ["unproven", "pending"], ["legacy", "pending"],
    ["profile.approval_ref", "pending"], ["commercial.version", "pending"],
    ["commercial.approval_ref", "pending"], ["market.approval_ref", "pending"],
    ["profile.approval_ref", "queued"], ["commercial.version", "queued"],
    ["commercial.approval_ref", "queued"], ["market.approval_ref", "queued"], ["unchanged", "queued"], ["legacy", "queued"],
  ] as const)(
    "retains original static authority across %s restart with %s work and an absent scoped grant",
    async (change, phase) => {
      await approved();
      const item = await candidate();
      await system.production.change(operator, "default", {
        revision: 0, state: "active", reason: "Synthetic grandfathered publication review",
        evidence_ref: "synthetic-legacy-decision", expires_at: now + 300,
        grants: [{binding_id: item.target.binding_id, version_id: item.target.publication_id}],
      });
      const originalMetadata = (await fixture.pool.query("SELECT * FROM servinexa_meta_workflow_metadata")).rows;
      const legacy = change === "unproven" || change === "legacy";
      if (legacy) await fixture.pool.query(
        `DROP TABLE servinexa_meta_workflow_input_authority_metadata;
         ALTER TABLE servinexa_meta_workflow_queue DROP COLUMN input_configuration_digest`,
      );
      let catalog = config.commercialPolicies!.marketCatalog!.forAssignment!(
        {tenant_id: "default", application_id: item.target.application_id, environment: "production"}, "owned-market",
      );
      const fixed = staticConnection(item);
      makeStatic([fixed], catalog, !legacy);
      const originalFence = runtime.executionFence(fixed);
      const bytes = await receive(item);
      expect(await count("servinexa_meta_workflow_events")).toBe(0);
      const original = (await fixture.pool.query(
        "SELECT event_key,to_jsonb(q)->>'input_configuration_digest' proof FROM servinexa_meta_workflow_queue q",
      )).rows[0];
      expect(original.proof).toBe(legacy ? null : originalFence!.configuration_digest);
      let queued: Record<string, unknown> | undefined;
      if (phase === "queued") {
        throttled = true;
        expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 0});
        expect(sends).toHaveLength(1);
        queued = (await fixture.pool.query("SELECT * FROM servinexa_meta_workflow_outbox")).rows[0];
        expect(queued).toMatchObject({state: "queued", attempts: 1});
      }
      if (change === "unproven") {
        await verifyMetaWorkflowSchema(fixture.pool, key);
        await expect(verifyScopedProductionGrantSchema(fixture.pool))
          .rejects.toMatchObject({code: "META_WORKFLOW_SCHEMA_NOT_APPROVED"});
        await provisionScopedProductionGrantSchema(fixture.pool, "scoped-production-grants-additive-v1");
        await verifyScopedProductionGrantSchema(fixture.pool);
      }
      const replacement = {
        ...fixed,
        ...(change === "pins" ? {graph_addresses: ["157.240.1.2"]} : {}),
        ...(["approval", "legacy"].includes(change) ? {approval_ref: "synthetic-replacement-approval"} : {}),
      };
      const replacementMarket = structuredClone(marketDocument);
      const selected = replacementMarket.profiles[0]!;
      if (change === "profile.approval_ref") selected.approval_ref += "-replacement";
      if (change === "commercial.version" || change === "legacy") selected.commercial!.version += "-replacement";
      if (change === "commercial.approval_ref") selected.commercial!.approval_ref += "-replacement";
      if (change === "market.approval_ref") selected.commercial!.markets[0]!.approval_ref += "-replacement";
      catalog = new CommercialMarketCatalog(replacementMarket).forAssignment(
        {tenant_id: "default", application_id: item.target.application_id, environment: "production"}, "owned-market",
      );
      const production = makeStatic([replacement], catalog, change !== "legacy");
      await runtime.schemaReady();
      const turn = vi.spyOn(channels, "publishedNativeTurn");
      await ingress.receive(metaWebhookSignature(webhook, bytes), bytes);
      expect((await fixture.pool.query(
        "SELECT event_key,to_jsonb(q)->>'input_configuration_digest' proof FROM servinexa_meta_workflow_queue q",
      )).rows).toEqual([original]);
      const denied = change !== "unchanged" && change !== "legacy";
      if (denied && originalFence) {
        const work = vi.fn(async () => {});
        await expect(production.executeApprovedPublication(
          item.publication, work, undefined, "admitted_conversation", undefined, originalFence,
        )).rejects.toMatchObject({code: "META_WORKFLOW_EXECUTION_CHANGED"});
        expect(work).not.toHaveBeenCalled();
      }
      time += 10;
      throttled = false;
      expect(await worker.runOnce()).toMatchObject(
        denied ? {processed: 0, accepted: 0} : {processed: phase === "queued" ? 0 : 1, accepted: 1},
      );
      if (denied) {
        expect(turn).not.toHaveBeenCalled();
        expect(sends).toHaveLength(phase === "queued" ? 1 : 0);
        if (phase === "pending") {
          for (const table of ["servinexa_meta_workflow_events", "servinexa_meta_workflow_peers",
            "servinexa_meta_workflow_outbox", "connect_channel_sessions", "runtime_conversations"])
            expect(await count(table)).toBe(0);
          expect((await fixture.pool.query(
            "SELECT state,code FROM servinexa_meta_workflow_queue WHERE event_key=$1", [original.event_key],
          )).rows).toEqual([{state: "quarantined", code: "META_WORKFLOW_EXECUTION_CHANGED"}]);
        } else expect((await fixture.pool.query("SELECT * FROM servinexa_meta_workflow_outbox")).rows)
          .toEqual([{...queued, state: "failed", code: "META_WORKFLOW_SEND_SCOPE_OR_WINDOW_EXPIRED"}]);
        await receive(item);
        expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
      }
      expect(turn).toHaveBeenCalledTimes(denied || phase === "pending" ? 1 : 0);
      expect(sends).toHaveLength(phase === "queued" ? 2 : 1);
      if (denied && queued) expect((await fixture.pool.query(
        "SELECT * FROM servinexa_meta_workflow_outbox WHERE event_key=$1", [original.event_key],
      )).rows).toEqual([{...queued, state: "failed", code: "META_WORKFLOW_SEND_SCOPE_OR_WINDOW_EXPIRED"}]);
      expect(await count("servinexa_production_scoped_grants")).toBe(0);
      expect(await count("servinexa_managed_meta_bindings")).toBe(0);
      expect((await fixture.pool.query("SELECT * FROM servinexa_meta_workflow_metadata")).rows).toEqual(originalMetadata);
      turn.mockRestore();
    },
  );

  it("requires requalification and another explicit request after workspace profile or verification evidence changes", async () => {
    await approved();
    const item = await candidate();
    expect((await grant(item)).json()).toMatchObject({outcome: "active"});
    expect(await assertAdmitted(item)).toBe("admitted");
    const changedProfile = {...profile, business_address: "Changed synthetic address"};
    await fixture.pool.query("UPDATE customer_onboarding SET profile=$1 WHERE customer_id='default'", [
      JSON.stringify(changedProfile),
    ]);
    await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
    expect((await qualification({expected_revision: 1})).json()).toMatchObject({
      qualification: {revision: 2, profile_digest: digest(changedProfile)},
    });
    await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
    expect((await grant(item, {expected_revision: 1})).json()).toMatchObject({outcome: "active"});
    expect(await assertAdmitted(item)).toBe("admitted");
    await fixture.pool.query(
      "UPDATE servinexa_production_activations SET document=jsonb_set(document::jsonb,'{workspace_approval,revision}','2')::text",
    );
    await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
    expect((await qualification({expected_revision: 2})).json()).toMatchObject({
      qualification: {revision: 3, verification_revision: 2},
    });
    await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
    expect((await grant(item, {expected_revision: 2})).json()).toMatchObject({outcome: "active"});
    expect(await assertAdmitted(item)).toBe("admitted");
    await fixture.pool.query("UPDATE customer_members SET role='viewer' WHERE customer_id='default'");
    await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
    expect((await qualification({expected_revision: 3})).statusCode).toBe(409);
  });

  it.each(["suspend", "revoke", "rotate", "provider", "policy", "profile", "verification", "qualification"] as const)(
    "fences both a new turn and an already queued send after %s changes",
    async (change) => {
      await approved();
      const item = await candidate();
      expect((await grant(item)).json()).toMatchObject({outcome: "active"});
      throttled = true;
      await receive(item);
      const initial = await worker.runOnce();
      expect({initial, queue: (await fixture.pool.query("SELECT state,code FROM servinexa_meta_workflow_queue")).rows})
        .toMatchObject({initial: {processed: 1}, queue: [{state: "done", code: null}]});
      expect(sends).toHaveLength(1);
      expect((await fixture.pool.query("SELECT state,attempts FROM servinexa_meta_workflow_outbox")).rows)
        .toEqual([{state: "queued", attempts: 1}]);
      await receive(item, "START", "15550000456");
      if (change === "suspend") expect((await request("/operator/workspaces/default/production-suspension", "operator", {
        expected_revision: 0, state: "suspended", reason: "Synthetic Operator suspension",
      }, "PUT")).statusCode).toBe(200);
      if (change === "revoke") expect((await grant(item, {expected_revision: 1}, "revoke")).statusCode).toBe(200);
      if (change === "rotate") await providers.credential(
        admin, item.target.application_id, item.account.connectionId, 2, "access_token", "synthetic-rotated-token",
      );
      if (change === "provider") await fixture.pool.query(
        "UPDATE servinexa_provider_connections SET document=document || '{\"provider_approved\":false}'::jsonb",
      );
      if (change === "policy") expect((await rule({expected_revision: 1, state: "revoked"})).statusCode).toBe(200);
      if (change === "profile") await fixture.pool.query(
        "UPDATE customer_onboarding SET profile=$1 WHERE customer_id='default'",
        [JSON.stringify({...profile, business_address: "Changed synthetic address"})],
      );
      if (change === "verification") await fixture.pool.query(
        "UPDATE servinexa_production_activations SET document=jsonb_set(document::jsonb,'{workspace_approval,revision}','2')::text",
      );
      if (change === "qualification") expect((await qualification({
        expected_revision: 1, state: "revoked",
      })).statusCode).toBe(200);
      await expect(assertAdmitted(item)).rejects.toBeDefined();
      throttled = false;
      time += 10;
      await worker.runOnce();
      expect(sends).toHaveLength(1);
      expect(await count("runtime_conversations")).toBe(1);
      expect(await count("servinexa_meta_workflow_outbox")).toBe(1);
      expect((await fixture.pool.query("SELECT attempts,state FROM servinexa_meta_workflow_outbox")).rows)
        .toEqual([{attempts: 1, state: ["revoke", "suspend"].includes(change) ? "failed" : "queued"}]);
    },
  );

  it("never revives queued replies after revoke/reapproval, retains unknown fences and refuses customer requests against Operator revocation", async () => {
    await approved();
    const item = await candidate();
    expect((await grant(item)).json()).toMatchObject({outcome: "active"});
    const scope = {
      tenantId: "default", applicationId: item.target.application_id, connectionId: item.account.connectionId,
    };
    const previous = await managed.connection(scope);
    throttled = true;
    await receive(item);
    expect(await worker.runOnce()).toMatchObject({processed: 1});
    expect(sends).toHaveLength(1);
    time++;
    uncertain = true;
    await receive(item, "START", "15550000456");
    expect(await worker.runOnce()).toMatchObject({processed: 1, unknown: 1});
    expect(sends).toHaveLength(2);
    await receive(item, "START", "15550000789");
    expect((await grant(item, {expected_revision: 1}, "revoke")).json()).toMatchObject({outcome: "revoked"});
    for (const expected_revision of [2, 3]) {
      expect((await grant(item, {expected_revision})).json()).toMatchObject({
        outcome: "denied", blockers: ["OPERATOR_REVOKED"],
        grant: {operator_revoked: true, revision: expected_revision + 1},
      });
      await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
    }
    expect((await fixture.pool.query(
      "SELECT state,attempts,code FROM servinexa_meta_workflow_outbox ORDER BY ordinal",
    )).rows).toEqual([
      {state: "failed", attempts: 1, code: "META_WORKFLOW_EXECUTION_CHANGED"},
      {state: "unknown", attempts: 1, code: null},
    ]);
    expect((await fixture.pool.query(
      "SELECT state,code FROM servinexa_meta_workflow_queue ORDER BY ordinal DESC LIMIT 1",
    )).rows).toEqual([{state: "quarantined", code: "META_WORKFLOW_EXECUTION_CHANGED"}]);
    expect((await grant(item, {expected_revision: 4, expires_at: now + 310}, "approve")).json())
      .toMatchObject({outcome: "active", grant: {revision: 5}});
    expect(digest(await managed.connection(scope))).not.toBe(digest(previous));
    expect(await assertAdmitted(item)).toBe("admitted");
    throttled = false;
    uncertain = false;
    time += 10;
    expect(await worker.runOnce()).toMatchObject({processed: 0, accepted: 0});
    expect(sends).toHaveLength(2);
    await receive(item, "START", "15550000999");
    expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
    expect(sends).toHaveLength(3);
    expect((await fixture.pool.query("SELECT state,attempts FROM servinexa_meta_workflow_outbox ORDER BY ordinal")).rows)
      .toEqual([{state: "failed", attempts: 1}, {state: "unknown", attempts: 1}, {state: "accepted", attempts: 1}]);
  });

  it.each(["revocation", "workspace suspension"] as const)(
    "serializes in-flight signed ingress with %s and quarantines its committed event",
    async (change) => {
      await approved();
      const item = await candidate();
      expect((await grant(item)).json()).toMatchObject({outcome: "active"});
      const pause = await pauseAt("enqueue");
      const incoming = receive(item);
      let changing: Promise<Awaited<ReturnType<typeof grant>>> | undefined;
      try {
        const ingressPid = await blockedBy(pause.pid, "INSERT INTO servinexa_meta_workflow_queue");
        changing = (change === "revocation"
          ? grant(item, {expected_revision: 1}, "revoke")
          : suspension("suspended", 0)).then((response) => response);
        await blockedBy(ingressPid, change === "revocation"
          ? "UPDATE servinexa_managed_meta_bindings"
          : "FROM servinexa_provider_connections");
        expect(await count("servinexa_meta_workflow_queue")).toBe(0);
      } finally {
        await pause.release();
        await incoming;
        if (changing) expect((await changing).json()).toMatchObject(
          change === "revocation" ? {outcome: "revoked"} : {state: "suspended"},
        );
      }
      expect((await fixture.pool.query("SELECT state,code FROM servinexa_meta_workflow_queue")).rows)
        .toEqual([{state: "quarantined", code: "META_WORKFLOW_EXECUTION_CHANGED"}]);
      if (change === "revocation")
        expect((await grant(item, {expected_revision: 2}, "approve")).json()).toMatchObject({outcome: "active"});
      else expect((await suspension("active", 1)).statusCode).toBe(200);
      time += 10;
      expect(await worker.runOnce()).toMatchObject({processed: 0, accepted: 0});
      expect(sends).toEqual([]);
      await receive(item, "START", "15550000456");
      expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
    },
  );

  it("cannot complete or resurrect an old turn after revocation and reapproval commit ahead of its reply", async () => {
    await approved();
    const item = await candidate();
    expect((await grant(item)).json()).toMatchObject({outcome: "active"});
    await receive(item);
    const pause = await pauseAt("completion");
    const running = worker.runOnce();
    try {
      await blockedBy(pause.pid, "UPDATE servinexa_meta_workflow_events SET response=");
      expect(await count("runtime_conversations")).toBe(1);
      expect(await count("servinexa_meta_workflow_outbox")).toBe(0);
      expect((await grant(item, {expected_revision: 1}, "revoke")).json()).toMatchObject({outcome: "revoked"});
      expect((await grant(item, {expected_revision: 2}, "approve")).json()).toMatchObject({outcome: "active"});
    } finally {
      await pause.release();
      await running;
    }
    expect(sends).toEqual([]);
    expect(await count("servinexa_meta_workflow_outbox")).toBe(0);
    expect((await fixture.pool.query("SELECT response FROM servinexa_meta_workflow_events")).rows)
      .toEqual([{response: null}]);
    expect((await fixture.pool.query("SELECT state,code FROM servinexa_meta_workflow_queue")).rows)
      .toEqual([{state: "blocked", code: "NATIVE_WHATSAPP_RECOVERY_REQUIRED"}]);
    time += 10;
    expect(await worker.runOnce()).toMatchObject({processed: 0, accepted: 0});
    await receive(item, "START");
    expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
    expect(sends).toHaveLength(1);
    expect(await count("runtime_conversations")).toBe(2);
  });

  it.each([
    ["START", "complete"], ["RESTART", "complete"],
    ["START", "prepared"], ["START", "unknown"],
    ["START", "suspended"], ["START", "receipt_mismatch"],
    ["START", "leased"],
  ] as const)("recovers a cancelled applied turn only through explicit %s with proof=%s", async (command, proof) => {
    await approved();
    const item = await candidate();
    expect((await grant(item)).json()).toMatchObject({outcome: "active"});
    const scope = {
      tenantId: "default", applicationId: item.target.application_id, connectionId: item.account.connectionId,
    };
    const original = await managed.connection(scope);
    await receive(item);
    const nativeTurn = channels.publishedNativeTurn.bind(channels);
    const gate = Promise.withResolvers<void>();
    let returned = false;
    channels.publishedNativeTurn = async (...arguments_) => {
      const view = await nativeTurn(...arguments_);
      returned = true;
      await gate.promise;
      return view;
    };
    const running = worker.runOnce();
    try {
      await expect.poll(() => returned, {timeout: 2500, interval: 10}).toBe(true);
      expect(await count("runtime_conversations")).toBe(1);
      expect(await count("connect_channel_sessions")).toBe(1);
      expect(await count("servinexa_meta_workflow_outbox")).toBe(0);
      expect((await suspension("suspended", 0)).statusCode).toBe(200);
      expect((await suspension("active", 1)).statusCode).toBe(200);
      expect(await managed.connection(scope)).toEqual(original);
      expect((await fixture.pool.query("SELECT state,code FROM servinexa_meta_workflow_queue")).rows)
        .toEqual([{state: "quarantined", code: "META_WORKFLOW_EXECUTION_CHANGED"}]);
    } finally {
      gate.resolve();
      try { await running; }
      finally { channels.publishedNativeTurn = nativeTurn; }
    }
    expect(sends).toEqual([]);
    expect(await count("servinexa_meta_workflow_outbox")).toBe(0);
    expect((await fixture.pool.query("SELECT response FROM servinexa_meta_workflow_events")).rows)
      .toEqual([{response: null}]);
    expect((await fixture.pool.query("SELECT state,code FROM servinexa_meta_workflow_queue")).rows)
      .toEqual([{state: "blocked", code: "NATIVE_WHATSAPP_RECOVERY_REQUIRED"}]);
    const pending = (await fixture.pool.query(
      "SELECT message_id,claim,abandoned,response,payload FROM servinexa_meta_workflow_events",
    )).rows;
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({abandoned: false, response: null});
    expect((await fixture.pool.query("SELECT pending_message FROM servinexa_meta_workflow_peers")).rows)
      .toEqual([{pending_message: pending[0].message_id}]);
    time += 10;
    expect(await worker.runOnce()).toMatchObject({processed: 0, accepted: 0});
    expect(await count("runtime_conversations")).toBe(1);
    await receive(item, "1");
    expect(await worker.runOnce()).toMatchObject({processed: 0, accepted: 0});
    expect((await fixture.pool.query("SELECT state,code FROM servinexa_meta_workflow_queue ORDER BY ordinal")).rows)
      .toEqual([
        {state: "blocked", code: "NATIVE_WHATSAPP_RECOVERY_REQUIRED"},
        {state: "blocked", code: "NATIVE_WHATSAPP_RECOVERY_REQUIRED"},
      ]);
    expect((await fixture.pool.query(
      "SELECT message_id,claim,abandoned,response,payload FROM servinexa_meta_workflow_events",
    )).rows).toEqual(pending);
    expect(await count("runtime_conversations")).toBe(1);
    expect(await count("servinexa_meta_workflow_outbox")).toBe(0);
    if (proof === "prepared") await fixture.pool.query(
      "UPDATE connect_channel_sessions SET document=jsonb_set(document::jsonb,'{prepared}','{}'::jsonb)::text",
    );
    if (proof === "unknown") await fixture.pool.query(
      `INSERT INTO servinexa_meta_workflow_outbox
       (app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,scope_digest,payload,state,received_at)
       SELECT q.app_slot,q.tenant_id,q.application_id,q.connection_id,q.event_key,q.peer_hash,
         e.scope_digest,'owned-uncertain-send','unknown',$1
       FROM servinexa_meta_workflow_queue q JOIN servinexa_meta_workflow_events e
         ON e.connection_id=q.connection_id AND e.message_id=q.event_key WHERE e.message_id=$2`,
      [time, pending[0].message_id],
    );
    if (proof === "suspended") expect((await suspension("suspended", 2)).statusCode).toBe(200);
    if (proof === "receipt_mismatch") await fixture.pool.query(
      "UPDATE connect_channel_sessions SET document=jsonb_set(document::jsonb,'{last,fixture_mismatch}','true')::text",
    );
    const leaseUntil = time + 100;
    if (proof === "leased") await fixture.pool.query(
      "UPDATE servinexa_meta_workflow_events SET lease_until=$1 WHERE message_id=$2",
      [leaseUntil, pending[0].message_id],
    );
    const sessions = (await fixture.pool.query("SELECT * FROM connect_channel_sessions")).rows;
    const unknown = (await fixture.pool.query(
      "SELECT * FROM servinexa_meta_workflow_outbox WHERE state='unknown'",
    )).rows;
    await receive(item, command);
    expect(await worker.runOnce()).toMatchObject(
      proof === "complete" ? {processed: 1, accepted: 1} : {processed: 0, accepted: 0},
    );
    if (proof === "complete") {
      expect(sends).toHaveLength(1);
      expect(await count("runtime_conversations")).toBe(2);
      expect(await count("servinexa_meta_workflow_outbox")).toBe(1);
      expect((await fixture.pool.query(
        "SELECT * FROM connect_channel_sessions WHERE id=$1", [sessions[0].id],
      )).rows).toEqual(sessions);
      const retired = (await fixture.pool.query(
        "SELECT * FROM servinexa_meta_workflow_events WHERE message_id=$1", [pending[0].message_id],
      )).rows[0];
      expect(retired).toMatchObject({abandoned: false, payload: pending[0].payload, lease_until: 0});
      expect(retired.claim).not.toBe(pending[0].claim);
      const store = new PostgresNativeWhatsAppStore(fixture.pool, key, () => time, "meta");
      const replay = await store.claim({
        connection: item.account.connectionId, peer: retired.peer_hash, message: retired.message_id,
        scope: retired.scope_digest, request: retired.request_digest,
        binding: item.target.binding_id, version: item.target.publication_id,
        identify: channels.options.identify,
        prepare: () => { throw new Error("A cancelled applied turn must never be prepared again"); },
      });
      if (!("response" in replay)) throw new Error("Durable cancellation tombstone expected");
      expect(JSON.parse(replay.response)).toMatchObject({kind: "cancelled_applied_turn"});
      await expect(store.complete(item.account.connectionId, pending[0].message_id, pending[0].claim, "stale"))
        .rejects.toMatchObject({code: "NATIVE_WHATSAPP_LEASE_LOST"});
      expect((await fixture.pool.query("SELECT state FROM servinexa_meta_workflow_queue ORDER BY ordinal")).rows)
        .toEqual([{state: "quarantined"}, {state: "quarantined"}, {state: "done"}]);
    } else {
      expect(sends).toEqual([]);
      expect(await count("runtime_conversations")).toBe(1);
      expect((await fixture.pool.query("SELECT * FROM connect_channel_sessions")).rows).toEqual(sessions);
      expect((await fixture.pool.query(
        "SELECT message_id,claim,abandoned,response,payload FROM servinexa_meta_workflow_events",
      )).rows).toEqual(pending);
      expect((await fixture.pool.query("SELECT state,code FROM servinexa_meta_workflow_queue ORDER BY ordinal")).rows)
        .toEqual([
          {state: "blocked", code: "NATIVE_WHATSAPP_RECOVERY_REQUIRED"},
          {state: "blocked", code: "NATIVE_WHATSAPP_RECOVERY_REQUIRED"},
          proof === "leased" ? {state: "pending", code: "NATIVE_WHATSAPP_BUSY"} : proof === "suspended"
            ? {state: "pending", code: "PRODUCTION_NOT_ALLOWED"}
            : {state: "blocked", code: "NATIVE_WHATSAPP_RECOVERY_REQUIRED"},
        ]);
    }
    expect((await fixture.pool.query(
      "SELECT * FROM servinexa_meta_workflow_outbox WHERE state='unknown'",
    )).rows).toEqual(unknown);
    if (proof === "suspended") expect((await suspension("active", 3)).statusCode).toBe(200);
    if (proof === "leased") {
      expect((await fixture.pool.query(
        "SELECT due_at FROM servinexa_meta_workflow_queue WHERE state='pending'",
      )).rows).toEqual([{due_at: leaseUntil}]);
      time = leaseUntil;
      worker = makeWorker();
      expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
    }
    await receive(item, "START", "15550000456");
    expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
    expect(sends).toHaveLength(proof === "complete" || proof === "leased" ? 2 : 1);
  });

  it.each([
    ["revoke/reapprove", "START"],
    ["revoke/reapprove", "hello"],
    ["revoke/authorize/reapprove", "START"],
    ["revoke/authorize/reapprove", "hello"],
    ["suspend/resume", "START"],
    ["suspend/resume", "hello"],
  ] as const)(
    "abandons an unstarted cancelled claim after %s and accepts the same sender's %s",
    async (change, followup) => {
      await approved();
      const item = await candidate();
      expect((await grant(item)).json()).toMatchObject({outcome: "active"});
      await receive(item);
      const authorize = runtime.port.authorize;
      const gate = Promise.withResolvers<void>();
      let reached = false;
      let failure: unknown;
      runtime.port.authorize = async (publication, work, admitted) => {
        reached = true;
        await gate.promise;
        try { return await authorize(publication, work, admitted); }
        catch (error) { failure = error; throw error; }
      };
      const running = worker.runOnce();
      try {
        await expect.poll(() => reached, {timeout: 2500, interval: 10}).toBe(true);
        expect(await count("runtime_conversations")).toBe(0);
        expect(await count("connect_channel_sessions")).toBe(0);
        if (change !== "suspend/resume") {
          expect((await grant(item, {expected_revision: 1}, "revoke")).json()).toMatchObject({outcome: "revoked"});
          if (change === "revoke/reapprove")
            expect((await grant(item, {expected_revision: 2}, "approve")).json()).toMatchObject({outcome: "active"});
        } else {
          expect((await suspension("suspended", 0)).statusCode).toBe(200);
          expect((await suspension("active", 1)).statusCode).toBe(200);
        }
        if (change === "revoke/authorize/reapprove")
          await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
        else expect(await assertAdmitted(item)).toBe("admitted");
      } finally {
        gate.resolve();
        try { await running; }
        finally { runtime.port.authorize = authorize; }
      }
      expect(failure).toMatchObject({code: "META_WORKFLOW_EXECUTION_CHANGED"});
      expect(sends).toEqual([]);
      for (const table of [
        "runtime_conversations", "runtime_turns", "connect_channel_sessions",
        "connect_channel_outbound", "servinexa_meta_workflow_outbox",
      ]) expect(await count(table)).toBe(0);
      expect((await fixture.pool.query("SELECT state,code FROM servinexa_meta_workflow_queue")).rows)
        .toEqual([{state: "quarantined", code: "META_WORKFLOW_EXECUTION_CHANGED"}]);
      expect((await fixture.pool.query("SELECT response,abandoned,lease_until FROM servinexa_meta_workflow_events")).rows)
        .toEqual([{response: null, abandoned: true, lease_until: 0}]);
      expect((await fixture.pool.query("SELECT pending_message FROM servinexa_meta_workflow_peers")).rows)
        .toEqual([{pending_message: null}]);
      if (change === "revoke/authorize/reapprove")
        expect((await grant(item, {expected_revision: 2}, "approve")).json()).toMatchObject({outcome: "active"});
      time += 10;
      await receive(item, followup);
      expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
      expect(sends).toHaveLength(1);
      expect(await count("runtime_conversations")).toBe(1);
      expect((await fixture.pool.query("SELECT state,code FROM servinexa_meta_workflow_queue ORDER BY ordinal")).rows)
        .toEqual([
          {state: "quarantined", code: "META_WORKFLOW_EXECUTION_CHANGED"},
          {state: "done", code: null},
        ]);
    },
  );

  it.each([
    ["unstarted", "revoke/reapprove", "hello"],
    ["unstarted", "suspend/resume", "START"],
    ["continued", "revoke/reapprove", "1"],
    ["completed", "revoke/reapprove", "START"],
    ["completed", "suspend/resume", "RESTART"],
    ["prepared", "suspend/resume", "START"],
    ["unknown", "revoke/reapprove", "START"],
    ["leased", "suspend/resume", "START"],
  ] as const)(
    "reconciles a %s claim after transient failure, between-pass %s and same-sender %s",
    async (stage, change, followup) => {
      await approved();
      const item = await candidate();
      expect((await grant(item)).json()).toMatchObject({outcome: "active"});
      if (stage === "continued") {
        await receive(item);
        expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
      }
      const beforeSends = sends.length;
      const nativeTurn = channels.publishedNativeTurn.bind(channels);
      channels.publishedNativeTurn = async (...arguments_) => {
        if (stage === "completed" || stage === "prepared") await nativeTurn(...arguments_);
        throw new Error("Owned transient claimed-turn interruption");
      };
      try {
        await receive(item, stage === "continued" ? "1" : "START");
        expect(await worker.runOnce()).toMatchObject({processed: 0, accepted: 0});
      } finally { channels.publishedNativeTurn = nativeTurn; }
      const old = (await fixture.pool.query(
        `SELECT e.* FROM servinexa_meta_workflow_events e JOIN servinexa_meta_workflow_peers p
         ON p.connection_id=e.connection_id AND p.peer_hash=e.peer_hash AND p.pending_message=e.message_id`,
      )).rows[0];
      expect(old).toMatchObject({abandoned: false, response: null, lease_until: 0});
      expect((await fixture.pool.query(
        "SELECT state,code FROM servinexa_meta_workflow_queue WHERE event_key=$1", [old.message_id],
      )).rows).toEqual([{state: "pending", code: "META_WORKFLOW_PROCESSING_INTERRUPTED"}]);
      if (stage === "prepared") await fixture.pool.query(
        "UPDATE connect_channel_sessions SET document=jsonb_set(document::jsonb,'{prepared}','{}'::jsonb)::text",
      );
      if (stage === "unknown") await fixture.pool.query(
        `INSERT INTO servinexa_meta_workflow_outbox
         (app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,scope_digest,payload,state,received_at)
         SELECT q.app_slot,q.tenant_id,q.application_id,q.connection_id,q.event_key,q.peer_hash,
           e.scope_digest,'owned-uncertain-send','unknown',$1
         FROM servinexa_meta_workflow_queue q JOIN servinexa_meta_workflow_events e
           ON e.connection_id=q.connection_id AND e.message_id=q.event_key WHERE e.message_id=$2`,
        [time, old.message_id],
      );
      let leaseUntil = 0;
      if (stage === "leased") {
        const store = new PostgresNativeWhatsAppStore(fixture.pool, key, () => time, "meta");
        await store.claim({
          connection: old.connection_id, peer: old.peer_hash, message: old.message_id,
          scope: old.scope_digest, request: old.request_digest,
          binding: item.target.binding_id, version: item.target.publication_id,
          identify: channels.options.identify,
          prepare: () => { throw new Error("Crashed claim must retain its original preparation"); },
        });
        leaseUntil = Number((await fixture.pool.query(
          "SELECT lease_until FROM servinexa_meta_workflow_events WHERE message_id=$1", [old.message_id],
        )).rows[0].lease_until);
      }
      if (change === "revoke/reapprove") {
        expect((await grant(item, {expected_revision: 1}, "revoke")).json()).toMatchObject({outcome: "revoked"});
        expect((await grant(item, {expected_revision: 2}, "approve")).json()).toMatchObject({outcome: "active"});
      } else {
        expect((await suspension("suspended", 0)).statusCode).toBe(200);
        expect((await suspension("active", 1)).statusCode).toBe(200);
      }
      const cancelled = (await fixture.pool.query(
        "SELECT * FROM servinexa_meta_workflow_queue WHERE event_key=$1", [old.message_id],
      )).rows[0];
      expect(cancelled).toMatchObject({state: "quarantined", code: "META_WORKFLOW_EXECUTION_CHANGED"});
      const pending = (await fixture.pool.query(
        "SELECT * FROM servinexa_meta_workflow_events WHERE message_id=$1", [old.message_id],
      )).rows[0];
      const sessions = (await fixture.pool.query("SELECT * FROM connect_channel_sessions")).rows;
      const unknown = (await fixture.pool.query(
        "SELECT * FROM servinexa_meta_workflow_outbox WHERE state='unknown'",
      )).rows;
      worker = makeWorker();
      await receive(item, followup);
      const unresolved = ["prepared", "unknown", "leased"].includes(stage);
      expect(await worker.runOnce()).toMatchObject(
        unresolved ? {processed: 0, accepted: 0} : {processed: 1, accepted: 1},
      );
      if (unresolved) {
        expect(sends).toHaveLength(beforeSends);
        expect((await fixture.pool.query("SELECT * FROM connect_channel_sessions")).rows).toEqual(sessions);
        expect((await fixture.pool.query(
          "SELECT * FROM servinexa_meta_workflow_events WHERE message_id=$1", [old.message_id],
        )).rows[0]).toEqual(pending);
        expect((await fixture.pool.query("SELECT state,code,due_at FROM servinexa_meta_workflow_queue ORDER BY ordinal")).rows)
          .toEqual(stage === "leased" ? [
            {state: "quarantined", code: "META_WORKFLOW_EXECUTION_CHANGED", due_at: cancelled.due_at},
            {state: "pending", code: "NATIVE_WHATSAPP_BUSY", due_at: leaseUntil},
          ] : [
            {state: "blocked", code: "NATIVE_WHATSAPP_RECOVERY_REQUIRED", due_at: cancelled.due_at},
            {state: "blocked", code: "NATIVE_WHATSAPP_RECOVERY_REQUIRED", due_at: time},
          ]);
        expect((await fixture.pool.query("SELECT pending_message FROM servinexa_meta_workflow_peers")).rows)
          .toEqual([{pending_message: old.message_id}]);
      } else {
        expect(sends).toHaveLength(beforeSends + 1);
        expect((await fixture.pool.query(
          "SELECT * FROM servinexa_meta_workflow_queue WHERE event_key=$1", [old.message_id],
        )).rows[0]).toEqual(cancelled);
        const retired = (await fixture.pool.query(
          "SELECT * FROM servinexa_meta_workflow_events WHERE message_id=$1", [old.message_id],
        )).rows[0];
        expect(retired.payload).toBe(old.payload);
        expect(retired.claim).not.toBe(old.claim);
        expect(retired.abandoned).toBe(stage !== "completed");
        expect(retired.response === null).toBe(stage !== "completed");
        expect(await count("runtime_conversations")).toBe(stage === "completed" ? 2 : 1);
        expect((await fixture.pool.query(
          "SELECT count(*)::int n FROM servinexa_meta_workflow_outbox WHERE event_key=$1", [old.message_id],
        )).rows).toEqual([{n: 0}]);
      }
      expect((await fixture.pool.query(
        "SELECT * FROM servinexa_meta_workflow_outbox WHERE state='unknown'",
      )).rows).toEqual(unknown);
      if (stage === "leased") {
        expect((await fixture.pool.query("SELECT poll_at FROM servinexa_managed_meta_work")).rows)
          .toEqual([{poll_at: leaseUntil}]);
        worker = makeWorker();
        time = leaseUntil - 1;
        expect(await worker.runOnce()).toMatchObject({processed: 0, accepted: 0});
        expect((await fixture.pool.query(
          "SELECT lease_until FROM servinexa_meta_workflow_events WHERE message_id=$1", [old.message_id],
        )).rows).toEqual([{lease_until: leaseUntil}]);
        time = leaseUntil;
        worker = makeWorker();
        expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
        expect(sends).toHaveLength(1);
        expect(await count("servinexa_meta_workflow_queue")).toBe(2);
        expect((await fixture.pool.query(
          "SELECT abandoned,response,lease_until FROM servinexa_meta_workflow_events WHERE message_id=$1",
          [old.message_id],
        )).rows).toEqual([{abandoned: true, response: null, lease_until: 0}]);
      }
    },
  );

  it.each(["revoke/reapprove", "suspend/resume"] as const)(
    "preserves the original durable cancellation when a selected turn expires after %s",
    async (change) => {
      await approved();
      const item = await candidate();
      expect((await grant(item)).json()).toMatchObject({outcome: "active"});
      const original = await managed.connection({
        tenantId: "default", applicationId: item.target.application_id, connectionId: item.account.connectionId,
      });
      await receive(item);
      const publication = runtime.publication;
      const gate = Promise.withResolvers<void>();
      let reached = false, failure: unknown;
      runtime.publication = async (connection) => {
        reached = true;
        await gate.promise;
        try { return await publication(connection); }
        catch (error) { failure = error; throw error; }
      };
      const running = worker.runOnce();
      let cancelled: unknown;
      try {
        await expect.poll(() => reached, {timeout: 2500, interval: 10}).toBe(true);
        if (change === "revoke/reapprove") {
          expect((await grant(item, {expected_revision: 1}, "revoke")).json()).toMatchObject({outcome: "revoked"});
          expect((await grant(item, {expected_revision: 2}, "approve")).json()).toMatchObject({outcome: "active"});
        } else {
          expect((await suspension("suspended", 0)).statusCode).toBe(200);
          expect((await suspension("active", 1)).statusCode).toBe(200);
        }
        cancelled = (await fixture.pool.query("SELECT * FROM servinexa_meta_workflow_queue")).rows;
        expect(cancelled).toMatchObject([{state: "quarantined", code: "META_WORKFLOW_EXECUTION_CHANGED"}]);
        time = original!.expires_at;
      } finally {
        gate.resolve();
        try { await running; }
        finally { runtime.publication = publication; }
      }
      expect(failure).toMatchObject({code: "META_WORKFLOW_APPROVAL_EXPIRED"});
      expect((await fixture.pool.query("SELECT * FROM servinexa_meta_workflow_queue")).rows).toEqual(cancelled);
      expect(sends).toEqual([]);
      for (const table of ["runtime_conversations", "connect_channel_sessions", "servinexa_meta_workflow_events",
        "servinexa_meta_workflow_outbox", "servinexa_managed_meta_work"])
        expect(await count(table)).toBe(0);
    },
  );

  it("does not revive a stale queued reply or pending ingress after suspend/resume", async () => {
    await approved();
    const item = await candidate();
    expect((await grant(item)).json()).toMatchObject({outcome: "active"});
    throttled = true;
    await receive(item);
    expect(await worker.runOnce()).toMatchObject({processed: 1});
    expect(sends).toHaveLength(1);
    await receive(item, "START", "15550000456");
    expect((await suspension("suspended", 0)).statusCode).toBe(200);
    await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
    expect((await fixture.pool.query("SELECT state,attempts,code FROM servinexa_meta_workflow_outbox")).rows)
      .toEqual([{state: "failed", attempts: 1, code: "META_WORKFLOW_EXECUTION_CHANGED"}]);
    expect((await fixture.pool.query(
      "SELECT state,code FROM servinexa_meta_workflow_queue ORDER BY ordinal DESC LIMIT 1",
    )).rows).toEqual([{state: "quarantined", code: "META_WORKFLOW_EXECUTION_CHANGED"}]);
    expect((await suspension("active", 1)).statusCode).toBe(200);
    expect(await assertAdmitted(item)).toBe("admitted");
    throttled = false;
    time += 10;
    expect(await worker.runOnce()).toMatchObject({processed: 0, accepted: 0});
    expect(sends).toHaveLength(1);
    expect(await count("runtime_conversations")).toBe(1);
    await receive(item, "START", "15550000789");
    expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
    expect(sends).toHaveLength(2);
    expect((await fixture.pool.query("SELECT state,attempts FROM servinexa_meta_workflow_outbox ORDER BY ordinal")).rows)
      .toEqual([{state: "failed", attempts: 1}, {state: "accepted", attempts: 1}]);
  });

  it("cancels persisted managed work during transport-disabled suspension/resume without reviving unknown sends", async () => {
    await approved();
    const item = await candidate();
    expect((await grant(item)).json()).toMatchObject({outcome: "active"});
    const scope = {
      tenantId: "default", applicationId: item.target.application_id, connectionId: item.account.connectionId,
    };
    const previous = await managed.connection(scope);
    throttled = true;
    await receive(item);
    expect(await worker.runOnce()).toMatchObject({processed: 1});
    time++;
    uncertain = true;
    await receive(item, "START", "15550000456");
    expect(await worker.runOnce()).toMatchObject({processed: 1, unknown: 1});
    await receive(item, "START", "15550000789");
    const unknown = (await fixture.pool.query(
      "SELECT * FROM servinexa_meta_workflow_outbox WHERE state='unknown'",
    )).rows;
    expect(unknown).toHaveLength(1);
    const disabledConfig = {...config};
    delete disabledConfig.managedMeta;
    delete disabledConfig.metaWorkflow;
    delete disabledConfig.metaOnboarding;
    const disabled = createProductionPlatform(fixture.pool, disabledConfig);
    try {
      for (const [expected_revision, state] of ["suspended", "active"].entries()) {
        const response = await disabled.app.inject({
          url: "/control/api/operator/workspaces/default/production-suspension",
          method: "PUT", headers: {authorization: "Bearer " + tokens.operator},
          payload: {expected_revision, state, reason: "Synthetic transport-disabled decision"},
        });
        expect(response.statusCode).toBe(200);
      }
    } finally { await disabled.app.close(); }
    expect(await managed.connection(scope)).toEqual(previous);
    expect(await assertAdmitted(item)).toBe("admitted");
    expect((await fixture.pool.query(
      "SELECT state,attempts,code FROM servinexa_meta_workflow_outbox ORDER BY ordinal",
    )).rows).toEqual([
      {state: "failed", attempts: 1, code: "META_WORKFLOW_EXECUTION_CHANGED"},
      {state: "unknown", attempts: 1, code: null},
    ]);
    expect((await fixture.pool.query(
      "SELECT state,code FROM servinexa_meta_workflow_queue ORDER BY ordinal DESC LIMIT 1",
    )).rows).toEqual([{state: "quarantined", code: "META_WORKFLOW_EXECUTION_CHANGED"}]);
    expect(await count("servinexa_managed_meta_work")).toBe(0);
    throttled = false;
    uncertain = false;
    time += 10;
    expect(await worker.runOnce()).toMatchObject({processed: 0, accepted: 0});
    expect(sends).toHaveLength(2);
    await receive(item, "START", "15550000999");
    expect(await worker.runOnce()).toMatchObject({processed: 1, accepted: 1});
    expect(sends).toHaveLength(3);
    expect((await fixture.pool.query(
      "SELECT * FROM servinexa_meta_workflow_outbox WHERE state='unknown'",
    )).rows).toEqual(unknown);
  });

  it("does not let revoking an old publication disable a replacement on the same connection", async () => {
    await approved();
    const old = await candidate();
    expect((await grant(old)).json()).toMatchObject({outcome: "active"});
    const draft = await fixture.control.saveDraft(seed, old.target.application_id, {
      definition: canonicalJson({...definition, messages: {...definition.messages, end: "New authored ending."}}),
      capabilities: "[]", canvas: {positions: {}, names: {}}, title: "Replacement publication", base_version: 1,
    });
    const version: StudioVersion = await fixture.control.publish(seed, old.target.application_id, draft.id, draft.revision);
    const binding: ChannelBinding = await channels.bind(admin, old.target.application_id, {
      channel: "whatsapp", account_id: old.account.connectionId, version_id: version.id, name: "Replacement publication",
    });
    const replacement: Candidate = {
      target: {...old.target, binding_id: binding.id, publication_id: version.id}, account: old.account,
      publication: {...old.publication, binding, version},
    };
    expect((await grant(replacement)).json()).toMatchObject({outcome: "active"});
    expect((await grant(old, {expected_revision: 1}, "revoke")).json()).toMatchObject({outcome: "revoked"});
    expect(await assertAdmitted(replacement)).toBe("admitted");
    expect(await managed.connection({
      tenantId: "default", applicationId: old.target.application_id, connectionId: old.account.connectionId,
    })).toMatchObject({version_id: version.id});
  });

  it("holds first-time suspension behind a paused direct hybrid callback through final recheck and commit, ahead of later readers", async () => {
    const item = await candidate();
    item.publication.binding = await channels.bind(admin, item.target.application_id, {
      channel: "web_chat", runtime_placement: "hybrid", version_id: item.target.publication_id, name: "Hybrid test channel",
    });
    item.target.binding_id = item.publication.binding.id;
    await system.production.change(operator, "default", {
      revision: 0, state: "active", reason: "Synthetic hybrid publication approval",
      evidence_ref: "synthetic-hybrid-review", expires_at: now + 300,
      grants: [{binding_id: item.target.binding_id, version_id: item.target.publication_id}],
    });
    expect(await count("servinexa_production_workspace_suspensions")).toBe(0);
    const repository = system.production.repository as PostgresProductionRepository;
    const reader = await fixture.pool.connect(), later = await fixture.pool.connect();
    const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
    let callback: Promise<unknown> | undefined, changing: ReturnType<typeof suspension> | undefined;
    let following: Promise<boolean | undefined> | undefined;
    try {
      await reader.query("BEGIN; SET LOCAL lock_timeout='3s'");
      await later.query("BEGIN; SET LOCAL lock_timeout='3s'");
      const readerPid = Number((await reader.query("SELECT pg_backend_pid() pid")).rows[0].pid);
      callback = repository.withClient(reader, "default", async (record) => {
        // Hybrid broker/offline/settlement reconstruct a service around this transaction-bound snapshot.
        const hybrid = new ProductionService({
          guard: async (_tenant, work) => work(record),
          transaction: async () => { throw new Error("Read-only hybrid authority"); },
        }, system.production.clock, system.production.requirements, system.production.validateActor);
        expect(record.workspace_suspended).toBe(false);
        entered.resolve();
        await resume.promise;
        return hybrid.executeApprovedPublication(item.publication, async () => "admitted", undefined, "admitted_conversation");
      });
      await entered.promise;
      changing = suspension("suspended", 0);
      const writerPid = await blockedBy(readerPid, "pg_advisory_xact_lock(");
      following = repository.withClient(later, "default", async (record) => record.workspace_suspended);
      await blockedBy(writerPid, "pg_advisory_xact_lock_shared(");
      expect(await count("servinexa_production_workspace_suspensions")).toBe(0);
      resume.resolve();
      expect(await callback).toBe("admitted");
      await blockedBy(readerPid, "pg_advisory_xact_lock(");
      await reader.query("COMMIT");
      expect((await changing).json()).toMatchObject({state: "suspended", revision: 1});
      expect(await following).toBe(true);
      await later.query("COMMIT");
      await expect(assertAdmitted(item)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
    } finally {
      resume.resolve();
      try { await callback; } catch { /* The owning transaction is rolled back below. */ }
      await reader.query("ROLLBACK");
      try { await changing; } catch { /* A failed assertion must not retain the waiting writer. */ }
      try { await following; } catch { /* The later reader is rolled back below. */ }
      await later.query("ROLLBACK");
      reader.release();
      later.release();
    }
  });
  it("uses legacy authorization only when the exact scoped grant is absent, never for a denied or revoked tombstone", async () => {
    const first = await candidate(), second = await candidate();
    await system.production.change(operator, "default", {
      revision: 0, state: "active", reason: "Synthetic grandfathered publication review",
      evidence_ref: "synthetic-legacy-decision", expires_at: now + 300,
      grants: [first, second].map((item) => ({
        binding_id: item.target.binding_id, version_id: item.target.publication_id,
      })),
    });
    expect(await assertAdmitted(first)).toBe("admitted");
    expect(await assertAdmitted(second)).toBe("admitted");
    expect((await qualification()).statusCode).toBe(200);
    expect((await rule({state: "revoked"})).statusCode).toBe(200);
    expect((await grant(first)).json()).toMatchObject({outcome: "denied", blockers: ["STANDING_RULE_REQUIRED"]});
    await expect(assertAdmitted(first)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
    expect(await assertAdmitted(second)).toBe("admitted");
    expect((await grant(first, {expected_revision: 1}, "revoke")).json()).toMatchObject({outcome: "revoked"});
    await expect(assertAdmitted(first)).rejects.toMatchObject({code: "PRODUCTION_NOT_ALLOWED"});
    expect(await assertAdmitted(second)).toBe("admitted");
  });
});

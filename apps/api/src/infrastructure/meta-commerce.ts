import type { Pool, PoolClient } from "pg";
import type {
  ControlIdentity,
  MetaCommerceCatalogPage,
  MetaCommerceRequest,
  MetaCommerceRequestPage,
  MetaCommerceStatus,
  CommerceCheckoutView,
  ProviderConnection,
  StudioApplication,
  MetaCommerceSettingsContext,
  MetaCommerceSettingsHistoryPage,
  MetaCommerceSettingsObservationHistoryPage,
  ManagedMetaCommerceBindingView,
} from "@servinexa/contracts";
import { applicationEnvironment, canonicalJson } from "@servinexa/contracts";
import { ControlRejected, requireRole } from "../application/control-policy.js";
import type { MetaWorkflowConfiguration, MetaWorkflowConnection } from "../config/meta-workflow.js";
import { MetaProtection } from "./meta-graph.js";
import { verifyMetaCommerceSchema, verifyMetaSettingsSchema, verifyMetaSettingsCommandsSchema } from "./meta-workflow-schema.js";
import { MetaCommerceSettingsStore, type MetaCommerceSettingsAuthority } from "./meta-commerce-settings.js";
import { settingsConfirmation } from "../application/meta-commerce-settings.js";
import {
  CommerceCheckouts,
  type CommerceCheckoutAuthority,
} from "./commerce-checkouts.js";
import { MetaStock, type MetaStockAuthority } from "./meta-stock.js";
import type { ProductionAuthorityRecord } from "../application/production.js";
import type { ManagedMetaRegistry } from "../application/managed-meta.js";
import type { ManagedMetaCommerceBindings } from "./managed-meta-commerce.js";

export class MetaCommerce {
  private readonly protection: MetaProtection;
  private readonly configuration: MetaWorkflowConfiguration;
  private readonly checkouts: CommerceCheckouts;
  private readonly stock: MetaStock;
  private readonly settingsStore: MetaCommerceSettingsStore;
  constructor(
    private readonly pool: Pool,
    configuration: MetaWorkflowConfiguration,
    key: Uint8Array,
    private readonly revalidate: (
      actor: ControlIdentity,
      client: PoolClient,
    ) => Promise<void>,
    private readonly clock: () => number,
    private readonly inspect?: (
      tenant: string,
      application: string,
      connection: string,
      after?: string,
      validate?: (authority: ProductionAuthorityRecord) => Promise<void>,
    ) => Promise<MetaCommerceCatalogPage>,
    private readonly checkoutAuthority?: CommerceCheckoutAuthority,
    private readonly stockAuthority?: MetaStockAuthority,
    private readonly settingsAuthority?: MetaCommerceSettingsAuthority,
    private readonly managed?: {
      registry: ManagedMetaRegistry<PoolClient, MetaWorkflowConnection>;
      bindings?: ManagedMetaCommerceBindings;
    },
  ) {
    this.protection = new MetaProtection(key);
    this.configuration = structuredClone(configuration);
    this.checkouts = new CommerceCheckouts(pool, key, clock);
    this.stock = new MetaStock(pool, key, clock);
    this.settingsStore = new MetaCommerceSettingsStore(pool, key, clock);
  }
  private async scoped<T>(
    actor: ControlIdentity,
    application: string,
    connection: string,
    work: (client: PoolClient, tenant: string) => Promise<T>,
  ) {
    const tenant = requireRole(actor);
    if (actor.development || (actor.session_expires_at ?? 0) <= this.clock())
      throw new ControlRejected(403, "AUTH_REQUIRED");
    if (
      ![application, connection].every((id) =>
        /^[a-f0-9]{32}$(?![\s\S])/.test(id),
      )
    )
      throw new ControlRejected(422, "INVALID_REQUEST");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'",
      );
      await client.query("SELECT pg_advisory_xact_lock_shared(hashtextextended($1,770622))",
        [`scoped.production:${tenant}`]);
      await this.validateScope(actor, client, application, connection);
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
  private async effective(tenant: string, application: string, connection: string, client?: PoolClient) {
    const scope = {tenantId: tenant, applicationId: application, connectionId: connection};
    return await this.managed?.registry.connection(scope, client) ??
      (!await this.managed?.registry.hasBinding?.(scope, client)
        ? this.configuration.connections.find(item => item.tenant_id === tenant &&
          item.application_id === application && item.provider_connection_id === connection) : undefined);
  }
  binding(actor: ControlIdentity, application: string, connection: string, tenant = actor.tenant_id,
    operator = false): Promise<ManagedMetaCommerceBindingView> {
    if (this.managed?.bindings)
      return this.managed.bindings.view(actor, {tenantId: tenant ?? "", applicationId: application, connectionId: connection}, operator);
    if (operator) throw new ControlRejected(503, "MANAGED_META_COMMERCE_DISABLED");
    return this.scoped(actor, application, connection, async () => ({
      configured: false, can_save: false, proposal: null, has_active_binding: false,
    }));
  }
  saveBinding(actor: ControlIdentity, application: string, connection: string, value: unknown) {
    if (!this.managed?.bindings) throw new ControlRejected(503, "MANAGED_META_COMMERCE_DISABLED");
    return this.managed.bindings.save(actor, {
      tenantId: requireRole(actor, true, true), applicationId: application, connectionId: connection,
    }, value);
  }
  discoverBindingCatalog(actor: ControlIdentity, application: string, connection: string, value: unknown) {
    if (!this.managed?.bindings) throw new ControlRejected(503, "MANAGED_META_COMMERCE_DISABLED");
    return this.managed.bindings.discoverCatalog(actor, {
      tenantId: requireRole(actor, true, true), applicationId: application, connectionId: connection,
    }, value);
  }
  bindingHistory(actor: ControlIdentity, application: string, connection: string, query: Record<string, unknown> = {},
    tenant = actor.tenant_id, operator = false) {
    if (!this.managed?.bindings) throw new ControlRejected(503, "MANAGED_META_COMMERCE_DISABLED");
    return this.managed.bindings.history(actor, {tenantId: tenant ?? "", applicationId: application, connectionId: connection}, query, operator);
  }
  private async validateScope(
    actor: ControlIdentity,
    client: PoolClient,
    application: string,
    connection: string,
    revision?: number,
  ) {
    const tenant = requireRole(actor);
    if (actor.development || (actor.session_expires_at ?? 0) <= this.clock())
      throw new ControlRejected(403, "AUTH_REQUIRED");
    await this.revalidate(actor, client);
    const row = (
      await client.query(
        `SELECT c.id FROM servinexa_provider_connections c
         JOIN studio_applications a ON a.tenant_id=c.tenant_id AND a.id=c.application_id
         WHERE c.tenant_id=$1 AND c.application_id=$2 AND c.id=$3
           AND c.document->>'provider'='meta_cloud'
           AND ($4::text IS NULL OR c.document->>'revision'=$4) FOR SHARE OF a,c`,
        [tenant, application, connection, revision?.toString() ?? null],
      )
    ).rows[0];
    if (!row) throw new ControlRejected(404, "NOT_FOUND");
  }
  private providerValidation(
    actor: ControlIdentity,
    application: string,
    connection: string,
    revision: number,
  ) {
    return async (authority: ProductionAuthorityRecord) => {
      requireRole(actor, true, true);
      if (!authority.transaction)
        throw new ControlRejected(503, "META_COMMERCE_AUTHORITY_UNAVAILABLE");
      await this.validateScope(
        actor, authority.transaction as PoolClient, application, connection, revision,
      );
    };
  }
  private async stockReservation(actor: ControlIdentity, client: PoolClient, configured: MetaWorkflowConnection) {
    const {tenant_id: tenant, application_id: application, provider_connection_id: connection} = configured;
    await this.validateScope(actor, client, application, connection, configured.provider_revision);
    const row = (await client.query<{provider: ProviderConnection; application: string}>(
      `SELECT c.document provider,a.document application FROM servinexa_provider_connections c
       JOIN studio_applications a ON a.id=c.application_id AND a.tenant_id=c.tenant_id
       WHERE c.tenant_id=$1 AND c.application_id=$2 AND c.id=$3`,
      [tenant, application, connection],
    )).rows[0];
    if (!row) throw new ControlRejected(403, "PROVIDER_RUNTIME_SCOPE_DENIED");
    const app = JSON.parse(row.application) as StudioApplication, provider = row.provider;
    if (app.status !== "active" || app.offboarding || applicationEnvironment(app) !== "production" ||
      provider.environment !== "production" || !provider.provider_approved || provider.expires_at <= this.clock() ||
      canonicalJson(provider.assets) !== canonicalJson({
        app_id: configured.app_id, waba_id: configured.waba_id,
        phone_number_id: configured.phone_number_id, graph_version: configured.graph_version,
      }))
      throw new ControlRejected(403, "PROVIDER_RUNTIME_SCOPE_DENIED");
    if ((await client.query("SELECT to_regclass('servinexa_meta_number_transfers') marker")).rows[0].marker &&
      (await client.query(`SELECT 1 FROM servinexa_meta_number_transfers
        WHERE tenant_id=$1 AND source_application_id=$2 AND source_connection_id=$3 AND phone_number_id=$4 LIMIT 1`,
      [tenant, application, connection, configured.phone_number_id])).rows.length)
      throw new ControlRejected(403, "PROVIDER_RUNTIME_SCOPE_DENIED");
  }
  async status(
    actor: ControlIdentity,
    application: string,
    connection: string,
  ): Promise<MetaCommerceStatus> {
    return this.scoped(
      actor,
      application,
      connection,
      async (_client, tenant) => {
        const scope = {tenantId: tenant, applicationId: application, connectionId: connection};
        const managedBinding = !!await this.managed?.registry.hasBinding?.(scope, _client);
        const binding: ManagedMetaCommerceBindingView = this.managed?.bindings
          ? await this.managed.bindings.viewInTransaction(_client, actor, scope)
          : {configured: false, can_save: false, proposal: null, has_active_binding: false};
        const configured = await this.effective(tenant, application, connection, _client);
        const commerce = configured?.commerce;
        const settingsInstalled = !!(await _client.query(
          "SELECT to_regclass('servinexa_meta_settings_metadata') marker",
        )).rows[0].marker;
        const saved = settingsInstalled ? (await _client.query<{ phone: string; revision: string }>(
          `SELECT document#>>'{assets,phone_number_id}' phone,document->>'revision' revision FROM servinexa_provider_connections
           WHERE tenant_id=$1 AND application_id=$2 AND id=$3`, [tenant, application, connection],
        )).rows[0] : undefined;
        const context: MetaCommerceSettingsContext | undefined = saved && /^[1-9][0-9]{0,31}$(?![\s\S])/.test(saved.phone) &&
          /^[1-9][0-9]{0,15}$(?![\s\S])/.test(saved.revision) && Number.isSafeInteger(Number(saved.revision))
          ? { phone_number_id: saved.phone, provider_revision: Number(saved.revision) } : undefined;
        const settings = context
          ? this.settingsStore.present(await this.settingsStore.local(_client,
            [tenant, application, connection, context.phone_number_id]), context)
          : undefined;
        const commandsInstalled = settingsInstalled && !!(await _client.query(
          "SELECT to_regclass('servinexa_meta_settings_commands_metadata') marker",
        )).rows[0].marker;
        const settingsHistory = settingsInstalled
          ? await this.settingsStore.history(_client, [tenant, application, connection]) : undefined;
        const settingsObservations = settingsInstalled
          ? await this.settingsStore.observations(_client, [tenant, application, connection], { order: "desc" }) : undefined;
        const installed = (
          await _client.query(
            "SELECT to_regclass('servinexa_meta_commerce_requests') installed",
          )
        ).rows[0].installed;
        const hasRequests =
          installed &&
          (
            await _client.query(
              "SELECT 1 FROM servinexa_meta_commerce_requests WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 LIMIT 1",
              [tenant, application, connection],
            )
          ).rowCount !== 0;
        return {
          binding,
          configured: !!commerce,
          has_requests: !!hasRequests,
          catalog_id: commerce?.catalog_id ?? null,
          accepts_order_requests: commerce?.accept_order_requests ?? false,
          checkout_configured: !!commerce?.checkout && !!this.checkoutAuthority,
          availability_configured:
            !!commerce?.manage_availability && !!this.stockAuthority,
          settings_configured: !!commerce && !managedBinding && !!this.settingsAuthority && !!commandsInstalled,
          settings_write_configured: !!commerce?.manage_settings && !!this.settingsAuthority && !!commandsInstalled,
          ...(settings ? { settings } : {}),
          ...(context ? { settings_context: context } : {}),
          ...(settingsHistory ? { settings_history: settingsHistory } : {}),
          ...(settingsObservations ? { settings_observations: settingsObservations } : {}),
        };
      },
    );
  }
  async settings(
    actor: ControlIdentity,
    application: string,
    connection: string,
    input: unknown,
    read = false,
  ) {
    const tenant = requireRole(actor, true, true);
    settingsConfirmation(input, !read);
    const configured = await this.effective(tenant, application, connection);
    await this.scoped(actor, application, connection, async client => {
      const installed = (await client.query(`SELECT to_regclass('servinexa_meta_settings_metadata') marker,
        to_regclass('servinexa_meta_settings_commands_metadata') commands`)).rows[0];
      if (!installed.marker || !installed.commands)
        throw new ControlRejected(503, "META_SETTINGS_DISABLED");
      await verifyMetaSettingsSchema(client);
      await verifyMetaSettingsCommandsSchema(client);
      if (configured) await this.stockReservation(actor, client, configured);
    });
    if (!this.settingsAuthority || !configured?.commerce || (!read && !configured.commerce.manage_settings) ||
      await this.managed?.registry.hasBinding?.({tenantId: tenant, applicationId: application, connectionId: connection}))
      throw new ControlRejected(503, "META_SETTINGS_DISABLED");
    return this.settingsAuthority.run([tenant, application, connection], (phone, port) => {
      if (phone !== configured.phone_number_id) throw new ControlRejected(403, "PROVIDER_RUNTIME_SCOPE_DENIED");
      const scope = [tenant, application, connection, phone] as const;
      const authorize = (client: PoolClient) => this.stockReservation(actor, client, configured);
      const context = { phone_number_id: phone, provider_revision: configured.provider_revision };
      return read
        ? this.settingsStore.read(scope, port, authorize, context)
        : this.settingsStore.update(scope, actor.actor_id, input, port, authorize, context);
    }, this.providerValidation(actor, application, connection, configured.provider_revision));
  }
  settingsHistory(actor: ControlIdentity, application: string, connection: string,
    query: Record<string, unknown> = {}): Promise<MetaCommerceSettingsHistoryPage> {
    return this.scoped(actor, application, connection, client =>
      this.settingsStore.history(client, [requireRole(actor), application, connection], query));
  }
  settingsObservations(actor: ControlIdentity, application: string, connection: string,
    query: Record<string, unknown> = {}): Promise<MetaCommerceSettingsObservationHistoryPage> {
    return this.scoped(actor, application, connection, client =>
      this.settingsStore.observations(client, [requireRole(actor), application, connection], query));
  }
  async catalog(
    actor: ControlIdentity,
    application: string,
    connection: string,
    input: unknown,
  ): Promise<MetaCommerceCatalogPage> {
    requireRole(actor, true, true);
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some(
        (key) => !["confirmProviderCalls", "after"].includes(key),
      ) ||
      (input as { confirmProviderCalls?: unknown }).confirmProviderCalls !==
        true ||
      ((input as { after?: unknown }).after !== undefined &&
        (typeof (input as { after: unknown }).after !== "string" ||
          !/^[A-Za-z0-9_+/=-]{1,2048}$(?![\s\S])/.test(
            (input as { after: string }).after,
          )))
    )
      throw new ControlRejected(422, "META_COMMERCE_CONFIRMATION_REQUIRED");
    const after = (input as { after?: string }).after;
    const tenant = requireRole(actor, true, true);
    await this.scoped(actor, application, connection, async () => {});
    const configured = await this.effective(tenant, application, connection);
    if (!this.inspect || !configured?.commerce)
      throw new ControlRejected(503, "META_COMMERCE_DISABLED");
    const page = await this.inspect(
      tenant, application, connection, after,
      this.providerValidation(actor, application, connection, configured.provider_revision),
    );
    return this.scoped(
      actor,
      application,
      connection,
      async (_client) => {
        const catalog = configured.commerce?.catalog_id;
        if (catalog) {
          const history = await this.stock.histories(
            _client,
            [tenant, application, connection],
            catalog,
            page.products.map((item) => item.id),
          );
          for (const product of page.products) {
            const view = history.get(product.id);
            if (view) product.stock_update = view;
          }
        }
        return page;
      },
    );
  }
  requests(
    actor: ControlIdentity,
    application: string,
    connection: string,
    cursor?: string,
  ): Promise<MetaCommerceRequestPage> {
    return this.scoped(
      actor,
      application,
      connection,
      async (client, tenant) => {
        let before: [number, string] | undefined;
        if (cursor !== undefined) {
          try {
            if (!/^[A-Za-z0-9_-]{1,200}$(?![\s\S])/.test(cursor))
              throw new Error();
            const value: unknown = JSON.parse(
              Buffer.from(cursor, "base64url").toString("utf8"),
            );
            if (
              !Array.isArray(value) ||
              value.length !== 2 ||
              typeof value[0] !== "number" ||
              !Number.isFinite(value[0]) ||
              value[0] < 0 ||
              typeof value[1] !== "string" ||
              !/^[a-f0-9]{32}$(?![\s\S])/.test(value[1])
            )
              throw new Error();
            before = value as [number, string];
          } catch {
            throw new ControlRejected(422, "INVALID_PAGINATION");
          }
        }
        await verifyMetaCommerceSchema(client);
        const rows = (
          await client.query<{
            app_slot: string;
            reference: string;
            payload: string;
            received_at: number;
          }>(
            `SELECT app_slot,reference,payload,received_at FROM servinexa_meta_commerce_requests
         WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3
           ${before ? "AND (received_at,reference)<($4,$5)" : ""}
         ORDER BY received_at DESC,reference DESC LIMIT 21`,
            [tenant, application, connection, ...(before ?? [])],
          )
        ).rows;
        const items = rows.slice(0, 20).map((row): MetaCommerceRequest => ({
          ...this.protection.open<
            Omit<MetaCommerceRequest, "reference" | "received_at" | "status">
          >(
            "meta.commerce.request.v1:" +
              canonicalJson([
                row.app_slot,
                tenant,
                application,
                connection,
                row.reference,
              ]),
            row.payload,
          ),
          reference: row.reference,
          received_at: Number(row.received_at),
          status: "request_received",
        }));
        const last = items.at(-1);
        const histories = await this.checkouts.histories(
          client,
          [tenant, application, connection],
          items.map((item) => item.reference),
        );
        for (const item of items) {
          const checkout = histories.get(item.reference);
          if (checkout) item.checkout = checkout;
        }
        const checks = await this.stock.sellerHistories(
          client,
          [tenant, application, connection],
          items.map((item) => item.reference),
        );
        for (const item of items) {
          const check = checks.get(item.reference);
          if (check) item.seller_stock_check = check;
        }
        return {
          items,
          next_cursor:
            rows.length > 20 && last
              ? Buffer.from(
                  JSON.stringify([last.received_at, last.reference]),
                ).toString("base64url")
              : null,
        };
      },
    );
  }
  async checkout(
    actor: ControlIdentity,
    application: string,
    connection: string,
    reference: string,
    input: unknown,
    reconcile = false,
  ): Promise<CommerceCheckoutView> {
    const tenant = requireRole(actor, true, true);
    await this.scoped(actor, application, connection, async () => {});
    const configured = await this.effective(tenant, application, connection);
    if (!this.checkoutAuthority || !configured?.commerce?.checkout)
      throw new ControlRejected(503, "COMMERCE_CHECKOUT_DISABLED");
    return this.checkoutAuthority.run(
          [tenant, application, connection],
          (config, catalog, send) =>
            reconcile
              ? this.checkouts.reconcile(
                  [tenant, application, connection],
                  reference,
                  input,
                  config,
                  catalog,
                  send,
                )
              : this.checkouts.execute(
                  [tenant, application, connection],
                  reference,
                  actor.actor_id,
                  input,
                  config,
                  catalog,
                  send,
                ),
      this.providerValidation(actor, application, connection, configured.provider_revision),
    );
  }
  async availability(
    actor: ControlIdentity,
    application: string,
    connection: string,
    product: string,
    input: unknown,
    observe = false,
  ) {
    const tenant = requireRole(actor, true, true);
    await this.scoped(actor, application, connection, async () => {});
    const configured = await this.effective(tenant, application, connection);
    if (!this.stockAuthority || !configured?.commerce?.manage_availability)
      throw new ControlRejected(503, "META_STOCK_DISABLED");
    return this.stockAuthority.run(
      [tenant, application, connection],
      (catalog, port) =>
        observe
          ? this.stock.observe(
              [tenant, application, connection],
              catalog,
              product,
              input,
              port,
            )
          : this.stock.execute(
              [tenant, application, connection],
              catalog,
              product,
              actor.actor_id,
              input,
              port,
              client => this.stockReservation(actor, client, configured),
            ),
      this.providerValidation(actor, application, connection, configured.provider_revision),
    );
  }
  async sellerStockCheck(
    actor: ControlIdentity,
    application: string,
    connection: string,
    reference: string,
    input: unknown,
  ) {
    requireRole(actor, true, true);
    return this.scoped(
      actor,
      application,
      connection,
      async (client, tenant) => {
        if (!(await this.effective(tenant, application, connection, client))?.commerce?.manage_availability)
          throw new ControlRejected(403, "META_STOCK_DISABLED");
        return this.stock.sellerCheck(
          client,
          [tenant, application, connection],
          reference,
          actor.actor_id,
          input,
        );
      },
    );
  }
}

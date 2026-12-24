import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { installManagedConnectionReads } from "../control/managed-connection-schema.js";
import { Pool } from "pg";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { ControlIdentity } from "@servinexa/contracts";
import type { ChannelPublication } from "../../apps/api/src/application/channels.js";
import type { ControlPlane } from "../../apps/api/src/application/control-plane.js";
import { ControlRejected } from "../../apps/api/src/application/control-policy.js";
import {
  grantFor,
  ProductionGrantExpired,
  type ProductionService,
} from "../../apps/api/src/application/production.js";
import {
  ScopedProductionGrantService,
  type ProductionGrantContext,
  type ScopedGrantTransaction,
} from "../../apps/api/src/application/scoped-production-grants.js";
import type { MetaWorkflowConnection } from "../../apps/api/src/config/meta-workflow.js";
import { PostgresProductionGrantAuthority } from "../../apps/api/src/infrastructure/production-grant-authority.js";
import {
  PostgresScopedProductionGrantRepository,
  provisionScopedProductionGrantSchema,
} from "../../apps/api/src/infrastructure/scoped-production-grants.js";
import { scopedProductionAdmission } from "../../apps/api/src/infrastructure/scoped-production-admission.js";
import { staticMetaExecutionProof } from "../../apps/api/src/infrastructure/static-meta-execution-proof.js";
import type { PostgresProductionRepository } from "../../apps/api/src/infrastructure/production-repository.js";
import {
  PostgresMetaWebhookIngress,
  provisionMetaWebhookSchema,
} from "../../apps/api/src/infrastructure/meta-webhook-ingress.js";
import { provisionMetaWorkflowSchema } from "../../apps/api/src/infrastructure/meta-workflow-schema.js";
import { createMetaWorkflowRuntime } from "../../apps/api/src/infrastructure/meta-workflow-runtime.js";
import { MetaWorkflowWorker } from "../../apps/api/src/infrastructure/meta-workflow-worker.js";
import type { CanonicalChannels } from "../../apps/api/src/application/channels.js";
import type { CommercialMarketPolicyCatalog } from "../../apps/api/src/application/commercial-market-catalog.js";
import { CommercialMarketCatalog, type CommercialMarketCatalogDocument } from "../../apps/api/src/application/commercial-market-catalog.js";
import {
  metaWebhookBody,
  metaWebhookFixture,
  metaWebhookSignature,
} from "../fixtures/meta-webhook.js";
import {
  createOwnedRetentionCluster,
  type OwnedRetentionCluster,
} from "./owned-retention-cluster.js";

const id = () => randomBytes(16).toString("hex");
describe("static Meta scoped authority without managed routing", () => {
  let cluster: OwnedRetentionCluster, pool: Pool;
  const key = randomBytes(32),
    clock = () => 1000;
  const operator: ControlIdentity = {
    actor_id: "owned-operator",
    tenant_id: null,
    role: "operator",
    development: false,
    production_allowed: false,
  };
  let config: ReturnType<typeof metaWebhookFixture>,
    item: MetaWorkflowConnection;
  let publication: ChannelPublication, context: ProductionGrantContext;
  let grants: ScopedProductionGrantService;
  let admission: ReturnType<typeof scopedProductionAdmission>;
  let catalog: CommercialMarketCatalog;
  let catalogDocument: CommercialMarketCatalogDocument;
  let abort = false;
  const target = () => ({
    tenant_id: item.tenant_id,
    application_id: item.application_id,
    binding_id: item.binding_id,
    publication_id: item.version_id,
  });
  const input = (expected_revision: number) => ({
    request_id: id(),
    expected_revision,
    expires_at: 4000,
    reason: "Owned explicit approval",
  });
  const runtime = (enabled = true, connection = item, selectedCatalog: CommercialMarketPolicyCatalog | null = catalog) =>
    createMetaWorkflowRuntime({
      pool,
      key,
      clock,
      control: {} as ControlPlane,
      production: (enabled
        ? { scopedAdmission: admission }
        : {}) as ProductionService,
      configuration: { schema_version: 1, connections: [connection] },
      ...(selectedCatalog ? {marketCatalog: selectedCatalog} : {}),
    });
  beforeAll(async () => {
    cluster = await createOwnedRetentionCluster();
    pool = new Pool({
      connectionString: cluster.databaseUrl,
      max: 4,
      connectionTimeoutMillis: 3000,
    });
    for (const path of [
      "apps/api/migrations/demo/0000_baseline.sql",
      "apps/api/migrations/0001_control_plane.sql",
      "apps/api/migrations/0002_canonical_ussd.sql",
      "apps/api/migrations/0003_omnichannel.sql",
      "apps/api/migrations/providers/0001_onboarding.sql",
    ])
      await pool.query(readFileSync(path, "utf8"));
    await installManagedConnectionReads(pool);
    await provisionMetaWebhookSchema(
      pool,
      key,
      "meta-webhook-ingress-additive-v1",
    );
    await provisionMetaWorkflowSchema(
      pool,
      key,
      "meta-studio-workflow-additive-v1",
    );
    await provisionScopedProductionGrantSchema(
      pool,
      "scoped-production-grants-additive-v1",
    );
  });
  afterAll(async () => {
    await pool?.end();
    cluster?.close();
  });
  beforeEach(async () => {
    abort = false;
    config = metaWebhookFixture();
    config.appSlot = "owned-" + id();
    const account = config.accounts[0]!;
    config.accounts = [account];
    account.tenantId = "owned-" + id();
    account.applicationId = id();
    account.connectionId = id();
    item = {
      market_id: "owned-market",
      eligibility: {
        country: "CD",
        sector: "owned",
        channel: "whatsapp",
        provider: "meta_cloud",
        runtime_placement: "managed_gcp",
        processing_region: "owned-region",
      },
      tenant_id: account.tenantId,
      application_id: account.applicationId,
      provider_connection_id: account.connectionId,
      provider_revision: account.revision,
      binding_id: id(),
      version_id: id(),
      fingerprint: "a".repeat(64),
      approval_ref: "owned-original-approval",
      approved_at: 900,
      expires_at: 5000,
      app_id: config.appId,
      waba_id: account.wabaId,
      phone_number_id: account.phoneNumberId,
      graph_version: "v27.0",
      graph_addresses: ["8.8.8.8"],
      locale: "en",
      integrations: [],
      grants: [],
      secrets: [],
    };
    publication = {
      tenant_id: item.tenant_id,
      application_id: item.application_id,
      binding: { id: item.binding_id },
      version: { id: item.version_id },
    } as ChannelPublication;
    item.fingerprint = grantFor(publication).fingerprint;
    const approval = {status: "approved" as const, approval_ref: "owned-market-approval", approved_at: 900, expires_at: 9000};
    catalogDocument = {
      schema_version: 2,
      assignments: [{tenant_id: item.tenant_id, application_id: item.application_id, environment: "production", profile_id: item.market_id}],
      profiles: [{
        id: item.market_id, ...approval,
        defaults: {
          seller: null, buyer_jurisdiction: "CD", currency: "CDF", minor_unit_exponent: 2,
          fx: null, tax: null, payment_terms: "Owned terms", eligibility: [item.eligibility],
          retention_profile_ref: "owned-retention",
        },
        invoice: null, commercial: {...approval, version: "owned-policy", markets: [{...approval, ...item.eligibility}], qualifications: []},
      }],
    };
    catalog = new CommercialMarketCatalog(catalogDocument);
    context = {
      target: target(),
      market_profile_id: item.market_id,
      market: item.eligibility,
      fingerprint: item.fingerprint,
      production: true,
      workspace_verified: true,
      verification_revision: 1,
      verification_digest: "owned-verification",
      eligibility_digest: "owned-provider-and-market",
      verification_expires_at: 9000,
      tenant_suspended: false,
      application_active: true,
      publication_current: true,
      provider_eligible: true,
      market_eligible: true,
      capability_free: true,
      low_risk: true,
    };
    await pool.query(
      "INSERT INTO customers VALUES($1,'Owned synthetic workspace')",
      [item.tenant_id],
    );
    await pool.query("INSERT INTO studio_applications VALUES($1,$2,$3)", [
      item.application_id,
      item.tenant_id,
      JSON.stringify({
        id: item.application_id,
        tenant_id: item.tenant_id,
        name: "Owned app",
        description: "",
        environment: "production",
        status: "active",
        version: 1,
        created_at: clock(),
      }),
    ]);
    await pool.query(
      "INSERT INTO servinexa_provider_connections VALUES($1,$2,$3,$4)",
      [
        item.tenant_id,
        item.application_id,
        item.provider_connection_id,
        {
          id: item.provider_connection_id,
          application_id: item.application_id,
          provider: "meta_cloud",
          environment: "production",
          revision: item.provider_revision,
          provider_approved: true,
          execution_enabled: false,
          expires_at: 10000,
          assets: {
            app_id: item.app_id,
            waba_id: item.waba_id,
            phone_number_id: item.phone_number_id,
            graph_version: item.graph_version,
          },
        },
      ],
    );
    const authority = new PostgresProductionGrantAuthority({
      pool,
      clock,
      catalog: {} as CommercialMarketPolicyCatalog,
      staticConnections: [item],
      staticAppSlot: config.appSlot,
      revalidate: async () => {},
    });
    grants = new ScopedProductionGrantService(
      new PostgresScopedProductionGrantRepository(pool),
      {
        validateActor: async () => {},
        validateOperator: async () => {},
        validateGlobalOperator: async () => {},
        validateMarketProfile: async () => {},
        validateWorkspace: async () => {},
        context: async () => structuredClone(context),
        commitGrant: async (grant, tx) => {
          await authority.commitGrant(grant, tx);
          if (abort) throw new Error("Owned transaction rollback");
        },
        commitWorkspaceSuspension: async (record, tx) => {
          await authority.commitWorkspaceSuspension(record, tx);
          if (abort) throw new Error("Owned transaction rollback");
        },
      },
      clock,
      { enabled: true, schema_qualified: true },
    );
    admission = scopedProductionAdmission(
      grants,
      {} as PostgresProductionRepository,
      async () => {},
      undefined,
      { appSlot: config.appSlot, connections: [item], catalog },
    );
    await grants.change(operator, target(), input(0), "approve");
  });
  async function seed() {
    const ingress = new PostgresMetaWebhookIngress(pool, config, key, clock);
    for (const source of ["owned-queued", "owned-unknown"]) {
      const body = metaWebhookBody(config.accounts, { id: source });
      await ingress.receive(metaWebhookSignature(config, body), body);
    }
    const events = (
      await pool.query(
        "SELECT event_key FROM servinexa_meta_webhook_inbox WHERE app_slot=$1 ORDER BY event_key",
        [config.appSlot],
      )
    ).rows.map((row) => row.event_key as string);
    expect(events).toHaveLength(2);
    for (const [index, event] of events.entries()) {
      const scope = [
        config.appSlot,
        item.tenant_id,
        item.application_id,
        item.provider_connection_id,
        event,
      ];
      await pool.query(
        `INSERT INTO servinexa_meta_workflow_queue
         (app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,state,due_at)
         VALUES($1,$2,$3,$4,$5,$6,'pending',$7)`,
        [...scope, "b".repeat(64), clock()],
      );
      await pool.query(
        `INSERT INTO servinexa_meta_workflow_outbox
         (app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,scope_digest,payload,state,received_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,'owned-encrypted-fixture',$8,$9)`,
        [
          ...scope,
          "b".repeat(64),
          runtime().executionFence(item)!.configuration_digest,
          index === 0 ? "queued" : "unknown",
          clock(),
        ],
      );
    }
    return events;
  }
  const rows = async (table: "queue" | "outbox") =>
    (
      await pool.query(
        `SELECT * FROM servinexa_meta_workflow_${table} WHERE app_slot=$1 ORDER BY event_key`,
        [config.appSlot],
      )
    ).rows;
  async function assertCancelled(events: string[], unknown: unknown) {
    expect((await grants.inspectGrant(operator, target())).admission).toBe(
      "allowed",
    );
    expect((await rows("queue")).map((row) => row.state)).toEqual([
      "quarantined",
      "quarantined",
    ]);
    const outbox = await rows("outbox");
    expect(outbox[0].state).toBe("failed");
    expect(outbox[1]).toEqual(unknown);
    const fence = {
      ...runtime().executionFence(item)!,
      pending_event_key: events[0]!,
    };
    const execute = vi.fn(async () => {});
    await expect(
      admission.guard(publication, execute, fence),
    ).rejects.toMatchObject({
      code: "META_WORKFLOW_EXECUTION_CHANGED",
    });
    expect(execute).not.toHaveBeenCalled();
    const sender = vi.fn();
    const worker = new MetaWorkflowWorker({
      pool,
      key,
      clock,
      ingress: config,
      runtime: runtime(),
      production: {} as ProductionService,
      channels: {} as CanonicalChannels,
      sender,
    });
    expect(await worker.runOnce()).toEqual({
      processed: 0,
      accepted: 0,
      unknown: 0,
      failed: 0,
    });
    expect(sender).not.toHaveBeenCalled();
    await admission.guard(
      publication,
      async (result) => expect(result).toBe("allowed"),
      runtime().executionFence(item),
    );
  }
  it("cancels old static inputs/replies on revoke and cannot revive them on reapproval", async () => {
    const events = await seed(),
      unknown = (await rows("outbox"))[1];
    await grants.change(operator, target(), input(1), "revoke");
    await grants.change(operator, target(), input(2), "approve");
    await assertCancelled(events, unknown);
  });
  it("cancels old static inputs/replies on suspension and cannot revive them on resume", async () => {
    const events = await seed(),
      unknown = (await rows("outbox"))[1];
    await grants.setWorkspaceSuspension(operator, item.tenant_id, {
      expected_revision: 0,
      state: "suspended",
      reason: "Owned suspension",
    });
    await grants.setWorkspaceSuspension(operator, item.tenant_id, {
      expected_revision: 1,
      state: "active",
      reason: "Owned explicit resume",
    });
    await assertCancelled(events, unknown);
  });
  it("cancels persisted static work while both transports are disabled, before identical configuration is restored", async () => {
    const events = await seed(),
      unknown = (await rows("outbox"))[1];
    const disabledAuthority = new PostgresProductionGrantAuthority({
      pool,
      clock,
      catalog: {} as CommercialMarketPolicyCatalog,
      staticConnections: [],
      revalidate: async () => {},
    });
    const disabled = new ScopedProductionGrantService(
      grants.repository,
      {
        ...grants.authority,
        commitWorkspaceSuspension: (record, tx) =>
          disabledAuthority.commitWorkspaceSuspension(record, tx),
      },
      clock,
      { enabled: true, schema_qualified: true },
    );
    for (const [expected_revision, state] of (["suspended", "active"] as const).entries())
      await disabled.setWorkspaceSuspension(operator, item.tenant_id, {
        expected_revision,
        state,
        reason: "Owned transport-disabled workspace decision",
      });
    await assertCancelled(events, unknown);
  });
  it.each([false, true])(
    "permits absent transport schemas but fails closed for a partial workflow schema: %s",
    async (partial) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        if (partial) {
          const schema = "owned_" + id();
          await client.query(`CREATE SCHEMA "${schema}"`);
          await client.query(`SET LOCAL search_path="${schema}"`);
          await client.query(
            "CREATE TABLE servinexa_meta_workflow_queue(tenant_id text)",
          );
        } else await client.query("SET LOCAL search_path=pg_catalog");
        const authority = new PostgresProductionGrantAuthority({
          pool,
          clock,
          catalog: {} as CommercialMarketPolicyCatalog,
          staticConnections: [],
          revalidate: async () => {},
        });
        const cancellation = authority.commitWorkspaceSuspension(
          { tenant_id: item.tenant_id },
          { authority: client } as ScopedGrantTransaction,
        );
        if (partial)
          await expect(cancellation).rejects.toMatchObject({
            status: 503,
            code: "META_WORKFLOW_SCHEMA_NOT_APPROVED",
          });
        else await cancellation;
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    },
  );
  it.each(["revoke", "suspend"])(
    "rolls back static cancellation with the %s decision",
    async (operation) => {
      await seed();
      const before = {
        queue: await rows("queue"),
        outbox: await rows("outbox"),
      };
      abort = true;
      await expect(
        operation === "revoke"
          ? grants.change(operator, target(), input(1), "revoke")
          : grants.setWorkspaceSuspension(operator, item.tenant_id, {
              expected_revision: 0,
              state: "suspended",
              reason: "Owned rollback",
            }),
      ).rejects.toThrow("Owned transaction rollback");
      expect(await rows("queue")).toEqual(before.queue);
      expect(await rows("outbox")).toEqual(before.outbox);
      expect((await grants.inspectGrant(operator, target())).admission).toBe(
        "allowed",
      );
    },
  );
  it("distinguishes a proven expired scoped grant from generic denied admission without enabling legacy fallback", async () => {
    const expired = new ScopedProductionGrantService(
      grants.repository,
      grants.authority,
      () => 4001,
      { enabled: true, schema_qualified: true },
    );
    const expiredAdmission = scopedProductionAdmission(
      expired,
      {} as PostgresProductionRepository,
      async () => {},
      undefined,
      { appSlot: config.appSlot, connections: [item], catalog },
    );
    const work = vi.fn(async () => {});
    await expect(
      expiredAdmission.guard(publication, work, runtime().executionFence(item)),
    ).rejects.toBeInstanceOf(ProductionGrantExpired);
    expect(work).not.toHaveBeenCalled();
    await expiredAdmission.guard(publication, async (result) => {
      expect(result).toBe("denied");
    });
  });
  it("preserves terminal protected approval expiry when the selected catalog is also expired", () => {
    expect(() => staticMetaExecutionProof(item, catalog, 10000)).toThrow(
      expect.objectContaining({code: "META_WORKFLOW_APPROVAL_EXPIRED"}),
    );
  });
  it.each(["unconfigured", "programmer", "unrelated", "database"] as const)(
    "isolates only recognized enqueue proof denials, preserving %s transaction outcomes",
    async (failure) => {
      const engine = runtime(true, item, failure === "unconfigured" ? null : catalog);
      if (failure === "programmer" || failure === "unrelated")
        vi.spyOn(engine, "executionFence").mockImplementation(() => {
          if (failure === "programmer") throw new Error("Owned proof programmer failure");
          throw new ControlRejected(503, "OWNED_TRANSIENT_AUTHORITY_FAILURE");
        });
      const worker = new MetaWorkflowWorker({
        pool, key, clock, ingress: config, runtime: engine,
        production: {} as ProductionService, channels: {} as CanonicalChannels,
      });
      const ingress = new PostgresMetaWebhookIngress(
        pool, config, key, clock, (client, source) => worker.enqueue(client, source),
      );
      const trigger = "owned_enqueue_" + id();
      if (failure === "database") await pool.query(`
        CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Owned enqueue database failure'; END $$;
        CREATE TRIGGER ${trigger} BEFORE INSERT ON servinexa_meta_workflow_queue
          FOR EACH ROW WHEN (NEW.app_slot='${config.appSlot}') EXECUTE FUNCTION ${trigger}()`);
      try {
        const bytes = metaWebhookBody(config.accounts);
        const receive = ingress.receive(metaWebhookSignature(config, bytes), bytes);
        if (failure === "unconfigured") await receive;
        else await expect(receive).rejects.toMatchObject(
          failure === "unrelated" ? {code: "OWNED_TRANSIENT_AUTHORITY_FAILURE"} :
            {message: failure === "database" ? "Owned enqueue database failure" : "Owned proof programmer failure"},
        );
        for (const table of ["inbox", "budgets"]) expect(Number((await pool.query(
          `SELECT count(*) n FROM servinexa_meta_webhook_${table} WHERE app_slot=$1`, [config.appSlot],
        )).rows[0].n)).toBe(failure === "unconfigured" ? 1 : 0);
        expect(await rows("queue")).toEqual([]);
      } finally {
        if (failure === "database") await pool.query(
          `DROP TRIGGER ${trigger} ON servinexa_meta_workflow_queue; DROP FUNCTION ${trigger}()`,
        );
      }
    },
  );
  it.each([
    ["revoked", false], ["unconfigured", false], ["revoked", true], ["unconfigured", true],
    ["programmer", false], ["unrelated", false],
  ] as const)(
    "bounds persisted %s authority failures at the input/send window without altering unknown effects (stale: %s)",
    async (failure, stale) => {
      await seed();
      const unknown = (await rows("outbox"))[1];
      catalogDocument.profiles[0]!.status = "unapproved";
      const engine = runtime(true, item, failure === "unconfigured" ? null : new CommercialMarketCatalog(catalogDocument));
      const proof = vi.spyOn(engine, "executionFence");
      if (failure === "programmer" || failure === "unrelated")
        proof.mockImplementation(() => {
          if (failure === "programmer") throw new Error("Owned transient proof interruption");
          throw new ControlRejected(503, "OWNED_TRANSIENT_AUTHORITY_FAILURE");
        });
      const sender = vi.fn();
      const worker = new MetaWorkflowWorker({
        pool, key, clock: () => clock() + (stale ? 86400 : 0), ingress: config, runtime: engine,
        production: {} as ProductionService, channels: {} as CanonicalChannels, sender,
      });
      await worker.runOnce();
      await worker.runOnce();
      const transient = failure === "programmer" || failure === "unrelated";
      const code = failure === "revoked" ? "COMMERCIAL_MARKET_PROFILE_NOT_APPROVED" : "COMMERCIAL_POLICY_UNCONFIGURED";
      expect((await rows("queue")).map((row) => row.state)).toEqual(
        transient ? ["pending", "pending"] : ["quarantined", "quarantined"],
      );
      if (!transient) expect((await rows("queue")).map((row) => row.code)).toEqual([
        stale ? "META_WORKFLOW_UNSUPPORTED_MESSAGE" : code,
        stale ? "META_WORKFLOW_UNSUPPORTED_MESSAGE" : code,
      ]);
      const outbox = await rows("outbox");
      expect(outbox[0]).toMatchObject(transient ? {state: "queued", attempts: 0} :
        {state: "failed", code: stale ? "META_WORKFLOW_SEND_SCOPE_OR_WINDOW_EXPIRED" : code});
      expect(outbox[1]).toEqual(unknown);
      expect(sender).not.toHaveBeenCalled();
      if (stale) expect(proof).not.toHaveBeenCalled();
    },
  );
  it("binds static execution to its original approval while leaving feature-disabled execution unchanged", async () => {
    const original = runtime().executionFence(item)!;
    expect(original.source).toBe("static");
    expect(runtime(false).executionFence(item)).toBeUndefined();
    const renewed = {
      ...item,
      approval_ref: "owned-renewal",
      approved_at: 950,
      expires_at: 6000,
    };
    expect(
      runtime(true, renewed).executionFence(renewed)?.configuration_digest,
    ).not.toBe(original.configuration_digest);
    const renewedAdmission = scopedProductionAdmission(
      grants,
      {} as PostgresProductionRepository,
      async () => {},
      undefined,
      { appSlot: config.appSlot, connections: [renewed], catalog },
    );
    const execute = vi.fn(async () => {});
    await expect(
      renewedAdmission.guard(publication, execute, original),
    ).rejects.toMatchObject({
      code: "META_WORKFLOW_EXECUTION_CHANGED",
    });
    expect(execute).not.toHaveBeenCalled();
  });
});

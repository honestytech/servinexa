import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CommercialPlan, ControlIdentity } from "@servinexa/contracts";
import { BillingService } from "../../apps/api/src/application/billing.js";
import type { ChannelSession } from "../../apps/api/src/application/channels.js";
import { PostgresBillingRepository } from "../../apps/api/src/infrastructure/billing-repository.js";
import { PostgresChannelStore } from "../../apps/api/src/infrastructure/channel-store.js";
import { managedConversationMeter } from "../../apps/api/src/infrastructure/runtime-meter.js";
import { PostgresWebsiteChatStore } from "../../apps/api/src/infrastructure/website-chat-store.js";
import { PostgresUssdStore } from "../../apps/api/src/infrastructure/ussd-store.js";
import type { UssdSession } from "../../apps/api/src/application/ussd.js";
import { fixtureUrl, poolFor, prepare } from "./support.js";

const identifier = () => randomBytes(16).toString("hex");
const operator: ControlIdentity = {
  actor_id: "synthetic-finance",
  role: "operator",
  tenant_id: null,
  development: false,
  production_allowed: false,
};
describe("atomic managed conversation admission on owned PostgreSQL", () => {
  let pool: ReturnType<typeof poolFor>, schema: string;
  beforeAll(async () => {
    schema = await prepare();
    pool = poolFor(schema);
    for (const migration of [
      "0001_control_plane",
      "0002_canonical_ussd",
      "0003_omnichannel",
      "website-chat/0001_anonymous_sessions",
      "billing/0001_invoice_ledger",
      "billing/0002_period_indexes",
      "billing/0003_runtime_usage",
    ])
      await pool.query(
        readFileSync(`apps/api/migrations/${migration}.sql`, "utf8"),
      );
  });
  afterAll(async () => {
    await pool?.end();
  });
  async function fixture(
    changes: Partial<CommercialPlan> = {},
    channel: "web_chat" | "ussd" | "whatsapp" = "web_chat",
  ) {
    const tenant = identifier(),
      application = identifier(),
      draft = identifier(),
      version = identifier(),
      binding = identifier(),
      clock = { now: 150 };
    await pool.query(
      "INSERT INTO customers(id,name) VALUES($1,'Synthetic metering workspace')",
      [tenant],
    );
    await pool.query("INSERT INTO studio_applications VALUES($1,$2,$3)", [
      application,
      tenant,
      JSON.stringify({ status: "active", environment: "production" }),
    ]);
    await pool.query("INSERT INTO studio_drafts VALUES($1,$2,'{}')", [
      draft,
      application,
    ]);
    await pool.query(
      "INSERT INTO studio_versions(id,application_id,document,version,draft_id) VALUES($1,$2,'{}',1,$3)",
      [version, application, draft],
    );
    const bindingDocument = {
      id: binding,
      channel,
      execution_mode: "production",
      enabled: true,
      version_id: version,
    };
    await pool.query(
      "INSERT INTO connect_bindings(id,application_id,tenant_id,version_id,document) VALUES($1,$2,$3,$4,$5)",
      [binding, application, tenant, version, JSON.stringify(bindingDocument)],
    );
    const repository = new PostgresBillingRepository(pool);
    const billing = new BillingService(
      repository,
      () => clock.now,
      async () => {},
      () => false,
      true,
    );
    const plan: CommercialPlan = {
      id: "synthetic-v1",
      version: "1",
      currency: "CDF",
      minor_unit_exponent: 2,
      subscription_minor: "20",
      included_usage_quantity: "1",
      usage_unit_minor: "1",
      usage_metric: "conversation",
      overage_enabled: false,
      overage_spend_cap_minor: "0",
      subscription_owner: "customer",
      usage_owner: "customer",
      terms: "Synthetic fixture only; not commercial prices",
      tax_terms: "Synthetic fixture only",
      ...changes,
    };
    await billing.plan(operator, tenant, plan);
    await billing.entitlement(operator, tenant, {
      id: "grant",
      revision: 0,
      period: { id: "period", plan_id: plan.id, starts_at: 100, ends_at: 200 },
      state: "active",
      reason: "Synthetic approved fixture",
    });
    const meter = managedConversationMeter(repository, () => clock.now);
    const channels = new PostgresChannelStore(pool, "production", meter);
    const session = (id = identifier()) =>
      ({
        id,
        tenant_id: tenant,
        application_id: application,
        binding: bindingDocument,
        version: { id: version },
        channel: channel === "whatsapp" ? "whatsapp" : "web_chat",
        owner: "synthetic-owner",
        locale: "en",
        started_at: clock.now,
        expires_at: clock.now + 86400,
        last_sequence: 0,
        last_inbound_at: clock.now,
        simulation: {},
        outbound: {},
      }) as ChannelSession;
    const save = (row: ChannelSession, store = channels) =>
      store.session(row.id, async (current, persist) => {
        await persist(current ?? row);
      });
    const totals = (period = "period") =>
      repository.read(tenant, (reader) => reader.usageTotals!(period));
    const usage = () => billing.list(operator, tenant, "usage");
    const website = new PostgresWebsiteChatStore(pool, randomBytes(32), meter);
    const websiteRow = (id = identifier()) => {
      const row = {
        id,
        binding_id: binding,
        origin: "https://synthetic.example.test",
        fingerprint: "a".repeat(64),
        locale: "en" as const,
        created_at: clock.now,
        expires_at: clock.now + 30,
      };
      return { ...row, payload: website.encrypt(row, { synthetic: true }) };
    };
    return {
      tenant,
      application,
      binding,
      clock,
      billing,
      plan,
      meter,
      channels,
      session,
      save,
      totals,
      usage,
      website,
      websiteRow,
    };
  }
  it.each(["web_chat", "whatsapp"] as const)(
    "admits exactly the last included %s conversation across competing sessions",
    async (channel) => {
      const f = await fixture({}, channel);
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, () => f.save(f.session())),
      );
      expect(
        results.filter((entry) => entry.status === "fulfilled"),
      ).toHaveLength(1);
      expect(
        results.filter((entry) => entry.status === "rejected"),
      ).toMatchObject(
        Array.from({ length: 5 }, () => ({
          reason: { code: "BILLING_ALLOWANCE_EXHAUSTED" },
        })),
      );
      expect(await f.totals()).toMatchObject({
        quantity: "1",
        managed_quantity: "1",
      });
      expect((await f.usage()).items).toHaveLength(1);
      expect(
        (
          await pool.query(
            "SELECT id FROM connect_channel_sessions WHERE tenant_id=$1",
            [f.tenant],
          )
        ).rows,
      ).toHaveLength(1);
    },
  );
  it("meters one native USSD session atomically, not its turns or retries, and fences purged-session replay", async () => {
    const f = await fixture({}, "ussd");
    const store = new PostgresUssdStore(pool, () => f.clock.now, f.meter);
    const id = identifier();
    const row: UssdSession = {
      id,
      tenant_id: f.tenant,
      application_id: f.application,
      binding_id: f.binding,
      version_id: f.session().version.id,
      mobile_digest: "synthetic-phone-digest",
      started_at: f.clock.now,
      last_sequence: -1,
      ended: false,
      receipts: {},
      simulation: {
        id,
        actor_id: "ussd.synthetic",
        definition: "{}",
        capabilities: "[]",
        responses: {},
        canvas: { positions: {}, names: {} },
      },
    };
    await Promise.all(
      Array.from({ length: 5 }, () =>
        store.session(id, async (current, save) => save(current ?? row)),
      ),
    );
    for (let turn = 0; turn < 3; turn++)
      await store.session(id, async (current, save) => {
        current!.last_sequence = turn;
        current!.receipts[String(turn)] = {
          digest: "synthetic-" + turn,
          response: { USSD_BODY: "Owned turn", END_OF_SESSION: "FALSE" },
        };
        await save(current!, turn);
        await save(current!, turn);
      });
    expect(await f.totals()).toMatchObject({
      quantity: "1",
      managed_quantity: "1",
    });
    expect((await f.usage()).items[0]).toMatchObject({
      data: {
        quantity: "1",
        source: { channel: "ussd", conversation_id: id, surface: "channel" },
      },
    });
    expect(await store.usage(f.tenant, f.application)).toEqual({
      requests: "3",
      sessions: "1",
      response_characters: "30",
      billing_enabled: true,
    });
    const other = { ...row, id: identifier(), receipts: {} };
    await expect(
      store.session(other.id, async (_current, save) => save(other)),
    ).rejects.toMatchObject({ code: "BILLING_ALLOWANCE_EXHAUSTED" });
    expect(
      (
        await pool.query("SELECT id FROM connect_ussd_sessions WHERE id=$1", [
          other.id,
        ])
      ).rows,
    ).toHaveLength(0);
    const restarted = new PostgresUssdStore(pool, () => f.clock.now, f.meter);
    await restarted.session(id, async (current, save) => save(current!));
    const g = await fixture({}, "ussd");
    const unreturned = {
      ...row,
      id: identifier(),
      tenant_id: g.tenant,
      application_id: g.application,
      binding_id: g.binding,
      version_id: g.session().version.id,
      receipts: {},
    };
    const fresh = new PostgresUssdStore(pool, () => g.clock.now, g.meter);
    await fresh.session(unreturned.id, async (_current, save) =>
      save(unreturned),
    );
    await pool.query("DELETE FROM connect_ussd_sessions WHERE id=$1", [
      unreturned.id,
    ]);
    await expect(
      fresh.session(unreturned.id, async (_current, save) => save(unreturned)),
    ).rejects.toMatchObject({ code: "CONVERSATION_EXPIRED" });
    expect(await g.totals()).toMatchObject({ quantity: "1" });
  });
  it("commits first receipts with admission and rolls denied or invalid starts back", async () => {
    const f = await fixture(),
      admitted = f.session(),
      denied = f.session();
    const receipt = (id: string) => ({
      scope: "synthetic:" + f.binding,
      message_id: id,
      session_id: id,
      digest: id,
    });
    await f.channels.session(admitted.id, async (_current, save, reserve) => {
      await reserve(receipt(admitted.id));
      await save(admitted);
    });
    await expect(
      f.channels.session(denied.id, async (_current, save, reserve) => {
        await reserve(receipt(denied.id));
        await save(denied);
      }),
    ).rejects.toMatchObject({ code: "BILLING_ALLOWANCE_EXHAUSTED" });
    const invalid = f.session();
    await expect(
      f.channels.session(invalid.id, async (_current, _save, reserve) => {
        await reserve(receipt(invalid.id));
        throw new Error("Synthetic invalid start");
      }),
    ).rejects.toThrow("Synthetic invalid start");
    expect(
      (
        await pool.query(
          "SELECT session_id FROM connect_channel_receipts WHERE scope=$1",
          [receipt(admitted.id).scope],
        )
      ).rows,
    ).toEqual([{ session_id: admitted.id }]);
    expect(
      (
        await pool.query(
          "SELECT id FROM connect_channel_sessions WHERE tenant_id=$1",
          [f.tenant],
        )
      ).rows,
    ).toEqual([{ id: admitted.id }]);
    expect(await f.totals()).toMatchObject({
      quantity: "1",
      managed_quantity: "1",
    });
  });
  it("deduplicates concurrent retries and continues admitted sessions after suspension and expiry", async () => {
    const f = await fixture(),
      row = f.session();
    await Promise.all(Array.from({ length: 5 }, () => f.save(row)));
    const fresh = new PostgresChannelStore(
      pool,
      "production",
      managedConversationMeter(
        new PostgresBillingRepository(pool),
        () => f.clock.now,
      ),
    );
    await f.save(row, fresh);
    await f.billing.entitlement(operator, f.tenant, {
      id: "suspend",
      revision: 1,
      period: {
        id: "period",
        plan_id: f.plan.id,
        starts_at: 100,
        ends_at: 200,
      },
      state: "suspended",
      reason: "Synthetic suspension",
    });
    await expect(f.save(f.session())).rejects.toMatchObject({
      code: "BILLING_SUSPENDED",
    });
    f.clock.now = 201;
    await f.save(row, fresh);
    expect(await f.totals()).toMatchObject({ quantity: "1" });
    expect(await f.billing.status(operator, f.tenant)).toMatchObject({
      production_allowed: false,
      blocker: "BILLING_SUSPENDED",
    });
  });
  it("rolls ledger, counter and first session back together when the durable save fails", async () => {
    const f = await fixture();
    const row = f.session();
    row.outbound = {
      broken: {
        id: "x".repeat(33),
        sequence: 0,
        message: { type: "text", text: "Synthetic only" },
        status: "failed",
      },
    };
    await expect(f.save(row)).rejects.toThrow();
    expect(await f.totals()).toMatchObject({ quantity: "0" });
    expect((await f.usage()).items).toHaveLength(0);
    expect(
      (
        await pool.query(
          "SELECT id FROM connect_channel_sessions WHERE id=$1",
          [row.id],
        )
      ).rowCount,
    ).toBe(0);
    row.outbound = {};
    await f.save(row);
    expect(await f.totals()).toMatchObject({ quantity: "1" });
  });
  it("rejects manual system receipts, spoofed provenance and Sandbox metering", async () => {
    const f = await fixture();
    const manual = {
      id: "runtime.forged",
      period_id: "period",
      metric: "conversation" as const,
      quantity: "1",
      occurred_at: 150,
    };
    expect(() => f.billing.usage(operator, f.tenant, manual)).toThrow(
      "INVALID_BILLING_INPUT",
    );
    expect(() =>
      f.billing.usage(operator, f.tenant, {
        ...manual,
        id: "manual",
        source: {},
      } as typeof manual),
    ).toThrow("INVALID_BILLING_INPUT");
    const forged = f.session();
    forged.application_id = identifier();
    await expect(f.save(forged)).rejects.toMatchObject({
      code: "PRODUCTION_EXECUTION_DENIED",
    });
    await pool.query("UPDATE studio_applications SET document=$2 WHERE id=$1", [
      f.application,
      JSON.stringify({ status: "active", environment: "sandbox" }),
    ]);
    await expect(f.save(f.session())).rejects.toMatchObject({
      code: "PRODUCTION_EXECUTION_DENIED",
    });
    expect(() => new PostgresChannelStore(pool, "mock", f.meter)).toThrow(
      "production",
    );
    await f.save(f.session(), new PostgresChannelStore(pool));
    expect(await f.totals()).toMatchObject({ quantity: "0" });
  });
  it("counts rounded uninvoiced overage and positive corrections without replenishing the cap for credits", async () => {
    const approved: Partial<CommercialPlan> = {
      included_usage_quantity: "0",
      overage_enabled: true,
      overage_approval_ref: "synthetic-approved",
      usage_unit_minor: "1",
      unit_divisor: "3",
      overage_spend_cap_minor: "2",
    };
    const f = await fixture(approved);
    for (let i = 0; i < 4; i++) await f.save(f.session());
    await f.billing.invoice(operator, f.tenant, {
      id: "subscription",
      period_id: "period",
      payer: "customer",
      include_subscription: true,
      usage_ids: [],
      reason: "Synthetic subscription only",
    });
    await f.billing.adjustment(operator, f.tenant, {
      id: "positive",
      invoice_id: "subscription",
      amount_minor: "1",
      reason: "Synthetic positive correction",
    });
    await f.billing.adjustment(operator, f.tenant, {
      id: "credit",
      invoice_id: "subscription",
      amount_minor: "-1",
      reason: "Synthetic credit",
    });
    expect(await f.totals()).toMatchObject({
      quantity: "4",
      positive_adjustments_minor: "1",
    });
    await expect(f.save(f.session())).rejects.toMatchObject({
      code: "BILLING_SPEND_CAP_REACHED",
    });
    const g = await fixture(approved);
    for (let i = 0; i < 7; i++) await g.save(g.session());
    await g.billing.invoice(operator, g.tenant, {
      id: "subscription",
      period_id: "period",
      payer: "customer",
      include_subscription: true,
      usage_ids: [],
      reason: "Synthetic",
    });
    await expect(
      g.billing.adjustment(operator, g.tenant, {
        id: "excess",
        invoice_id: "subscription",
        amount_minor: "1",
        reason: "Synthetic excess",
      }),
    ).rejects.toMatchObject({ code: "BILLING_SPEND_CAP_EXCEEDED" });
    expect(await g.totals()).toMatchObject({
      quantity: "7",
      positive_adjustments_minor: "0",
    });
  });
  it("commits website admission atomically, skips replay charges and prevents purged-nonce free restarts", async () => {
    const f = await fixture(),
      row = f.websiteRow();
    await expect(
      f.website.session(row.id, f.clock.now, async (_current, save) => {
        await save(row);
        throw new Error("Synthetic post-save failure");
      }),
    ).rejects.toThrow("post-save");
    expect(await f.totals()).toMatchObject({ quantity: "0" });
    await Promise.all(
      Array.from({ length: 4 }, () =>
        f.website.session(row.id, f.clock.now, async (current, save) => {
          await save(current ?? row);
        }),
      ),
    );
    expect(await f.totals()).toMatchObject({
      quantity: "1",
      managed_quantity: "1",
    });
    expect((await f.usage()).items[0]).toMatchObject({
      data: {
        source: {
          tenant_id: f.tenant,
          binding_id: f.binding,
          application_id: f.application,
          surface: "website",
        },
      },
    });
    f.clock.now = 201;
    await f.website.purge(f.clock.now);
    await f.billing.entitlement(operator, f.tenant, {
      id: "renewal",
      revision: 1,
      period: {
        id: "next-period",
        plan_id: f.plan.id,
        starts_at: 200,
        ends_at: 300,
      },
      state: "active",
      reason: "Synthetic renewal",
    });
    await expect(
      f.website.session(row.id, f.clock.now, async (_current, save) => {
        await save(f.websiteRow(row.id));
      }),
    ).rejects.toMatchObject({ code: "CONVERSATION_EXPIRED" });
    expect(await f.totals("next-period")).toMatchObject({ quantity: "0" });
    const next = f.websiteRow();
    await f.website.session(next.id, f.clock.now, async (_current, save) => {
      await save(next);
    });
    expect(await f.totals("next-period")).toMatchObject({ quantity: "1" });
  });
  it("grandfathers sessions admitted before metering instead of back-billing their next turn", async () => {
    const f = await fixture(),
      row = f.session();
    await f.save(row, new PostgresChannelStore(pool, "production"));
    await f.save(row);
    expect(await f.totals()).toMatchObject({ quantity: "0" });
    expect((await f.usage()).items).toHaveLength(0);
  });
  it("uses the current session client without a third pool checkout", async () => {
    const f = await fixture();
    const small = new Pool({
      connectionString: fixtureUrl(),
      ssl: false,
      options: "-csearch_path=" + schema,
      max: 2,
      connectionTimeoutMillis: 1000,
    });
    const held = await small.connect();
    try {
      const store = new PostgresChannelStore(
        small,
        "production",
        managedConversationMeter(
          new PostgresBillingRepository(small),
          () => f.clock.now,
        ),
      );
      await f.save(f.session(), store);
      expect(small.totalCount).toBe(2);
      expect(await f.totals()).toMatchObject({ quantity: "1" });
    } finally {
      held.release();
      await small.end();
    }
  });
});

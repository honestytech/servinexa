import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Pool } from "pg";
import {
  digest,
  MAKUTA_UAT_CALLBACK_PATH,
  type ControlIdentity,
  type CreatePayment,
  type PaymentReceipt,
  type PaymentReceiptAcknowledgment,
} from "@servinexa/contracts";
import { createApp } from "../../apps/api/src/app.js";
import type { ControlPlane } from "../../apps/api/src/application/control-plane.js";
import {
  PaymentService,
  type RegisteredPaymentRoute,
} from "../../apps/api/src/application/payment-service.js";
import { PaymentAutomation } from "../../apps/api/src/application/payment-automation.js";
import type {
  MakutaCallback,
  PaymentProvider,
} from "../../apps/api/src/application/payments.js";
import { PostgresPayments } from "../../apps/api/src/infrastructure/payment-store.js";
import { PaymentProtection } from "../../apps/api/src/infrastructure/payment-protection.js";
import { PostgresPaymentReceipts } from "../../apps/api/src/infrastructure/payment-receipts.js";
import { provisionPaymentSchema } from "../../apps/api/src/infrastructure/payment-schema.js";
import { provisionPaymentReceiptSchema } from "../../apps/api/src/infrastructure/payment-receipt-schema.js";
import {
  createOwnedRetentionCluster,
  createOwnedRetentionPool,
  type OwnedRetentionCluster,
} from "./owned-retention-cluster.js";

const id = () => randomBytes(16).toString("hex");
const key = randomBytes(32),
  application = "a".repeat(32),
  connection = "b".repeat(32);
const actor: ControlIdentity = {
  actor_id: "synthetic",
  tenant_id: "owned",
  role: "admin",
  development: false,
  production_allowed: false,
  session_expires_at: 10000,
};
const input = (): CreatePayment => ({
  request_id: id(),
  business_reference: randomUUID(),
  operator: "DRC_MPESA",
  account_number: "243800000001",
  reason: "SyntheticMenuPayment",
  amount_minor: "100005",
  currency: "CDF",
  minor_unit_exponent: 2,
  confirmProviderCalls: true,
});
const destination = {
  endpoint: "https://owner.example/api/v1/payments",
  addresses: ["8.8.8.8"],
  bearer_secret_file: "/owned/receipt-secret",
  credential_revision: "v1",
  provider: "makuta",
  account_reference: "synthetic-merchant",
};
const acknowledgment = (
  receipt: PaymentReceipt,
): PaymentReceiptAcknowledgment & { landlord_id: string } => ({
  ...receipt,
  id: randomUUID(),
  status: "applied",
  applied_amount_minor: receipt.amount_minor,
  review_reason: null,
  recorded_at: "2026-12-23T00:00:00.000Z",
  recorded_by: "synthetic-service",
  landlord_id: "synthetic-owner",
});
describe("callback-driven UAT payment completion and owner receipts", () => {
  let pool: Pool,
    cluster: OwnedRetentionCluster,
    closePool: () => Promise<void>;
  let now: number, route: RegisteredPaymentRoute, provider: PaymentProvider;
  let store: PostgresPayments,
    service: PaymentService,
    receipts: PostgresPaymentReceipts;
  const outbound = vi.fn();
  const callback = (status: MakutaCallback["status"]): MakutaCallback => ({
    txnId: "synthetic-provider-id",
    scope: "ctob",
    status,
    callbackReference: "synthetic-event",
  });
  const delivery = () =>
    new PostgresPaymentReceipts(
      pool,
      key,
      () => now,
      [{ route, destination }],
      { request: outbound },
      () => "synthetic-owner-only-secret",
    );
  const complete = (result: MakutaCallback) =>
    store.callback(result.txnId, [route], undefined, "1.1.1.1", result);
  const page = async () =>
    (await service.page(actor, application, connection)).items[0]!;
  beforeAll(async () => {
    cluster = await createOwnedRetentionCluster();
    const owned = createOwnedRetentionPool({
      connectionString: cluster.databaseUrl,
      max: 3,
    });
    pool = owned.pool;
    closePool = owned.close;
    await pool.query("CREATE TABLE customers(id varchar(64) PRIMARY KEY)");
    await pool.query("INSERT INTO customers VALUES('owned')");
    await pool.query(
      readFileSync("apps/api/migrations/0001_control_plane.sql", "utf8"),
    );
    await provisionPaymentSchema(pool, key, "payments-additive-uat-v2");
    await provisionPaymentReceiptSchema(
      pool,
      key,
      "payments-receipts-additive-uat-v1",
    );
    await pool.query("INSERT INTO studio_applications VALUES($1,$2,$3)", [
      application,
      "owned",
      JSON.stringify({
        id: application,
        tenant_id: "owned",
        environment: "sandbox",
        status: "active",
      }),
    ]);
  });
  afterAll(async () => {
    try {
      await closePool?.();
    } finally {
      cluster?.close();
    }
  });
  beforeEach(async () => {
    now = 1000;
    await pool.query(
      "UPDATE studio_applications SET document=$1 WHERE tenant_id=$2 AND id=$3",
      [
        JSON.stringify({
          id: application,
          tenant_id: "owned",
          environment: "sandbox",
          status: "active",
        }),
        "owned",
        application,
      ],
    );
    await pool.query(`TRUNCATE servinexa_payment_receipts,servinexa_payment_checks,
      servinexa_payments,servinexa_payment_budgets,servinexa_payment_auto_budgets,
      servinexa_payment_callback_jobs,servinexa_payment_callback_budgets,studio_audit`);
    outbound.mockReset();
    provider = {
      binding: "d".repeat(64),
      realm: "makuta.uat",
      prepare: () => ({ body: Buffer.from("{}") }),
      create: vi.fn(async (_prepared, _input, _reference, authorize) => {
        await authorize();
        return {
          id: "synthetic-provider-id",
          state: "pending" as const,
          checkout_url: null,
        };
      }),
      verify: vi.fn(async () => {
        throw new Error("No status query expected");
      }),
      lookupReference: vi.fn(async () => {
        throw new Error("No discovery query expected");
      }),
    };
    route = {
      receipt: {
        destination: digest(destination),
        provider: destination.provider,
        account_reference: destination.account_reference,
      },
      tenant_id: "owned",
      application_id: application,
      approved_at: 900,
      binding: "e".repeat(64),
      callback_driven: true,
      provider,
      view: {
        id: connection,
        name: "Synthetic menu route",
        mode: "servinexa_makuta",
        environment: "uat",
        operators: ["DRC_MPESA"],
        currencies: [{ code: "CDF", minor_unit_exponent: 2 }],
        expires_at: 10000,
      },
    };
    receipts = delivery();
    store = new PostgresPayments(
      pool,
      key,
      () => now,
      async () => {},
      (client, scope, record) => receipts.enqueue(client, scope, record),
    );
    service = new PaymentService(store, [route], () => now);
  });
  it.each(["TS", "TF"] as const)(
    "completes %s from any IP without authentication and sends receipts only for success",
    async (status) => {
      const request = input();
      const pending = await service.create(
        actor,
        application,
        connection,
        request,
      );
      const worker = new PaymentAutomation(store, [route], () => now);
      now += 10;
      expect(await worker.runOnce()).toBe(false);
      await complete(callback("TP"));
      const http = createApp(
        { options: { validationKey: key } } as unknown as ControlPlane,
        {
          payments: service,
          paymentCallbacks: {
            record: (txn, ref, source) =>
              store.callback(txn, [route], ref, source),
            complete: (result, source) =>
              store.callback(result.txnId, [route], undefined, source, result),
          },
        },
      );
      try {
        const payload = {
          ...callback(status),
          tenant_id: "attacker",
          message: "do-not-forward",
        };
        const responses = await Promise.all(
          Array.from({ length: 4 }, () =>
            http.inject({
              method: "POST",
              url: MAKUTA_UAT_CALLBACK_PATH,
              remoteAddress: "2001:4860:4860::8888",
              payload,
            }),
          ),
        );
        expect(responses.map((response) => response.statusCode)).toEqual([
          200, 200, 200, 200,
        ]);
        expect(await page()).toMatchObject({
          id: pending.id,
          state: status === "TS" ? "paid" : "failed",
          callback_received: true,
        });
        await complete(callback(status === "TS" ? "TF" : "TS"));
        expect((await page()).state).toBe(status === "TS" ? "paid" : "failed");
        expect(
          (
            await pool.query(
              "SELECT count(*) n FROM servinexa_payment_receipts",
            )
          ).rows[0].n,
        ).toBe(status === "TS" ? "1" : "0");
        expect(await worker.runOnce()).toBe(false);
        outbound.mockImplementation(async (_policy, outgoing) => {
          const receipt = JSON.parse(
            Buffer.from(outgoing.body).toString(),
          ) as PaymentReceipt;
          expect(receipt).toEqual({
            charge_id: request.business_reference,
            provider: destination.provider,
            account_reference: destination.account_reference,
            provider_payment_id: "synthetic-provider-id",
            currency: request.currency,
            amount_minor: request.amount_minor,
          });
          expect(JSON.stringify(receipt)).not.toMatch(
            /do-not-forward|attacker|243800000001|SyntheticMenuPayment/,
          );
          expect(outgoing.headers.authorization).toBe(
            "Bearer synthetic-owner-only-secret",
          );
          expect(outgoing.headers["x-servinexa-result-source"]).toBe(
            "unsigned_callback",
          );
          expect(outgoing.headers["x-servinexa-environment"]).toBe("uat");
          return {
            status: 200,
            headers: { "content-type": "application/json" },
            payload: Buffer.from(JSON.stringify(acknowledgment(receipt))),
          };
        });
        expect(await receipts.runOnce()).toBe(status === "TS");
        expect(await delivery().runOnce()).toBe(false);
        expect(outbound).toHaveBeenCalledTimes(status === "TS" ? 1 : 0);
        expect(provider.verify).not.toHaveBeenCalled();
        expect(provider.lookupReference).not.toHaveBeenCalled();
        expect(provider.create).toHaveBeenCalledOnce();
      } finally {
        await http.close();
      }
    },
  );
  it("durably consumes a final callback arriving before the creation response without a lookup or another POST", async () => {
    vi.mocked(provider.create).mockImplementationOnce(
      async (_prepared, _input, _reference, authorize) => {
        await authorize();
        await complete(callback("TS"));
        return {
          id: "synthetic-provider-id",
          state: "pending",
          checkout_url: null,
        };
      },
    );
    expect(
      (await service.create(actor, application, connection, input())).state,
    ).toBe("paid");
    expect(provider.lookupReference).not.toHaveBeenCalled();
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("1");
  });
  it("rejects a nonstandard charge reference before dispatch on a receipt-enabled route", async () => {
    await expect(
      service.create(actor, application, connection, {
        ...input(),
        business_reference: "not-an-owner-issued-uuid",
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_INPUT_INVALID" });
    expect(provider.create).not.toHaveBeenCalled();
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payments")).rows[0].n,
    ).toBe("0");
  });
  it("does not backfill a pending payment when owner callbacks are enabled after creation", async () => {
    const approved = route.receipt!;
    delete route.receipt;
    await service.create(actor, application, connection, input());
    route.receipt = approved;
    await complete(callback("TS"));
    expect((await page()).state).toBe("paid");
    expect(await receipts.runOnce()).toBe(false);
    expect(outbound).not.toHaveBeenCalled();
  });
  it("keeps the original recipient and merchant binding if configuration changes during payment processing", async () => {
    const request = input();
    await service.create(actor, application, connection, request);
    const changedDestination = {
      ...destination,
      account_reference: "different-merchant",
    };
    route.receipt = {
      destination: digest(changedDestination),
      provider: changedDestination.provider,
      account_reference: changedDestination.account_reference,
    };
    await complete(callback("TS"));
    const changedWorker = new PostgresPaymentReceipts(
      pool,
      key,
      () => now,
      [{ route, destination: changedDestination }],
      { request: outbound },
      () => "synthetic-secret",
    );
    expect(await changedWorker.runOnce()).toBe(false);
    outbound.mockImplementationOnce(async (_policy, outgoing) => {
      const receipt = JSON.parse(
        Buffer.from(outgoing.body).toString(),
      ) as PaymentReceipt;
      expect(receipt.charge_id).toBe(request.business_reference);
      expect(receipt.account_reference).toBe(destination.account_reference);
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        payload: Buffer.from(JSON.stringify(acknowledgment(receipt))),
      };
    });
    expect(await receipts.runOnce()).toBe(true);
    expect(outbound).toHaveBeenCalledOnce();
  });
  it("durably queues a frozen receipt while all recipients are removed and delivers when the original configuration returns", async () => {
    await service.create(actor, application, connection, input());
    const paused = new PostgresPaymentReceipts(pool, key, () => now, []);
    store = new PostgresPayments(
      pool,
      key,
      () => now,
      async () => {},
      (client, scope, record) => paused.enqueue(client, scope, record),
    );
    await complete(callback("TS"));
    expect(await paused.runOnce()).toBe(false);
    expect(
      (await pool.query("SELECT state FROM servinexa_payment_receipts")).rows[0]
        .state,
    ).toBe("pending");
    outbound.mockImplementationOnce(async (_policy, outgoing) => ({
      status: 200,
      headers: { "content-type": "application/json" },
      payload: Buffer.from(
        JSON.stringify(
          acknowledgment(
            JSON.parse(Buffer.from(outgoing.body).toString()) as PaymentReceipt,
          ),
        ),
      ),
    }));
    expect(await receipts.runOnce()).toBe(true);
    expect(
      (await pool.query("SELECT state FROM servinexa_payment_receipts")).rows[0]
        .state,
    ).toBe("delivered");
  });
  it.each([
    { charge_id: "00000000-0000-4000-8000-000000000001" },
    { provider: "different-provider" },
    { account_reference: "different-merchant" },
    { provider_payment_id: "different-transaction" },
    { currency: "USD" },
    { amount_minor: "100006" },
    { id: "invalid-record-id" },
    { status: "success" },
    { applied_amount_minor: 100005 },
  ])(
    "rejects a mismatched or malformed receipt acknowledgment %j",
    async (change) => {
      await service.create(actor, application, connection, input());
      await complete(callback("TS"));
      outbound.mockImplementationOnce(async (_policy, outgoing) => {
        const receipt = JSON.parse(
          Buffer.from(outgoing.body).toString(),
        ) as PaymentReceipt;
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          payload: Buffer.from(
            JSON.stringify({ ...acknowledgment(receipt), ...change }),
          ),
        };
      });
      await receipts.runOnce();
      expect(
        (await pool.query("SELECT state FROM servinexa_payment_receipts"))
          .rows[0].state,
      ).toBe("uncertain");
    },
  );
  it("acknowledges an owner review receipt without claiming that the owner applied the payment", async () => {
    await service.create(actor, application, connection, input());
    await complete(callback("TS"));
    outbound.mockImplementationOnce(async (_policy, outgoing) => ({
      status: 200,
      headers: { "content-type": "application/json" },
      payload: Buffer.from(
        JSON.stringify({
          ...acknowledgment(
            JSON.parse(Buffer.from(outgoing.body).toString()) as PaymentReceipt,
          ),
          status: "needs_review",
          applied_amount_minor: "0",
          review_reason: "currency_mismatch",
        }),
      ),
    }));
    await receipts.runOnce();
    expect(
      (await pool.query("SELECT state FROM servinexa_payment_receipts")).rows[0]
        .state,
    ).toBe("delivered");
  });
  it("preserves the create response and defers an early callback when application authority changes during creation", async () => {
    vi.mocked(provider.create).mockImplementationOnce(
      async (_p, _i, _r, authorize) => {
        await authorize();
        await complete(callback("TS"));
        await pool.query(
          "UPDATE studio_applications SET document=$1 WHERE tenant_id=$2 AND id=$3",
          [
            JSON.stringify({
              id: application,
              tenant_id: "owned",
              environment: "sandbox",
              status: "archived",
            }),
            "owned",
            application,
          ],
        );
        return {
          id: "synthetic-provider-id",
          state: "pending",
          checkout_url: null,
        };
      },
    );
    expect(
      await service.create(actor, application, connection, input()),
    ).toMatchObject({
      state: "pending",
      provider_transaction_id: "synthetic-provider-id",
    });
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("0");
    await pool.query(
      "UPDATE studio_applications SET document=$1 WHERE tenant_id=$2 AND id=$3",
      [
        JSON.stringify({
          id: application,
          tenant_id: "owned",
          environment: "sandbox",
          status: "active",
        }),
        "owned",
        application,
      ],
    );
    await new PaymentAutomation(store, [route], () => now).runOnce();
    expect((await page()).state).toBe("paid");
    expect(provider.verify).not.toHaveBeenCalled();
  });
  it("finishes reference discovery instead of looping provider reads when the application becomes inactive", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("Synthetic lost create reply"),
    );
    const pending = await service.create(
      actor,
      application,
      connection,
      input(),
    );
    await complete(callback("TS"));
    vi.mocked(provider.lookupReference!).mockImplementationOnce(async () => {
      await pool.query(
        "UPDATE studio_applications SET document=$1 WHERE tenant_id=$2 AND id=$3",
        [
          JSON.stringify({
            id: application,
            tenant_id: "owned",
            environment: "sandbox",
            status: "archived",
          }),
          "owned",
          application,
        ],
      );
      return pending.provider_reference;
    });
    const worker = new PaymentAutomation(store, [route], () => now);
    expect(await worker.runOnce()).toBe(true);
    now += 60;
    expect(await worker.runOnce()).toBe(false);
    expect(provider.lookupReference).toHaveBeenCalledOnce();
    expect(
      (
        await pool.query(
          "SELECT completed_at FROM servinexa_payment_callback_jobs",
        )
      ).rows[0].completed_at,
    ).not.toBeNull();
    expect((await page()).state).toBe("unknown");
  });
  it("records authenticated recovery as the result source even when an unsigned result arrived first", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("Synthetic lost create reply"),
    );
    const pending = await service.create(
      actor,
      application,
      connection,
      input(),
    );
    await complete(callback("TS"));
    vi.mocked(provider.lookupReference!).mockResolvedValueOnce(
      pending.provider_reference,
    );
    vi.mocked(provider.verify).mockResolvedValueOnce({
      id: "synthetic-provider-id",
      state: "paid",
      checkout_url: null,
    });
    const worker = new PaymentAutomation(store, [route], () => now);
    await worker.runOnce();
    await worker.runOnce();
    expect((await page()).state).toBe("paid");
    outbound.mockImplementationOnce(async (_policy, outgoing) => {
      expect(outgoing.headers["x-servinexa-result-source"]).toBe(
        "provider_verification",
      );
      throw new Error("Synthetic unavailable owner");
    });
    expect(await receipts.runOnce()).toBe(true);
    expect(outbound).toHaveBeenCalledOnce();
  });
  it("does not backfill an owner write when an already-completed payment is verified again", async () => {
    await service.create(actor, application, connection, input());
    await complete(callback("TS"));
    await pool.query("DELETE FROM servinexa_payment_receipts");
    const paid = await page();
    vi.mocked(provider.verify).mockResolvedValueOnce({
      id: "synthetic-provider-id",
      state: "paid",
      checkout_url: null,
    });
    await service.verify(actor, application, connection, paid.id, {
      request_id: id(),
      confirmProviderCalls: true,
    });
    expect(await receipts.runOnce()).toBe(false);
    expect(outbound).not.toHaveBeenCalled();
  });
  it("reconciles an uncertain owner POST after restart using GET only", async () => {
    await service.create(actor, application, connection, input());
    await complete(callback("TS"));
    let received: PaymentReceipt;
    outbound.mockImplementationOnce(async (_policy, outgoing) => {
      received = JSON.parse(Buffer.from(outgoing.body).toString());
      throw new Error(
        "Synthetic lost acknowledgment after owner accepted event",
      );
    });
    expect(await receipts.runOnce()).toBe(true);
    now += 20;
    outbound.mockImplementationOnce(async (_policy, outgoing) => {
      expect(outgoing.method).toBe("GET");
      const lookup = new URL(outgoing.url);
      expect(lookup.origin + lookup.pathname).toBe(
        destination.endpoint + "/lookup",
      );
      expect(Object.fromEntries(lookup.searchParams)).toEqual({
        provider: received.provider,
        account_reference: received.account_reference,
        provider_payment_id: received.provider_payment_id,
      });
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        payload: Buffer.from(JSON.stringify(acknowledgment(received))),
      };
    });
    expect(await delivery().runOnce()).toBe(true);
    expect(
      (await pool.query("SELECT state FROM servinexa_payment_receipts")).rows[0]
        .state,
    ).toBe("delivered");
    expect(outbound.mock.calls.map((call) => call[1].method)).toEqual([
      "POST",
      "GET",
    ]);
  });
  it("does not let an in-flight recovery read overwrite a terminal callback", async () => {
    await service.create(actor, application, connection, input());
    now += 301;
    vi.mocked(provider.verify).mockImplementationOnce(
      async (_id, _input, _reference, authorize) => {
        await authorize();
        await complete(callback("TS"));
        return {
          id: "synthetic-provider-id",
          state: "failed",
          checkout_url: null,
        };
      },
    );
    expect(
      await new PaymentAutomation(store, [route], () => now).runOnce(),
    ).toBe(true);
    expect((await page()).state).toBe("paid");
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("1");
  });
  it("pauses owner delivery while the application is archived and resumes without losing the event", async () => {
    await service.create(actor, application, connection, input());
    await complete(callback("TS"));
    const setStatus = async (status: string) =>
      pool.query(
        "UPDATE studio_applications SET document=$1 WHERE tenant_id=$2 AND id=$3",
        [
          JSON.stringify({
            id: application,
            tenant_id: "owned",
            environment: "sandbox",
            status,
          }),
          "owned",
          application,
        ],
      );
    await setStatus("archived");
    expect(await receipts.runOnce()).toBe(false);
    expect(outbound).not.toHaveBeenCalled();
    expect(
      (await pool.query("SELECT state FROM servinexa_payment_receipts")).rows[0]
        .state,
    ).toBe("pending");
    await setStatus("active");
    outbound.mockRejectedValueOnce(new Error("Synthetic unavailable owner"));
    expect(await receipts.runOnce()).toBe(true);
    expect(outbound.mock.calls[0]![1].method).toBe("POST");
  });
  it("uses GET only after a worker lease is abandoned and never redirects an existing receipt to changed configuration", async () => {
    await service.create(actor, application, connection, input());
    await complete(callback("TS"));
    await pool.query(
      `UPDATE servinexa_payment_receipts SET state='sending',lease='abandoned',lease_until=$1`,
      [now - 1],
    );
    outbound.mockResolvedValue({
      status: 404,
      headers: { "content-type": "application/json" },
      payload: Buffer.from("{}"),
    });
    await delivery().runOnce();
    expect(outbound.mock.calls.map((call) => call[1].method)).toEqual(["GET"]);
    now += 20;
    const changed = new PostgresPaymentReceipts(
      pool,
      key,
      () => now,
      [
        {
          route,
          destination: {
            ...destination,
            endpoint: "https://other.example/payment-events",
          },
        },
      ],
      { request: outbound },
      () => "synthetic-other-owner-secret",
    );
    expect(await changed.runOnce()).toBe(false);
    expect(outbound).toHaveBeenCalledOnce();
  });
  it("never resends an uncertain owner write when lookup is missing or disagrees", async () => {
    await service.create(actor, application, connection, input());
    await complete(callback("TS"));
    outbound.mockRejectedValueOnce(new Error("Synthetic interrupted POST"));
    await receipts.runOnce();
    outbound.mockResolvedValue({
      status: 404,
      headers: { "content-type": "application/json" },
      payload: Buffer.from("{}"),
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      now += 100;
      await delivery().runOnce();
    }
    expect(outbound.mock.calls.map((call) => call[1].method)).toEqual([
      "POST",
      "GET",
      "GET",
    ]);
    expect(
      (await pool.query("SELECT state FROM servinexa_payment_receipts")).rows[0]
        .state,
    ).toBe("uncertain");
  });
  it("retains safe creation response fields even when financial validation rejects the response", async () => {
    vi.mocked(provider.create).mockImplementationOnce(
      async (_p, _i, reference, authorize, _observe, retain) => {
        await authorize();
        retain?.({
          id: "rejected-id",
          thirdPartyReference: reference,
          feeMode: "ADD",
          amount: "1000.05",
        });
        throw new Error("Synthetic rejected financial terms");
      },
    );
    const payment = await service.create(
      actor,
      application,
      connection,
      input(),
    );
    const row = (
      await pool.query("SELECT payload FROM servinexa_payments WHERE id=$1", [
        payment.id,
      ])
    ).rows[0];
    const record = new PaymentProtection(key).open<{
      creation_response: unknown;
    }>(
      ["payments.v1", "owned", application, connection, payment.id],
      row.payload,
    );
    expect(payment.state).toBe("unknown");
    expect(record.creation_response).toMatchObject({
      id: "rejected-id",
      feeMode: "ADD",
      amount: "1000.05",
    });
    expect(payment).not.toHaveProperty("creation_response");
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("0");
  });
  it("retains an orphan callback result across authenticated reference discovery and scoped recovery", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("Synthetic lost creation reply"),
    );
    const pending = await service.create(
      actor,
      application,
      connection,
      input(),
    );
    await complete(callback("TS"));
    vi.mocked(provider.lookupReference!).mockResolvedValueOnce(
      pending.provider_reference,
    );
    const worker = new PaymentAutomation(store, [route], () => now);
    expect(await worker.runOnce()).toBe(true);
    vi.mocked(provider.verify).mockImplementationOnce(
      async (_id, _input, _reference, authorize) => {
        await authorize();
        return {
          id: "synthetic-provider-id",
          state: "pending",
          checkout_url: null,
        };
      },
    );
    expect(await worker.runOnce()).toBe(true);
    expect((await page()).state).toBe("paid");
    expect(provider.create).toHaveBeenCalledOnce();
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("1");
  });
});

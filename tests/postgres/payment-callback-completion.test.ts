import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { channel } from "node:diagnostics_channel";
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
  type PaymentRecord,
  type RegisteredPaymentRoute,
} from "../../apps/api/src/application/payment-service.js";
import { PaymentAutomation } from "../../apps/api/src/application/payment-automation.js";
import {
  PaymentNotDispatched,
  type MakutaCallback,
  type PaymentProvider,
} from "../../apps/api/src/application/payments.js";
import { PostgresPayments } from "../../apps/api/src/infrastructure/payment-store.js";
import { PaymentProtection } from "../../apps/api/src/infrastructure/payment-protection.js";
import {
  paymentReceiptBinding,
  PostgresPaymentReceipts,
} from "../../apps/api/src/infrastructure/payment-receipts.js";
import type { PinnedTransport } from "../../apps/api/src/infrastructure/http-egress.js";
import { provisionPaymentSchema } from "../../apps/api/src/infrastructure/payment-schema.js";
import {
  provisionPaymentReceiptSchema,
  verifyPaymentReceiptSchema,
  verifyOptionalPaymentReceiptSchema,
} from "../../apps/api/src/infrastructure/payment-receipt-schema.js";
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
  const secret = () => "synthetic-owner-only-secret";
  const transport: Pick<PinnedTransport, "request"> = {
    async request(...args) {
      await args[8]?.();
      args[7]?.();
      return outbound(...args);
    },
  };
  const callback = (status: MakutaCallback["status"]): MakutaCallback => ({
    txnId: "synthetic-provider-id",
    scope: "ctob",
    status,
    message: "Synthetic operator result",
    callbackReference: "synthetic-event",
  });
  const delivery = () =>
    new PostgresPaymentReceipts(
      pool,
      key,
      () => now,
      [{ route, destination }],
      transport,
      secret,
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
    await provisionPaymentSchema(
      pool,
      key,
      "payments-callback-contract-uat-v3",
    );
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
    await pool.query(`TRUNCATE servinexa_payment_business_identities,servinexa_payment_receipts,servinexa_payment_checks,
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
        destination: paymentReceiptBinding(key, destination, secret),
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
  it.each(["TS", "TF", "TP"] as const)(
    "retains all documented %s fields privately and preserves creation money facts without any lookup",
    async (status) => {
      const request = input();
      const creation = {
        id: "test-txn-123",
        thirdPartyReference: "",
        amount: "1000.05",
        currency: "CDF",
        feeMode: "DEDUCT",
        totalFee: "10.00",
        amountDebited: "1000.05",
        amountCredited: "990.05",
      };
      vi.mocked(provider.create).mockImplementationOnce(
        async (_prepared, _input, reference, authorize, _observe, retain) => {
          await authorize();
          creation.thirdPartyReference = reference;
          retain?.(creation);
          return { id: creation.id, state: "pending", checkout_url: null };
        },
      );
      const payment = await service.create(
        actor,
        application,
        connection,
        request,
      );
      expect(payment.id).not.toBe(creation.id);
      expect(payment.provider_reference).not.toBe(creation.id);
      const result = {
        ...callback(status),
        txnId: creation.id,
        message: "Transaction result: confidential operator detail",
        callbackReference: "M-PESA/operator reference",
      };
      await complete(result);
      const row = (await pool.query("SELECT payload FROM servinexa_payments"))
        .rows[0];
      const record = new PaymentProtection(key).open<{
        creation_response: unknown;
        input: CreatePayment;
        callback_result: MakutaCallback;
      }>(
        ["payments.v1", "owned", application, connection, payment.id],
        row.payload,
      );
      expect(record).toMatchObject({
        creation_response: creation,
        input: request,
        callback_result: result,
      });
      expect(row.payload.includes(Buffer.from(result.message))).toBe(false);
      expect(JSON.stringify(await page())).not.toContain(result.message);
      expect((await page()).state).toBe(
        status === "TS" ? "paid" : status === "TF" ? "failed" : "pending",
      );
      now += 3600;
      await new PaymentAutomation(store, [route], () => now).runOnce();
      expect(provider.verify).not.toHaveBeenCalled();
      expect(provider.lookupReference).not.toHaveBeenCalled();
      expect(
        (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
          .rows[0].n,
      ).toBe(status === "TS" ? "1" : "0");
    },
  );
  it.each(["TS", "TF", "TP"] as const)(
    "locally matches an early %s callback using the creation response transaction ID",
    async (status) => {
      const result = callback(status);
      vi.mocked(provider.create).mockImplementationOnce(
        async (_prepared, _input, _reference, authorize) => {
          await authorize();
          await complete(result);
          return { id: result.txnId, state: "pending", checkout_url: null };
        },
      );
      const payment = await service.create(
        actor,
        application,
        connection,
        input(),
      );
      expect(payment.state).toBe(
        status === "TS" ? "paid" : status === "TF" ? "failed" : "pending",
      );
      now += 3600;
      await new PaymentAutomation(store, [route], () => now).runOnce();
      expect(provider.verify).not.toHaveBeenCalled();
      expect(provider.lookupReference).not.toHaveBeenCalled();
      expect(provider.create).toHaveBeenCalledOnce();
    },
  );
  it("retains unmatched callbacks across restart without guessing from operator or merchant references", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("Synthetic lost create response"),
    );
    const request = input();
    const payment = await service.create(
      actor,
      application,
      connection,
      request,
    );
    const result = { ...callback("TS"), callbackReference: payment.id };
    await store.callback(result.txnId, [route], payment.id, "1.1.1.1", result);
    const protection = new PaymentProtection(key);
    const aad = [
      "payments.v1",
      actor.tenant_id,
      application,
      connection,
      payment.id,
    ];
    const row = (await pool.query("SELECT payload FROM servinexa_payments"))
      .rows[0];
    const record = protection.open<PaymentRecord>(aad, row.payload);
    record.automation = { ...record.automation, candidate_id: result.txnId };
    await pool.query(
      "UPDATE servinexa_payments SET payload=$1,auto_check_at=$2",
      [protection.seal(aad, record), now],
    );
    const restarted = new PostgresPayments(
      pool,
      key,
      () => now,
      async () => {},
    );
    for (let attempt = 0; attempt < 3; attempt++) {
      await new PaymentAutomation(restarted, [route], () => now).runOnce();
      now += 61;
    }
    const job = (
      await pool.query("SELECT * FROM servinexa_payment_callback_jobs")
    ).rows[0];
    expect(
      new PaymentProtection(key).open(
        ["payments.callback.v2", provider.binding, job.id_hash],
        job.payload,
      ),
    ).toMatchObject({
      provider_id: result.txnId,
      callback: result,
      events: [result],
    });
    expect(job.completed_at).toBeNull();
    expect(await page()).toMatchObject({
      id: payment.id,
      state: "unknown",
      provider_transaction_id: null,
    });
    expect(provider.lookupReference).not.toHaveBeenCalled();
    expect(provider.verify).not.toHaveBeenCalled();
    expect(provider.create).toHaveBeenCalledOnce();
    expect(await receipts.runOnce()).toBe(false);
  });
  it.each(["TS", "TF"] as const)(
    "keeps the first terminal %s outcome and retains conflicting and late-pending evidence",
    async (first) => {
      await service.create(actor, application, connection, input());
      const terminal = callback(first);
      await complete(terminal);
      const original = await page();
      const conflict = {
        ...callback(first === "TS" ? "TF" : "TS"),
        message: "Conflicting outcome",
      };
      const pending = { ...callback("TP"), message: "Late pending outcome" };
      now += 60;
      await complete(conflict);
      await complete(pending);
      await complete(conflict);
      expect(await page()).toMatchObject({
        state: original.state,
        checked_at: original.checked_at,
        result_source: "unsigned_callback",
      });
      const job = (
        await pool.query("SELECT * FROM servinexa_payment_callback_jobs")
      ).rows[0];
      expect(
        new PaymentProtection(key).open(
          ["payments.callback.v2", provider.binding, job.id_hash],
          job.payload,
        ),
      ).toMatchObject({
        callback: terminal,
        events: [terminal, conflict, pending],
      });
      expect(
        (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
          .rows[0].n,
      ).toBe(first === "TS" ? "1" : "0");
      expect(provider.verify).not.toHaveBeenCalled();
      expect(provider.lookupReference).not.toHaveBeenCalled();
    },
  );
  it("fences an automatic read claimed before TP and ignores its stale completion", async () => {
    await service.create(actor, application, connection, input());
    now += 301;
    const claim = await store.claimAutomatic(route);
    expect(claim).not.toBeNull();
    await complete(callback("TP"));
    await expect(store.assertAutomaticDispatch(claim!)).rejects.toMatchObject({
      code: "PAYMENT_OPERATION_SUPERSEDED",
    });
    await store.finishAutomatic(claim!, {
      id: "synthetic-provider-id",
      state: "paid",
      checkout_url: null,
    });
    now += 3600;
    expect(
      await new PaymentAutomation(store, [route], () => now).runOnce(),
    ).toBe(false);
    expect((await page()).state).toBe("pending");
    expect(provider.verify).not.toHaveBeenCalled();
    expect(provider.lookupReference).not.toHaveBeenCalled();
    expect(await receipts.runOnce()).toBe(false);
  });
  it("accepts a terminal result durably when processing fails, then atomically recovers paid and its receipt locally", async () => {
    await service.create(actor, application, connection, input());
    await complete(callback("TP"));
    const failing = new PostgresPayments(
      pool,
      key,
      () => now,
      async () => {},
      async () => {
        throw new Error("Synthetic outbox unavailable");
      },
    );
    await expect(
      failing.callback(
        "synthetic-provider-id",
        [route],
        undefined,
        "1.1.1.1",
        callback("TS"),
      ),
    ).resolves.toBeUndefined();
    expect((await page()).state).toBe("pending");
    expect(
      (
        await pool.query(
          "SELECT completed_at FROM servinexa_payment_callback_jobs",
        )
      ).rows[0].completed_at,
    ).toBeNull();
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("0");
    await new PaymentAutomation(store, [route], () => now).runOnce();
    expect((await page()).state).toBe("paid");
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("1");
    expect(provider.verify).not.toHaveBeenCalled();
    expect(provider.lookupReference).not.toHaveBeenCalled();
  });
  it.each(["claim", "dispatch", "completion"] as const)(
    "fences automatic %s from durably retained callbacks before local processing succeeds",
    async (stage) => {
      await service.create(actor, application, connection, input());
      now += 301;
      const claim =
        stage === "claim" ? null : await store.claimAutomatic(route);
      if (stage === "completion") await store.assertAutomaticDispatch(claim!);
      const failing = new PostgresPayments(
        pool,
        key,
        () => now,
        async () => {},
        async () => {
          throw new Error("Synthetic outbox unavailable");
        },
      );
      await failing.callback(
        "synthetic-provider-id",
        [route],
        undefined,
        "1.1.1.1",
        callback("TS"),
      );
      expect((await page()).state).toBe("pending");
      await pool.query(
        "UPDATE servinexa_payment_callback_jobs SET next_attempt_at=$1",
        [now + 3600],
      );
      if (stage === "claim") {
        await new PaymentAutomation(store, [route], () => now).runOnce();
      } else {
        if (stage === "dispatch")
          await expect(
            store.assertAutomaticDispatch(claim!),
          ).rejects.toMatchObject({
            code: "PAYMENT_OPERATION_SUPERSEDED",
          });
        await store.finishAutomatic(claim!, {
          id: "synthetic-provider-id",
          state: "failed",
          checkout_url: null,
        });
      }
      expect(await page()).toMatchObject({
        state: "paid",
        result_source: "unsigned_callback",
      });
      expect(
        (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
          .rows[0].n,
      ).toBe("1");
      expect(provider.verify).not.toHaveBeenCalled();
      expect(provider.lookupReference).not.toHaveBeenCalled();
    },
  );
  it("prioritizes a durably retained terminal callback over an in-flight manual read without claiming independent verification", async () => {
    const pending = await service.create(
      actor,
      application,
      connection,
      input(),
    );
    const failing = new PostgresPayments(
      pool,
      key,
      () => now,
      async () => {},
      async () => {
        throw new Error("Synthetic outbox unavailable");
      },
    );
    vi.mocked(provider.verify).mockImplementationOnce(
      async (_id, _input, _reference, authorize) => {
        await authorize();
        await failing.callback(
          "synthetic-provider-id",
          [route],
          undefined,
          "1.1.1.1",
          callback("TS"),
        );
        expect((await page()).state).toBe("pending");
        return {
          id: "synthetic-provider-id",
          state: "failed",
          checkout_url: null,
        };
      },
    );
    const request = { request_id: id(), confirmProviderCalls: true };
    expect(
      await service.verify(actor, application, connection, pending.id, request),
    ).toMatchObject({
      state: "paid",
      result_source: "unsigned_callback",
    });
    expect(
      (
        await pool.query(
          "SELECT state FROM servinexa_payment_checks WHERE request_id=$1",
          [request.request_id],
        )
      ).rows[0].state,
    ).toBe("complete");
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("1");
    expect(provider.verify).toHaveBeenCalledOnce();
    expect(provider.lookupReference).not.toHaveBeenCalled();
  });
  it("acknowledges retained duplicates without waiting on the payment lock and retains maximum documented text bounds", async () => {
    await service.create(actor, application, connection, input());
    const result = {
      ...callback("TP"),
      message: "m".repeat(1024),
      callbackReference: "r".repeat(256),
    };
    await complete(result);
    const locked = await pool.connect();
    try {
      await locked.query("BEGIN");
      await locked.query("SELECT id FROM servinexa_payments FOR UPDATE");
      let accepted = false;
      const duplicate = complete(result).then(() => {
        accepted = true;
      });
      await vi.waitFor(() => expect(accepted).toBe(true));
      await duplicate;
    } finally {
      await locked.query("ROLLBACK");
      locked.release();
    }
    const job = (
      await pool.query("SELECT * FROM servinexa_payment_callback_jobs")
    ).rows[0];
    expect(
      new PaymentProtection(key).open(
        ["payments.callback.v2", provider.binding, job.id_hash],
        job.payload,
      ),
    ).toMatchObject({ callback: result, events: [result] });
    expect(provider.verify).not.toHaveBeenCalled();
    expect(provider.lookupReference).not.toHaveBeenCalled();
  });
  it("serializes callback admission with the verification outcome commit", async () => {
    await service.create(actor, application, connection, input());
    now += 301;
    const claim = await store.claimAutomatic(route);
    const blocker = await pool.connect();
    let finishing: Promise<unknown> | undefined;
    let receiving: Promise<unknown> | undefined;
    try {
      await blocker.query("SELECT pg_advisory_lock(770623,12345)");
      await blocker.query(`CREATE FUNCTION delay_payment_failure() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN IF NEW.state='failed' THEN PERFORM pg_advisory_xact_lock(770623,12345); END IF; RETURN NEW; END $$`);
      await blocker.query(
        "CREATE TRIGGER delay_payment_failure BEFORE UPDATE ON servinexa_payments FOR EACH ROW EXECUTE FUNCTION delay_payment_failure()",
      );
      finishing = store.finishAutomatic(claim!, {
        id: "synthetic-provider-id",
        state: "failed",
        checkout_url: null,
      });
      await vi.waitFor(async () => {
        expect(
          (
            await blocker.query(
              "SELECT count(*) n FROM pg_locks WHERE locktype='advisory' AND classid=770623 AND objid=12345 AND NOT granted",
            )
          ).rows[0].n,
        ).toBe("1");
      });
      receiving = complete(callback("TS"));
      await vi.waitFor(async () => {
        expect(
          Number(
            (
              await blocker.query(
                "SELECT count(*) n FROM pg_locks WHERE locktype='advisory' AND NOT granted",
              )
            ).rows[0].n,
          ),
        ).toBe(2);
      });
      expect(
        (
          await blocker.query(
            "SELECT count(*) n FROM servinexa_payment_callback_jobs",
          )
        ).rows[0].n,
      ).toBe("0");
      await blocker.query("SELECT pg_advisory_unlock(770623,12345)");
      await finishing;
      await receiving;
      expect((await page()).state).toBe("failed");
      expect(provider.verify).not.toHaveBeenCalled();
      expect(provider.lookupReference).not.toHaveBeenCalled();
    } finally {
      await blocker.query("SELECT pg_advisory_unlock(770623,12345)");
      await Promise.allSettled([finishing, receiving]);
      await blocker.query(
        "DROP TRIGGER IF EXISTS delay_payment_failure ON servinexa_payments; DROP FUNCTION IF EXISTS delay_payment_failure()",
      );
      blocker.release();
    }
  });
  it.each(["creation", "verification"] as const)(
    "preserves validated %s association when cached completion cannot enqueue its receipt",
    async (operation) => {
      const failing = new PostgresPayments(
        pool,
        key,
        () => now,
        async () => {},
        async () => {
          throw new Error("Synthetic outbox unavailable");
        },
      );
      const scope = { actor, application_id: application, route };
      let payment;
      if (operation === "creation") {
        vi.mocked(provider.create).mockImplementationOnce(
          async (_p, _i, reference, authorize, _observe, retain) => {
            await authorize();
            retain?.({
              id: "synthetic-provider-id",
              thirdPartyReference: reference,
              amount: "1000.05",
            });
            await failing.callback(
              "synthetic-provider-id",
              [route],
              undefined,
              "1.1.1.1",
              callback("TS"),
            );
            return {
              id: "synthetic-provider-id",
              state: "pending",
              checkout_url: null,
            };
          },
        );
        payment = await new PaymentService(failing, [route], () => now).create(
          actor,
          application,
          connection,
          input(),
        );
      } else {
        vi.mocked(provider.create).mockRejectedValueOnce(
          new Error("Synthetic lost create response"),
        );
        payment = await service.create(actor, application, connection, input());
        await complete(callback("TS"));
        const request = id();
        await failing.claimCheck(
          scope,
          payment.id,
          request,
          "synthetic-provider-id",
        );
        payment = await failing.finishCheck(scope, payment.id, request, {
          id: "synthetic-provider-id",
          state: "pending",
          checkout_url: null,
        });
      }
      expect(payment).toMatchObject({
        state: "pending",
        provider_transaction_id: "synthetic-provider-id",
      });
      if (operation === "creation") {
        const row = (await pool.query("SELECT payload FROM servinexa_payments"))
          .rows[0];
        expect(
          new PaymentProtection(key).open<PaymentRecord>(
            ["payments.v1", "owned", application, connection, payment.id],
            row.payload,
          ).creation_response,
        ).toMatchObject({ id: "synthetic-provider-id", amount: "1000.05" });
      }
      expect(
        (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
          .rows[0].n,
      ).toBe("0");
      await new PaymentAutomation(store, [route], () => now).runOnce();
      expect((await page()).state).toBe("paid");
      expect(
        (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
          .rows[0].n,
      ).toBe("1");
      expect(provider.verify).not.toHaveBeenCalled();
      expect(provider.lookupReference).not.toHaveBeenCalled();
    },
  );
  it("does not let expired unmatched terminal evidence block independently confirmed reconciliation", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("Synthetic lost create response"),
    );
    const payment = await service.create(
      actor,
      application,
      connection,
      input(),
    );
    await complete(callback("TF"));
    now += 604801;
    route.view.expires_at = now + 3600;
    const scope = {
      actor: { ...actor, session_expires_at: now + 3600 },
      application_id: application,
      route,
    };
    for (const state of ["pending", "paid"] as const) {
      const request = id();
      await store.claimCheck(
        scope,
        payment.id,
        request,
        "synthetic-provider-id",
      );
      expect(
        await store.finishCheck(scope, payment.id, request, {
          id: "synthetic-provider-id",
          state,
          checkout_url: null,
        }),
      ).toMatchObject({
        state,
        provider_transaction_id: "synthetic-provider-id",
      });
    }
    expect((await store.page(scope)).items[0]).toMatchObject({
      state: "paid",
      result_source: "provider_verification",
    });
    expect(provider.verify).not.toHaveBeenCalled();
    expect(provider.lookupReference).not.toHaveBeenCalled();
  });
  it.each(["TS", "TF"] as const)(
    "does not resurrect expired unmatched %s evidence from a legacy hint after explicit association",
    async (status) => {
      vi.mocked(provider.create).mockRejectedValueOnce(
        new Error("Synthetic lost create response"),
      );
      const payment = await service.create(
        actor,
        application,
        connection,
        input(),
      );
      const expired = callback(status);
      await complete(expired);
      const received = now;
      now += 604801;
      route.view.expires_at = now + 3600;
      const scope = {
        actor: { ...actor, session_expires_at: now + 3600 },
        application_id: application,
        route,
      };
      const request = id();
      await store.claimCheck(scope, payment.id, request, expired.txnId);
      await store.finishCheck(scope, payment.id, request, {
        id: expired.txnId,
        state: "pending",
        checkout_url: null,
      });
      await store.callback(expired.txnId, [route], undefined, "1.1.1.1");
      await new PaymentAutomation(store, [route], () => now).runOnce();
      expect((await store.page(scope)).items[0]).toMatchObject({
        state: "pending",
        provider_transaction_id: expired.txnId,
        callback_received: true,
        result_source: "provider_verification",
      });
      const row = (await pool.query("SELECT payload FROM servinexa_payments"))
        .rows[0];
      expect(
        new PaymentProtection(key).open<PaymentRecord>(
          ["payments.v1", "owned", application, connection, payment.id],
          row.payload,
        ).callback_result,
      ).toBeUndefined();
      const job = (
        await pool.query("SELECT * FROM servinexa_payment_callback_jobs")
      ).rows[0];
      expect(Number(job.received_at)).toBe(received);
      expect(job.failed).toBe(true);
      expect(
        new PaymentProtection(key).open(
          ["payments.callback.v2", provider.binding, job.id_hash],
          job.payload,
        ),
      ).toMatchObject({ callback: expired, events: [expired] });
      expect(
        (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
          .rows[0].n,
      ).toBe("0");
      expect(provider.verify).not.toHaveBeenCalled();
      expect(provider.lookupReference).not.toHaveBeenCalled();
    },
  );
  it.each(["TS", "TF"] as const)(
    "keeps a fresh pending window when an expired %s payload is replayed exactly",
    async (status) => {
      const expired = callback(status);
      await complete(expired);
      now += 604801;
      route.view.expires_at = now + 3600;
      const pending = {
        ...callback("TP"),
        message: "Fresh matching window pending",
      };
      await complete(pending);
      await complete(expired);
      const job = (
        await pool.query("SELECT * FROM servinexa_payment_callback_jobs")
      ).rows[0];
      expect(
        new PaymentProtection(key).open(
          ["payments.callback.v2", provider.binding, job.id_hash],
          job.payload,
        ),
      ).toMatchObject({ callback: pending, events: [expired, pending] });
      expect(
        await service.create(
          { ...actor, session_expires_at: now + 3600 },
          application,
          connection,
          input(),
        ),
      ).toMatchObject({ state: "pending", callback_received: true });
      expect(
        (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
          .rows[0].n,
      ).toBe("0");
      expect(provider.verify).not.toHaveBeenCalled();
      expect(provider.lookupReference).not.toHaveBeenCalled();
    },
  );
  it("gives a new distinct callback a fresh retention window without refreshing an expired exact duplicate", async () => {
    const expired = callback("TF");
    await complete(expired);
    const initial = (
      await pool.query(
        "SELECT received_at FROM servinexa_payment_callback_jobs",
      )
    ).rows[0].received_at;
    now += 604801;
    route.view.expires_at = now + 3600;
    await store.reconcileCallbacks(route, [route]);
    await complete(expired);
    expect(
      (await pool.query("SELECT failed FROM servinexa_payment_callback_jobs"))
        .rows[0].failed,
    ).toBe(true);
    expect(
      (
        await pool.query(
          "SELECT received_at FROM servinexa_payment_callback_jobs",
        )
      ).rows[0].received_at,
    ).toBe(initial);
    const fresh = { ...callback("TS"), message: "Fresh successful result" };
    await complete(fresh);
    const job = (
      await pool.query("SELECT * FROM servinexa_payment_callback_jobs")
    ).rows[0];
    expect(Number(job.received_at)).toBe(now);
    expect(job.failed).toBe(false);
    expect(
      new PaymentProtection(key).open(
        ["payments.callback.v2", provider.binding, job.id_hash],
        job.payload,
      ),
    ).toMatchObject({ callback: fresh, events: [expired, fresh] });
    const payment = await service.create(
      { ...actor, session_expires_at: now + 3600 },
      application,
      connection,
      input(),
    );
    expect(payment).toMatchObject({
      state: "paid",
      result_source: "unsigned_callback",
    });
    expect(provider.verify).not.toHaveBeenCalled();
    expect(provider.lookupReference).not.toHaveBeenCalled();
  });
  it("backs off a suspended terminal replay failure without blocking unrelated payments or losing atomic recovery", async () => {
    const first = await service.create(actor, application, connection, input());
    const setStatus = (status: string) =>
      pool.query("UPDATE studio_applications SET document=$1", [
        JSON.stringify({
          id: application,
          tenant_id: "owned",
          environment: "sandbox",
          status,
        }),
      ]);
    await setStatus("archived");
    await complete(callback("TS"));
    expect(
      (
        await pool.query(
          "SELECT completed_at FROM servinexa_payment_callback_jobs",
        )
      ).rows[0].completed_at,
    ).not.toBeNull();
    await setStatus("active");
    vi.mocked(provider.create).mockResolvedValueOnce({
      id: "unrelated-provider-id",
      state: "pending",
      checkout_url: null,
    });
    await service.create(actor, application, connection, input());
    now += 301;
    const failing = new PostgresPayments(
      pool,
      key,
      () => now,
      async () => {},
      async () => {
        throw new Error("Synthetic outbox unavailable");
      },
    );
    const worker = new PaymentAutomation(failing, [route], () => now);
    await expect(worker.runOnce()).resolves.toBe(false);
    expect(
      Number(
        (
          await pool.query(
            "SELECT auto_check_at FROM servinexa_payments WHERE id=$1",
            [first.id],
          )
        ).rows[0].auto_check_at,
      ),
    ).toBe(now + 60);
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("0");
    vi.mocked(provider.verify).mockResolvedValue({
      id: "unrelated-provider-id",
      state: "pending",
      checkout_url: null,
    });
    await worker.runOnce();
    expect(provider.verify).toHaveBeenCalledOnce();
    now += 61;
    const recovered = new PaymentAutomation(store, [route], () => now);
    await recovered.runOnce();
    await recovered.runOnce();
    expect(
      (await service.page(actor, application, connection)).items.find(
        (item) => item.id === first.id,
      ),
    ).toMatchObject({
      state: "paid",
      result_source: "unsigned_callback",
    });
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("1");
    expect(
      vi
        .mocked(provider.verify)
        .mock.calls.every((args) => args[0] === "unrelated-provider-id"),
    ).toBe(true);
    expect(provider.lookupReference).not.toHaveBeenCalled();
  });
  it("commits a failing inbox entry's retry delay and allows unrelated scheduled payments to progress", async () => {
    await service.create(actor, application, connection, input());
    const failing = new PostgresPayments(
      pool,
      key,
      () => now,
      async () => {},
      async () => {
        throw new Error("Synthetic outbox unavailable");
      },
    );
    await failing.callback(
      "synthetic-provider-id",
      [route],
      undefined,
      "1.1.1.1",
      callback("TS"),
    );
    vi.mocked(provider.create).mockResolvedValueOnce({
      id: "unrelated-provider-id",
      state: "pending",
      checkout_url: null,
    });
    await service.create(actor, application, connection, input());
    now += 301;
    vi.mocked(provider.verify).mockResolvedValue({
      id: "unrelated-provider-id",
      state: "pending",
      checkout_url: null,
    });
    const worker = new PaymentAutomation(failing, [route], () => now);
    await expect(worker.runOnce()).resolves.toBeTypeOf("boolean");
    expect(
      Number(
        (
          await pool.query(
            "SELECT next_attempt_at FROM servinexa_payment_callback_jobs",
          )
        ).rows[0].next_attempt_at,
      ),
    ).toBe(now + 60);
    await worker.runOnce();
    expect(provider.verify).toHaveBeenCalledOnce();
    expect(vi.mocked(provider.verify).mock.calls[0]![0]).toBe(
      "unrelated-provider-id",
    );
    expect(provider.lookupReference).not.toHaveBeenCalled();
  });
  it("preserves an unsigned failure's callback timestamp and audits a disagreeing pending read as a conflict", async () => {
    const payment = await service.create(
      actor,
      application,
      connection,
      input(),
    );
    await complete(callback("TF"));
    const recorded = (await page()).checked_at;
    now += 60;
    vi.mocked(provider.verify).mockResolvedValueOnce({
      id: "synthetic-provider-id",
      state: "pending",
      checkout_url: null,
    });
    expect(
      await service.verify(actor, application, connection, payment.id, {
        request_id: id(),
        confirmProviderCalls: true,
      }),
    ).toMatchObject({
      state: "failed",
      result_source: "unsigned_callback",
      checked_at: recorded,
    });
    const actions = (
      await pool.query("SELECT document FROM studio_audit")
    ).rows.map((row) => JSON.parse(row.document).action);
    expect(actions).toContain("payment.verify.conflict");
    expect(actions).not.toContain("payment.verify.failed");
    expect(await receipts.runOnce()).toBe(false);
    expect(provider.verify).toHaveBeenCalledOnce();
    expect(provider.lookupReference).not.toHaveBeenCalled();
  });
  it.each([
    { source: "1.1.1.1", limit: 100 },
    { source: undefined, limit: 1000 },
  ])(
    "enforces the $limit pending-job capacity when reopening expired unmatched evidence",
    async ({ source, limit }) => {
      const expired = callback("TF");
      const admit = (result: MakutaCallback) =>
        store.callback(result.txnId, [route], undefined, source, result);
      await admit(expired);
      now += 604801;
      route.view.expires_at = now + 3600;
      await store.reconcileCallbacks(route, [route]);
      const original = (
        await pool.query("SELECT * FROM servinexa_payment_callback_jobs")
      ).rows[0];
      const protection = new PaymentProtection(key);
      const pending = Array.from({ length: limit }, (_, index) => {
        const result = {
          ...callback("TP"),
          txnId: "synthetic-capacity-" + index,
        };
        const hash = protection.hash([
          "callback.lookup",
          provider.binding,
          result.txnId,
        ]);
        return {
          hash,
          payload: protection
            .seal(["payments.callback.v2", provider.binding, hash], {
              provider_id: result.txnId,
              callback: result,
              events: [result],
            })
            .toString("hex"),
        };
      });
      await pool.query(
        `INSERT INTO servinexa_payment_callback_jobs
        (binding,id_hash,payload,received_at,next_attempt_at)
        SELECT $1,p.hash,decode(p.payload,'hex'),$3::double precision,$3::double precision+3600
        FROM jsonb_to_recordset($2::jsonb) AS p(hash text,payload text)`,
        [provider.binding, JSON.stringify(pending), now],
      );
      const fresh = {
        ...callback("TS"),
        message: "New active matching window",
      };
      await expect(admit(fresh)).rejects.toMatchObject({
        status: 503,
        code: "PAYMENT_CALLBACK_BUSY",
      });
      const retained = (
        await pool.query(
          "SELECT * FROM servinexa_payment_callback_jobs WHERE id_hash=$1",
          [original.id_hash],
        )
      ).rows[0];
      expect(retained.payload).toEqual(original.payload);
      expect(retained.received_at).toBe(original.received_at);
      expect(retained.failed).toBe(true);
      await expect(admit(expired)).resolves.toBeUndefined();
      await expect(
        admit({
          ...callback("TP"),
          txnId: "synthetic-capacity-0",
          message: "Active-slot pending update",
        }),
      ).resolves.toBeUndefined();
      expect(
        Number(
          (
            await pool.query(
              "SELECT count(*) n FROM servinexa_payment_callback_jobs WHERE completed_at IS NULL",
            )
          ).rows[0].n,
        ),
      ).toBe(limit);
      await pool.query(
        "UPDATE servinexa_payment_callback_jobs SET completed_at=$2 WHERE id_hash=$1",
        [pending[0]!.hash, now],
      );
      await admit(fresh);
      expect(
        Number(
          (
            await pool.query(
              "SELECT count(*) n FROM servinexa_payment_callback_jobs WHERE completed_at IS NULL",
            )
          ).rows[0].n,
        ),
      ).toBe(limit);
      expect(provider.verify).not.toHaveBeenCalled();
      expect(provider.lookupReference).not.toHaveBeenCalled();
    },
  );
  it("bounds distinct retained variants while reserving capacity for a terminal outcome", async () => {
    await service.create(actor, application, connection, input());
    for (let variant = 0; variant < 10; variant++) {
      now += 61;
      await complete({
        ...callback("TP"),
        message: "Pending variant " + variant,
      });
    }
    now += 61;
    await expect(
      complete({ ...callback("TP"), message: "Over pending bound" }),
    ).rejects.toMatchObject({ code: "PAYMENT_CALLBACK_LIMIT" });
    await complete(callback("TS"));
    await complete(callback("TF"));
    await expect(
      complete({ ...callback("TF"), message: "Over history bound" }),
    ).rejects.toMatchObject({ code: "PAYMENT_CALLBACK_LIMIT" });
    await complete(callback("TS"));
    expect((await page()).state).toBe("paid");
    expect(provider.verify).not.toHaveBeenCalled();
    expect(provider.lookupReference).not.toHaveBeenCalled();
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
      destination: paymentReceiptBinding(key, changedDestination, secret),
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
    ...[
      "12/23/2026",
      "1",
      "2026-12-23",
      "2026-02-30T00:00:00Z",
      "2026-12-23T24:00:00Z",
      "2026-12-23T00:00:00Z\n",
    ].map((recorded_at) => ({ recorded_at })),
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
  it.each([
    "2026-12-23T00:00:00Z",
    "2026-12-23T01:00:00.123456+01:00",
    "2024-02-29T23:59:59-06:00",
  ])("accepts an explicit ISO recording timestamp %s", async (recorded_at) => {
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
          recorded_at,
        }),
      ),
    }));
    await receipts.runOnce();
    expect(
      (await pool.query("SELECT state FROM servinexa_payment_receipts")).rows[0]
        .state,
    ).toBe("delivered");
  });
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
  it("keeps an unmatched callback for reconciliation without discovering its owner", async () => {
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
    expect(await worker.runOnce()).toBe(false);
    now += 60;
    expect(await worker.runOnce()).toBe(false);
    expect(provider.lookupReference).not.toHaveBeenCalled();
    expect(
      (
        await pool.query(
          "SELECT completed_at FROM servinexa_payment_callback_jobs",
        )
      ).rows[0].completed_at,
    ).toBeNull();
    expect((await page()).state).toBe("unknown");
  });
  it("keeps separately confirmed authenticated reconciliation distinct from callback processing", async () => {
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
    expect(provider.lookupReference).not.toHaveBeenCalled();
    expect(provider.verify).not.toHaveBeenCalled();
    await service.verify(actor, application, connection, pending.id, {
      request_id: id(),
      provider_transaction_id: "synthetic-provider-id",
      confirmProviderCalls: true,
    });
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
  it.each([
    ["payment-writer@example.com", "delivered"],
    ["service/receipts", "delivered"],
    ["   ", "uncertain"],
  ])(
    "validates the standard recording identifier %s",
    async (recordedBy, state) => {
      await service.create(actor, application, connection, input());
      await complete(callback("TS"));
      outbound.mockImplementationOnce(async (_policy, outgoing) => ({
        status: 200,
        headers: { "content-type": "application/json" },
        payload: Buffer.from(
          JSON.stringify({
            ...acknowledgment(
              JSON.parse(
                Buffer.from(outgoing.body).toString(),
              ) as PaymentReceipt,
            ),
            recorded_by: recordedBy,
          }),
        ),
      }));
      await receipts.runOnce();
      expect(
        (await pool.query("SELECT state FROM servinexa_payment_receipts"))
          .rows[0].state,
      ).toBe(state);
    },
  );
  it.each(["expired", "reclaimed", "archived", "route-expired", "rotated"])(
    "fences receipt dispatch when authority becomes %s after claiming",
    async (change) => {
      await service.create(actor, application, connection, input());
      await complete(callback("TS"));
      let credential = secret();
      if (change === "route-expired") route.view.expires_at = now + 2;
      const delayed: Pick<PinnedTransport, "request"> = {
        async request(...args) {
          if (change === "expired") now += 31;
          if (change === "route-expired") now += 3;
          if (change === "rotated") credential = "another-owner-secret";
          if (change === "archived")
            await pool.query("UPDATE studio_applications SET document=$1", [
              JSON.stringify({
                id: application,
                tenant_id: "owned",
                environment: "sandbox",
                status: "archived",
              }),
            ]);
          if (change === "reclaimed") {
            now += 31;
            outbound.mockResolvedValueOnce({
              status: 404,
              headers: {},
              payload: Buffer.alloc(0),
            });
            expect(await receipts.runOnce()).toBe(true);
          }
          await args[8]?.();
          args[7]?.();
          return outbound(...args);
        },
      };
      const worker = new PostgresPaymentReceipts(
        pool,
        key,
        () => now,
        [{ route, destination }],
        delayed,
        () => credential,
      );
      expect(await worker.runOnce()).toBe(true);
      expect(outbound.mock.calls.map((call) => call[1].method)).toEqual(
        change === "reclaimed" ? ["GET"] : [],
      );
      expect(
        (await pool.query("SELECT state FROM servinexa_payment_receipts"))
          .rows[0].state,
      ).toBe(change === "reclaimed" ? "uncertain" : "pending");
    },
  );
  it("audits uncertain and delivered receipts once each without recording private delivery data", async () => {
    const payment = await service.create(
      actor,
      application,
      connection,
      input(),
    );
    await complete(callback("TS"));
    let receipt: PaymentReceipt;
    outbound.mockImplementation(async (_policy, outgoing) => {
      if (outgoing.method === "POST")
        receipt = JSON.parse(
          Buffer.from(outgoing.body).toString(),
        ) as PaymentReceipt;
      throw new Error("Synthetic lost acknowledgment");
    });
    await receipts.runOnce();
    now += 20;
    await receipts.runOnce();
    now += 40;
    outbound.mockResolvedValueOnce({
      status: 200,
      headers: { "content-type": "application/json" },
      payload: Buffer.from(JSON.stringify(acknowledgment(receipt!))),
    });
    await receipts.runOnce();
    const eventId = (
      await pool.query("SELECT event_id FROM servinexa_payment_receipts")
    ).rows[0].event_id;
    const entries = (
      await pool.query(
        "SELECT document FROM studio_audit WHERE document::jsonb->>'action' LIKE 'payment.receipt.%' ORDER BY document::jsonb->>'created_at'",
      )
    ).rows.map((row) => JSON.parse(row.document));
    expect(entries).toEqual([
      expect.objectContaining({
        action: "payment.receipt.uncertain",
        resource_id: payment.id,
        payment_receipt: { event_id: eventId, state: "uncertain" },
      }),
      expect.objectContaining({
        action: "payment.receipt.delivered",
        resource_id: payment.id,
        payment_receipt: { event_id: eventId, state: "delivered" },
      }),
    ]);
    expect(JSON.stringify(entries)).not.toMatch(
      /synthetic-owner-only-secret|synthetic-provider-id|100005|account_reference/,
    );
    expect(outbound.mock.calls.map((call) => call[1].method)).toEqual([
      "POST",
      "GET",
      "GET",
    ]);
  });
  it.each([true, false])(
    "fences equivalent charge UUID spellings while preserving authored history: uppercase first %s",
    async (uppercaseFirst) => {
      const charge = "12345678-9abc-4def-8abc-123456789abc";
      const request = {
        ...input(),
        business_reference: uppercaseFirst ? charge.toUpperCase() : charge,
      };
      const pending = await service.create(
        actor,
        application,
        connection,
        request,
      );
      expect(pending.business_reference).toBe(request.business_reference);
      await expect(
        service.create(actor, application, connection, {
          ...request,
          request_id: id(),
          business_reference: uppercaseFirst ? charge : charge.toUpperCase(),
        }),
      ).rejects.toMatchObject({ code: "PAYMENT_REFERENCE_EXISTS" });
      expect(provider.create).toHaveBeenCalledOnce();
      await complete(callback("TS"));
      outbound.mockImplementationOnce(async (_policy, outgoing) => {
        const receipt = JSON.parse(
          Buffer.from(outgoing.body).toString(),
        ) as PaymentReceipt;
        expect(receipt.charge_id).toBe(charge);
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          payload: Buffer.from(JSON.stringify(acknowledgment(receipt))),
        };
      });
      await receipts.runOnce();
      expect(
        (await pool.query("SELECT state FROM servinexa_payment_receipts"))
          .rows[0].state,
      ).toBe("delivered");
    },
  );
  it.each(["pending", "uncertain"])(
    "continues %s receipts after recipient configuration key reordering",
    async (state) => {
      await service.create(actor, application, connection, input());
      await complete(callback("TS"));
      let receipt: PaymentReceipt;
      if (state === "uncertain") {
        outbound.mockImplementationOnce(async (_policy, outgoing) => {
          receipt = JSON.parse(
            Buffer.from(outgoing.body).toString(),
          ) as PaymentReceipt;
          throw new Error("Synthetic lost acknowledgment");
        });
        await receipts.runOnce();
        now += 20;
      }
      const reordered = Object.fromEntries(
        Object.entries(destination).reverse(),
      ) as typeof destination;
      const restarted = new PostgresPaymentReceipts(
        pool,
        key,
        () => now,
        [{ route, destination: reordered }],
        transport,
        secret,
      );
      outbound.mockImplementationOnce(async (_policy, outgoing) => ({
        status: 200,
        headers: { "content-type": "application/json" },
        payload: Buffer.from(
          JSON.stringify(
            acknowledgment(
              state === "pending"
                ? (JSON.parse(
                    Buffer.from(outgoing.body).toString(),
                  ) as PaymentReceipt)
                : receipt!,
            ),
          ),
        ),
      }));
      expect(await restarted.runOnce()).toBe(true);
      expect(outbound.mock.calls.map((call) => call[1].method)).toEqual(
        state === "pending" ? ["POST"] : ["POST", "GET"],
      );
      expect(
        (await pool.query("SELECT state FROM servinexa_payment_receipts"))
          .rows[0].state,
      ).toBe("delivered");
    },
  );
  it.each(["paid", "pending", "failed"] as const)(
    "independently checks unsigned paid results without regression or duplicate receipts: provider %s",
    async (state) => {
      const pending = await service.create(
        actor,
        application,
        connection,
        input(),
      );
      await complete(callback("TS"));
      const callbackTime = (await page()).checked_at;
      now += 10;
      vi.mocked(provider.verify).mockImplementationOnce(
        async (_id, _input, _reference, authorize) => {
          await authorize();
          return { id: "synthetic-provider-id", state, checkout_url: null };
        },
      );
      const request = { request_id: id(), confirmProviderCalls: true };
      const verified = await service.verify(
        actor,
        application,
        connection,
        pending.id,
        request,
      );
      expect(verified).toMatchObject({
        state: "paid",
        result_source:
          state === "paid" ? "provider_verification" : "unsigned_callback",
        checked_at: state === "paid" ? now : callbackTime,
      });
      expect(
        await service.verify(
          actor,
          application,
          connection,
          pending.id,
          request,
        ),
      ).toEqual(verified);
      if (state === "paid")
        expect(
          await service.verify(actor, application, connection, pending.id, {
            request_id: id(),
            confirmProviderCalls: true,
          }),
        ).toEqual(verified);
      expect(provider.verify).toHaveBeenCalledOnce();
      expect(provider.create).toHaveBeenCalledOnce();
      expect(
        (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
          .rows[0].n,
      ).toBe("1");
      const actions = (
        await pool.query("SELECT document FROM studio_audit")
      ).rows.map((row) => JSON.parse(row.document).action);
      expect(actions).toContain(
        state === "paid" ? "payment.verify.paid" : "payment.verify.conflict",
      );
    },
  );
  it.each([true, false])(
    "permits a case-equivalent charge retry only when non-dispatch is proven: %s",
    async (notSent) => {
      const sent = vi.fn();
      const charge = "12345678-9abc-4def-8abc-123456789abc";
      const request = { ...input(), business_reference: charge.toUpperCase() };
      vi.mocked(provider.create).mockImplementationOnce(
        async (_prepared, _input, _reference, authorize) => {
          if (notSent) throw new PaymentNotDispatched();
          await authorize();
          sent();
          throw new Error("Synthetic unknown provider outcome");
        },
      );
      const original = await service.create(
        actor,
        application,
        connection,
        request,
      );
      if (notSent) {
        expect(original.retry_eligible).toBe(true);
        expect((await page()).retry_eligible).toBe(true);
        expect(
          (await service.create(actor, application, connection, request))
            .retry_eligible,
        ).toBe(true);
      }
      const retry = {
        ...request,
        request_id: id(),
        business_reference: charge,
        retry_of: original.id,
      };
      if (notSent) {
        vi.mocked(provider.create).mockImplementationOnce(
          async (_prepared, _input, _reference, authorize) => {
            await authorize();
            sent();
            return {
              id: "synthetic-provider-id",
              state: "pending",
              checkout_url: null,
            };
          },
        );
        expect(
          await service.create(actor, application, connection, retry),
        ).toMatchObject({ state: "pending", business_reference: charge });
      } else {
        await expect(
          service.create(actor, application, connection, retry),
        ).rejects.toMatchObject({ code: "PAYMENT_RETRY_UNAVAILABLE" });
      }
      expect(sent).toHaveBeenCalledOnce();
      expect(
        (await service.page(actor, application, connection)).items.find(
          (item) => item.id === original.id,
        )?.business_reference,
      ).toBe(request.business_reference);
    },
  );
  it.each(
    ([true, false] as const).flatMap((receiptFirst) =>
      (["paid", "unknown"] as const).flatMap((state) =>
        ([true, false] as const).map((crossRoute) => ({
          receiptFirst,
          state,
          crossRoute,
        })),
      ),
    ),
  )(
    "fences UUID identity across receipt=$receiptFirst, state=$state, cross-route=$crossRoute",
    async ({ receiptFirst, state, crossRoute }) => {
      const owner = route.receipt!;
      if (!receiptFirst) delete route.receipt;
      const request = {
        ...input(),
        business_reference: "12345678-9AbC-4dEf-8aBC-123456789aBc",
      };
      if (state === "unknown")
        vi.mocked(provider.create).mockRejectedValueOnce(
          new Error("Synthetic lost acknowledgment"),
        );
      const first = await service.create(
        actor,
        application,
        connection,
        request,
      );
      if (state === "paid") await complete(callback("TS"));
      const original = (
        await pool.query(
          "SELECT business_hash,payload FROM servinexa_payments WHERE id=$1",
          [first.id],
        )
      ).rows[0];
      const target = crossRoute
        ? { ...route, view: { ...route.view, id: "c".repeat(32) } }
        : route;
      if (receiptFirst) delete target.receipt;
      else target.receipt = owner;
      const changed = new PaymentService(
        store,
        crossRoute ? [route, target] : [target],
        () => now,
      );
      await expect(
        changed.create(actor, application, target.view.id, {
          ...request,
          request_id: id(),
          business_reference: request.business_reference.toLowerCase(),
        }),
      ).rejects.toMatchObject({ code: "PAYMENT_REFERENCE_EXISTS" });
      expect(provider.create).toHaveBeenCalledOnce();
      expect(
        (
          await pool.query(
            "SELECT business_hash,payload FROM servinexa_payments WHERE id=$1",
            [first.id],
          )
        ).rows[0],
      ).toEqual(original);
    },
  );
  it("atomically reserves one UUID identity across concurrent receipt-enabled and disabled routes", async () => {
    const other = { ...route, view: { ...route.view, id: "c".repeat(32) } };
    delete other.receipt;
    const both = new PaymentService(store, [route, other], () => now);
    const request = {
      ...input(),
      business_reference: "12345678-9AbC-4dEf-8aBC-123456789aBc",
    };
    const attempts = await Promise.allSettled([
      both.create(actor, application, connection, request),
      both.create(actor, application, other.view.id, {
        ...request,
        request_id: id(),
        business_reference: request.business_reference.toLowerCase(),
      }),
    ]);
    expect(
      attempts.filter((attempt) => attempt.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      attempts.find((attempt) => attempt.status === "rejected"),
    ).toMatchObject({ reason: { code: "PAYMENT_REFERENCE_EXISTS" } });
    expect(provider.create).toHaveBeenCalledOnce();
    expect(
      (
        await pool.query(
          "SELECT count(*) n FROM servinexa_payment_business_identities",
        )
      ).rows[0].n,
    ).toBe("1");
  });
  it.each([0, 2])(
    "preserves the current legacy not-sent retry slot with %s retired attempts during provisioning",
    async (retired) => {
      const owner = route.receipt!;
      delete route.receipt;
      await pool.query(
        "DROP TABLE servinexa_payment_business_identities; DROP TABLE servinexa_payment_identity_metadata",
      );
      try {
        const request = {
          ...input(),
          business_reference: "12345678-9AbC-4dEf-8aBC-123456789aBc",
        };
        vi.mocked(provider.create).mockRejectedValue(
          new PaymentNotDispatched(),
        );
        const first = await service.create(
          actor,
          application,
          connection,
          request,
        );
        let current = first;
        for (let attempt = 0; attempt < retired; attempt++) {
          now += 61;
          current = await service.create(actor, application, connection, {
            ...request,
            request_id: id(),
            retry_of: current.id,
          });
        }
        expect(current.retry_eligible).toBe(true);
        const history = (
          await pool.query(
            "SELECT id,business_hash,payload FROM servinexa_payments ORDER BY id",
          )
        ).rows;
        await provisionPaymentReceiptSchema(
          pool,
          key,
          "payments-receipts-additive-uat-v1",
        );
        expect(
          (
            await pool.query(
              "SELECT id,business_hash,payload FROM servinexa_payments ORDER BY id",
            )
          ).rows,
        ).toEqual(history);
        expect(
          (
            await pool.query(
              "SELECT payment_id FROM servinexa_payment_business_identities",
            )
          ).rows,
        ).toEqual([{ payment_id: current.id }]);
        route.receipt = owner;
        if (retired)
          await expect(
            service.create(actor, application, connection, {
              ...request,
              request_id: id(),
              retry_of: first.id,
            }),
          ).rejects.toMatchObject({ code: "PAYMENT_RETRY_UNAVAILABLE" });
        vi.mocked(provider.create).mockImplementationOnce(
          async (_prepared, _input, _reference, authorize) => {
            await authorize();
            return {
              id: "synthetic-provider-id",
              state: "pending",
              checkout_url: null,
            };
          },
        );
        now += 61;
        const retried = await service.create(actor, application, connection, {
          ...request,
          request_id: id(),
          retry_of: current.id,
          business_reference: request.business_reference.toLowerCase(),
        });
        expect(retried.state).toBe("pending");
        expect(provider.create).toHaveBeenCalledTimes(retired + 2);
        await complete(callback("TS"));
        expect(
          (
            await pool.query(
              "SELECT count(*) n FROM servinexa_payment_receipts",
            )
          ).rows[0].n,
        ).toBe("1");
      } finally {
        await provisionPaymentReceiptSchema(
          pool,
          key,
          "payments-receipts-additive-uat-v1",
        );
      }
    },
  );
  it("indexes existing authored UUID fences during explicit provisioning without rewriting history or queuing receipts", async () => {
    const owner = route.receipt!;
    delete route.receipt;
    await pool.query(
      "DROP TABLE servinexa_payment_business_identities; DROP TABLE servinexa_payment_identity_metadata",
    );
    try {
      const request = {
        ...input(),
        business_reference: "12345678-9AbC-4dEf-8aBC-123456789aBc",
      };
      const first = await service.create(
        actor,
        application,
        connection,
        request,
      );
      await complete(callback("TS"));
      const original = (
        await pool.query(
          "SELECT business_hash,payload FROM servinexa_payments WHERE id=$1",
          [first.id],
        )
      ).rows[0];
      await expect(verifyPaymentReceiptSchema(pool, key)).rejects.toThrow();
      route.receipt = owner;
      await expect(
        service.create(actor, application, connection, input()),
      ).rejects.toMatchObject({ code: "PAYMENT_SCHEMA_NOT_APPROVED" });
      await provisionPaymentReceiptSchema(
        pool,
        key,
        "payments-receipts-additive-uat-v1",
      );
      await provisionPaymentReceiptSchema(
        pool,
        key,
        "payments-receipts-additive-uat-v1",
      );
      expect(
        (
          await pool.query(
            "SELECT business_hash,payload FROM servinexa_payments WHERE id=$1",
            [first.id],
          )
        ).rows[0],
      ).toEqual(original);
      route.receipt = owner;
      await expect(
        service.create(actor, application, connection, {
          ...request,
          request_id: id(),
          business_reference: request.business_reference.toLowerCase(),
        }),
      ).rejects.toMatchObject({ code: "PAYMENT_REFERENCE_EXISTS" });
      expect(provider.create).toHaveBeenCalledOnce();
      expect(
        (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
          .rows[0].n,
      ).toBe("0");
    } finally {
      await provisionPaymentReceiptSchema(
        pool,
        key,
        "payments-receipts-additive-uat-v1",
      );
    }
  });
  it("requires reconciliation for conflicting historical UUID identities and rolls additive provisioning back", async () => {
    delete route.receipt;
    await pool.query(
      "DROP TABLE servinexa_payment_business_identities; DROP TABLE servinexa_payment_identity_metadata",
    );
    try {
      const request = {
        ...input(),
        business_reference: "12345678-9AbC-4dEf-8aBC-123456789aBc",
      };
      vi.mocked(provider.create).mockRejectedValue(
        new Error("Synthetic unknown provider outcome"),
      );
      await service.create(actor, application, connection, request);
      await service.create(actor, application, connection, {
        ...request,
        request_id: id(),
        business_reference: request.business_reference.toLowerCase(),
      });
      const original = (
        await pool.query(
          "SELECT id,business_hash,payload FROM servinexa_payments ORDER BY id",
        )
      ).rows;
      await expect(
        provisionPaymentReceiptSchema(
          pool,
          key,
          "payments-receipts-additive-uat-v1",
        ),
      ).rejects.toThrow("require reconciliation");
      expect(
        (
          await pool.query(
            "SELECT to_regclass('servinexa_payment_identity_metadata') marker",
          )
        ).rows[0].marker,
      ).toBeNull();
      expect(
        (
          await pool.query(
            "SELECT id,business_hash,payload FROM servinexa_payments ORDER BY id",
          )
        ).rows,
      ).toEqual(original);
    } finally {
      await pool.query(
        "DELETE FROM servinexa_payments WHERE tenant_id=$1 AND application_id=$2",
        ["owned", application],
      );
      await provisionPaymentReceiptSchema(
        pool,
        key,
        "payments-receipts-additive-uat-v1",
      );
    }
  });
  it("verifies installed identity metadata even when every receipt destination is disabled", async () => {
    const original = (
      await pool.query(
        "SELECT digest FROM servinexa_payment_identity_metadata WHERE singleton=true",
      )
    ).rows[0].digest;
    try {
      await verifyOptionalPaymentReceiptSchema(pool, key, false);
      await pool.query(
        "UPDATE servinexa_payment_identity_metadata SET digest=$1",
        ["f".repeat(64)],
      );
      await expect(
        verifyOptionalPaymentReceiptSchema(pool, key, false),
      ).rejects.toThrow("Approved payment business identity schema required");
    } finally {
      await pool.query(
        "UPDATE servinexa_payment_identity_metadata SET digest=$1",
        [original],
      );
    }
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
  it("retains a pending callback without superseding an in-flight authenticated verification", async () => {
    const pending = await service.create(
      actor,
      application,
      connection,
      input(),
    );
    vi.mocked(provider.verify).mockImplementationOnce(
      async (_id, _input, _reference, authorize) => {
        await authorize();
        await complete(callback("TP"));
        return {
          id: "synthetic-provider-id",
          state: "paid",
          checkout_url: null,
        };
      },
    );
    expect(
      await service.verify(actor, application, connection, pending.id, {
        request_id: id(),
        confirmProviderCalls: true,
      }),
    ).toMatchObject({ state: "paid", result_source: "provider_verification" });
  });
  it("never restarts polling for repeated pending callbacks", async () => {
    await service.create(actor, application, connection, input());
    await complete(callback("TP"));
    await pool.query(
      "UPDATE servinexa_payments SET auto_check_at=NULL,auto_failures=10,auto_poll_count=24",
    );
    now += 301;
    await complete(callback("TP"));
    vi.mocked(provider.verify).mockResolvedValueOnce({
      id: "synthetic-provider-id",
      state: "paid",
      checkout_url: null,
    });
    expect(
      await new PaymentAutomation(store, [route], () => now).runOnce(),
    ).toBe(false);
    expect((await page()).state).toBe("pending");
    expect(provider.verify).not.toHaveBeenCalled();
    expect(provider.lookupReference).not.toHaveBeenCalled();
  });
  it.each(["archived", "expired"])(
    "durably retains legacy hints while authority is %s",
    async (inactive) => {
      await service.create(actor, application, connection, input());
      if (inactive === "archived")
        await pool.query("UPDATE studio_applications SET document=$1", [
          JSON.stringify({
            id: application,
            tenant_id: "owned",
            environment: "sandbox",
            status: "archived",
          }),
        ]);
      else now = route.view.expires_at;
      await store.callback(
        "synthetic-provider-id",
        [route],
        undefined,
        "1.1.1.1",
      );
      expect(
        (
          await pool.query(
            "SELECT callback_received,state FROM servinexa_payments",
          )
        ).rows[0],
      ).toMatchObject({ callback_received: true, state: "pending" });
    },
  );
  it("bounds known-result admissions without blocking cached replay or another transaction", async () => {
    await service.create(actor, application, connection, input());
    const document = {
      id: application,
      tenant_id: "owned",
      environment: "sandbox",
      status: "active",
    };
    await pool.query("UPDATE studio_applications SET document=$1", [
      JSON.stringify({ ...document, status: "archived" }),
    ]);
    const burst = await Promise.allSettled(
      Array.from({ length: 9 }, () => complete(callback("TS"))),
    );
    expect(
      burst.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(9);
    expect(burst.filter((result) => result.status === "rejected")).toEqual([]);
    for (let variant = 0; variant < 7; variant++)
      await complete({
        ...callback("TS"),
        message: "Synthetic variant " + variant,
      });
    await expect(
      complete({ ...callback("TS"), message: "Over budget" }),
    ).rejects.toMatchObject({ status: 429, code: "PAYMENT_CALLBACK_LIMIT" });
    expect(
      (await pool.query("SELECT state FROM servinexa_payments")).rows[0].state,
    ).toBe("pending");
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("0");
    await pool.query("UPDATE studio_applications SET document=$1", [
      JSON.stringify(document),
    ]);
    await new PaymentAutomation(store, [route], () => now).runOnce();
    expect((await page()).state).toBe("paid");
    vi.mocked(provider.create).mockImplementationOnce(
      async (_prepared, _input, _reference, authorize) => {
        await authorize();
        return {
          id: "synthetic-other-id",
          state: "pending",
          checkout_url: null,
        };
      },
    );
    await service.create(actor, application, connection, input());
    await complete({ ...callback("TS"), txnId: "synthetic-other-id" });
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("2");
    expect(provider.verify).not.toHaveBeenCalled();
    expect(provider.lookupReference).not.toHaveBeenCalled();
    expect(outbound).not.toHaveBeenCalled();
  });
  it.each(
    (["archived", "paused", "expired", "not-yet-active"] as const).flatMap(
      (inactive) =>
        (["TS", "TF"] as const).map((status) => ({ inactive, status })),
    ),
  )(
    "retains known $status callbacks while authority is $inactive and applies only after resumption",
    async ({ inactive, status }) => {
      const payment = await service.create(
        actor,
        application,
        connection,
        input(),
      );
      const document = {
        id: application,
        tenant_id: "owned",
        environment: "sandbox",
        status: "active",
      };
      if (inactive === "archived" || inactive === "paused")
        await pool.query("UPDATE studio_applications SET document=$1", [
          JSON.stringify({
            ...document,
            ...(inactive === "archived"
              ? { status: "archived" }
              : {
                  availability: {
                    state: "paused",
                    revision: 1,
                    changed_at: now,
                    changed_by: "synthetic",
                    reason: "Synthetic maintenance",
                  },
                }),
          }),
        ]);
      if (inactive === "expired") now = route.view.expires_at;
      if (inactive === "not-yet-active") route.approved_at = now + 100;
      await pool.query(
        "INSERT INTO servinexa_payment_callback_budgets VALUES($1,$2,2,$3,20)",
        [
          new PaymentProtection(key).hash([
            "callback.identified",
            "owned",
            application,
            payment.id,
          ]),
          Math.floor(now / 60),
          Math.floor(now / 86400),
        ],
      );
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
        const reply = await http.inject({
          method: "POST",
          url: MAKUTA_UAT_CALLBACK_PATH,
          remoteAddress: "2001:4860:4860::8888",
          payload: callback(status),
        });
        expect(reply.statusCode).toBe(200);
      } finally {
        await http.close();
      }
      const stored = (
        await pool.query(
          "SELECT state,payload,callback_received FROM servinexa_payments WHERE id=$1",
          [payment.id],
        )
      ).rows[0];
      expect(stored).toMatchObject({
        state: "pending",
        callback_received: true,
      });
      const retained = new PaymentProtection(key).open<{
        callback_result: MakutaCallback;
        view: { checked_at: number | null };
      }>(
        ["payments.v1", "owned", application, connection, payment.id],
        stored.payload,
      );
      expect(retained.callback_result).toEqual(callback(status));
      expect(retained.view.checked_at).toBe(payment.checked_at);
      const worker = new PaymentAutomation(store, [route], () => now);
      expect(await worker.runOnce()).toBe(false);
      expect(await receipts.runOnce()).toBe(false);
      expect(
        (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
          .rows[0].n,
      ).toBe("0");
      await pool.query("UPDATE studio_applications SET document=$1", [
        JSON.stringify(document),
      ]);
      if (inactive === "expired") route.view.expires_at = now + 1000;
      if (inactive === "not-yet-active") now = route.approved_at;
      await worker.runOnce();
      expect(
        (
          await service.page(
            { ...actor, session_expires_at: now + 1000 },
            application,
            connection,
          )
        ).items[0],
      ).toMatchObject({
        state: status === "TS" ? "paid" : "failed",
        result_source: "unsigned_callback",
      });
      expect(
        (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
          .rows[0].n,
      ).toBe(status === "TS" ? "1" : "0");
      expect(provider.verify).not.toHaveBeenCalled();
      expect(provider.lookupReference).not.toHaveBeenCalled();
      expect(outbound).not.toHaveBeenCalled();
    },
  );
  it.each(["TS", "TF"] as const)(
    "replays retained %s after the tenth failing read across suspension",
    async (status) => {
      const pending = await service.create(
        actor,
        application,
        connection,
        input(),
      );
      await pool.query(
        "UPDATE servinexa_payments SET auto_failures=9,auto_poll_count=23,auto_check_at=$2 WHERE id=$1",
        [pending.id, now],
      );
      vi.mocked(provider.verify).mockImplementationOnce(
        async (_id, _input, _reference, authorize) => {
          await authorize();
          await pool.query("UPDATE studio_applications SET document=$1", [
            JSON.stringify({
              id: application,
              tenant_id: "owned",
              environment: "sandbox",
              status: "archived",
            }),
          ]);
          const lease = (
            await pool.query(
              "SELECT check_claim,check_until FROM servinexa_payments WHERE id=$1",
              [pending.id],
            )
          ).rows[0];
          expect(lease.check_claim).toEqual(expect.any(String));
          await complete(callback(status));
          expect(
            (
              await pool.query(
                "SELECT check_claim,check_until FROM servinexa_payments WHERE id=$1",
                [pending.id],
              )
            ).rows[0],
          ).toEqual(lease);
          throw new Error("Synthetic tenth unavailable read");
        },
      );
      const worker = new PaymentAutomation(store, [route], () => now);
      expect(await worker.runOnce()).toBe(true);
      expect(
        (
          await pool.query(
            "SELECT state,auto_failures,auto_poll_count,auto_check_at FROM servinexa_payments WHERE id=$1",
            [pending.id],
          )
        ).rows[0],
      ).toEqual({
        state: "pending",
        auto_failures: 9,
        auto_poll_count: 24,
        auto_check_at: now,
      });
      expect(await worker.runOnce()).toBe(false);
      expect(
        (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
          .rows[0].n,
      ).toBe("0");
      await pool.query("UPDATE studio_applications SET document=$1", [
        JSON.stringify({
          id: application,
          tenant_id: "owned",
          environment: "sandbox",
          status: "active",
        }),
      ]);
      await worker.runOnce();
      expect((await page()).state).toBe(status === "TS" ? "paid" : "failed");
      expect(provider.verify).toHaveBeenCalledOnce();
      expect(
        (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
          .rows[0].n,
      ).toBe(status === "TS" ? "1" : "0");
    },
  );
  it.each(["TS", "TF"] as const)(
    "applies retained %s only after separately authorized association and authority resumption",
    async (status) => {
      vi.mocked(provider.create).mockRejectedValueOnce(
        new Error("Synthetic unknown create"),
      );
      const pending = await service.create(
        actor,
        application,
        connection,
        input(),
      );
      await store.callback(
        "synthetic-provider-id",
        [route],
        pending.id,
        undefined,
        callback(status),
      );
      await pool.query(
        "UPDATE servinexa_payments SET auto_poll_count=24,auto_check_at=$2 WHERE id=$1",
        [pending.id, now],
      );
      vi.mocked(provider.verify).mockImplementationOnce(
        async (_id, _input, _reference, authorize) => {
          await authorize();
          await pool.query("UPDATE studio_applications SET document=$1", [
            JSON.stringify({
              id: application,
              tenant_id: "owned",
              environment: "sandbox",
              status: "archived",
            }),
          ]);
          return {
            id: "synthetic-provider-id",
            state: "pending",
            checkout_url: null,
          };
        },
      );
      const worker = new PaymentAutomation(store, [route], () => now);
      expect(await worker.runOnce()).toBe(false);
      expect(provider.verify).not.toHaveBeenCalled();
      await service.verify(actor, application, connection, pending.id, {
        request_id: id(),
        provider_transaction_id: "synthetic-provider-id",
        confirmProviderCalls: true,
      });
      expect(
        (
          await pool.query(
            "SELECT state,auto_poll_count,auto_check_at FROM servinexa_payments WHERE id=$1",
            [pending.id],
          )
        ).rows[0],
      ).toEqual({ state: "pending", auto_poll_count: 24, auto_check_at: now });
      expect(await worker.runOnce()).toBe(false);
      expect(
        (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
          .rows[0].n,
      ).toBe("0");
      await pool.query("UPDATE studio_applications SET document=$1", [
        JSON.stringify({
          id: application,
          tenant_id: "owned",
          environment: "sandbox",
          status: "active",
        }),
      ]);
      await worker.runOnce();
      expect((await page()).state).toBe(status === "TS" ? "paid" : "failed");
      expect(provider.verify).toHaveBeenCalledOnce();
      expect(
        (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
          .rows[0].n,
      ).toBe(status === "TS" ? "1" : "0");
    },
  );
  it("keeps an unassociated terminal callback out of all provider read paths", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("Synthetic unknown create"),
    );
    const pending = await service.create(
      actor,
      application,
      connection,
      input(),
    );
    await store.callback(
      "synthetic-provider-id",
      [route],
      pending.id,
      undefined,
      callback("TS"),
    );
    await pool.query(
      "UPDATE servinexa_payments SET auto_failures=9,auto_poll_count=24,auto_check_at=$2 WHERE id=$1",
      [pending.id, now],
    );
    const worker = new PaymentAutomation(store, [route], () => now);
    expect(await worker.runOnce()).toBe(false);
    expect(
      (
        await pool.query(
          "SELECT state,auto_failures,auto_check_at FROM servinexa_payments WHERE id=$1",
          [pending.id],
        )
      ).rows[0],
    ).toEqual({ state: "unknown", auto_failures: 9, auto_check_at: null });
    expect(await worker.runOnce()).toBe(false);
    expect(provider.verify).not.toHaveBeenCalled();
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("0");
  });
  it("defers a cached terminal callback if authority changes during confirmed reconciliation", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("Synthetic lost create response"),
    );
    const pending = await service.create(
      actor,
      application,
      connection,
      input(),
    );
    await store.callback(
      "synthetic-provider-id",
      [route],
      pending.provider_reference,
      "1.1.1.1",
      callback("TS"),
    );
    vi.mocked(provider.verify).mockImplementationOnce(
      async (_id, _input, _reference, authorize) => {
        await authorize();
        await pool.query("UPDATE studio_applications SET document=$1", [
          JSON.stringify({
            id: application,
            tenant_id: "owned",
            environment: "sandbox",
            status: "archived",
          }),
        ]);
        return {
          id: "synthetic-provider-id",
          state: "pending",
          checkout_url: null,
        };
      },
    );
    await new PaymentAutomation(store, [route], () => now).runOnce();
    expect(provider.verify).not.toHaveBeenCalled();
    await service.verify(actor, application, connection, pending.id, {
      request_id: id(),
      provider_transaction_id: "synthetic-provider-id",
      confirmProviderCalls: true,
    });
    expect(
      (await pool.query("SELECT state FROM servinexa_payments")).rows[0].state,
    ).toBe("pending");
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("0");
    await pool.query("UPDATE studio_applications SET document=$1", [
      JSON.stringify({
        id: application,
        tenant_id: "owned",
        environment: "sandbox",
        status: "active",
      }),
    ]);
    now += 301;
    await new PaymentAutomation(store, [route], () => now).runOnce();
    expect((await page()).state).toBe("paid");
    expect(provider.verify).toHaveBeenCalledOnce();
  });
  it("never applies a retained candidate's result to a different validated transaction", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("Synthetic lost create response"),
    );
    const pending = await service.create(
      actor,
      application,
      connection,
      input(),
    );
    await store.callback(
      "synthetic-provider-id",
      [route],
      pending.provider_reference,
      "1.1.1.1",
      callback("TS"),
    );
    vi.mocked(provider.verify).mockResolvedValue({
      id: "different-provider-id",
      state: "pending",
      checkout_url: null,
    });
    expect(
      await service.verify(actor, application, connection, pending.id, {
        request_id: id(),
        confirmProviderCalls: true,
        provider_transaction_id: "different-provider-id",
      }),
    ).toMatchObject({
      state: "pending",
      provider_transaction_id: "different-provider-id",
    });
    now += 301;
    await new PaymentAutomation(store, [route], () => now).runOnce();
    expect((await page()).state).toBe("pending");
    expect(provider.verify).toHaveBeenCalledTimes(2);
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("0");
    await complete({ ...callback("TF"), txnId: "different-provider-id" });
    expect((await page()).state).toBe("failed");
  });
  it("matches only the separately reconciled transaction without trusting callback business hints", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("Synthetic lost create response"),
    );
    const pending = await service.create(
      actor,
      application,
      connection,
      input(),
    );
    await store.callback(
      "synthetic-provider-id",
      [route],
      pending.provider_reference,
      "1.1.1.1",
      callback("TS"),
    );
    await store.callback(
      "different-provider-id",
      [route],
      pending.provider_reference,
      "1.1.1.1",
      { ...callback("TF"), txnId: "different-provider-id" },
    );
    vi.mocked(provider.verify).mockResolvedValueOnce({
      id: "different-provider-id",
      state: "pending",
      checkout_url: null,
    });
    await new PaymentAutomation(store, [route], () => now).runOnce();
    expect(provider.verify).not.toHaveBeenCalled();
    await service.verify(actor, application, connection, pending.id, {
      request_id: id(),
      provider_transaction_id: "different-provider-id",
      confirmProviderCalls: true,
    });
    expect((await page()).state).toBe("failed");
    const actions = (
      await pool.query("SELECT document FROM studio_audit")
    ).rows.map((row) => JSON.parse(row.document).action);
    expect(actions).toContain("payment.callback.failed");
    expect(actions).not.toContain("payment.verify.failed");
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("0");
  });
  it("preserves the create response when a lookup worker already holds the early inbox row", async () => {
    const locked = await pool.connect();
    try {
      vi.mocked(provider.create).mockImplementationOnce(
        async (_prepared, _input, _reference, authorize) => {
          await authorize();
          await complete(callback("TS"));
          await locked.query("BEGIN");
          await locked.query(
            "SELECT * FROM servinexa_payment_callback_jobs FOR UPDATE",
          );
          return {
            id: "synthetic-provider-id",
            state: "pending",
            checkout_url: null,
          };
        },
      );
      const pending = await service.create(
        actor,
        application,
        connection,
        input(),
      );
      expect(pending).toMatchObject({
        state: "pending",
        provider_transaction_id: "synthetic-provider-id",
      });
      await locked.query("COMMIT");
      vi.mocked(provider.lookupReference!).mockResolvedValueOnce(
        pending.provider_reference,
      );
      await new PaymentAutomation(store, [route], () => now).runOnce();
      expect((await page()).state).toBe("paid");
      expect(provider.verify).not.toHaveBeenCalled();
    } finally {
      await locked.query("ROLLBACK");
      locked.release();
    }
  });
  it("pauses frozen receipts when their actual bearer credential changes in place", async () => {
    await service.create(actor, application, connection, input());
    await complete(callback("TS"));
    let credential = "different-owner-secret";
    const worker = new PostgresPaymentReceipts(
      pool,
      key,
      () => now,
      [{ route, destination }],
      transport,
      () => credential,
    );
    expect(await worker.runOnce()).toBe(false);
    expect(outbound).not.toHaveBeenCalled();
    credential = secret();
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
    expect(await worker.runOnce()).toBe(true);
    expect(outbound.mock.calls[0]![1].headers.authorization).toBe(
      "Bearer " + secret(),
    );
  });
  it("keeps a proven pre-dispatch failure pending so a repaired sender can POST once", async () => {
    await service.create(actor, application, connection, input());
    await complete(callback("TS"));
    const worker = new PostgresPaymentReceipts(
      pool,
      key,
      () => now,
      [{ route, destination }],
      undefined,
      secret,
    );
    const instrument = channel("http.client.request.created");
    const subscriber = () => {};
    instrument.subscribe(subscriber);
    try {
      expect(await worker.runOnce()).toBe(true);
    } finally {
      instrument.unsubscribe(subscriber);
    }
    expect(
      (await pool.query("SELECT state FROM servinexa_payment_receipts")).rows[0]
        .state,
    ).toBe("pending");
    now += 20;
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
    expect(outbound.mock.calls.map((call) => call[1].method)).toEqual(["POST"]);
  });
  it("gives a later destination capacity even when an earlier recipient has overdue retries", async () => {
    const laterDestination = {
      ...destination,
      endpoint: "https://later.example/api/v1/payments",
    };
    const later: RegisteredPaymentRoute = {
      ...route,
      binding: "f".repeat(64),
      view: { ...route.view, id: "c".repeat(32) },
      receipt: {
        provider: destination.provider,
        account_reference: destination.account_reference,
        destination: paymentReceiptBinding(key, laterDestination, secret),
      },
    };
    const both = new PaymentService(store, [route, later], () => now);
    await both.create(actor, application, connection, input());
    await complete(callback("TS"));
    vi.mocked(provider.create).mockResolvedValueOnce({
      id: "different-provider-id",
      state: "pending",
      checkout_url: null,
    });
    await both.create(actor, application, later.view.id, input());
    await store.callback(
      "different-provider-id",
      [route, later],
      undefined,
      "1.1.1.1",
      { ...callback("TS"), txnId: "different-provider-id" },
    );
    outbound.mockImplementation(async (_policy, outgoing) => {
      if (new URL(outgoing.url).hostname === "owner.example")
        throw new Error("Synthetic unreachable first owner");
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        payload: Buffer.from(
          JSON.stringify(
            acknowledgment(
              JSON.parse(
                Buffer.from(outgoing.body).toString(),
              ) as PaymentReceipt,
            ),
          ),
        ),
      };
    });
    const worker = new PostgresPaymentReceipts(
      pool,
      key,
      () => now,
      [
        { route, destination },
        { route: later, destination: laterDestination },
      ],
      transport,
      secret,
    );
    await worker.runOnce();
    await pool.query(
      "UPDATE servinexa_payment_receipts SET next_attempt_at=$1 WHERE connection_id=$2",
      [now, connection],
    );
    await worker.runOnce();
    expect(
      outbound.mock.calls.map((call) => new URL(call[1].url).hostname),
    ).toEqual(["owner.example", "later.example"]);
  });
  it("sends no stale failure receipt when authenticated verification later establishes payment", async () => {
    const pending = await service.create(
      actor,
      application,
      connection,
      input(),
    );
    await complete(callback("TF"));
    expect(await receipts.runOnce()).toBe(false);
    vi.mocked(provider.verify).mockResolvedValueOnce({
      id: "synthetic-provider-id",
      state: "paid",
      checkout_url: null,
    });
    await service.verify(actor, application, connection, pending.id, {
      request_id: id(),
      confirmProviderCalls: true,
    });
    expect(
      (await pool.query("SELECT payment_state FROM servinexa_payment_receipts"))
        .rows,
    ).toEqual([{ payment_state: "paid" }]);
  });
  it("binds new payments to the actual receipt credential at acceptance without releasing old intents", async () => {
    let credential = secret();
    route.receiptBinding = () =>
      paymentReceiptBinding(key, destination, () => credential);
    await service.create(actor, application, connection, input());
    await complete(callback("TS"));
    credential = "rotated-owner-secret";
    vi.mocked(provider.create).mockResolvedValueOnce({
      id: "different-provider-id",
      state: "pending",
      checkout_url: null,
    });
    const request = input();
    await service.create(actor, application, connection, request);
    await complete({ ...callback("TS"), txnId: "different-provider-id" });
    const worker = new PostgresPaymentReceipts(
      pool,
      key,
      () => now,
      [{ route, destination }],
      transport,
      () => credential,
    );
    outbound.mockImplementationOnce(async (_policy, outgoing) => {
      const receipt = JSON.parse(
        Buffer.from(outgoing.body).toString(),
      ) as PaymentReceipt;
      expect(receipt.charge_id).toBe(request.business_reference);
      expect(outgoing.headers.authorization).toBe("Bearer " + credential);
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        payload: Buffer.from(JSON.stringify(acknowledgment(receipt))),
      };
    });
    expect(await worker.runOnce()).toBe(true);
    expect(await worker.runOnce()).toBe(false);
    expect(
      (
        await pool.query(
          "SELECT state FROM servinexa_payment_receipts ORDER BY state",
        )
      ).rows,
    ).toEqual([{ state: "delivered" }, { state: "pending" }]);
  });
  it("retains an orphan callback until an independently confirmed reconciliation supplies its transaction ID", async () => {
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
    expect(await worker.runOnce()).toBe(false);
    expect(provider.lookupReference).not.toHaveBeenCalled();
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
    await service.verify(actor, application, connection, pending.id, {
      request_id: id(),
      provider_transaction_id: "synthetic-provider-id",
      confirmProviderCalls: true,
    });
    expect((await page()).state).toBe("paid");
    expect(provider.create).toHaveBeenCalledOnce();
    expect(
      (await pool.query("SELECT count(*) n FROM servinexa_payment_receipts"))
        .rows[0].n,
    ).toBe("1");
  });
});

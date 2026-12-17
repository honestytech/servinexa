import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { ControlIdentity, CreatePayment } from "@servinexa/contracts";
import { ControlRejected } from "../../apps/api/src/application/control-policy.js";
import {
  PaymentService,
  type RegisteredPaymentRoute,
} from "../../apps/api/src/application/payment-service.js";
import {
  PaymentNotDispatched,
  type PaymentProvider,
  type ProviderPayment,
} from "../../apps/api/src/application/payments.js";
import { PostgresPayments } from "../../apps/api/src/infrastructure/payment-store.js";
import {
  provisionPaymentSchema,
  verifyPaymentSchema,
} from "../../apps/api/src/infrastructure/payment-schema.js";
import {
  createOwnedRetentionCluster,
  createOwnedRetentionPool,
  type OwnedRetentionCluster,
} from "./owned-retention-cluster.js";

const id = () => randomBytes(16).toString("hex");
const app = "a".repeat(32),
  connection = "b".repeat(32),
  key = randomBytes(32);
const developer = (): ControlIdentity => ({
  actor_id: "synthetic-developer",
  tenant_id: "owned",
  role: "admin",
  development: false,
  production_allowed: false,
  session_expires_at: 10000,
});
const input = (): CreatePayment => ({
  request_id: id(),
  business_reference: "synthetic-" + id(),
  operator: "mobile",
  account_number: "+243810000000",
  email: "synthetic@example.test",
  reason: "Synthetic request",
  amount_minor: "999999999999999999",
  currency: "CDF",
  minor_unit_exponent: 2,
  confirmProviderCalls: true,
});
describe("owned durable payment journal", () => {
  let pool: Pool,
    cluster: OwnedRetentionCluster,
    closePool: () => Promise<void>;
  let store: PostgresPayments,
    service: PaymentService,
    route: RegisteredPaymentRoute,
    now: number;
  const revalidate = vi.fn(async () => {});
  let provider: PaymentProvider;
  const created = (): ProviderPayment => ({
    id: "synthetic-txn-" + id(),
    state: "pending",
    checkout_url: "https://pay.example/checkout",
  });
  beforeAll(async () => {
    cluster = await createOwnedRetentionCluster();
    const owned = createOwnedRetentionPool({
      connectionString: cluster.databaseUrl,
      max: 3,
    });
    pool = owned.pool;
    closePool = owned.close;
    await pool.query("CREATE TABLE customers(id varchar(64) PRIMARY KEY)");
    await pool.query("INSERT INTO customers VALUES('owned'),('other')");
    await pool.query(
      readFileSync("apps/api/migrations/0001_control_plane.sql", "utf8"),
    );
    await provisionPaymentSchema(pool, key, "payments-additive-uat-v1");
    for (const [application, tenant] of [
      [app, "owned"],
      ["c".repeat(32), "other"],
    ])
      await pool.query("INSERT INTO studio_applications VALUES($1,$2,$3)", [
        application,
        tenant,
        JSON.stringify({
          id: application,
          tenant_id: tenant,
          environment: "sandbox",
          status: "active",
        }),
      ]);
  });
  afterAll(async () => {
    await closePool?.();
    cluster?.close();
  });
  beforeEach(async () => {
    now = 1000.25;
    revalidate.mockReset().mockResolvedValue(undefined);
    await pool.query(
      "TRUNCATE servinexa_payment_checks,servinexa_payments,servinexa_payment_budgets,studio_audit",
    );
    await pool.query("UPDATE studio_applications SET document=$2 WHERE id=$1", [
      app,
      JSON.stringify({
        id: app,
        tenant_id: "owned",
        environment: "sandbox",
        status: "active",
      }),
    ]);
    provider = {
      binding: "d".repeat(64),
      realm: "makuta.uat",
      prepare: vi.fn(() => ({ body: Buffer.from("{}") })),
      create: vi.fn(async (_prepared, _input, _reference, authorize) => {
        await authorize();
        return created();
      }),
      verify: vi.fn<PaymentProvider["verify"]>(
        async (transaction, _input, _reference, authorize) => {
          await authorize();
          return { ...created(), id: transaction, state: "paid" };
        },
      ),
    };
    route = {
      tenant_id: "owned",
      application_id: app,
      approved_at: 900,
      binding: "e".repeat(64),
      provider,
      view: {
        id: connection,
        mode: "servinexa_makuta",
        name: "Synthetic platform route",
        environment: "uat",
        operators: ["mobile"],
        currencies: [{ code: "CDF", minor_unit_exponent: 2 }],
        expires_at: 10000,
      },
    };
    store = new PostgresPayments(pool, key, () => now, revalidate);
    service = new PaymentService(store, [route], () => now);
  });
  it("persists an unknown fence before dispatch, releases its pool connection and suppresses concurrent creates", async () => {
    let release!: () => void, entered!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    vi.mocked(provider.create).mockImplementation(
      async (_prepared, _input, _reference, authorize) => {
        await authorize();
        expect(
          (await pool.query("SELECT state FROM servinexa_payments")).rows[0]
            .state,
        ).toBe("unknown");
        entered();
        await waiting;
        return created();
      },
    );
    const request = input(),
      first = service.create(developer(), app, connection, request);
    await started;
    const replay = await service.create(developer(), app, connection, {
      ...request,
    });
    expect(replay.state).toBe("unknown");
    expect(provider.create).toHaveBeenCalledTimes(1);
    release();
    expect((await first).state).toBe("pending");
    const payload = (await pool.query("SELECT payload FROM servinexa_payments"))
      .rows[0].payload as Buffer;
    expect(payload.includes(Buffer.from(request.account_number))).toBe(false);
    expect(payload.includes(Buffer.from(request.email!))).toBe(false);
    expect(
      (await pool.query("SELECT count(*)::integer n FROM studio_audit")).rows[0]
        .n,
    ).toBe(2);
  });
  it("never repeats a timed-out create, including after process restart or a changed request ID", async () => {
    vi.mocked(provider.create).mockRejectedValue(
      new Error("synthetic timeout"),
    );
    const request = input(),
      first = await service.create(developer(), app, connection, request);
    expect(first.state).toBe("unknown");
    const restarted = new PaymentService(
      new PostgresPayments(pool, key, () => now, revalidate),
      [route],
      () => now,
    );
    expect(
      (await restarted.create(developer(), app, connection, request)).id,
    ).toBe(first.id);
    await expect(
      restarted.create(developer(), app, connection, {
        ...request,
        request_id: id(),
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_REFERENCE_EXISTS" });
    await expect(
      restarted.create(developer(), app, connection, {
        ...request,
        amount_minor: "1",
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_REQUEST_CONFLICT" });
    expect(provider.create).toHaveBeenCalledTimes(1);
  });
  it("recovers a crash after the committed fence without dispatching", async () => {
    const request = input();
    const claim = await store.claim(
      { actor: developer(), application_id: app, route },
      request,
      () => {},
    );
    expect(claim.record.view.state).toBe("unknown");
    expect(
      (await service.create(developer(), app, connection, request)).id,
    ).toBe(claim.record.view.id);
    expect(provider.create).not.toHaveBeenCalled();
  });
  it("records proof of no dispatch separately and never trusts creation as proof of payment", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new PaymentNotDispatched(),
    );
    expect(
      (await service.create(developer(), app, connection, input())).state,
    ).toBe("not_sent");
    vi.mocked(provider.create).mockResolvedValueOnce({
      ...created(),
      state: "paid",
    });
    expect(
      (await service.create(developer(), app, connection, input())).state,
    ).toBe("pending");
  });
  it("allows only a fresh confirmed retry of the latest proven-not-sent attempt and retains both request fences", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new PaymentNotDispatched(),
    );
    const request = input();
    const original = await service.create(
      developer(),
      app,
      connection,
      request,
    );
    expect(original.retry_eligible).toBe(true);
    await expect(
      service.create(developer(), app, connection, {
        ...request,
        request_id: id(),
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_REFERENCE_EXISTS" });
    const retry = {
      ...request,
      request_id: id(),
      retry_of: original.id,
      reason: "Corrected synthetic request",
    };
    await expect(
      service.create(developer(), app, connection, {
        ...retry,
        confirmProviderCalls: false,
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_INPUT_INVALID" });
    const next = await service.create(developer(), app, connection, retry);
    expect(next.state).toBe("pending");
    expect(next.id).not.toBe(original.id);
    expect(next.provider_reference).not.toBe(original.provider_reference);
    expect(await service.create(developer(), app, connection, request)).toEqual(
      { ...original, retry_eligible: false },
    );
    expect(await service.create(developer(), app, connection, retry)).toEqual(
      next,
    );
    await expect(
      service.create(developer(), app, connection, {
        ...retry,
        request_id: id(),
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_RETRY_UNAVAILABLE" });
    await expect(
      service.verify(developer(), app, connection, original.id, {
        request_id: id(),
        confirmProviderCalls: true,
        provider_transaction_id: "synthetic-candidate",
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_NOT_DISPATCHED" });
    expect(provider.create).toHaveBeenCalledTimes(2);
    expect(provider.prepare).toHaveBeenCalledTimes(2);
    expect(provider.verify).not.toHaveBeenCalled();
    expect((await service.page(developer(), app, connection)).total).toBe(2);
    const audit = (
      await pool.query("SELECT document FROM studio_audit")
    ).rows.map((row) => JSON.parse(row.document).action);
    expect(audit).toContain("payment.create.retry_requested");
  });
  it("computes retry eligibility from the current business slot rather than retained payload flags", async () => {
    vi.mocked(provider.create).mockRejectedValue(new PaymentNotDispatched());
    const request = input();
    const original = await service.create(
      developer(),
      app,
      connection,
      request,
    );
    const next = await service.create(developer(), app, connection, {
      ...request,
      request_id: id(),
      retry_of: original.id,
    });
    expect(next.retry_eligible).toBe(true);
    const page = await service.page(
      { ...developer(), role: "viewer" },
      app,
      connection,
    );
    expect(
      page.items.find((row) => row.id === original.id)?.retry_eligible,
    ).toBe(false);
    expect(page.items.find((row) => row.id === next.id)?.retry_eligible).toBe(
      true,
    );
    const changed = new PaymentService(
      store,
      [{ ...route, binding: "f".repeat(64) }],
      () => now,
    );
    expect(
      (await changed.page(developer(), app, connection)).items.every(
        (row) => row.retry_eligible === false,
      ),
    ).toBe(true);
  });
  it.each(["unknown", "pending", "paid", "failed"] as const)(
    "never releases a %s business fence through retry_of",
    async (state) => {
      if (state === "unknown")
        vi.mocked(provider.create).mockRejectedValueOnce(
          new Error("synthetic uncertain write"),
        );
      const request = input();
      const payment = await service.create(
        developer(),
        app,
        connection,
        request,
      );
      if (state === "paid" || state === "failed") {
        vi.mocked(provider.verify).mockImplementationOnce(
          async (transaction, _input, _reference, authorize) => {
            await authorize();
            return { ...created(), id: transaction, state };
          },
        );
        await service.verify(developer(), app, connection, payment.id, {
          request_id: id(),
          confirmProviderCalls: true,
        });
      }
      await expect(
        service.create(developer(), app, connection, {
          ...request,
          request_id: id(),
          retry_of: payment.id,
        }),
      ).rejects.toMatchObject({ code: "PAYMENT_RETRY_UNAVAILABLE" });
      expect(provider.create).toHaveBeenCalledTimes(1);
      expect((await service.page(developer(), app, connection)).total).toBe(1);
    },
  );
  it("fences concurrent retries and rejects stale or cross-authority retry targets", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new PaymentNotDispatched(),
    );
    const request = input();
    const original = await service.create(
      developer(),
      app,
      connection,
      request,
    );
    const retry = { ...request, request_id: id(), retry_of: original.id };
    const changed = new PaymentService(
      store,
      [{ ...route, binding: "f".repeat(64) }],
      () => now,
    );
    await expect(
      changed.create(developer(), app, connection, retry),
    ).rejects.toMatchObject({
      code: "PAYMENT_RETRY_UNAVAILABLE",
    });
    await expect(
      service.create(developer(), app, connection, {
        ...retry,
        business_reference: "different-reference",
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_RETRY_UNAVAILABLE" });
    let release!: () => void, entered!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    vi.mocked(provider.create).mockImplementationOnce(
      async (_prepared, _input, _reference, authorize) => {
        await authorize();
        entered();
        await waiting;
        return created();
      },
    );
    const first = service.create(developer(), app, connection, retry);
    await started;
    try {
      await expect(
        service.create(developer(), app, connection, {
          ...retry,
          request_id: id(),
        }),
      ).rejects.toMatchObject({ code: "PAYMENT_RETRY_UNAVAILABLE" });
      expect(
        (await service.create(developer(), app, connection, request)).state,
      ).toBe("not_sent");
      expect(provider.create).toHaveBeenCalledTimes(2);
    } finally {
      release();
      await first;
    }
  });
  it.each(["378282246310005", "+4222222222222"])(
    "rejects synthetic card-like phone %s before persistence or preparation",
    async (account_number) => {
      await expect(
        service.create(developer(), app, connection, {
          ...input(),
          account_number,
        }),
      ).rejects.toMatchObject({ code: "PAYMENT_INPUT_INVALID" });
      expect(provider.prepare).not.toHaveBeenCalled();
      expect(provider.create).not.toHaveBeenCalled();
      expect((await service.page(developer(), app, connection)).total).toBe(0);
    },
  );
  it("does not accept an altered state column as proof that an unknown write was not sent", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("synthetic uncertain write"),
    );
    const request = input();
    const payment = await service.create(developer(), app, connection, request);
    await pool.query(
      "UPDATE servinexa_payments SET state='not_sent' WHERE id=$1",
      [payment.id],
    );
    await expect(
      service.create(developer(), app, connection, {
        ...request,
        request_id: id(),
        retry_of: payment.id,
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_RECORD_INVALID" });
    expect(provider.create).toHaveBeenCalledTimes(1);
    expect(
      (await pool.query("SELECT count(*)::integer n FROM servinexa_payments"))
        .rows[0].n,
    ).toBe(1);
  });
  it("recovers unknown transactions by explicit verified ID, not callback hints", async () => {
    vi.mocked(provider.create).mockRejectedValue(
      new Error("synthetic lost response"),
    );
    const payment = await service.create(developer(), app, connection, input());
    await store.callback("synthetic-candidate");
    expect(
      (await service.page(developer(), app, connection)).items[0],
    ).toMatchObject({ state: "unknown", callback_received: false });
    const request = {
      request_id: id(),
      confirmProviderCalls: true,
      provider_transaction_id: "synthetic-candidate",
    };
    const verified = await service.verify(
      developer(),
      app,
      connection,
      payment.id,
      request,
    );
    expect(verified).toMatchObject({
      state: "paid",
      provider_transaction_id: "synthetic-candidate",
      checkout_url: null,
      checked_at: now,
    });
    await store.callback("synthetic-candidate");
    expect(
      (await service.page(developer(), app, connection)).items[0],
    ).toMatchObject({ state: "paid", callback_received: true });
    await service.verify(developer(), app, connection, payment.id, request);
    expect(provider.verify).toHaveBeenCalledTimes(1);
  });
  it("retains financial outcomes even when access is revoked during the provider call", async () => {
    vi.mocked(provider.create).mockImplementation(
      async (_prepared, _input, _reference, authorize) => {
        await authorize();
        revalidate.mockRejectedValue(new Error("synthetic revoked"));
        return created();
      },
    );
    await expect(
      service.create(developer(), app, connection, input()),
    ).rejects.toThrow("synthetic revoked");
    expect(
      (await pool.query("SELECT state FROM servinexa_payments")).rows[0].state,
    ).toBe("pending");
  });
  it.each([
    { role: "viewer" },
    { role: "editor" },
    { role: "operator" },
    { development: true },
    { tenant_id: "other" },
    { session_expires_at: 999 },
  ])("enforces customer admin authority: %j", async (change) => {
    await expect(
      service.create(
        { ...developer(), ...change } as ControlIdentity,
        app,
        connection,
        input(),
      ),
    ).rejects.toThrow();
    expect(provider.create).not.toHaveBeenCalled();
    expect(
      (await pool.query("SELECT count(*)::integer n FROM servinexa_payments"))
        .rows[0].n,
    ).toBe(0);
  });
  it("allows read-only history, but blocks archived and production effects", async () => {
    await service.create(developer(), app, connection, input());
    expect(
      (await service.page({ ...developer(), role: "viewer" }, app, connection))
        .total,
    ).toBe(1);
    for (const change of [
      { status: "archived" },
      { environment: "production" },
    ]) {
      await pool.query(
        "UPDATE studio_applications SET document=$2 WHERE id=$1",
        [
          app,
          JSON.stringify({
            id: app,
            tenant_id: "owned",
            environment: "sandbox",
            status: "active",
            ...change,
          }),
        ],
      );
      await expect(
        service.create(developer(), app, connection, input()),
      ).rejects.toThrow();
    }
    expect(provider.create).toHaveBeenCalledTimes(1);
  });
  it("fences the business reference across platform and merchant API routing changes", async () => {
    const request = input();
    vi.mocked(provider.create).mockRejectedValue(new Error());
    await service.create(developer(), app, connection, request);
    const alternate = {
      ...route,
      view: {
        ...route.view,
        id: "f".repeat(32),
        mode: "merchant_api" as const,
      },
    };
    const changed = new PaymentService(store, [route, alternate], () => now);
    await expect(
      changed.create(developer(), app, alternate.view.id, {
        ...request,
        request_id: id(),
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_REFERENCE_EXISTS" });
    expect(provider.create).toHaveBeenCalledTimes(1);
  });
  it("does not silently use changed credentials to reconcile an old payment", async () => {
    const payment = await service.create(developer(), app, connection, input());
    const changed = new PaymentService(
      store,
      [{ ...route, binding: "f".repeat(64) }],
      () => now,
    );
    await expect(
      changed.verify(developer(), app, connection, payment.id, {
        request_id: id(),
        confirmProviderCalls: true,
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_AUTHORITY_CHANGED" });
    expect(provider.verify).not.toHaveBeenCalled();
  });
  it("bounds calls and immutable verification retries, without regressing paid outcomes", async () => {
    const payment = await service.create(developer(), app, connection, input());
    const request = { request_id: id(), confirmProviderCalls: true };
    vi.mocked(provider.verify).mockRejectedValueOnce(new Error());
    await expect(
      service.verify(developer(), app, connection, payment.id, request),
    ).rejects.toMatchObject({ code: "PAYMENT_VERIFICATION_UNAVAILABLE" });
    await expect(
      service.verify(developer(), app, connection, payment.id, request),
    ).rejects.toMatchObject({ code: "PAYMENT_VERIFICATION_UNAVAILABLE" });
    expect(provider.verify).toHaveBeenCalledTimes(1);
    expect(
      (
        await service.verify(developer(), app, connection, payment.id, {
          ...request,
          request_id: id(),
        })
      ).state,
    ).toBe("paid");
    expect(
      (
        await service.verify(developer(), app, connection, payment.id, {
          ...request,
          request_id: id(),
        })
      ).state,
    ).toBe("paid");
    expect(provider.verify).toHaveBeenCalledTimes(2);
    for (let n = 0; n < 7; n++)
      await service.create(developer(), app, connection, input());
    await expect(
      service.create(developer(), app, connection, input()),
    ).rejects.toMatchObject({ code: "PAYMENT_TEST_LIMIT" });
  });
  it("reports a running verification replay as in progress, not successful", async () => {
    const payment = await service.create(developer(), app, connection, input());
    let release!: () => void, entered!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    vi.mocked(provider.verify).mockImplementationOnce(
      async (transaction, _input, _reference, authorize) => {
        await authorize();
        entered();
        await waiting;
        return { ...created(), id: transaction, state: "paid" };
      },
    );
    const request = { request_id: id(), confirmProviderCalls: true };
    const first = service.verify(
      developer(),
      app,
      connection,
      payment.id,
      request,
    );
    await started;
    try {
      await expect(
        service.verify(developer(), app, connection, payment.id, request),
      ).rejects.toMatchObject({
        status: 409,
        code: "PAYMENT_VERIFICATION_IN_PROGRESS",
      });
      expect(provider.verify).toHaveBeenCalledTimes(1);
    } finally {
      release();
      await first;
    }
    expect(
      (await service.verify(developer(), app, connection, payment.id, request))
        .state,
    ).toBe("paid");
    expect(provider.verify).toHaveBeenCalledTimes(1);
  });
  it("reports a crashed verification as unavailable after its lease and allows a fresh confirmed read", async () => {
    const payment = await service.create(developer(), app, connection, input());
    const request = { request_id: id(), confirmProviderCalls: true };
    await store.claimCheck(
      { actor: developer(), application_id: app, route },
      payment.id,
      request.request_id,
    );
    now += 31;
    await expect(
      service.verify(developer(), app, connection, payment.id, request),
    ).rejects.toMatchObject({
      status: 503,
      code: "PAYMENT_VERIFICATION_UNAVAILABLE",
    });
    expect(provider.verify).not.toHaveBeenCalled();
    expect(
      (
        await service.verify(developer(), app, connection, payment.id, {
          ...request,
          request_id: id(),
        })
      ).state,
    ).toBe("paid");
    expect(provider.verify).toHaveBeenCalledTimes(1);
  });
  it("reports a superseded verification as unavailable instead of claiming its discarded result was recorded", async () => {
    const payment = await service.create(developer(), app, connection, input());
    let release!: () => void, entered!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    vi.mocked(provider.verify)
      .mockImplementationOnce(
        async (transaction, _input, _reference, authorize) => {
          await authorize();
          entered();
          await waiting;
          return { ...created(), id: transaction, state: "paid" };
        },
      )
      .mockImplementationOnce(
        async (transaction, _input, _reference, authorize) => {
          await authorize();
          return { ...created(), id: transaction, state: "pending" };
        },
      );
    const request = { request_id: id(), confirmProviderCalls: true };
    const older = service.verify(
      developer(),
      app,
      connection,
      payment.id,
      request,
    );
    const unavailable = expect(older).rejects.toMatchObject({
      status: 503,
      code: "PAYMENT_VERIFICATION_UNAVAILABLE",
    });
    await started;
    now += 31;
    try {
      expect(
        (
          await service.verify(developer(), app, connection, payment.id, {
            ...request,
            request_id: id(),
          })
        ).state,
      ).toBe("pending");
    } finally {
      release();
      await unavailable;
    }
    await expect(
      service.verify(developer(), app, connection, payment.id, request),
    ).rejects.toMatchObject({ code: "PAYMENT_VERIFICATION_UNAVAILABLE" });
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("pending");
    expect(provider.verify).toHaveBeenCalledTimes(2);
  });
  it("validates provider input before claiming so a correction can reuse its business reference", async () => {
    const request = input();
    vi.mocked(provider.prepare).mockImplementationOnce(() => {
      throw new ControlRejected(422, "PAYMENT_INPUT_INVALID");
    });
    await expect(
      service.create(developer(), app, connection, request),
    ).rejects.toMatchObject({ status: 422, code: "PAYMENT_INPUT_INVALID" });
    expect(provider.create).not.toHaveBeenCalled();
    expect((await service.page(developer(), app, connection)).total).toBe(0);
    expect(
      (
        await service.create(developer(), app, connection, {
          ...request,
          email: "corrected@example.test",
        })
      ).state,
    ).toBe("pending");
  });
  it("scopes stable keyset pagination and keeps the original schema/key identity", async () => {
    for (let n = 0; n < 27; n++) {
      now += 60;
      await service.create(developer(), app, connection, input());
    }
    const first = await service.page(developer(), app, connection);
    expect(first.total).toBe(27);
    expect(first.items).toHaveLength(25);
    const second = await service.page(
      developer(),
      app,
      connection,
      first.next_cursor!,
    );
    expect(second.items).toHaveLength(2);
    expect(second.next_cursor).toBeNull();
    expect(
      new Set([...first.items, ...second.items].map((p) => p.id)).size,
    ).toBe(27);
    const tampered =
      first.next_cursor!.slice(0, -1) +
      (first.next_cursor!.endsWith("0") ? "1" : "0");
    await expect(
      service.page(developer(), app, connection, tampered),
    ).rejects.toThrow();
    await verifyPaymentSchema(pool, key);
    await expect(
      verifyPaymentSchema(pool, randomBytes(32)),
    ).rejects.toMatchObject({ code: "PAYMENT_SCHEMA_NOT_APPROVED" });
    await expect(
      provisionPaymentSchema(pool, randomBytes(32), "payments-additive-uat-v1"),
    ).rejects.toThrow();
  });
});

import { generateKeyPairSync, randomBytes } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import {
  MAKUTA_UAT_CALLBACK_PATH,
  MAKUTA_UAT_RETURN_PATH,
  type ControlIdentity,
  type CreatePayment,
  type PaymentView,
} from "@servinexa/contracts";
import { createApp } from "../../apps/api/src/app.js";
import type { ControlPlane } from "../../apps/api/src/application/control-plane.js";
import { ControlRejected } from "../../apps/api/src/application/control-policy.js";
import { PaymentAutomation } from "../../apps/api/src/application/payment-automation.js";
import {
  PaymentService,
  type PaymentRecord,
  type RegisteredPaymentRoute,
} from "../../apps/api/src/application/payment-service.js";
import {
  PaymentNotDispatched,
  type PaymentProvider,
  type ProviderPayment,
} from "../../apps/api/src/application/payments.js";
import { PostgresPayments } from "../../apps/api/src/infrastructure/payment-store.js";
import { PaymentProtection } from "../../apps/api/src/infrastructure/payment-protection.js";
import { MakutaProvider } from "../../apps/api/src/infrastructure/makuta-provider.js";
import type { PinnedTransport } from "../../apps/api/src/infrastructure/http-egress.js";
import type { PreparedRequest } from "../../apps/api/src/application/connectors.js";
import type { PaymentConnection } from "../../apps/api/src/config/makuta.js";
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
  let nativeDirectory: string;
  const revalidate = vi.fn(async () => {});
  const worker = () => new PaymentAutomation(store, [route], () => now);
  let provider: PaymentProvider;
  const created = (): ProviderPayment => ({
    id: "synthetic-txn-" + id(),
    state: "pending",
    checkout_url: "https://pay.example/checkout",
  });
  beforeAll(async () => {
    nativeDirectory = realpathSync(
      mkdtempSync(join(tmpdir(), "servinexa-makuta-workbook-")),
    );
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    writeFileSync(
      join(nativeDirectory, "private.pem"),
      keys.privateKey.export({ type: "pkcs8", format: "pem" }),
      { mode: 0o600 },
    );
    writeFileSync(join(nativeDirectory, "secret"), "synthetic-only-secret", {
      mode: 0o600,
    });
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
    await provisionPaymentSchema(pool, key, "payments-additive-uat-v2");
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
    try {
      await closePool?.();
    } finally {
      try {
        cluster?.close();
      } finally {
        if (nativeDirectory)
          rmSync(nativeDirectory, { recursive: true, force: true });
      }
    }
  });
  beforeEach(async () => {
    now = 1000.25;
    revalidate.mockReset().mockResolvedValue(undefined);
    await pool.query(
      "TRUNCATE servinexa_payment_checks,servinexa_payments,servinexa_payment_budgets,servinexa_payment_auto_budgets,servinexa_payment_callback_jobs,servinexa_payment_callback_budgets,studio_audit",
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
  function nativeWorkbook(operator: "DRC_MPESA" | "DRC_VISA_CNP") {
    const requests: PreparedRequest[] = [];
    const checkout =
      "https://dev-pg.makuta.cash/checkout?session=synthetic%2Fuat";
    let reference = "";
    let outcome: Record<string, unknown> | null = {
      status: "TP",
      url: checkout,
    };
    const transport: Pick<PinnedTransport, "request"> = {
      async request(_policy, request) {
        requests.push(request);
        const reply = (value: unknown) => ({
          status: 200,
          headers: { "content-type": "application/json" },
          payload: Buffer.from(JSON.stringify(value)),
        });
        if (request.url.endsWith("/oauth2/token"))
          return reply({
            access_token: "synthetic-only-token",
            token_type: "Bearer",
          });
        if (request.method === "POST")
          reference = JSON.parse(
            Buffer.from(request.body).toString(),
          ).thirdPartyReference;
        if (!outcome)
          throw new Error("Synthetic provider response unavailable");
        return reply({
          id: "synthetic-workbook-transaction",
          thirdPartyReference: reference,
          currency: "USD",
          amount: "12.50",
          amountDebited: "12.50",
          amountCredited: "12.50",
          totalFee: "0",
          feeMode: "DEDUCT",
          ...outcome,
        });
      },
    };
    const configured: PaymentConnection = {
      id: connection,
      name: "Synthetic workbook route",
      expires_at: 10000,
      tenant_id: "owned",
      application_id: app,
      approved_at: 900,
      approval_reference: "synthetic-workbook-approval",
      uat_no_real_debit_confirmed: true,
      mode: "servinexa_makuta",
      operators: [operator],
      currencies: [{ code: "USD", minor_unit_exponent: 2 }],
      checkout_origins: ["https://dev-pg.makuta.cash"],
    };
    provider = new MakutaProvider(
      {
        servinexa_merchant_reference: "synthetic-workbook-merchant",
        extension: "synthetic-extension",
        client_id: "synthetic-client",
        client_secret_file: join(nativeDirectory, "secret"),
        private_key_file: join(nativeDirectory, "private.pem"),
        credential_revision: "synthetic-revision",
        auth_addresses: ["8.8.8.8"],
        gateway_addresses: ["1.1.1.1"],
        approval_reference: "synthetic-account-approval",
        approved_at: 900,
        expires_at: 10000,
        servinexa_merchant_model_confirmed: true,
      },
      configured,
      () => now,
      transport,
    );
    route.provider = provider;
    route.view = {
      ...route.view,
      operators: configured.operators,
      currencies: configured.currencies,
    };
    const http = createApp(
      {
        options: {
          validationKey: key,
          identity: {
            development: false,
            verify: async (token: unknown) => {
              if (token !== "synthetic-workbook-session")
                throw new ControlRejected(401, "AUTH_REQUIRED");
              return developer();
            },
          },
        },
      } as unknown as ControlPlane,
      {
        payments: service,
        paymentCallbacks: {
          record: async (id, reference) => {
            await store.callback(id, [route], reference);
          },
        },
      },
    );
    return {
      http,
      checkout,
      requests,
      headers: { authorization: "Bearer synthetic-workbook-session" },
      path: `/control/api/payments/apps/${app}/connections/${connection}/payments`,
      input: {
        ...input(),
        reason: "SyntheticRequest",
        operator,
        currency: "USD",
        amount_minor: "1250",
      },
      respond: (value: typeof outcome) => {
        outcome = value;
      },
    };
  }

  it("rejects invalid native reasons without persisting an uncertain payment or dispatching", async () => {
    const fixture = nativeWorkbook("DRC_MPESA");
    try {
      const rejected = await fixture.http.inject({
        method: "POST",
        url: fixture.path,
        headers: fixture.headers,
        payload: { ...fixture.input, reason: "Synthetic request!" },
      });
      expect(rejected.statusCode).toBe(422);
      expect(rejected.json()).toMatchObject({ error: "PAYMENT_INPUT_INVALID" });
      expect(fixture.requests).toHaveLength(0);
      expect((await service.page(developer(), app, connection)).total).toBe(0);
      const corrected = await fixture.http.inject({
        method: "POST",
        url: fixture.path,
        headers: fixture.headers,
        payload: fixture.input,
      });
      expect(corrected.statusCode).toBe(200);
      expect(fixture.requests).toHaveLength(2);
    } finally {
      await fixture.http.close();
    }
  });

  it.each([
    {
      testCase: "Visa 2.1",
      authenticationStatus: "Y",
      status: "TS",
      state: "paid",
    },
    {
      testCase: "Visa 2.2",
      authenticationStatus: "N",
      status: "TF",
      state: "failed",
    },
    {
      testCase: "Visa 2.10a",
      authenticationStatus: "Y",
      status: "TS",
      state: "paid",
    },
  ] as const)(
    "$testCase: native hosted checkout and callback require independent financial verification",
    async ({ testCase, authenticationStatus, status, state }) => {
      const fixture = nativeWorkbook("DRC_VISA_CNP");
      const authentication = {
        authenticationStatus,
        ...(authenticationStatus === "Y"
          ? { eciRaw: "05", cavv: "synthetic-do-not-retain-cavv" }
          : {}),
      };
      fixture.respond({
        ...authentication,
        status,
        url: authenticationStatus === "N" ? null : fixture.checkout,
      });
      try {
        const created = await fixture.http.inject({
          method: "POST",
          url: fixture.path,
          headers: fixture.headers,
          payload: fixture.input,
        });
        expect(created.statusCode).toBe(200);
        const payment = created.json<PaymentView>();
        expect(payment.state).toBe("pending");
        expect(payment.checkout_url).toBe(
          authenticationStatus === "N" ? null : fixture.checkout,
        );
        const returned = await fixture.http.inject(
          MAKUTA_UAT_RETURN_PATH +
            `?authenticationStatus=${authenticationStatus}&eciRaw=05&cavv=synthetic-do-not-retain-cavv&status=TS`,
        );
        expect(returned.statusCode).toBe(200);
        expect(returned.body).toContain("does not confirm payment");
        expect(returned.body).not.toContain("synthetic-do-not-retain-cavv");
        expect(fixture.requests).toHaveLength(2);
        if (testCase === "Visa 2.10a") {
          fixture.respond({ status: "TP" });
          now += 5;
          expect(await worker().runOnce()).toBe(true);
          expect(
            (await service.page(developer(), app, connection)).items[0],
          ).toMatchObject({ state: "pending", checkout_url: fixture.checkout });
          fixture.respond({ status, ...authentication });
        }
        const callback = await fixture.http.inject({
          method: "POST",
          url: MAKUTA_UAT_CALLBACK_PATH,
          payload: {
            txnId: payment.provider_transaction_id,
            ...authentication,
            status: "TS",
          },
        });
        expect(callback.statusCode).toBe(200);
        expect(
          (await service.page(developer(), app, connection)).items[0]!.state,
        ).toBe("pending");
        expect(await worker().runOnce()).toBe(true);
        const verified = (
          await fixture.http.inject({
            url: fixture.path,
            headers: fixture.headers,
          })
        ).json<{ items: PaymentView[] }>().items[0]!;
        expect(verified).toMatchObject({
          id: payment.id,
          state,
          checkout_url: null,
          callback_received: true,
          amount_minor: "1250",
        });
        expect(fixture.requests.filter((r) => r.method === "GET")).toHaveLength(
          testCase === "Visa 2.10a" ? 2 : 1,
        );
        expect(
          fixture.requests.filter((r) => r.url.endsWith("/ctob")),
        ).toHaveLength(1);
        const row = (
          await pool.query(
            "SELECT payload FROM servinexa_payments WHERE id=$1",
            [payment.id],
          )
        ).rows[0];
        const record = new PaymentProtection(key).open<PaymentRecord>(
          ["payments.v1", "owned", app, connection, payment.id],
          row.payload,
        );
        expect(JSON.stringify(record)).not.toMatch(
          /authenticationStatus|eciRaw|cavv/,
        );
      } finally {
        await fixture.http.close();
      }
    },
  );
  it.each(["create", "verify"] as const)(
    "Visa 2.8: unavailable %s response survives restart and recovers without repeating financial creation",
    async (stage) => {
      const fixture = nativeWorkbook("DRC_VISA_CNP");
      const unresolved = stage === "create" ? "unknown" : "pending";
      fixture.respond(
        stage === "create"
          ? null
          : {
              status: "TP",
              authenticationStatus: "U",
              url: fixture.checkout,
            },
      );
      try {
        const created = await fixture.http.inject({
          method: "POST",
          url: fixture.path,
          headers: fixture.headers,
          payload: fixture.input,
        });
        const payment = created.json<PaymentView>();
        expect(created.statusCode).toBe(200);
        fixture.respond(null);
        if (stage === "verify") {
          now += 5;
          expect(await worker().runOnce()).toBe(true);
        }
        store = new PostgresPayments(pool, key, () => now, revalidate);
        service = new PaymentService(store, [route], () => now);
        expect(
          await service.create(developer(), app, connection, fixture.input),
        ).toMatchObject({
          id: payment.id,
          state: unresolved,
          retry_eligible: false,
        });
        expect(
          (await service.page(developer(), app, connection)).items[0],
        ).toMatchObject({
          checkout_url: stage === "create" ? null : fixture.checkout,
        });
        fixture.respond({ status: "TF", url: null });
        now += 60;
        expect(
          (
            await fixture.http.inject({
              method: "POST",
              url: MAKUTA_UAT_CALLBACK_PATH,
              payload: { txnId: "synthetic-workbook-transaction" },
            })
          ).statusCode,
        ).toBe(200);
        if (stage === "create") expect(await worker().runOnce()).toBe(true);
        expect(await worker().runOnce()).toBe(true);
        expect(
          (await service.page(developer(), app, connection)).items[0],
        ).toMatchObject({
          id: payment.id,
          state: "failed",
          checkout_url: null,
        });
        expect(
          fixture.requests.filter((r) => r.url.endsWith("/ctob")),
        ).toHaveLength(1);
      } finally {
        await fixture.http.close();
      }
    },
  );
  it("MPE-001/MPE-012/MPE-013: native decimal collection becomes paid only after callback-triggered verification", async () => {
    const fixture = nativeWorkbook("DRC_MPESA");
    try {
      const created = await fixture.http.inject({
        method: "POST",
        url: fixture.path,
        headers: fixture.headers,
        payload: fixture.input,
      });
      expect(created.statusCode).toBe(200);
      const payment = created.json<PaymentView>();
      expect(payment.state).toBe("pending");
      expect(Buffer.from(fixture.requests[1]!.body).toString()).toContain(
        '"amount":12.50,',
      );
      fixture.respond({ status: "TS", url: null });
      expect(
        (
          await fixture.http.inject({
            method: "POST",
            url: MAKUTA_UAT_CALLBACK_PATH,
            payload: { txnId: payment.provider_transaction_id },
          })
        ).statusCode,
      ).toBe(200);
      expect(await worker().runOnce()).toBe(true);
      expect(
        (await service.page(developer(), app, connection)).items[0],
      ).toMatchObject({ id: payment.id, state: "paid", amount_minor: "1250" });
      expect(
        fixture.requests.filter((r) => r.url.endsWith("/ctob")),
      ).toHaveLength(1);
    } finally {
      await fixture.http.close();
    }
  });
  it("MPE-003: rejects caller-supplied PINs before persistence or provider preparation", async () => {
    await expect(
      service.create(developer(), app, connection, {
        ...input(),
        pin: "synthetic-do-not-collect-pin",
      }),
    ).rejects.toMatchObject({ status: 422, code: "PAYMENT_INPUT_INVALID" });
    expect(provider.prepare).not.toHaveBeenCalled();
    expect(provider.create).not.toHaveBeenCalled();
    expect((await service.page(developer(), app, connection)).total).toBe(0);
  });
  it("MPE-003: independently verifies an operator rejection relayed by MAKUTA without retaining the raw reason", async () => {
    const fixture = nativeWorkbook("DRC_MPESA");
    try {
      const created = await fixture.http.inject({
        method: "POST",
        url: fixture.path,
        headers: fixture.headers,
        payload: fixture.input,
      });
      expect(created.statusCode).toBe(200);
      const payment = created.json<PaymentView>();
      fixture.respond({
        status: "TF",
        message: "Incorrect PIN",
        url: null,
      });
      const callback = await fixture.http.inject({
        method: "POST",
        url: MAKUTA_UAT_CALLBACK_PATH,
        payload: {
          txnId: payment.provider_transaction_id,
          status: "TF",
          message: "Incorrect PIN",
        },
      });
      expect(callback.statusCode).toBe(200);
      expect(
        (await service.page(developer(), app, connection)).items[0]!.state,
      ).toBe("pending");
      expect(await worker().runOnce()).toBe(true);
      expect(
        (await service.page(developer(), app, connection)).items[0]!.state,
      ).toBe("failed");
      const row = (
        await pool.query("SELECT payload FROM servinexa_payments WHERE id=$1", [
          payment.id,
        ])
      ).rows[0];
      const record = new PaymentProtection(key).open<PaymentRecord>(
        ["payments.v1", "owned", app, connection, payment.id],
        row.payload,
      );
      expect(JSON.stringify(record)).not.toContain("Incorrect PIN");
      expect(
        fixture.requests.filter((r) => r.url.endsWith("/ctob")),
      ).toHaveLength(1);
    } finally {
      await fixture.http.close();
    }
  });
  it("persists bounded redacted response diagnostics across restart without exposing them in history or retrying an unknown payment", async () => {
    const request = input();
    vi.mocked(provider.create).mockImplementationOnce(
      async (_prepared, _input, _reference, authorize, observe) => {
        await authorize();
        for (let index = 0; index < 20; index++) {
          const diagnostic = {
            stage: "create" as const,
            code: "HTTP_RESPONSE_RECEIVED" as const,
            observed_at: now,
            http_status: 400,
            correlation_id: "private-email@example.test",
            access_token: "never-retain-token",
            payload: "never-retain-provider-body",
          };
          observe?.(diagnostic);
        }
        throw new Error("synthetic rejected response");
      },
    );
    const payment = await service.create(developer(), app, connection, request);
    expect(payment.state).toBe("unknown");
    const row = (
      await pool.query(
        "SELECT payload FROM servinexa_payments WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
        ["owned", app, payment.id],
      )
    ).rows[0];
    const record = new PaymentProtection(key).open<PaymentRecord>(
      ["payments.v1", "owned", app, connection, payment.id],
      row.payload,
    );
    expect(record.provider_diagnostics?.creation).toHaveLength(8);
    expect(record.provider_diagnostics?.creation?.[0]).toEqual({
      stage: "create",
      code: "HTTP_RESPONSE_RECEIVED",
      observed_at: now,
      http_status: 400,
    });
    expect(JSON.stringify(record.provider_diagnostics)).not.toMatch(
      /never-retain|private-email|access_token|payload/,
    );
    const restarted = new PaymentService(
      new PostgresPayments(pool, key, () => now, revalidate),
      [route],
      () => now,
    );
    expect(
      await restarted.create(developer(), app, connection, request),
    ).toEqual(payment);
    expect(provider.create).toHaveBeenCalledOnce();
    expect(
      JSON.stringify(await restarted.page(developer(), app, connection)),
    ).not.toContain("provider_diagnostics");
  });
  it.each(["manual", "automatic"] as const)(
    "retains creation and failed %s verification diagnostics without changing payment recovery",
    async (mode) => {
      vi.mocked(provider.create).mockImplementationOnce(
        async (_prepared, _input, _reference, authorize, observe) => {
          await authorize();
          observe?.({
            stage: "create",
            code: "HTTP_RESPONSE_RECEIVED",
            http_status: 201,
            observed_at: now,
          });
          return created();
        },
      );
      const payment = await service.create(
        developer(),
        app,
        connection,
        input(),
      );
      vi.mocked(provider.verify).mockImplementationOnce(
        async (_id, _amount, _reference, authorize, observe) => {
          await authorize();
          observe?.({
            stage: "verify",
            code: "HTTP_STATUS_REJECTED",
            http_status: 502,
            observed_at: now,
          });
          throw new Error("synthetic provider read failure");
        },
      );
      now += 5;
      if (mode === "automatic") expect(await worker().runOnce()).toBe(true);
      else
        await expect(
          service.verify(developer(), app, connection, payment.id, {
            request_id: id(),
            confirmProviderCalls: true,
          }),
        ).rejects.toMatchObject({ code: "PAYMENT_VERIFICATION_UNAVAILABLE" });
      const row = (
        await pool.query(
          "SELECT payload FROM servinexa_payments WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
          ["owned", app, payment.id],
        )
      ).rows[0];
      const record = new PaymentProtection(key).open<PaymentRecord>(
        ["payments.v1", "owned", app, connection, payment.id],
        row.payload,
      );
      expect(record.provider_diagnostics?.creation?.[0]).toMatchObject({
        stage: "create",
        http_status: 201,
      });
      expect(record.provider_diagnostics?.verification?.[0]).toMatchObject({
        stage: "verify",
        http_status: 502,
      });
      expect(record.view.state).toBe("pending");
      vi.mocked(provider.verify).mockRejectedValueOnce(
        new Error("synthetic failure before dispatch"),
      );
      now += 60;
      if (mode === "automatic") expect(await worker().runOnce()).toBe(true);
      else
        await expect(
          service.verify(developer(), app, connection, payment.id, {
            request_id: id(),
            confirmProviderCalls: true,
          }),
        ).rejects.toMatchObject({ code: "PAYMENT_VERIFICATION_UNAVAILABLE" });
      const latest = (
        await pool.query(
          "SELECT payload FROM servinexa_payments WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
          ["owned", app, payment.id],
        )
      ).rows[0];
      const updated = new PaymentProtection(key).open<PaymentRecord>(
        ["payments.v1", "owned", app, connection, payment.id],
        latest.payload,
      );
      expect(updated.provider_diagnostics?.creation).toEqual(
        record.provider_diagnostics?.creation,
      );
      expect(updated.provider_diagnostics?.verification).toEqual([]);
      expect(provider.create).toHaveBeenCalledOnce();
    },
  );
  it("replays the same default-fee request when DEDUCT is explicitly supplied without another financial call", async () => {
    const request = input();
    const first = await service.create(developer(), app, connection, request);
    expect(
      await service.create(developer(), app, connection, {
        ...request,
        fee_mode: "DEDUCT",
      }),
    ).toEqual(first);
    expect(first.fee_mode).toBe("DEDUCT");
    expect(provider.create).toHaveBeenCalledOnce();
  });
  it.each([false, true])(
    "never reports an already dispatched replay as not sent after a fee-policy change (authority changed: %s)",
    async (changed) => {
      const request = input();
      vi.mocked(provider.create).mockRejectedValueOnce(
        new Error("synthetic lost create"),
      );
      const payment = await service.create(
        developer(),
        app,
        connection,
        request,
      );
      route.view.fee_mode = "ADD";
      route.view.operators = ["replacement"];
      route.view.currencies = [{ code: "USD", minor_unit_exponent: 2 }];
      if (changed) route.binding = "f".repeat(64);
      if (changed)
        await expect(
          service.create(developer(), app, connection, request),
        ).rejects.toMatchObject({
          status: 409,
          code: "PAYMENT_REQUEST_CONFLICT",
        });
      else
        expect(
          await service.create(developer(), app, connection, request),
        ).toMatchObject({
          id: payment.id,
          state: "unknown",
        });
      expect(provider.create).toHaveBeenCalledOnce();
      expect(
        (await pool.query("SELECT count(*)::integer n FROM servinexa_payments"))
          .rows[0].n,
      ).toBe(1);
    },
  );
  it.each(["operator", "currency"] as const)(
    "refreshes stale fees before validating a removed %s without creating a fence",
    async (removed) => {
      route.view.fee_mode = "ADD";
      if (removed === "operator") route.view.operators = ["replacement"];
      else route.view.currencies = [{ code: "USD", minor_unit_exponent: 2 }];
      const request = input();
      await expect(
        service.create(developer(), app, connection, request),
      ).rejects.toMatchObject({ code: "PAYMENT_FEE_POLICY_CHANGED" });
      await expect(
        service.create(developer(), app, connection, {
          ...request,
          fee_mode: "ADD",
        }),
      ).rejects.toMatchObject({ code: "PAYMENT_INPUT_INVALID" });
      expect(provider.prepare).not.toHaveBeenCalled();
      expect(provider.create).not.toHaveBeenCalled();
      expect(
        (await pool.query("SELECT count(*)::integer n FROM servinexa_payments"))
          .rows[0].n,
      ).toBe(0);
    },
  );
  it("rejects a stale fee policy before fencing or dispatch and retains configured fees through automatic verification", async () => {
    route.view.fee_mode = "ADD";
    await expect(
      service.create(developer(), app, connection, input()),
    ).rejects.toMatchObject({
      status: 422,
      code: "PAYMENT_FEE_POLICY_CHANGED",
    });
    expect(provider.create).not.toHaveBeenCalled();
    expect(
      (await pool.query("SELECT count(*)::integer n FROM servinexa_payments"))
        .rows[0].n,
    ).toBe(0);
    const request = { ...input(), fee_mode: "ADD" as const };
    const payment = await service.create(developer(), app, connection, request);
    expect(payment.fee_mode).toBe("ADD");
    now += 5;
    expect(await worker().runOnce()).toBe(true);
    expect(provider.verify).toHaveBeenCalledWith(
      payment.provider_transaction_id,
      request,
      payment.provider_reference,
      expect.any(Function),
      expect.any(Function),
    );
    expect(
      (await service.page(developer(), app, connection)).items[0],
    ).toMatchObject({
      state: "paid",
      fee_mode: "ADD",
    });
    route.view.fee_mode = "DEDUCT";
    await expect(
      service.create(developer(), app, connection, {
        ...input(),
        fee_mode: "ADD",
      }),
    ).rejects.toMatchObject({
      code: "PAYMENT_FEE_POLICY_CHANGED",
    });
    expect(provider.create).toHaveBeenCalledOnce();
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
  it.each(["before_post", "before_finish"] as const)(
    "recovers a merchant crash %s after restart using only delayed reference GETs",
    async (crash) => {
      route.view.mode = "merchant_api";
      provider.findByReference = vi.fn<
        NonNullable<PaymentProvider["findByReference"]>
      >(async (_input, _reference, authorize) => {
        await authorize();
        return { ...created(), state: "paid" };
      });
      const request = input();
      if (crash === "before_post")
        await store.claim(
          { actor: developer(), application_id: app, route },
          request,
          () => {},
        );
      else {
        vi.spyOn(store, "finishCreate").mockRejectedValueOnce(
          new Error("synthetic process exit before finishCreate"),
        );
        await expect(
          service.create(developer(), app, connection, request),
        ).rejects.toThrow("synthetic process exit");
      }
      const fenced = (
        await pool.query(
          "SELECT id,state,auto_check_at FROM servinexa_payments",
        )
      ).rows[0];
      expect(fenced).toMatchObject({
        state: "unknown",
        auto_check_at: now + 30,
      });
      const restartedPool = createOwnedRetentionPool({
        connectionString: cluster.databaseUrl,
        max: 3,
      });
      try {
        const restarted = new PostgresPayments(
          restartedPool.pool,
          key,
          () => now,
          revalidate,
        );
        const restartedService = new PaymentService(
          restarted,
          [route],
          () => now,
        );
        const restartedWorker = new PaymentAutomation(
          restarted,
          [route],
          () => now,
        );
        expect(
          await restartedService.create(developer(), app, connection, request),
        ).toMatchObject({ id: fenced.id, state: "unknown" });
        now += 29;
        expect(await restartedWorker.runOnce()).toBe(false);
        now += 1;
        expect(await restartedWorker.runOnce()).toBe(true);
        expect(
          (await restartedService.page(developer(), app, connection)).items[0],
        ).toMatchObject({ id: fenced.id, state: "paid" });
        expect(provider.findByReference).toHaveBeenCalledExactlyOnceWith(
          request,
          fenced.id,
          expect.any(Function),
          expect.any(Function),
        );
        expect(provider.verify).not.toHaveBeenCalled();
        expect(provider.create).toHaveBeenCalledTimes(
          crash === "before_post" ? 0 : 1,
        );
      } finally {
        await restartedPool.close();
      }
    },
  );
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
    await expect(store.callback("synthetic-candidate")).rejects.toMatchObject({
      status: 503,
    });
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
    await store.callback("synthetic-candidate", [route]);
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
  it.each(["paid", "failed"] as const)(
    "automatically records customer %s outcomes after a callback without customer-session authority",
    async (state) => {
      const payment = await service.create(
        developer(),
        app,
        connection,
        input(),
      );
      vi.mocked(provider.verify).mockImplementationOnce(
        async (transaction, _input, _reference, authorize) => {
          await authorize();
          return { ...created(), id: transaction, state };
        },
      );
      await store.callback(payment.provider_transaction_id!, [route]);
      expect(provider.verify).not.toHaveBeenCalled();
      revalidate.mockRejectedValue(new Error("synthetic signed-out user"));
      expect(await worker().runOnce()).toBe(true);
      revalidate.mockResolvedValue(undefined);
      const view = (await service.page(developer(), app, connection)).items[0]!;
      expect(view).toMatchObject({
        state,
        callback_received: true,
        checked_at: now,
      });
      expect(provider.verify).toHaveBeenCalledTimes(1);
      expect(provider.create).toHaveBeenCalledTimes(1);
      expect(await worker().runOnce()).toBe(false);
      const actions = (
        await pool.query("SELECT document FROM studio_audit")
      ).rows.map((row) => JSON.parse(row.document));
      expect(actions).toContainEqual(
        expect.objectContaining({
          action: "payment.verify." + state,
          actor_id: "system:payments",
        }),
      );
    },
  );
  it("preserves an acknowledged callback schedule when creation subsequently times out", async () => {
    vi.mocked(provider.create).mockImplementationOnce(
      async (_prepared, _input, reference, authorize) => {
        await authorize();
        await store.callback("synthetic-early-callback", [route], reference);
        throw new Error("synthetic create response timeout");
      },
    );
    const payment = await service.create(developer(), app, connection, input());
    expect(payment.state).toBe("unknown");
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0],
    ).toMatchObject({
      id: payment.id,
      state: "paid",
      provider_transaction_id: "synthetic-early-callback",
    });
    expect(provider.create).toHaveBeenCalledTimes(1);
  });
  it.each(["pending", "paid", "failed"] as const)(
    "merges a matching late create checkout without regressing verified %s",
    async (state) => {
      vi.mocked(provider.verify).mockImplementationOnce(
        async (transaction, _input, _reference, authorize) => {
          await authorize();
          return { id: transaction, state, checkout_url: null };
        },
      );
      vi.mocked(provider.create).mockImplementationOnce(
        async (_prepared, _input, reference, authorize) => {
          await authorize();
          await store.callback("synthetic-early-callback", [route], reference);
          expect(await worker().runOnce()).toBe(true);
          return { ...created(), id: "synthetic-early-callback" };
        },
      );
      expect(
        await service.create(developer(), app, connection, input()),
      ).toMatchObject({
        state,
        checkout_url:
          state === "pending" ? "https://pay.example/checkout" : null,
      });
      expect(provider.create).toHaveBeenCalledTimes(1);
    },
  );
  it("retains a validated pending checkout through URL-less reads and clears it at completion", async () => {
    const payment = await service.create(developer(), app, connection, input());
    vi.mocked(provider.verify).mockImplementationOnce(
      async (transaction, _input, _reference, authorize) => {
        await authorize();
        return { id: transaction, state: "pending", checkout_url: null };
      },
    );
    now += 5;
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0],
    ).toMatchObject({
      state: "pending",
      checkout_url: payment.checkout_url,
    });
    await store.callback(payment.provider_transaction_id!, [route]);
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0],
    ).toMatchObject({
      state: "paid",
      checkout_url: null,
    });
  });
  it.each(["paused", "in_flight"] as const)(
    "replaces an unverified %s callback candidate without replacing an established identity",
    async (timing) => {
      vi.mocked(provider.create).mockRejectedValueOnce(
        new Error("synthetic lost create"),
      );
      const payment = await service.create(
        developer(),
        app,
        connection,
        input(),
      );
      await store.callback(
        "synthetic-wrong-hint",
        [route],
        payment.provider_reference,
      );
      await pool.query("UPDATE servinexa_payments SET auto_failures=9");
      vi.mocked(provider.verify).mockImplementationOnce(
        async (_transaction, _input, _reference, authorize) => {
          await authorize();
          if (timing === "in_flight")
            await store.callback(
              "synthetic-correct-hint",
              [route],
              payment.provider_reference,
            );
          throw new Error("synthetic invalid transaction hint");
        },
      );
      expect(await worker().runOnce()).toBe(true);
      if (timing === "paused")
        await store.callback(
          "synthetic-correct-hint",
          [route],
          payment.provider_reference,
        );
      expect(await worker().runOnce()).toBe(true);
      const completed = (await service.page(developer(), app, connection))
        .items[0]!;
      expect(completed).toMatchObject({
        state: "paid",
        provider_transaction_id: "synthetic-correct-hint",
      });
      await store.callback(
        "synthetic-conflicting-hint",
        [route],
        payment.provider_reference,
      );
      expect(
        (await service.page(developer(), app, connection)).items[0],
      ).toEqual(completed);
      expect(provider.create).toHaveBeenCalledTimes(1);
    },
  );
  it("audits automatic transitions rather than every unchanged read, while retaining explicit-operation audits", async () => {
    const payment = await service.create(developer(), app, connection, input());
    const count = async () =>
      Number(
        (await pool.query("SELECT count(*) n FROM studio_audit")).rows[0].n,
      );
    const before = await count();
    vi.mocked(provider.verify).mockImplementation(
      async (transaction, _input, _reference, authorize) => {
        await authorize();
        return { id: transaction, state: "pending", checkout_url: null };
      },
    );
    for (let attempt = 0; attempt < 3; attempt++) {
      now = Number(
        (await pool.query("SELECT auto_check_at FROM servinexa_payments"))
          .rows[0].auto_check_at,
      );
      expect(await worker().runOnce()).toBe(true);
    }
    expect(await count()).toBe(before);
    await service.verify(developer(), app, connection, payment.id, {
      request_id: id(),
      confirmProviderCalls: true,
    });
    expect(await count()).toBe(before + 2);
  });
  it.each(["poll_cap", "failure_pause"] as const)(
    "automatically recovers merchant status through daily reads after %s without another financial POST",
    async (reason) => {
      route.view.mode = "merchant_api";
      route.view.expires_at = now + 3 * 86400;
      await service.create(developer(), app, connection, input());
      await pool.query(
        "UPDATE servinexa_payments SET auto_poll_count=$1,auto_failures=$2",
        [reason === "poll_cap" ? 23 : 0, reason === "failure_pause" ? 9 : 0],
      );
      vi.mocked(provider.verify).mockImplementationOnce(
        async (transaction, _input, _reference, authorize) => {
          await authorize();
          if (reason === "failure_pause")
            throw new Error("synthetic merchant outage");
          return { id: transaction, state: "pending", checkout_url: null };
        },
      );
      now += 5;
      expect(await worker().runOnce()).toBe(true);
      expect(
        Number(
          (await pool.query("SELECT auto_check_at FROM servinexa_payments"))
            .rows[0].auto_check_at,
        ),
      ).toBe(now + 86400);
      now += 86399;
      expect(await worker().runOnce()).toBe(false);
      now += 1;
      expect(await worker().runOnce()).toBe(true);
      expect(
        (await pool.query("SELECT state FROM servinexa_payments")).rows[0]
          .state,
      ).toBe("paid");
      expect(provider.create).toHaveBeenCalledTimes(1);
    },
  );
  it("bounds merchant maintenance reads separately without consuming normal read capacity for throttled probes", async () => {
    route.view.mode = "merchant_api";
    route.view.expires_at = now + 3 * 86400;
    for (let index = 0; index < 3; index++)
      await service.create(developer(), app, connection, input());
    await pool.query(
      "UPDATE servinexa_payments SET auto_poll_count=24,auto_check_at=$1",
      [now],
    );
    vi.mocked(provider.verify).mockImplementation(
      async (transaction, _input, _reference, authorize) => {
        await authorize();
        return { id: transaction, state: "pending", checkout_url: null };
      },
    );
    expect(await worker().runOnce()).toBe(true);
    expect(await worker().runOnce()).toBe(true);
    expect(await worker().runOnce()).toBe(false);
    expect(
      (await pool.query("SELECT day_count FROM servinexa_payment_auto_budgets"))
        .rows[0].day_count,
    ).toBe(2);
    expect(
      (
        await pool.query(
          "SELECT day_count FROM servinexa_payment_callback_budgets",
        )
      ).rows[0].day_count,
    ).toBe(2);
    now += 60;
    expect(await worker().runOnce()).toBe(true);
    expect(provider.verify).toHaveBeenCalledTimes(3);
    expect(provider.create).toHaveBeenCalledTimes(3);
  });
  it("recovers an unknown merchant creation by reference without replaying its financial POST", async () => {
    route.view.mode = "merchant_api";
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("synthetic lost merchant response"),
    );
    provider.findByReference = vi.fn<
      NonNullable<PaymentProvider["findByReference"]>
    >(async (_input, _reference, authorize) => {
      await authorize();
      return {
        id: "synthetic-merchant-recovered",
        state: "pending",
        checkout_url: null,
      };
    });
    const payment = await service.create(developer(), app, connection, input());
    expect(payment.state).toBe("unknown");
    now += 5;
    expect(await worker().runOnce()).toBe(true);
    expect(provider.findByReference).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ amount_minor: payment.amount_minor }),
      payment.provider_reference,
      expect.any(Function),
      expect.any(Function),
    );
    expect(provider.verify).not.toHaveBeenCalled();
    now = Number(
      (await pool.query("SELECT auto_check_at FROM servinexa_payments")).rows[0]
        .auto_check_at,
    );
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0],
    ).toMatchObject({
      id: payment.id,
      provider_transaction_id: "synthetic-merchant-recovered",
      state: "paid",
    });
    expect(provider.create).toHaveBeenCalledTimes(1);
  });
  it("preserves fresh merchant reads when daily maintenance capacity is exhausted", async () => {
    route.view.mode = "merchant_api";
    route.view.expires_at = now + 3 * 86400;
    await service.create(developer(), app, connection, input());
    await pool.query(
      "UPDATE servinexa_payments SET auto_poll_count=24,auto_check_at=$1",
      [now],
    );
    vi.mocked(provider.verify).mockImplementation(
      async (transaction, _input, _reference, authorize) => {
        await authorize();
        return { id: transaction, state: "pending", checkout_url: null };
      },
    );
    expect(await worker().runOnce()).toBe(true);
    await pool.query(
      "UPDATE servinexa_payment_callback_budgets SET day_count=20",
    );
    await pool.query("UPDATE servinexa_payments SET auto_check_at=$1", [now]);
    const fresh = await service.create(developer(), app, connection, input());
    now += 5;
    expect(await worker().runOnce()).toBe(true);
    expect(provider.verify).toHaveBeenLastCalledWith(
      fresh.provider_transaction_id,
      expect.any(Object),
      fresh.provider_reference,
      expect.any(Function),
      expect.any(Function),
    );
    expect(await worker().runOnce()).toBe(false);
    expect(
      (await pool.query("SELECT day_count FROM servinexa_payment_auto_budgets"))
        .rows[0].day_count,
    ).toBe(2);
    expect(
      (
        await pool.query(
          "SELECT auto_check_at FROM servinexa_payments WHERE id<>$1",
          [fresh.id],
        )
      ).rows[0].auto_check_at,
    ).toBe(86400);
  });
  it("automatically checks known transactions when callbacks are lost", async () => {
    const payment = await service.create(developer(), app, connection, input());
    expect(await worker().runOnce()).toBe(false);
    now += 5;
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0],
    ).toMatchObject({
      id: payment.id,
      state: "paid",
      callback_received: false,
    });
    expect(provider.create).toHaveBeenCalledTimes(1);
  });
  it.each(["automatic", "callback"] as const)(
    "uses a nonlocking due probe for %s work and rechecks leases inside the transaction",
    async (kind) => {
      await service.create(developer(), app, connection, input());
      if (kind === "callback") {
        provider.lookupReference = vi.fn(async () => id());
        await store.callback("synthetic-orphan", [route]);
        await pool.query(
          "UPDATE servinexa_payment_callback_jobs SET next_attempt_at=$1",
          [now + 5],
        );
      }
      const connect = vi.fn(pool.connect.bind(pool));
      const probed = new PostgresPayments(
        {
          query: async (text: string, values: unknown[]) => {
            const result = await pool.query(text, values);
            if (result.rows.length) {
              // Another worker wins after the advisory probe, before BEGIN.
              await pool.query(
                kind === "automatic"
                  ? "UPDATE servinexa_payments SET check_claim=$1,check_until=$2"
                  : "UPDATE servinexa_payment_callback_jobs SET lease=$1,lease_until=$2",
                [id(), now + 30],
              );
            }
            return result;
          },
          connect,
        } as unknown as Pool,
        key,
        () => now,
        revalidate,
      );
      const claim = () =>
        kind === "automatic"
          ? probed.claimAutomatic(route)
          : probed.claimCallbackLookup(route);
      expect(await claim()).toBeNull();
      expect(connect).not.toHaveBeenCalled();
      now += 5;
      expect(await claim()).toBeNull();
      expect(connect).toHaveBeenCalledTimes(1);
      expect(
        (
          await pool.query(
            kind === "automatic"
              ? "SELECT * FROM servinexa_payment_auto_budgets"
              : "SELECT * FROM servinexa_payment_callback_budgets",
          )
        ).rows,
      ).toHaveLength(0);
    },
  );
  it.each([
    ["removed", false],
    ["changed", false],
    ["removed", true],
    ["changed", true],
  ] as const)(
    "retries callbacks for %s authority (reference hint: %s) without altering or replacing recovery authority",
    async (change, byReference) => {
      if (byReference)
        vi.mocked(provider.create).mockRejectedValueOnce(
          new Error("synthetic lost create response"),
        );
      const payment = await service.create(
        developer(),
        app,
        connection,
        input(),
      );
      const transaction = payment.provider_transaction_id ?? "synthetic-hint";
      const snapshot = () =>
        pool.query(
          "SELECT payload,callback_received,callback_generation,auto_check_at FROM servinexa_payments",
        );
      const before = (await snapshot()).rows;
      const replacementLookup = vi.fn(async () => payment.id);
      const replacement = {
        ...route,
        binding: "f".repeat(64),
        provider: {
          ...provider,
          binding: "a".repeat(64),
          lookupReference: replacementLookup,
        },
      };
      await expect(
        store.callback(
          transaction,
          change === "removed" ? [] : [replacement],
          byReference ? payment.id : undefined,
        ),
      ).rejects.toMatchObject({ status: 503, code: "PAYMENT_CALLBACK_BUSY" });
      expect((await snapshot()).rows).toEqual(before);
      expect(
        (await pool.query("SELECT * FROM servinexa_payment_callback_jobs"))
          .rows,
      ).toHaveLength(0);
      expect(replacementLookup).not.toHaveBeenCalled();
      await store.callback(
        transaction,
        [route],
        byReference ? payment.id : undefined,
      );
      expect(await worker().runOnce()).toBe(true);
      expect(
        (await service.page(developer(), app, connection)).items[0],
      ).toMatchObject({
        state: "paid",
        provider_transaction_id: transaction,
        callback_received: true,
      });
      expect(provider.create).toHaveBeenCalledTimes(1);
    },
  );
  it.each([false, true])(
    "retries orphan callbacks without native recovery authority (reference hint: %s)",
    async (byReference) => {
      route.view.mode = "merchant_api";
      provider.lookupReference = vi.fn(async () => id());
      await expect(
        store.callback(
          "synthetic-orphan",
          [route],
          byReference ? id() : undefined,
        ),
      ).rejects.toMatchObject({ status: 503, code: "PAYMENT_CALLBACK_BUSY" });
      expect(
        (await pool.query("SELECT * FROM servinexa_payment_callback_jobs"))
          .rows,
      ).toHaveLength(0);
      expect(provider.lookupReference).not.toHaveBeenCalled();
    },
  );
  it("uses a matching callback reference to recover an unknown creation without another financial POST", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("synthetic lost create response"),
    );
    const request = input();
    const payment = await service.create(developer(), app, connection, request);
    await store.callback(
      "synthetic-recovered",
      [route],
      payment.provider_reference,
    );
    const before = (await service.page(developer(), app, connection)).items[0]!;
    expect(before).toMatchObject({
      state: "unknown",
      provider_transaction_id: null,
      callback_received: true,
    });
    expect(await worker().runOnce()).toBe(true);
    expect(
      await service.create(developer(), app, connection, request),
    ).toMatchObject({
      id: payment.id,
      state: "paid",
      provider_transaction_id: "synthetic-recovered",
    });
    expect(provider.verify).toHaveBeenCalledWith(
      "synthetic-recovered",
      expect.any(Object),
      payment.provider_reference,
      expect.any(Function),
      expect.any(Function),
    );
    expect(provider.create).toHaveBeenCalledTimes(1);
  });
  it("does not associate an unlinked or mismatched callback with an unknown payment", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("synthetic uncertain write"),
    );
    const payment = await service.create(developer(), app, connection, input());
    await expect(
      store.callback("synthetic-unlinked", [route]),
    ).rejects.toMatchObject({ status: 503 });
    await store.callback("synthetic-wrong-reference", [route], id());
    expect(await worker().runOnce()).toBe(false);
    expect(
      (await service.page(developer(), app, connection)).items[0],
    ).toMatchObject({
      id: payment.id,
      state: "unknown",
      callback_received: false,
    });
    expect(provider.verify).not.toHaveBeenCalled();
    expect(provider.create).toHaveBeenCalledTimes(1);
  });
  it("coalesces duplicate callbacks and retains a callback arriving during an automatic read", async () => {
    const payment = await service.create(developer(), app, connection, input());
    await store.callback(payment.provider_transaction_id!, [route]);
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
        return { ...created(), id: transaction, state: "pending" };
      },
    );
    const first = worker().runOnce();
    await started;
    try {
      await store.callback(payment.provider_transaction_id!, [route]);
      await store.callback(payment.provider_transaction_id!, [route]);
      expect(await worker().runOnce()).toBe(false);
      expect(provider.verify).toHaveBeenCalledTimes(1);
    } finally {
      release();
      await first;
    }
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("paid");
    expect(provider.verify).toHaveBeenCalledTimes(2);
    expect(provider.create).toHaveBeenCalledTimes(1);
  });
  it("recovers a crashed automatic lease after restart and fences its old result", async () => {
    const payment = await service.create(developer(), app, connection, input());
    now += 5;
    const abandoned = await store.claimAutomatic(route);
    expect(abandoned).not.toBeNull();
    expect(await worker().runOnce()).toBe(false);
    now += 31;
    const restarted = new PostgresPayments(pool, key, () => now, revalidate);
    expect(
      await new PaymentAutomation(restarted, [route], () => now).runOnce(),
    ).toBe(true);
    await expect(
      store.finishAutomatic(abandoned!, {
        id: payment.provider_transaction_id!,
        state: "failed",
        checkout_url: null,
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_VERIFICATION_UNAVAILABLE" });
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("paid");
    expect(provider.verify).toHaveBeenCalledTimes(1);
  });
  it("durably retries an unsuccessful status read without repeating creation", async () => {
    await service.create(developer(), app, connection, input());
    now += 5;
    vi.mocked(provider.verify).mockRejectedValueOnce(
      new Error("synthetic status outage"),
    );
    expect(await worker().runOnce()).toBe(true);
    const due = Number(
      (await pool.query("SELECT auto_check_at FROM servinexa_payments")).rows[0]
        .auto_check_at,
    );
    expect(due).toBeGreaterThan(now);
    expect(await worker().runOnce()).toBe(false);
    now = due;
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("paid");
    expect(provider.verify).toHaveBeenCalledTimes(2);
    expect(provider.create).toHaveBeenCalledTimes(1);
  });
  it.each(["minute", "day"] as const)(
    "reschedules automatic work at its %s budget boundary",
    async (limit) => {
      await service.create(developer(), app, connection, input());
      now += 5;
      await pool.query(
        "INSERT INTO servinexa_payment_auto_budgets VALUES($1,$2,$3,8,$4,$5,0)",
        [
          "owned",
          app,
          Math.floor(now / 60),
          Math.floor(now / 86400),
          limit === "day" ? 80 : 10,
        ],
      );
      expect(await worker().runOnce()).toBe(false);
      expect(
        Number(
          (await pool.query("SELECT auto_check_at FROM servinexa_payments"))
            .rows[0].auto_check_at,
        ),
      ).toBe(
        limit === "day"
          ? (Math.floor(now / 86400) + 1) * 86400
          : (Math.floor(now / 60) + 1) * 60,
      );
      expect(provider.verify).not.toHaveBeenCalled();
      expect(
        (await service.create(developer(), app, connection, input())).state,
      ).toBe("pending");
    },
  );
  it("never dispatches automatic reads under expired, changed or inactive authority", async () => {
    await service.create(developer(), app, connection, input());
    now += 5;
    expect(
      await new PaymentAutomation(
        store,
        [{ ...route, binding: "f".repeat(64) }],
        () => now,
      ).runOnce(),
    ).toBe(false);
    const expires = route.view.expires_at;
    route.view.expires_at = now;
    expect(await worker().runOnce()).toBe(false);
    route.view.expires_at = expires;
    vi.mocked(provider.verify).mockImplementationOnce(
      async (_transaction, _input, _reference, authorize) => {
        await pool.query(
          "UPDATE studio_applications SET document=$2 WHERE id=$1",
          [
            app,
            JSON.stringify({
              id: app,
              tenant_id: "owned",
              environment: "sandbox",
              status: "archived",
            }),
          ],
        );
        await authorize();
        throw new Error("must not reach transport");
      },
    );
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await pool.query("SELECT state FROM servinexa_payments")).rows[0].state,
    ).toBe("pending");
    expect(await worker().runOnce()).toBe(false);
    expect(provider.verify).toHaveBeenCalledTimes(1);
  });
  it("stops fallback polling without preventing automatic late-callback verification", async () => {
    const payment = await service.create(developer(), app, connection, input());
    now += 5;
    await pool.query(
      "UPDATE servinexa_payments SET check_count=100,auto_poll_count=24",
    );
    expect(await worker().runOnce()).toBe(false);
    expect(
      (await pool.query("SELECT auto_check_at FROM servinexa_payments")).rows[0]
        .auto_check_at,
    ).toBeNull();
    expect(provider.verify).not.toHaveBeenCalled();
    await store.callback(payment.provider_transaction_id!, [route]);
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("paid");
    expect(
      (
        await pool.query(
          "SELECT count(*)::integer n FROM servinexa_payment_checks",
        )
      ).rows[0].n,
    ).toBe(0);
  });
  it("reserves automated read capacity for callbacks after fallback polling exhausts its share", async () => {
    const payment = await service.create(developer(), app, connection, input());
    now += 5;
    await pool.query(
      "INSERT INTO servinexa_payment_auto_budgets VALUES($1,$2,$3,8,$4,80,0)",
      ["owned", app, Math.floor(now / 60), Math.floor(now / 86400)],
    );
    expect(await worker().runOnce()).toBe(false);
    await store.callback(payment.provider_transaction_id!, [route]);
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("paid");
    expect(
      (await pool.query("SELECT day_count FROM servinexa_payment_budgets"))
        .rows[0].day_count,
    ).toBe(1);
  });
  it("discovers an orphan callback reference through authenticated GET and then verifies recorded money automatically", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("synthetic lost create"),
    );
    const payment = await service.create(developer(), app, connection, input());
    provider.lookupReference = vi.fn(async (_transaction, authorize) => {
      await authorize();
      return payment.provider_reference;
    });
    await store.callback("synthetic-orphan", [route]);
    await store.callback("synthetic-orphan", [route]);
    expect(provider.lookupReference).not.toHaveBeenCalled();
    expect(
      (
        await pool.query(
          "SELECT count(*)::integer n FROM servinexa_payment_callback_jobs",
        )
      ).rows[0].n,
    ).toBe(1);
    expect(await worker().runOnce()).toBe(true);
    expect(provider.lookupReference).toHaveBeenCalledTimes(1);
    expect(provider.verify).not.toHaveBeenCalled();
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("unknown");
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0],
    ).toMatchObject({
      state: "paid",
      provider_transaction_id: "synthetic-orphan",
      callback_received: true,
    });
    expect(provider.create).toHaveBeenCalledTimes(1);
    expect(provider.verify).toHaveBeenCalledTimes(1);
  });
  it("recovers orphan lookup leases after restart and never accepts a superseded result", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("synthetic lost create"),
    );
    const payment = await service.create(developer(), app, connection, input());
    provider.lookupReference = vi.fn(async (_transaction, authorize) => {
      await authorize();
      return payment.provider_reference;
    });
    await store.callback("synthetic-orphan", [route]);
    const stale = await store.claimCallbackLookup(route);
    expect(stale).not.toBeNull();
    expect(await worker().runOnce()).toBe(false);
    now += 31;
    expect(await worker().runOnce()).toBe(true);
    await store.finishCallbackLookup(stale!, id(), [route]);
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("paid");
    expect(provider.lookupReference).toHaveBeenCalledTimes(1);
  });
  it("durably backs off orphan read failures and leaves unowned references unassociated", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("synthetic lost create"),
    );
    const payment = await service.create(developer(), app, connection, input());
    provider.lookupReference = vi.fn(async () => {
      throw new Error("synthetic lookup timeout");
    });
    await store.callback("synthetic-orphan", [route]);
    expect(await worker().runOnce()).toBe(true);
    const job = (
      await pool.query(
        "SELECT payload,next_attempt_at FROM servinexa_payment_callback_jobs",
      )
    ).rows[0];
    expect(
      (job.payload as Buffer).includes(Buffer.from("synthetic-orphan")),
    ).toBe(false);
    expect(Number(job.next_attempt_at)).toBeGreaterThan(now);
    expect(await worker().runOnce()).toBe(false);
    now = Number(job.next_attempt_at);
    vi.mocked(provider.lookupReference).mockResolvedValue(id());
    expect(await worker().runOnce()).toBe(true);
    expect(await worker().runOnce()).toBe(false);
    expect(
      (await service.page(developer(), app, connection)).items[0],
    ).toMatchObject({
      id: payment.id,
      state: "unknown",
      provider_transaction_id: null,
    });
    expect(provider.verify).not.toHaveBeenCalled();
    expect(provider.create).toHaveBeenCalledTimes(1);
  });
  it("bounds a failing callback generation and automatically resumes on a fresh provider hint", async () => {
    const payment = await service.create(developer(), app, connection, input());
    await store.callback(payment.provider_transaction_id!, [route]);
    vi.mocked(provider.verify).mockRejectedValue(
      new Error("synthetic persistent status outage"),
    );
    for (let attempt = 0; attempt < 10; attempt++) {
      expect(await worker().runOnce()).toBe(true);
      const due = (
        await pool.query("SELECT auto_check_at FROM servinexa_payments")
      ).rows[0].auto_check_at;
      if (attempt < 9) now = Number(due);
      else expect(due).toBeNull();
    }
    expect(await worker().runOnce()).toBe(false);
    expect(provider.verify).toHaveBeenCalledTimes(10);
    await store.callback(payment.provider_transaction_id!, [route]);
    vi.mocked(provider.verify).mockImplementation(
      async (transaction, _input, _reference, authorize) => {
        await authorize();
        return { ...created(), id: transaction, state: "paid" };
      },
    );
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("paid");
    expect(provider.create).toHaveBeenCalledTimes(1);
  });
  it("finds the exact immutable creation request outside the first history page", async () => {
    const original = input();
    const payment = await service.create(
      developer(),
      app,
      connection,
      original,
    );
    for (let index = 0; index < 25; index++) {
      now += 7;
      await service.create(developer(), app, connection, input());
    }
    expect(
      (await service.page(developer(), app, connection)).items.map(
        (item) => item.id,
      ),
    ).not.toContain(payment.id);
    const found = await service.page(
      developer(),
      app,
      connection,
      undefined,
      original.request_id,
    );
    expect(found).toMatchObject({
      items: [{ id: payment.id, request_id: original.request_id }],
      total: 1,
      next_cursor: null,
    });
    expect(
      (await service.page(developer(), app, connection, undefined, id())).items,
    ).toEqual([]);
    expect(provider.create).toHaveBeenCalledTimes(26);
    expect(provider.verify).not.toHaveBeenCalled();
  });
  it("finishes exhausted orphan jobs and reactivates them only on a fresh callback", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("synthetic lost create"),
    );
    const payment = await service.create(developer(), app, connection, input());
    provider.lookupReference = vi.fn(async () => {
      throw new Error("synthetic purged transaction");
    });
    await store.callback("synthetic-orphan", [route]);
    await pool.query("UPDATE servinexa_payment_callback_jobs SET attempts=9");
    expect(await worker().runOnce()).toBe(true);
    expect(
      (
        await pool.query(
          "SELECT failed,completed_at FROM servinexa_payment_callback_jobs",
        )
      ).rows[0],
    ).toEqual({ failed: true, completed_at: now });
    expect(await worker().runOnce()).toBe(false);
    await store.callback("synthetic-orphan", [route]);
    vi.mocked(provider.lookupReference).mockResolvedValue(
      payment.provider_reference,
    );
    expect(await worker().runOnce()).toBe(true);
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("paid");
    expect(provider.create).toHaveBeenCalledTimes(1);
  });
  it("prioritizes fresh orphan hints over repeatedly failing lookups", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("synthetic lost create"),
    );
    const payment = await service.create(developer(), app, connection, input());
    provider.lookupReference = vi.fn(async (_transaction, authorize) => {
      await authorize();
      return payment.provider_reference;
    });
    await store.callback("synthetic-old-orphan", [route]);
    await pool.query("UPDATE servinexa_payment_callback_jobs SET attempts=9");
    await store.callback("synthetic-fresh-orphan", [route]);
    expect(await worker().runOnce()).toBe(true);
    expect(provider.lookupReference).toHaveBeenCalledExactlyOnceWith(
      "synthetic-fresh-orphan",
      expect.any(Function),
    );
  });
  it("retains a fresh callback arriving during the last failing orphan lookup", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("synthetic lost create"),
    );
    const payment = await service.create(developer(), app, connection, input());
    provider.lookupReference = vi.fn(async () => payment.provider_reference);
    await store.callback("synthetic-orphan", [route]);
    await pool.query("UPDATE servinexa_payment_callback_jobs SET attempts=9");
    const claim = (await store.claimCallbackLookup(route))!;
    await store.callback("synthetic-orphan", [route]);
    await store.finishCallbackLookup(claim, null, [route]);
    expect(
      (
        await pool.query(
          "SELECT completed_at,attempts FROM servinexa_payment_callback_jobs",
        )
      ).rows[0],
    ).toEqual({ completed_at: null, attempts: 0 });
    expect(await worker().runOnce()).toBe(true);
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("paid");
  });
  it("uses a durably discovered reference to reactivate unknown verification on a later callback", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("synthetic lost create"),
    );
    const payment = await service.create(developer(), app, connection, input());
    provider.lookupReference = vi.fn(async () => payment.provider_reference);
    await store.callback("synthetic-orphan", [route]);
    expect(await worker().runOnce()).toBe(true);
    await pool.query("UPDATE servinexa_payments SET auto_failures=9");
    vi.mocked(provider.verify).mockRejectedValueOnce(
      new Error("synthetic status outage"),
    );
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await pool.query("SELECT auto_check_at FROM servinexa_payments")).rows[0]
        .auto_check_at,
    ).toBeNull();
    await store.callback("synthetic-orphan", [route]);
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("paid");
    expect(provider.lookupReference).toHaveBeenCalledTimes(1);
    expect(provider.create).toHaveBeenCalledTimes(1);
  });
  it("bounds callback-triggered reads per identified payment without draining another payment's verification capacity", async () => {
    const payment = await service.create(developer(), app, connection, input());
    await pool.query("UPDATE servinexa_payments SET auto_poll_count=24");
    vi.mocked(provider.verify).mockImplementation(
      async (transaction, _input, _reference, authorize) => {
        await authorize();
        return {
          ...created(),
          id: transaction,
          state:
            transaction === payment.provider_transaction_id
              ? "pending"
              : "paid",
        };
      },
    );
    for (let count = 0; count < 25; count++) {
      await store.callback(
        payment.provider_transaction_id!,
        [route],
        undefined,
        "8.8.8.8",
      );
      await worker().runOnce();
      now += 61;
    }
    expect(provider.verify).toHaveBeenCalledTimes(20);
    const other = await service.create(developer(), app, connection, input());
    now += 5;
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items.find(
        (item) => item.id === other.id,
      )?.state,
    ).toBe("paid");
    expect(provider.verify).toHaveBeenCalledTimes(21);
  });
  it("continues scheduled polling without letting capped callback hints accelerate it", async () => {
    const payment = await service.create(developer(), app, connection, input());
    vi.mocked(provider.verify).mockResolvedValueOnce({
      ...created(),
      id: payment.provider_transaction_id!,
      state: "pending",
    });
    await store.callback(payment.provider_transaction_id!, [route]);
    expect(await worker().runOnce()).toBe(true);
    const due = (
      await pool.query("SELECT auto_check_at FROM servinexa_payments")
    ).rows[0].auto_check_at as number;
    await pool.query(
      "UPDATE servinexa_payment_callback_budgets SET minute_count=2,day_count=20",
    );
    for (let count = 0; count < 5; count++) {
      await store.callback(payment.provider_transaction_id!, [route]);
      expect(await worker().runOnce()).toBe(false);
    }
    expect(
      (await pool.query("SELECT auto_check_at FROM servinexa_payments")).rows[0]
        .auto_check_at,
    ).toBe(due);
    now = due;
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("paid");
    expect(
      (await pool.query("SELECT auto_poll_count FROM servinexa_payments"))
        .rows[0].auto_poll_count,
    ).toBe(1);
    expect(provider.verify).toHaveBeenCalledTimes(2);
    expect(provider.create).toHaveBeenCalledOnce();
  });
  it("preserves exhausted callback backoff so duplicate hints cannot starve another due payment", async () => {
    const payment = await service.create(developer(), app, connection, input());
    await pool.query("UPDATE servinexa_payments SET auto_poll_count=24");
    vi.mocked(provider.verify).mockResolvedValueOnce({
      ...created(),
      id: payment.provider_transaction_id!,
      state: "pending",
    });
    await store.callback(payment.provider_transaction_id!, [route]);
    expect(await worker().runOnce()).toBe(true);
    await pool.query(
      "UPDATE servinexa_payment_callback_budgets SET minute_count=2,day_count=20",
    );
    const other = await service.create(developer(), app, connection, input());
    now += 5;
    for (let count = 0; count < 5; count++)
      await store.callback(payment.provider_transaction_id!, [route]);
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items.find(
        (item) => item.id === other.id,
      )?.state,
    ).toBe("paid");
    expect(
      (
        await pool.query(
          "SELECT auto_check_at FROM servinexa_payments WHERE id=$1",
          [payment.id],
        )
      ).rows[0].auto_check_at,
    ).toBe(86400);
    expect(provider.verify).toHaveBeenCalledTimes(2);
    expect(provider.create).toHaveBeenCalledTimes(2);
  });
  it("preserves the independent polling deadline when duplicate hints arrive during every verification", async () => {
    const payment = await service.create(developer(), app, connection, input());
    vi.mocked(provider.verify).mockImplementation(
      async (transaction, _input, _reference, authorize) => {
        await authorize();
        await store.callback(transaction, [route]);
        return { ...created(), id: transaction, state: "pending" };
      },
    );
    await store.callback(payment.provider_transaction_id!, [route]);
    expect(await worker().runOnce()).toBe(true);
    await pool.query(
      "UPDATE servinexa_payment_callback_budgets SET minute_count=2,day_count=20",
    );
    for (let count = 0; count < 3; count++) {
      expect(await worker().runOnce()).toBe(false);
      const due = (
        await pool.query("SELECT auto_check_at FROM servinexa_payments")
      ).rows[0].auto_check_at as number;
      expect(due).toBe(now + 5 * 2 ** count);
      await store.callback(payment.provider_transaction_id!, [route]);
      now = due - 0.125;
      expect(await worker().runOnce()).toBe(false);
      now = due;
      expect(await worker().runOnce()).toBe(true);
      expect(provider.verify).toHaveBeenCalledTimes(count + 2);
    }
    expect(
      (await pool.query("SELECT auto_poll_count FROM servinexa_payments"))
        .rows[0].auto_poll_count,
    ).toBe(3);
    expect(provider.create).toHaveBeenCalledOnce();
  });
  it("preserves failure backoff and pauses after ten failed reads despite duplicate in-flight and queued hints", async () => {
    const payment = await service.create(developer(), app, connection, input());
    vi.mocked(provider.verify).mockImplementation(
      async (transaction, _input, _reference, authorize) => {
        await authorize();
        await store.callback(transaction, [route]);
        throw new Error("synthetic provider outage");
      },
    );
    await store.callback(payment.provider_transaction_id!, [route]);
    expect(await worker().runOnce()).toBe(true);
    await pool.query(
      "UPDATE servinexa_payment_callback_budgets SET minute_count=2,day_count=20",
    );
    for (let failures = 1; failures <= 10; failures++) {
      const row = (
        await pool.query(
          "SELECT auto_failures,auto_check_at,auto_poll_count FROM servinexa_payments",
        )
      ).rows[0];
      expect(row.auto_failures).toBe(failures);
      if (failures === 10) {
        expect(row.auto_check_at).toBeNull();
        expect(row.auto_poll_count).toBe(9);
        break;
      }
      await store.callback(payment.provider_transaction_id!, [route]);
      expect(await worker().runOnce()).toBe(false);
      const due = (
        await pool.query("SELECT auto_check_at FROM servinexa_payments")
      ).rows[0].auto_check_at as number;
      expect(due).toBe(now + Math.min(900, 15 * 2 ** failures));
      now = due;
      expect(await worker().runOnce()).toBe(true);
    }
    expect(provider.verify).toHaveBeenCalledTimes(10);
    expect(await worker().runOnce()).toBe(false);
    await store.callback(payment.provider_transaction_id!, [route]);
    expect(
      (
        await pool.query(
          "SELECT auto_failures,auto_check_at FROM servinexa_payments",
        )
      ).rows[0],
    ).toEqual({ auto_failures: 0, auto_check_at: 86400 });
    expect(provider.create).toHaveBeenCalledOnce();
  });
  it.each([
    ["2001:4860:abcd:1234::1", "2001:4860:abcd:1234:ffff::2"],
    ["2001:4860:0:1::1", "2001:4860:0000:0001::2"],
    ["8.8.8.8", "::ffff:808:808"],
  ])(
    "shares discovery quotas for canonical source networks %s and %s",
    async (first, second) => {
      provider.lookupReference = vi.fn(async () => id());
      await store.callback("synthetic-prefix-1", [route], undefined, first);
      await store.callback("synthetic-prefix-2", [route], undefined, second);
      await expect(
        store.callback("synthetic-prefix-3", [route], undefined, second),
      ).rejects.toMatchObject({
        status: 429,
        code: "PAYMENT_CALLBACK_LIMIT",
      });
      await expect(
        store.callback(
          "synthetic-other-prefix",
          [route],
          undefined,
          "2001:4860:abcd:5678::1",
        ),
      ).resolves.toBeUndefined();
    },
  );
  it("never restores fresh-read capacity for duplicate generations during a failed lookup", async () => {
    provider.lookupReference = vi.fn(async () => id());
    await store.callback("synthetic-duplicate", [route]);
    let freshBudget: string | undefined;
    for (let count = 0; count < 4; count++) {
      const claim = (await store.claimCallbackLookup(route))!;
      expect(claim).not.toBeNull();
      if (count === 0)
        freshBudget = (
          await pool.query(
            "SELECT binding FROM servinexa_payment_callback_budgets WHERE binding<>$1",
            [provider.binding],
          )
        ).rows[0].binding;
      await store.callback(
        "synthetic-duplicate",
        [route],
        undefined,
        "8.8.8.8",
      );
      await store.finishCallbackLookup(claim, null, [route]);
      now += 61;
    }
    expect(
      (
        await pool.query(
          "SELECT day_count FROM servinexa_payment_callback_budgets WHERE binding=$1",
          [freshBudget],
        )
      ).rows[0].day_count,
    ).toBe(1);
  });
  it("expires overdue claimed work before reserving any provider read budget, even without another callback", async () => {
    provider.lookupReference = vi.fn(async () => id());
    await store.callback("synthetic-expired", [route]);
    await pool.query(
      "UPDATE servinexa_payment_callback_jobs SET received_at=$1",
      [now - 86401],
    );
    expect(await worker().runOnce()).toBe(false);
    expect(provider.lookupReference).not.toHaveBeenCalled();
    expect(
      (
        await pool.query(
          "SELECT count(*)::integer n FROM servinexa_payment_callback_budgets",
        )
      ).rows[0].n,
    ).toBe(0);
    expect(
      (
        await pool.query(
          "SELECT failed,completed_at FROM servinexa_payment_callback_jobs",
        )
      ).rows[0],
    ).toMatchObject({ failed: true, completed_at: now });
  });
  it("does not expire a job concurrently being leased by another worker transaction", async () => {
    provider.lookupReference = vi.fn(async () => id());
    await store.callback("synthetic-concurrent-lease", [route]);
    await pool.query(
      "UPDATE servinexa_payment_callback_jobs SET received_at=$1",
      [now - 86401],
    );
    const locker = await pool.connect();
    let admission: Promise<void> | undefined;
    let finished = false;
    try {
      await locker.query("BEGIN");
      await locker.query(
        "UPDATE servinexa_payment_callback_jobs SET lease=$1,lease_until=$2",
        [id(), now + 30],
      );
      admission = store
        .callback("synthetic-fresh-concurrent", [route], undefined, "1.1.1.1")
        .then(() => {
          finished = true;
        });
      await vi.waitFor(async () => {
        const waiting = (
          await pool.query(
            "SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'UPDATE servinexa_payment_callback_jobs SET completed_at%'",
          )
        ).rows.length;
        expect(finished || waiting > 0).toBe(true);
      });
      await locker.query("COMMIT");
      await admission;
      expect(
        (
          await pool.query(
            "SELECT completed_at FROM servinexa_payment_callback_jobs WHERE lease IS NOT NULL",
          )
        ).rows[0].completed_at,
      ).toBeNull();
    } finally {
      await locker.query("ROLLBACK");
      locker.release();
      await admission;
    }
  });
  it("does not prune a budget counter renewed while admission is waiting for its row lock", async () => {
    provider.lookupReference = vi.fn(async () => id());
    const day = Math.floor(now / 86400);
    await pool.query(
      "INSERT INTO servinexa_payment_callback_budgets VALUES($1,0,0,$2,100)",
      [provider.binding, day - 2],
    );
    const locker = await pool.connect();
    let admission: Promise<void> | undefined;
    try {
      await locker.query("BEGIN");
      await locker.query(
        "UPDATE servinexa_payment_callback_budgets SET day=$2 WHERE binding=$1",
        [provider.binding, day],
      );
      admission = store.callback(
        "synthetic-budget-race",
        [route],
        undefined,
        "1.1.1.1",
      );
      await vi.waitFor(async () => {
        expect(
          (
            await pool.query(
              "SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'DELETE FROM servinexa_payment_callback_budgets%'",
            )
          ).rows.length,
        ).toBeGreaterThan(0);
      });
      await locker.query("COMMIT");
      await admission;
      expect(
        (
          await pool.query(
            "SELECT day,day_count FROM servinexa_payment_callback_budgets WHERE binding=$1",
            [provider.binding],
          )
        ).rows[0],
      ).toEqual({ day: String(day), day_count: 100 });
    } finally {
      await locker.query("ROLLBACK");
      locker.release();
      await admission;
    }
  });
  it("atomically limits an anonymous burst while prioritizing a correlated recovery from the same source", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("synthetic lost create"),
    );
    const payment = await service.create(developer(), app, connection, input());
    provider.lookupReference = vi.fn(async () => {
      throw new Error("unassociated reads must not preempt recovery");
    });
    const burst = await Promise.allSettled(
      Array.from({ length: 3 }, (_, index) =>
        store.callback(
          "synthetic-burst-" + index,
          [route],
          undefined,
          "8.8.8.8",
        ),
      ),
    );
    expect(
      burst.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(2);
    expect(
      burst.filter((result) => result.status === "rejected"),
    ).toMatchObject([
      { reason: { status: 429, code: "PAYMENT_CALLBACK_LIMIT" } },
    ]);
    await store.callback(
      "synthetic-correlated",
      [route],
      payment.provider_reference,
      "8.8.8.8",
    );
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("paid");
    expect(provider.lookupReference).not.toHaveBeenCalled();
    expect(provider.create).toHaveBeenCalledOnce();
  });
  it("bounds anonymous source admissions without consuming another source's lost-create recovery capacity", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("synthetic lost create"),
    );
    const payment = await service.create(developer(), app, connection, input());
    provider.lookupReference = vi.fn(async (transaction, authorize) => {
      await authorize();
      if (transaction !== "synthetic-legitimate")
        throw new Error("synthetic unrelated hint");
      return payment.provider_reference;
    });
    for (let count = 0; count < 10; count++) {
      await store.callback(
        "synthetic-noise-" + count,
        [route],
        undefined,
        "8.8.8.8",
      );
      now += 61;
    }
    await expect(
      store.callback("synthetic-over-limit", [route], undefined, "8.8.8.8"),
    ).rejects.toMatchObject({ status: 429, code: "PAYMENT_CALLBACK_LIMIT" });
    expect(
      (
        await pool.query(
          "SELECT count(*)::integer n FROM servinexa_payment_callback_jobs",
        )
      ).rows[0].n,
    ).toBe(10);
    await store.callback("synthetic-legitimate", [route], undefined, "1.1.1.1");
    for (let count = 0; count < 30; count++) {
      await worker().runOnce();
      if (
        (await service.page(developer(), app, connection)).items[0]?.state ===
        "paid"
      )
        break;
      now += 61;
    }
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("paid");
    expect(provider.create).toHaveBeenCalledOnce();
  });
  it("reserves fresh discovery reads after unrelated retries have exhausted their daily share", async () => {
    vi.mocked(provider.create).mockRejectedValueOnce(
      new Error("synthetic lost create"),
    );
    const payment = await service.create(developer(), app, connection, input());
    provider.lookupReference = vi.fn(async (_transaction, authorize) => {
      await authorize();
      return payment.provider_reference;
    });
    await store.callback("synthetic-retry", [route]);
    await pool.query("UPDATE servinexa_payment_callback_jobs SET attempts=1");
    const retry = (await store.claimCallbackLookup(route))!;
    await store.finishCallbackLookup(retry, null, [route]);
    await pool.query(
      "UPDATE servinexa_payment_callback_budgets SET day_count=20 WHERE binding<>$1",
      [provider.binding],
    );
    now += 61;
    await store.callback("synthetic-legitimate", [route], undefined, "1.1.1.1");
    expect(await worker().runOnce()).toBe(true);
    expect(provider.lookupReference).toHaveBeenCalledExactlyOnceWith(
      "synthetic-legitimate",
      expect.any(Function),
    );
    expect(await worker().runOnce()).toBe(true);
    expect(
      (await service.page(developer(), app, connection)).items[0]?.state,
    ).toBe("paid");
  });
  it("expires a full legacy orphan inbox before admitting fresh anonymous work without losing live leases", async () => {
    provider.lookupReference = vi.fn(async () => id());
    await store.callback("synthetic-legacy", [route]);
    const leased = (await store.claimCallbackLookup(route))!;
    await pool.query(`INSERT INTO servinexa_payment_callback_jobs(binding,id_hash,payload,received_at,next_attempt_at)
      SELECT binding,md5('synthetic-expiry-'||n::text),payload,received_at,next_attempt_at
      FROM servinexa_payment_callback_jobs CROSS JOIN generate_series(1,999) n`);
    await pool.query(
      "UPDATE servinexa_payment_callback_jobs SET received_at=$1",
      [now - 86401],
    );
    await store.callback("synthetic-fresh", [route], undefined, "1.1.1.1");
    expect(
      (
        await pool.query(
          "SELECT count(*)::integer n FROM servinexa_payment_callback_jobs WHERE completed_at IS NULL",
        )
      ).rows[0].n,
    ).toBe(2);
    await expect(store.assertCallbackLookup(leased)).resolves.toBeUndefined();
  });
  it("acknowledges existing durable jobs at capacity but rejects new orphan work", async () => {
    provider.lookupReference = vi.fn(async () => {
      throw new Error("callback admission must not call the provider");
    });
    await store.callback("synthetic-existing", [route]);
    await pool.query(`INSERT INTO servinexa_payment_callback_jobs(binding,id_hash,payload,received_at,next_attempt_at)
      SELECT binding,md5('synthetic-capacity-'||n::text),payload,received_at,next_attempt_at
      FROM servinexa_payment_callback_jobs CROSS JOIN generate_series(1,999) n`);
    await expect(
      store.callback("synthetic-existing", [route]),
    ).resolves.toBeUndefined();
    await expect(
      store.callback("synthetic-new", [route]),
    ).rejects.toMatchObject({
      status: 503,
      code: "PAYMENT_CALLBACK_BUSY",
    });
    expect(
      Number(
        (
          await pool.query(
            "SELECT count(*) n FROM servinexa_payment_callback_jobs",
          )
        ).rows[0].n,
      ),
    ).toBe(1000);
    expect(provider.lookupReference).not.toHaveBeenCalled();
  });
  it.each(["pending", "unknown_merchant", "unknown_native"] as const)(
    "additively upgrades v1 %s records without rewriting metadata, keys or payment bytes",
    async (kind) => {
      if (kind !== "pending")
        vi.mocked(provider.create).mockRejectedValue(
          new Error("synthetic lost create"),
        );
      if (kind === "unknown_merchant") route.view.mode = "merchant_api";
      const payment = await service.create(
        developer(),
        app,
        connection,
        input(),
      );
      if (kind === "unknown_merchant")
        for (let count = 1; count < 101; count++) {
          now += 60;
          if (count === 100)
            await pool.query(
              "UPDATE servinexa_payment_budgets SET day_count=0",
            );
          await service.create(developer(), app, connection, input());
        }
      const original = (
        await pool.query(
          "SELECT digest,key_digest FROM servinexa_payments_metadata",
        )
      ).rows[0];
      const base = (await pool.query("SELECT current_schema() name")).rows[0]
        .name as string;
      const schema = "payment_upgrade_" + id();
      const client = await pool.connect();
      const query = client.query.bind(client);
      const isolated = {
        query,
        connect: async () => ({ query, release() {} }),
      } as unknown as Pool;
      const columns =
        "tenant_id,application_id,id,connection_id,request_id,request_digest,business_hash,binding,provider_namespace,provider_id_hash,state,payload,created_at,callback_received,check_count,check_claim,check_until";
      try {
        await query(`CREATE SCHEMA "${schema}"`);
        await query(`SET search_path="${schema}"`);
        await query(
          readFileSync(
            "apps/api/migrations/payments/0001_payments.sql",
            "utf8",
          ),
        );
        await query(
          "INSERT INTO servinexa_payments_metadata VALUES(true,$1,$2)",
          [original.digest, original.key_digest],
        );
        await query(
          `INSERT INTO servinexa_payments(${columns}) SELECT ${columns} FROM "${base}".servinexa_payments`,
        );
        const before = (
          await query("SELECT id,payload FROM servinexa_payments ORDER BY id")
        ).rows;
        await query("UPDATE servinexa_payments SET check_count=100");
        await provisionPaymentSchema(isolated, key, "payments-additive-uat-v2");
        await provisionPaymentSchema(isolated, key, "payments-additive-uat-v2");
        await verifyPaymentSchema(isolated, key);
        expect(
          (
            await query(
              "SELECT digest,key_digest FROM servinexa_payments_metadata",
            )
          ).rows[0],
        ).toEqual(original);
        const migrated = (
          await query(
            "SELECT id,payload,auto_check_at,created_at FROM servinexa_payments ORDER BY id",
          )
        ).rows;
        expect(migrated.map(({ id, payload }) => ({ id, payload }))).toEqual(
          before,
        );
        for (const row of migrated)
          expect(row.auto_check_at).toBe(
            kind === "pending"
              ? row.created_at
              : kind === "unknown_merchant"
                ? row.created_at + 30
                : null,
          );
        if (kind === "unknown_merchant") {
          await query(`CREATE TABLE studio_applications AS
          SELECT * FROM "${base}".studio_applications`);
          await query(`CREATE TABLE studio_audit
          (LIKE "${base}".studio_audit INCLUDING ALL)`);
          provider.findByReference = vi.fn<
            NonNullable<PaymentProvider["findByReference"]>
          >(async (_input, _reference, authorize) => {
            await authorize();
            return { ...created(), state: "paid" };
          });
          now += 30;
          const restarted = new PostgresPayments(
            isolated,
            key,
            () => now,
            revalidate,
          );
          expect(
            await new PaymentAutomation(
              restarted,
              [route],
              () => now,
            ).runOnce(),
          ).toBe(true);
          expect(provider.findByReference).toHaveBeenCalledOnce();
          expect(
            (
              await query(
                "SELECT count(*)::integer n FROM servinexa_payments WHERE state='paid'",
              )
            ).rows[0].n,
          ).toBe(1);
          expect(provider.create).toHaveBeenCalledTimes(101);
        }
        await query(
          "UPDATE servinexa_payments SET auto_check_at=NULL,auto_poll_count=24,auto_failures=10 WHERE id=$1",
          [payment.id],
        );
        await provisionPaymentSchema(isolated, key, "payments-additive-uat-v2");
        expect(
          (
            await query(
              "SELECT auto_check_at FROM servinexa_payments WHERE id=$1",
              [payment.id],
            )
          ).rows[0].auto_check_at,
        ).toBeNull();
      } finally {
        await query("RESET search_path");
        await query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        client.release();
      }
    },
  );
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
      provisionPaymentSchema(pool, randomBytes(32), "payments-additive-uat-v2"),
    ).rejects.toThrow();
  });
});

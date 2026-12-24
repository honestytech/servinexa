import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Pool, PoolClient } from "pg";
import { digest, MAKUTA_UAT_CALLBACK_PATH } from "@servinexa/contracts";
import { createApp } from "../../apps/api/src/app.js";
import type {
  ControlIdentity,
  CreatePayment,
  PaymentView,
} from "@servinexa/contracts";
import {
  makutaConfiguration,
  type MakutaConfiguration,
} from "../../apps/api/src/config/makuta.js";
import { createPayments } from "../../apps/api/src/bootstrap/payments.js";
import * as paymentReceipts from "../../apps/api/src/infrastructure/payment-receipts.js";
import type {
  PaymentContext,
  PaymentRecord,
  RegisteredPaymentRoute,
} from "../../apps/api/src/application/payment-service.js";

const doubles = vi.hoisted(() => ({
  construct: vi.fn(),
  store: {
    authorize: vi.fn(),
    assertDispatch: vi.fn(),
    page: vi.fn(),
    claim: vi.fn(),
    claimCheck: vi.fn(),
    finishCreate: vi.fn(),
    callback: vi.fn(),
  },
  prepare: vi.fn(),
  create: vi.fn(),
  verify: vi.fn(),
}));
vi.mock("../../apps/api/src/infrastructure/payment-store.js", () => ({
  PostgresPayments: class {
    constructor(...args: unknown[]) {
      doubles.construct(...args);
      return doubles.store;
    }
  },
}));
vi.mock("../../apps/api/src/infrastructure/makuta-provider.js", () => ({
  MakutaProvider: class {
    readonly realm = "makuta.uat";
    readonly binding = "synthetic-account-authority";
    readonly prepare = doubles.prepare;
    readonly create = doubles.create;
    readonly verify = doubles.verify;
  },
}));

const application = "a".repeat(32);
const connection = "b".repeat(32);
const payment = "c".repeat(32);
const actor: ControlIdentity = {
  actor_id: "synthetic-actor",
  tenant_id: "synthetic-tenant",
  role: "admin",
  development: false,
  production_allowed: false,
};
const input: CreatePayment = {
  request_id: "d".repeat(32),
  business_reference: "synthetic-order",
  operator: "DRC_MPESA",
  account_number: "243800000001",
  reason: "Synthetic payment",
  amount_minor: "100",
  currency: "USD",
  minor_unit_exponent: 2,
  confirmProviderCalls: true,
};
const view: PaymentView = {
  id: payment,
  mode: "servinexa_makuta",
  connection_id: connection,
  business_reference: input.business_reference,
  provider_reference: "synthetic-provider-reference",
  provider_transaction_id: "synthetic-provider-id",
  operator: input.operator,
  amount_minor: input.amount_minor,
  currency: input.currency,
  minor_unit_exponent: input.minor_unit_exponent,
  state: "pending",
  checkout_url: null,
  created_at: 110,
  checked_at: null,
  callback_received: false,
};
function configuration(
  accountApprovedAt: number,
  connectionApprovedAt: number,
): MakutaConfiguration {
  return {
    schema_version: 1,
    environment: "uat",
    makuta_account: {
      servinexa_merchant_reference: "synthetic-merchant",
      extension: "synthetic-extension",
      client_id: "synthetic-client",
      client_secret_file: "/synthetic/unread-secret",
      private_key_file: "/synthetic/unread-key",
      credential_revision: "synthetic-revision",
      auth_addresses: ["8.8.8.8"],
      gateway_addresses: ["1.1.1.1"],
      approval_reference: "synthetic-account-approval",
      approved_at: accountApprovedAt,
      expires_at: 200,
      servinexa_merchant_model_confirmed: true,
    },
    connections: [
      {
        id: connection,
        name: "Synthetic route",
        tenant_id: actor.tenant_id!,
        application_id: application,
        mode: "servinexa_makuta",
        operators: [input.operator],
        currencies: [
          {
            code: input.currency,
            minor_unit_exponent: input.minor_unit_exponent,
          },
        ],
        checkout_origins: ["https://dev-pg.makuta.cash"],
        approval_reference: "synthetic-route-approval",
        approved_at: connectionApprovedAt,
        expires_at: 300,
        uat_no_real_debit_confirmed: true,
      },
    ],
  };
}

describe("native payment approval-window composition", () => {
  it("keeps the durable completion hook when all recipient configurations are paused", async () => {
    const readiness = vi
      .fn()
      .mockResolvedValue({ rows: [{ installed: false }] });
    const composed = createPayments(
      { query: readiness } as unknown as Pool,
      configuration(100, 100),
      new Uint8Array(32).fill(1),
      () => 150,
      async () => {},
    );
    await composed.callbacks!.complete!(
      { scope: "ctob", txnId: "synthetic-provider-id", status: "TS" },
      "1.1.1.1",
    );
    const route = doubles.store.callback.mock
      .calls[0]![1][0] as RegisteredPaymentRoute;
    const scope = { route, application_id: application };
    const record: PaymentRecord = {
      input,
      view: { ...view, state: "paid" },
      owner_receipt: {
        provider: "makuta",
        account_reference: "synthetic-merchant",
        destination: "original-recipient-digest",
      },
    };
    const completed = doubles.construct.mock.calls[0]![4] as (
      client: PoolClient,
      context: PaymentContext,
      payment: PaymentRecord,
    ) => Promise<void>;
    const enqueue = vi
      .spyOn(paymentReceipts.PostgresPaymentReceipts.prototype, "enqueue")
      .mockResolvedValueOnce(undefined);
    try {
      const client = {} as PoolClient;
      await completed(client, scope, record);
      expect(enqueue).toHaveBeenCalledExactlyOnceWith(client, scope, record);
      await composed.verifyReceipts();
      expect(readiness).toHaveBeenCalledOnce();
      expect(readiness.mock.calls[0]![0]).toContain("to_regclass");
    } finally {
      enqueue.mockRestore();
    }
  });
  it("wires the documented final callback into the shared scoped journal", async () => {
    const composed = createPayments(
      {} as Pool,
      configuration(100, 100),
      new Uint8Array(32).fill(1),
      () => 150,
      async () => {},
    );
    const result = {
      scope: "ctob" as const,
      txnId: "synthetic-provider-id",
      status: "TS" as const,
    };
    await composed.callbacks!.complete!(result, "1.1.1.1");
    expect(doubles.store.callback).toHaveBeenCalledExactlyOnceWith(
      result.txnId,
      [
        expect.objectContaining({
          tenant_id: actor.tenant_id,
          application_id: application,
          callback_driven: true,
        }),
      ],
      undefined,
      "1.1.1.1",
      result,
    );
  });
  it("exposes the receiver-issued charge requirement without exposing protected receipt configuration", async () => {
    const config = configuration(100, 100);
    config.connections[0]!.receipt = {
      endpoint: "https://owner.example/api/v1/payments",
      addresses: ["8.8.8.8"],
      bearer_secret_file: "/protected/owner-receipt-secret",
      credential_revision: "owner-v1",
      provider: "makuta",
      account_reference: "synthetic-merchant",
    };
    const binding = vi
      .spyOn(paymentReceipts, "paymentReceiptBinding")
      .mockReturnValue("f".repeat(64));
    try {
      const { service } = createPayments(
        {} as Pool,
        config,
        new Uint8Array(32).fill(1),
        () => 150,
        async () => {},
      );
      const status = await service.status(actor, application);
      expect(status.connections[0]).toHaveProperty(
        "receipt_reference_required",
        true,
      );
      expect(JSON.stringify(status)).not.toMatch(
        /owner-receipt-secret|synthetic-merchant|owner\.example|bearer_secret_file/,
      );
    } finally {
      binding.mockRestore();
    }
  });
  it("accepts protected owner delivery configuration but rejects unapproved transport shapes", () => {
    const config = configuration(100, 100);
    const destination = {
      endpoint: "https://owner.example/api/v1/payments",
      addresses: ["8.8.8.8"],
      bearer_secret_file: "/protected/owner-receipt-secret",
      credential_revision: "owner-v1",
      provider: "makuta",
      account_reference: "synthetic-merchant",
    };
    config.connections[0]!.receipt = destination;
    expect(makutaConfiguration(config).connections[0]!.receipt).toEqual(
      destination,
    );
    for (const change of [
      { endpoint: "http://owner.example/payment-events" },
      { endpoint: "https://user:password@owner.example/payment-events" },
      { endpoint: "https://owner.example/payment-events?token=forbidden" },
      { bearer_secret_file: "relative-secret" },
      { bearer_secret_file: config.makuta_account!.client_secret_file },
      { bearer_secret_file: config.makuta_account!.private_key_file },
      { addresses: ["127.0.0.1"] },
      { provider: "bad provider" },
      { account_reference: "invalid/account" },
      { extra: "unsupported" },
    ]) {
      config.connections[0]!.receipt = { ...destination, ...change };
      expect(() => makutaConfiguration(config)).toThrow();
    }
    config.connections[0]!.receipt = destination;
    config.connections.push({
      ...config.connections[0]!,
      id: "c".repeat(32),
      mode: "merchant_api",
      endpoint: "https://merchant.example/payments",
      addresses: ["8.8.8.8"],
      bearer_secret_file: "/synthetic/other-provider-secret",
    });
    config.connections[0]!.receipt = {
      ...destination,
      bearer_secret_file: "/synthetic/other-provider-secret",
    };
    expect(() => makutaConfiguration(config)).toThrow();
  });
  beforeEach(() => {
    vi.resetAllMocks();
    doubles.store.page.mockResolvedValue({
      items: [view],
      total: 1,
      next_cursor: null,
    });
    doubles.store.claim.mockResolvedValue({
      replay: false,
      record: { input, view },
    });
    doubles.store.finishCreate.mockResolvedValue(view);
    doubles.prepare.mockReturnValue({ body: Buffer.from("{}") });
    doubles.create.mockResolvedValue({
      id: view.provider_transaction_id,
      state: "pending",
      checkout_url: null,
    });
  });

  it.each([undefined, false, true] as const)(
    "applies configured callback filtering %s through native HTTP composition",
    async (enabled) => {
      const config = configuration(100, 100);
      if (enabled !== undefined) config.callback_ip_filtering = enabled;
      if (enabled !== undefined) config.callback_addresses = ["8.8.8.8"];
      const { service, callbacks } = createPayments(
        {} as Pool,
        config,
        Buffer.alloc(32),
        () => 110,
        async () => {},
      );
      const app = createApp(undefined, {
        payments: service,
        paymentCallbacks: callbacks!,
      });
      try {
        for (const remoteAddress of ["1.1.1.1", "8.8.8.8"]) {
          const response = await app.inject({
            method: "POST",
            url: MAKUTA_UAT_CALLBACK_PATH,
            remoteAddress,
            payload: { txnId: "synthetic-txn" },
          });
          expect(response.statusCode).toBe(
            enabled && remoteAddress !== "8.8.8.8" ? 403 : 200,
          );
        }
        expect(doubles.store.callback).toHaveBeenCalledTimes(enabled ? 1 : 2);
        expect(doubles.create).not.toHaveBeenCalled();
        expect(doubles.verify).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    },
  );
  it("exposes the operator creation deadline without changing the existing route authority", async () => {
    const bindings: string[] = [];
    for (const seconds of [undefined, 90]) {
      const config = configuration(100, 100);
      if (seconds !== undefined)
        config.makuta_account!.create_timeout_seconds = seconds;
      const { service } = createPayments(
        {} as Pool,
        config,
        Buffer.alloc(32),
        () => 110,
        async () => {},
      );
      expect(
        (await service.status(actor, application)).connections[0]
          ?.create_timeout_seconds,
      ).toBe(seconds ?? 60);
      await service.create(actor, application, connection, input);
      bindings.push(doubles.store.claim.mock.calls.at(-1)![0].route.binding);
    }
    expect(bindings[1]).toBe(bindings[0]);
  });

  it("preserves legacy DEDUCT route authority while fencing an explicit customer-paid policy change", async () => {
    const bindings: string[] = [];
    for (const fee_mode of [undefined, "DEDUCT", "ADD"] as const) {
      const config = configuration(100, 100);
      if (fee_mode) config.connections[0]!.fee_mode = fee_mode;
      const { service } = createPayments(
        {} as Pool,
        config,
        Buffer.alloc(32),
        () => 110,
        async () => {},
      );
      expect(
        (await service.status(actor, application)).connections[0]?.fee_mode,
      ).toBe(fee_mode ?? "DEDUCT");
      await service.create(actor, application, connection, {
        ...input,
        ...(fee_mode === "ADD" ? { fee_mode } : {}),
      });
      bindings.push(doubles.store.claim.mock.calls.at(-1)![0].route.binding);
    }
    expect(bindings[0]).toBe(
      digest([
        "synthetic-account-authority",
        actor.tenant_id,
        application,
        connection,
        "servinexa_makuta",
      ]),
    );
    expect(bindings[1]).toBe(bindings[0]);
    expect(bindings[2]).not.toBe(bindings[0]);
  });

  it.each([
    { accountApprovedAt: 110, connectionApprovedAt: 100 },
    { accountApprovedAt: 100, connectionApprovedAt: 110 },
  ])(
    "waits for both approvals before claiming: %j",
    async ({ accountApprovedAt, connectionApprovedAt }) => {
      let now = 105;
      const { service } = createPayments(
        {} as Pool,
        configuration(accountApprovedAt, connectionApprovedAt),
        Buffer.alloc(32),
        () => now,
        async () => {},
      );
      expect(
        (await service.status(actor, application)).connections,
      ).toHaveLength(1);
      expect(
        (await service.status(actor, application)).connections[0]?.approved_at,
      ).toBe(110);
      expect(
        (await service.page(actor, application, connection)).items,
      ).toEqual([view]);
      await expect(
        service.create(actor, application, connection, input),
      ).rejects.toMatchObject({
        status: 403,
        code: "PAYMENT_ROUTE_NOT_ACTIVE",
      });
      await expect(
        service.verify(actor, application, connection, payment, {
          request_id: "e".repeat(32),
          confirmProviderCalls: true,
        }),
      ).rejects.toMatchObject({
        status: 403,
        code: "PAYMENT_ROUTE_NOT_ACTIVE",
      });
      expect(doubles.store.claim).not.toHaveBeenCalled();
      expect(doubles.store.claimCheck).not.toHaveBeenCalled();
      expect(doubles.prepare).not.toHaveBeenCalled();
      expect(doubles.create).not.toHaveBeenCalled();
      expect(doubles.verify).not.toHaveBeenCalled();

      now = 110;
      await expect(
        service.create(actor, application, connection, input),
      ).resolves.toEqual(view);
      expect(doubles.store.claim).toHaveBeenCalledOnce();
      expect(doubles.create).toHaveBeenCalledOnce();
      expect(doubles.store.claim.mock.calls[0]![0].route.approved_at).toBe(110);

      now = 200;
      await expect(
        service.create(actor, application, connection, input),
      ).rejects.toMatchObject({
        status: 403,
        code: "PAYMENT_ROUTE_EXPIRED",
      });
      expect(doubles.store.claim).toHaveBeenCalledOnce();
      expect(doubles.create).toHaveBeenCalledOnce();
    },
  );
});

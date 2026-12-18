import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  chmodSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { channel } from "node:diagnostics_channel";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreatePayment } from "@servinexa/contracts";
import { MerchantPaymentProvider } from "../../apps/api/src/infrastructure/merchant-payment-provider.js";
import {
  makuta,
  makutaConfiguration,
  protectedPaymentFile,
  type PaymentConnection,
} from "../../apps/api/src/config/makuta.js";
import {
  paymentDecimal,
  paymentInput,
  paymentMinor,
  PaymentNotDispatched,
} from "../../apps/api/src/application/payments.js";
import type { PinnedTransport } from "../../apps/api/src/infrastructure/http-egress.js";

type MerchantConnection = Extract<PaymentConnection, { mode: "merchant_api" }>;
const input = (): CreatePayment => ({
  request_id: "a".repeat(32),
  business_reference: "synthetic-invoice",
  operator: "mobile",
  account_number: "+243810000000",
  reason: "Synthetic test",
  amount_minor: "999999999999999999",
  currency: "CDF",
  minor_unit_exponent: 2,
  confirmProviderCalls: true,
});
let directory: string, route: MerchantConnection;
const reply = (change: Record<string, unknown> = {}) => ({
  status: 200,
  headers: {},
  payload: Buffer.from(
    JSON.stringify({
      schema_version: 1,
      id: "merchant-txn",
      reference: "reference",
      amount_minor: input().amount_minor,
      currency: "CDF",
      minor_unit_exponent: 2,
      fee_mode: "DEDUCT",
      amount_debited_minor: input().amount_minor,
      fee_minor: "0",
      amount_credited_minor: input().amount_minor,
      state: "paid",
      checkout_url: "https://checkout.merchant.example/session/1",
      otp: "never-return-this",
      message: "private-provider-message",
      ...change,
    }),
  ),
});
beforeEach(() => {
  directory = realpathSync(
    mkdtempSync(join(tmpdir(), "servinexa-merchant-payment-")),
  );
  chmodSync(directory, 0o700);
  const file = join(directory, "credential");
  writeFileSync(file, "synthetic-merchant-bearer-credential", {
    mode: 0o600,
    flag: "wx",
  });
  route = {
    id: "b".repeat(32),
    name: "Synthetic merchant",
    mode: "merchant_api",
    tenant_id: "owned",
    application_id: "c".repeat(32),
    endpoint: "https://merchant.example/api/payments",
    addresses: ["8.8.8.8"],
    bearer_secret_file: file,
    checkout_origins: ["https://checkout.merchant.example"],
    currencies: [{ code: "CDF", minor_unit_exponent: 2 }],
    operators: ["mobile"],
    approval_reference: "synthetic-fixture",
    approved_at: 1000,
    expires_at: 2000,
    uat_no_real_debit_confirmed: true,
  };
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));
describe("merchant-owned API payment route", () => {
  it("accepts an ADD debit carry digit but rejects fees or debits beyond their bounded exact sum", async () => {
    const payment = { ...input(), fee_mode: "ADD" as const };
    const facts = {
      fee_mode: "ADD",
      fee_minor: "1",
      amount_debited_minor: "1000000000000000000",
      amount_credited_minor: payment.amount_minor,
    };
    const request = vi.fn<PinnedTransport["request"]>(async () => reply(facts));
    const provider = new MerchantPaymentProvider(
      { ...route, fee_mode: "ADD" },
      () => 1100,
      { request },
    );
    expect(
      await provider.create(
        provider.prepare(payment, "reference"),
        payment,
        "reference",
        async () => {},
      ),
    ).toMatchObject({ state: "pending" });
    expect(
      await provider.verify(
        "merchant-txn",
        payment,
        "reference",
        async () => {},
      ),
    ).toMatchObject({ state: "paid" });
    for (const change of [
      {
        fee_minor: "1000000000000000000",
        amount_debited_minor: "1999999999999999999",
      },
      { amount_debited_minor: "10000000000000000000" },
      { amount_debited_minor: "1000000000000000001" },
    ]) {
      request.mockResolvedValueOnce(reply({ ...facts, ...change }));
      await expect(
        provider.verify("merchant-txn", payment, "reference", async () => {}),
      ).rejects.toThrow();
    }
  });
  it("supports explicitly configured customer-paid fees with exact independent balance checks", async () => {
    const request = vi.fn<PinnedTransport["request"]>(async () =>
      reply({
        fee_mode: "ADD",
        amount_debited_minor: "10025",
        fee_minor: "25",
        amount_credited_minor: "10000",
        amount_minor: "10000",
      }),
    );
    const provider = new MerchantPaymentProvider(
      { ...route, fee_mode: "ADD" },
      () => 1100,
      { request },
    );
    const payment = {
      ...input(),
      amount_minor: "10000",
      fee_mode: "ADD" as const,
    };
    const prepared = provider.prepare(payment, "reference");
    expect(JSON.parse(prepared.body.toString()).fee_mode).toBe("ADD");
    expect(
      await provider.create(prepared, payment, "reference", async () => {}),
    ).toMatchObject({ state: "pending" });
    expect(
      await provider.verify(
        "merchant-txn",
        payment,
        "reference",
        async () => {},
      ),
    ).toMatchObject({ state: "paid" });
    for (const change of [
      { amount_debited_minor: "10026" },
      { amount_credited_minor: "9999" },
      { fee_mode: "DEDUCT" },
    ]) {
      request.mockResolvedValueOnce(
        reply({
          fee_mode: "ADD",
          amount_debited_minor: "10025",
          fee_minor: "25",
          amount_credited_minor: "10000",
          amount_minor: "10000",
          ...change,
        }),
      );
      await expect(
        provider.verify("merchant-txn", payment, "reference", async () => {}),
      ).rejects.toThrow();
    }
    expect(() =>
      provider.prepare({ ...payment, fee_mode: "DEDUCT" }, "reference"),
    ).toThrow();
  });
  it("forwards exact minor units to the merchant API, not MAKUTA, and requires independent verification", async () => {
    const request = vi.fn<PinnedTransport["request"]>(async () => reply()),
      authorize = vi.fn(async () => {});
    const provider = new MerchantPaymentProvider(route, () => 1100, {
      request,
    });
    const prepared = provider.prepare(input(), "reference");
    const result = await provider.create(
      prepared,
      input(),
      "reference",
      authorize,
    );
    expect(result).toEqual({
      id: "merchant-txn",
      state: "pending",
      checkout_url: "https://checkout.merchant.example/session/1",
    });
    expect(JSON.parse(prepared.body.toString())).toMatchObject({
      amount_minor: "999999999999999999",
      reference: "reference",
      fee_mode: "DEDUCT",
    });
    expect(request.mock.calls[0]?.[1]).toMatchObject({
      url: "https://merchant.example/api/payments",
      method: "POST",
      headers: { authorization: "Bearer synthetic-merchant-bearer-credential" },
    });
    expect(
      await provider.verify("merchant-txn", input(), "reference", authorize),
    ).toMatchObject({ state: "paid" });
    expect(request.mock.calls[1]?.[1]).toMatchObject({
      url: "https://merchant.example/api/payments/merchant-txn",
      method: "GET",
    });
    expect(authorize).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(result)).not.toMatch(
      /never-return|private-provider|credential|account_number/,
    );
  });
  it("recovers a lost creation through authenticated reference GET and validates immutable payment facts", async () => {
    const request = vi.fn<PinnedTransport["request"]>(async () => reply());
    const authorize = vi.fn(async () => {});
    const provider = new MerchantPaymentProvider(route, () => 1100, {
      request,
    });
    expect(
      await provider.findByReference(input(), "reference", authorize),
    ).toMatchObject({
      id: "merchant-txn",
      state: "paid",
    });
    expect(request.mock.calls[0]?.[1]).toMatchObject({
      method: "GET",
      url: "https://merchant.example/api/payments/by-reference/reference",
      headers: { authorization: "Bearer synthetic-merchant-bearer-credential" },
    });
    expect(authorize).toHaveBeenCalledOnce();
    request.mockResolvedValueOnce(reply({ reference: "another-reference" }));
    await expect(
      provider.findByReference(input(), "reference", authorize),
    ).rejects.toThrow();
    request.mockClear();
    await expect(
      provider.findByReference(input(), "reference", async () => {
        throw new Error("synthetic revoked authority");
      }),
    ).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
  it.each([
    { reference: "other" },
    { currency: "USD" },
    { amount_minor: "1" },
    { minor_unit_exponent: 0 },
    { fee_mode: "ADD" },
    { amount_debited_minor: "1000000000000000000" },
    { state: "TS" },
    { id: "../../other" },
    { checkout_url: "https://checkout.merchant.example.evil/session" },
  ])(
    "rejects mismatched payment facts or unapproved checkout URLs: %j",
    async (change) => {
      const request = vi.fn(async () => reply(change));
      const provider = new MerchantPaymentProvider(route, () => 1100, {
        request,
      });
      await expect(
        provider.create(
          provider.prepare(input(), "reference"),
          input(),
          "reference",
          async () => {},
        ),
      ).rejects.toThrow();
      expect(request).toHaveBeenCalledTimes(1);
    },
  );
  it("allows merchant-defined operators to omit email, including a native-looking identifier", async () => {
    const request = vi.fn(async () => reply());
    const merchantInput = paymentInput({
      ...input(),
      operator: "DRC_VISA_CNP",
    });
    const provider = new MerchantPaymentProvider(
      { ...route, operators: ["DRC_VISA_CNP"] },
      () => 1100,
      { request },
    );
    const prepared = provider.prepare(merchantInput, "reference");
    expect(JSON.parse(prepared.body.toString())).not.toHaveProperty("email");
    await expect(
      provider.create(prepared, merchantInput, "reference", async () => {}),
    ).resolves.toMatchObject({ state: "pending" });
  });
  it.each([
    { fee_minor: undefined },
    { amount_credited_minor: undefined },
    { fee_minor: "-1" },
    { fee_minor: "0.01" },
    { fee_minor: "1" },
    { amount_credited_minor: "999999999999999998" },
    { fee_minor: "1000000000000000000", amount_credited_minor: "0" },
  ])("rejects unverifiable merchant deductions: %j", async (change) => {
    const provider = new MerchantPaymentProvider(route, () => 1100, {
      request: vi.fn(async () => reply(change)),
    });
    await expect(
      provider.verify("merchant-txn", input(), "reference", async () => {}),
    ).rejects.toThrow("deductions");
  });
  it("verifies merchant fee and net amounts without losing large integer precision", async () => {
    const provider = new MerchantPaymentProvider(route, () => 1100, {
      request: vi.fn(async () =>
        reply({
          fee_minor: "123",
          amount_credited_minor: "999999999999999876",
        }),
      ),
    });
    expect(
      await provider.verify(
        "merchant-txn",
        input(),
        "reference",
        async () => {},
      ),
    ).toMatchObject({ state: "paid" });
  });
  it.each(["before_create", "after_authorize"])(
    "proves no dispatch when approval expires %s",
    async (phase) => {
      let now = 1100;
      const request = vi.fn(async () => reply());
      const provider = new MerchantPaymentProvider(route, () => now, {
        request,
      });
      const prepared = provider.prepare(input(), "reference");
      if (phase === "before_create") now = route.expires_at;
      await expect(
        provider.create(prepared, input(), "reference", async () => {
          now = route.expires_at;
        }),
      ).rejects.toBeInstanceOf(PaymentNotDispatched);
      expect(request).not.toHaveBeenCalled();
    },
  );
  it("proves no dispatch when a private-transport preflight is rejected", async () => {
    const request = vi.fn(async () => reply());
    const provider = new MerchantPaymentProvider(route, () => 1100, {
      request,
    });
    const prepared = provider.prepare(input(), "reference");
    const instrument = channel("http.client.request.start"),
      subscriber = () => {};
    try {
      await expect(
        provider.create(prepared, input(), "reference", async () => {
          instrument.subscribe(subscriber);
        }),
      ).rejects.toBeInstanceOf(PaymentNotDispatched);
      expect(request).not.toHaveBeenCalled();
    } finally {
      instrument.unsubscribe(subscriber);
    }
  });
  it("does not retry unknown writes or dispatch after authorization expiry", async () => {
    const request = vi.fn(async () => {
      throw new Error("synthetic transport timeout");
    });
    const provider = new MerchantPaymentProvider(route, () => 1100, {
      request,
    });
    await expect(
      provider.create(
        provider.prepare(input(), "reference"),
        input(),
        "reference",
        async () => {},
      ),
    ).rejects.not.toBeInstanceOf(PaymentNotDispatched);
    expect(request).toHaveBeenCalledTimes(1);
    request.mockClear();
    await expect(
      provider.create(
        provider.prepare(input(), "reference"),
        input(),
        "reference",
        async () => {
          throw new Error();
        },
      ),
    ).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
  it("rejects redirects, modified prepared requests and expired approvals", async () => {
    const request = vi.fn(async () => ({ ...reply(), status: 302 }));
    const provider = new MerchantPaymentProvider(route, () => 1100, {
      request,
    });
    await expect(
      provider.create(
        provider.prepare(input(), "reference"),
        input(),
        "reference",
        async () => {},
      ),
    ).rejects.toThrow();
    await expect(
      provider.create(
        { body: Buffer.from("{}") },
        input(),
        "reference",
        async () => {},
      ),
    ).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
    expect(() =>
      new MerchantPaymentProvider(route, () => 2000, { request }).prepare(
        input(),
        "reference",
      ),
    ).toThrow();
  });
});
describe("disabled-by-default, operator-approved UAT configuration", () => {
  const configuration = () => ({
    schema_version: 1,
    environment: "uat",
    makuta_account: null,
    connections: [route],
  });
  it("never enables from the credential handoff alone or accepts production mode", () => {
    expect(
      makuta({ SERVINEXA_MAKUTA_CONFIG_FILE: "account.json" }),
    ).toBeUndefined();
    expect(() => makuta({ SERVINEXA_MAKUTA: "production" })).toThrow();
    expect(makutaConfiguration(configuration()).connections[0]).toEqual(route);
    expect(() =>
      makutaConfiguration({ ...configuration(), environment: "production" }),
    ).toThrow();
  });
  it.each([
    { mode: "servinexa_makuta" },
    { uat_no_real_debit_confirmed: false },
    { endpoint: "http://merchant.example/pay" },
    { endpoint: "https://user:pass@merchant.example/pay" },
    { endpoint: "https://merchant.example/pay?token=private" },
    { addresses: ["127.0.0.1"] },
    { expires_at: 10000000 },
    { merchant_reference: "customer-supplied-extra-field" },
    { fee_mode: "UNSUPPORTED" },
  ])(
    "rejects missing authority, extra credentials and unsafe transport: %j",
    (change) => {
      expect(() =>
        makutaConfiguration({
          ...configuration(),
          connections: [{ ...route, ...change }],
        }),
      ).toThrow();
    },
  );
  it("requires a protected regular file inside a private directory", () => {
    expect(protectedPaymentFile(route.bearer_secret_file)).toContain(
      "synthetic-merchant",
    );
    chmodSync(route.bearer_secret_file, 0o644);
    expect(() => protectedPaymentFile(route.bearer_secret_file)).toThrow();
    chmodSync(route.bearer_secret_file, 0o600);
    chmodSync(directory, 0o755);
    expect(() => protectedPaymentFile(route.bearer_secret_file)).toThrow();
  });
  it("requires an explicit filtering choice for populated legacy lists without changing the unrestricted default", () => {
    const legacy = {
      ...configuration(),
      callback_addresses: ["8.8.8.8"],
      callback_proxy_addresses: ["172.17.0.1"],
    };
    expect(() => makutaConfiguration(legacy)).toThrow();
    expect(
      makutaConfiguration(configuration()).callback_ip_filtering ?? false,
    ).toBe(false);
    expect(
      makutaConfiguration({ ...legacy, callback_ip_filtering: false }),
    ).toEqual({
      ...legacy,
      callback_ip_filtering: false,
    });
    expect(
      makutaConfiguration({
        ...legacy,
        callback_ip_filtering: true,
      }).callback_ip_filtering,
    ).toBe(true);
    expect(() =>
      makutaConfiguration({
        ...configuration(),
        callback_ip_filtering: false,
        callback_addresses: [],
        callback_proxy_addresses: [],
      }),
    ).not.toThrow();
  });
  it.each([
    { callback_ip_filtering: "false" },
    { callback_ip_filtering: null },
    { callback_ip_filtering: true },
    { callback_ip_filtering: true, callback_addresses: [] },
    { callback_ip_filtering: true, callback_addresses: ["127.0.0.1"] },
    { callback_addresses: ["8.8.8.0/24"] },
    { callback_addresses: "8.8.8.8" },
    { callback_addresses: Array(17).fill("8.8.8.8") },
    { callback_proxy_addresses: ["8.8.8.8"] },
    { callback_proxy_addresses: ["172.17.0.0/16"] },
    { callback_proxy_addresses: null },
    { callback_proxy_addresses: ["127.0.0.1"] },
    { callback_proxy_addresses: Array(5).fill("172.17.0.1") },
  ])(
    "rejects ambiguous or unsafe callback filtering configuration: %j",
    (change) => {
      expect(() =>
        makutaConfiguration({ ...configuration(), ...change }),
      ).toThrow();
    },
  );
  it("accepts per-connection fee policies without requiring a policy on legacy routes", () => {
    for (const fee_mode of ["DEDUCT", "ADD"] as const)
      expect(
        makutaConfiguration({
          ...configuration(),
          connections: [{ ...route, fee_mode }],
        }).connections[0]?.fee_mode,
      ).toBe(fee_mode);
    expect(
      makutaConfiguration(configuration()).connections[0]?.fee_mode,
    ).toBeUndefined();
  });
});
describe("generic exact monetary inputs", () => {
  it.each(["0e-8", "0.0000e-20", "0e99"])(
    "accepts an exact zero fee %s",
    (source) => {
      expect(paymentMinor(source, 2)).toBe("0");
    },
  );
  it.each([
    ["1", 2, "0.01"],
    ["999999999999999999", 2, "9999999999999999.99"],
    ["120", 0, "120"],
  ])(
    "serializes minor units without floating-point rounding",
    (amount_minor, minor_unit_exponent, expected) => {
      expect(
        paymentDecimal({ ...input(), amount_minor, minor_unit_exponent }),
      ).toBe(expected);
      expect(paymentMinor(expected, minor_unit_exponent)).toBe(amount_minor);
    },
  );
  it.each(["-1", "1.001", "0.00001", "1e-8", "9999999999999999999"])(
    "rejects nonrepresentable amounts: %s",
    (source) => {
      expect(() => paymentMinor(source, 2)).toThrow();
    },
  );
  it("rejects extra financial authority and card/PIN field inputs", () => {
    expect(() => paymentInput({ ...input(), tenant_id: "other" })).toThrow();
    expect(() => paymentInput({ ...input(), pin: "1234" })).toThrow();
    expect(() =>
      paymentInput({ ...input(), account_number: "4111111111111111" }),
    ).toThrow();
  });
  it.each(["378282246310005", "+378282246310005", "4222222222222"])(
    "rejects card-like synthetic phone input %s",
    (account_number) => {
      expect(() => paymentInput({ ...input(), account_number })).toThrow();
    },
  );
  it.each(["+243810000000", "243810000000", "+33123456789", "378282246310004"])(
    "accepts phone input outside the conservative card-like policy: %s",
    (account_number) => {
      expect(paymentInput({ ...input(), account_number }).account_number).toBe(
        account_number,
      );
    },
  );
});

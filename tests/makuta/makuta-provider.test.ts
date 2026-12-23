import { afterAll, describe, expect, it, vi } from "vitest";
import {
  constants,
  generateKeyPairSync,
  randomUUID,
  verify,
} from "node:crypto";
import {
  chmodSync,
  linkSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { channel } from "node:diagnostics_channel";
import type { CreatePayment } from "@servinexa/contracts";
import {
  PaymentNotDispatched,
  type PaymentProviderDiagnostic,
} from "../../apps/api/src/application/payments.js";
import { ControlRejected } from "../../apps/api/src/application/control-policy.js";
import type {
  MakutaAccount,
  PaymentConnection,
} from "../../apps/api/src/config/makuta.js";
import { MakutaProvider } from "../../apps/api/src/infrastructure/makuta-provider.js";
import { HttpResponseRejected } from "../../apps/api/src/infrastructure/http-egress.js";
import type {
  EgressPolicy,
  HttpReply,
  PinnedTransport,
} from "../../apps/api/src/infrastructure/http-egress.js";
import type { PreparedRequest } from "../../apps/api/src/application/connectors.js";
import {
  parsePaymentResponse,
  safePaymentUrl,
} from "../../apps/api/src/infrastructure/payment-wire.js";

const directory = resolve("tests/makuta", `.provider-${randomUUID()}`);
mkdirSync(directory, { mode: 0o700 });
afterAll(() => rmSync(directory, { recursive: true, force: true }));
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const privateFile = join(directory, "synthetic-private.pem");
const secretFile = join(directory, "synthetic-secret");
writeFileSync(
  privateFile,
  keys.privateKey.export({ type: "pkcs8", format: "pem" }),
  { mode: 0o600 },
);
writeFileSync(secretFile, "synthetic-client-secret\n", { mode: 0o600 });
const now = 1780000000;
const account: MakutaAccount = {
  servinexa_merchant_reference: "servinexa-fixture",
  extension: "extension-fixture",
  client_id: "client-fixture",
  client_secret_file: secretFile,
  private_key_file: privateFile,
  credential_revision: "revision-1",
  auth_addresses: ["8.8.8.8"],
  gateway_addresses: ["1.1.1.1"],
  approval_reference: "account-approval",
  approved_at: now - 60,
  expires_at: now + 60,
  servinexa_merchant_model_confirmed: true,
};
const connection: PaymentConnection = {
  id: "a".repeat(32),
  name: "Synthetic route",
  tenant_id: "synthetic-tenant",
  application_id: "b".repeat(32),
  mode: "servinexa_makuta",
  operators: ["DRC_MPESA", "DRC_VISA_CNP"],
  currencies: [{ code: "USD", minor_unit_exponent: 2 }],
  checkout_origins: ["https://dev-pg.makuta.cash"],
  approval_reference: "route-approval",
  approved_at: now - 60,
  expires_at: now + 60,
  uat_no_real_debit_confirmed: true,
};
const input: CreatePayment = {
  request_id: "c".repeat(32),
  business_reference: "order-1",
  operator: "DRC_MPESA",
  account_number: "243800000001",
  reason: "SyntheticPayment",
  amount_minor: "999999999999999999",
  currency: "USD",
  minor_unit_exponent: 2,
  confirmProviderCalls: true,
};
const reference = "immutable-reference";
const providerId = "opaque:txn-1";
function response(changes: Record<string, unknown> = {}) {
  return {
    id: providerId,
    thirdPartyReference: reference,
    feeMode: "DEDUCT",
    currency: "USD",
    amount: "9999999999999999.99",
    amountDebited: "9999999999999999.99",
    totalFee: "0.01",
    amountCredited: "9999999999999999.98",
    url: "https://dev-pg.makuta.cash/process/checkout?token=synthetic",
    qr: "never-expose-qr",
    otp: "never-expose-otp",
    message: "never-expose-message",
    status: "TS",
    ...changes,
  };
}
function reply(value: unknown, status = 200): HttpReply {
  return {
    status,
    headers: { "content-type": "application/json" },
    payload: Buffer.from(
      typeof value === "string" ? value : JSON.stringify(value),
    ),
  };
}
type Call = {
  policy: EgressPolicy;
  request: PreparedRequest;
  signal: AbortSignal;
  limit: number;
};
function fixture(
  output: HttpReply = reply(response()),
  clock = () => now,
  configuredAccount = account,
  configuredConnection = connection,
) {
  const calls: Call[] = [];
  const transport: Pick<PinnedTransport, "request"> = {
    async request(
      policy,
      request,
      limit,
      signal,
      _policy,
      _statuses,
      _response,
      _dispatch,
      authorizeDispatch,
    ) {
      await authorizeDispatch?.();
      calls.push({ policy, request, limit, signal });
      return calls.length % 2
        ? reply({ access_token: "synthetic-token", token_type: "Bearer" })
        : output;
    },
  };
  const provider = new MakutaProvider(
    configuredAccount,
    configuredConnection,
    clock,
    transport,
  );
  return { provider, calls, transport };
}

describe("native MAKUTA adapter", () => {
  it.each(["verify", "lookupReference"] as const)(
    "fences %s after connection setup when callback takeover supersedes its authorization",
    async (operation) => {
      const { provider, transport, calls } = fixture();
      const request = transport.request.bind(transport);
      let active = true;
      vi.spyOn(transport, "request").mockImplementation(async (...args) => {
        if (args[1].method === "GET") active = false;
        return request(...args);
      });
      const authorize = vi.fn(async () => {
        if (!active) throw new Error("Synthetic callback takeover");
      });
      await expect(
        operation === "verify"
          ? provider.verify(providerId, input, reference, authorize)
          : provider.lookupReference(providerId, authorize),
      ).rejects.toThrow();
      expect(authorize).toHaveBeenCalledTimes(2);
      expect(calls.map((call) => call.request.method)).toEqual(["POST"]);
      expect(calls[0]!.request.url).toContain("/oauth2/token");
    },
  );
  it.each([
    "",
    "Rent payment",
    "Rent-1",
    "Rent_1",
    "Rent:1",
    "Renté1",
    "Rent1\n",
    "a".repeat(161),
  ])(
    "rejects a non-alphanumeric reason before any provider call: %j",
    (reason) => {
      const { provider, calls } = fixture();
      expect(() => provider.prepare({ ...input, reason }, reference)).toThrow(
        expect.objectContaining({
          status: 422,
          code: "PAYMENT_INPUT_INVALID",
        }),
      );
      expect(calls).toHaveLength(0);
    },
  );
  it.each(["RentPayment2026", "a".repeat(160)])(
    "preserves a valid alphanumeric reason unchanged",
    (reason) => {
      const { provider, calls } = fixture();
      const prepared = provider.prepare({ ...input, reason }, reference);
      expect(JSON.parse(prepared.body.toString()).reason).toBe(reason);
      expect(calls).toHaveLength(0);
    },
  );
  it("preserves received HTTP metadata when the body stalls past the provider deadline without resending", async () => {
    vi.useFakeTimers();
    try {
      const { provider, transport } = fixture();
      const request = vi
        .spyOn(transport, "request")
        .mockResolvedValueOnce(
          reply({ access_token: "synthetic-token", token_type: "Bearer" }),
        )
        .mockImplementationOnce(
          async (
            _policy,
            _request,
            _limit,
            _signal,
            _certificate,
            _statuses,
            onResponse,
          ) => {
            onResponse?.({
              status: 200,
              headers: {
                "x-request-id": "12345678-1234-1234-1234-123456789abc",
              },
            });
            return new Promise<HttpReply>(() => {});
          },
        );
      const diagnostics: PaymentProviderDiagnostic[] = [];
      const rejected = expect(
        provider.create(
          provider.prepare(input, reference),
          input,
          reference,
          undefined,
          (value) => diagnostics.push(value),
        ),
      ).rejects.toThrow("Payment provider outcome unknown");
      await vi.advanceTimersByTimeAsync(60000);
      await rejected;
      expect(diagnostics.slice(-2)).toEqual([
        {
          stage: "create",
          code: "HTTP_RESPONSE_RECEIVED",
          http_status: 200,
          observed_at: now,
          correlation_id: "12345678-1234-1234-1234-123456789abc",
        },
        {
          stage: "create",
          code: "TIMEOUT",
          http_status: 200,
          observed_at: now,
          correlation_id: "12345678-1234-1234-1234-123456789abc",
        },
      ]);
      expect(request).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it.each(["create", "verify"] as const)(
    "never retains UUID bearer tokens echoed by OAuth or %s correlation headers",
    async (stage) => {
      const token = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
      const safe = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
      const { provider, transport } = fixture();
      const oauth = reply({ access_token: token, token_type: "Bearer" });
      oauth.headers = { ...oauth.headers, "x-request-id": token };
      const output = reply(response());
      output.headers = {
        ...output.headers,
        "x-request-id": token,
        "x-correlation-id": safe,
      };
      vi.spyOn(transport, "request")
        .mockResolvedValueOnce(oauth)
        .mockResolvedValueOnce(output);
      const diagnostics: PaymentProviderDiagnostic[] = [];
      const observe = (value: PaymentProviderDiagnostic) => {
        diagnostics.push(value);
      };
      if (stage === "create")
        await provider.create(
          provider.prepare(input, reference),
          input,
          reference,
          undefined,
          observe,
        );
      else
        await provider.verify(providerId, input, reference, undefined, observe);
      expect(JSON.stringify(diagnostics)).not.toContain(token);
      expect(diagnostics.at(-1)).toMatchObject({
        stage,
        http_status: 200,
        correlation_id: safe,
      });
      expect(
        diagnostics
          .filter((value) => value.stage === "oauth")
          .every((value) => value.correlation_id === undefined),
      ).toBe(true);
    },
  );
  it("preserves bounded HTTP evidence from rejected transport responses without treating them as successful payments", async () => {
    const { provider, transport } = fixture();
    vi.spyOn(transport, "request")
      .mockResolvedValueOnce(
        reply({ access_token: "synthetic-token", token_type: "Bearer" }),
      )
      .mockRejectedValueOnce(
        new HttpResponseRejected("IncompleteResponse", {
          status: 200,
          headers: { "x-request-id": "12345678-1234-1234-1234-123456789abc" },
        }),
      );
    const diagnostics: PaymentProviderDiagnostic[] = [];
    await expect(
      provider.create(
        provider.prepare(input, reference),
        input,
        reference,
        undefined,
        (value) => diagnostics.push(value),
      ),
    ).rejects.toThrow("Payment provider outcome unknown");
    expect(diagnostics.slice(-2)).toEqual([
      {
        stage: "create",
        code: "HTTP_RESPONSE_RECEIVED",
        http_status: 200,
        observed_at: now,
        correlation_id: "12345678-1234-1234-1234-123456789abc",
      },
      {
        stage: "create",
        code: "RESPONSE_FORMAT_REJECTED",
        http_status: 200,
        observed_at: now,
        correlation_id: "12345678-1234-1234-1234-123456789abc",
      },
    ]);
  });
  it("records rejected HTTP responses and safe correlation without retaining provider payloads or credentials", async () => {
    const output = reply(
      {
        message: "private-provider-message",
        accountNumber: input.account_number,
        access_token: "private-provider-token",
      },
      400,
    );
    output.headers = {
      ...output.headers,
      "x-request-id": "12345678-1234-1234-1234-123456789abc",
      "set-cookie": "private-cookie",
    };
    const { provider } = fixture(output);
    const diagnostics: PaymentProviderDiagnostic[] = [];
    await expect(
      provider.create(
        provider.prepare(input, reference),
        input,
        reference,
        undefined,
        (value) => diagnostics.push(value),
      ),
    ).rejects.toThrow("Payment provider outcome unknown");
    expect(diagnostics).toContainEqual({
      stage: "create",
      code: "HTTP_RESPONSE_RECEIVED",
      observed_at: now,
      http_status: 400,
      correlation_id: "12345678-1234-1234-1234-123456789abc",
    });
    expect(diagnostics.at(-1)).toMatchObject({
      stage: "create",
      code: "HTTP_STATUS_REJECTED",
      http_status: 400,
    });
    for (const secret of [
      "private-provider-message",
      "private-provider-token",
      "private-cookie",
      "synthetic-token",
      "synthetic-client-secret",
      input.account_number,
    ])
      expect(JSON.stringify(diagnostics)).not.toContain(secret);
  });
  it("distinguishes a received but invalid payment response from a transport failure", async () => {
    const { provider } = fixture(reply(response({ feeMode: "ADD" })));
    const diagnostics: PaymentProviderDiagnostic[] = [];
    await expect(
      provider.create(
        provider.prepare(input, reference),
        input,
        reference,
        undefined,
        (value) => diagnostics.push(value),
      ),
    ).rejects.toThrow("Payment provider outcome unknown");
    expect(diagnostics).toContainEqual({
      stage: "create",
      code: "HTTP_RESPONSE_RECEIVED",
      observed_at: now,
      http_status: 200,
    });
    expect(diagnostics.at(-1)?.code).toBe("PAYMENT_RESPONSE_REJECTED");
    expect(diagnostics.at(-1)?.validation_issues).toEqual([
      "FEE_MODE_MISMATCH",
    ]);
    expect(JSON.stringify(diagnostics)).not.toContain("never-expose");
  });
  it("retains financial evidence and a specific reason when a valid JSON status object shadows conversion methods", async () => {
    const { provider, calls } = fixture(
      reply(
        response({
          status: { toString: null, valueOf: null },
        }),
      ),
    );
    const diagnostics: PaymentProviderDiagnostic[] = [];
    const retain = vi.fn();
    await expect(
      provider.create(
        provider.prepare(input, reference),
        input,
        reference,
        undefined,
        (event) => diagnostics.push(event),
        retain,
      ),
    ).rejects.toThrow("Payment provider outcome unknown");
    expect(diagnostics.at(-1)).toMatchObject({
      code: "PAYMENT_RESPONSE_REJECTED",
      validation_issues: ["STATUS_INVALID"],
    });
    expect(retain).toHaveBeenCalledOnce();
    expect(retain.mock.calls[0]![0]).toMatchObject({
      id: providerId,
      amount: "9999999999999999.99",
      totalFee: "0.01",
      amountDebited: "9999999999999999.99",
      amountCredited: "9999999999999999.98",
    });
    expect(retain.mock.calls[0]![0]).not.toHaveProperty("status");
    expect(JSON.stringify(diagnostics)).not.toMatch(
      /999999|never-expose|toString|valueOf/,
    );
    expect(calls.map((call) => call.request.method)).toEqual(["POST", "POST"]);
  });
  it("records the actual failed financial checks without putting monetary values or provider payloads in diagnostics", async () => {
    const payment = { ...input, amount_minor: "100005", currency: "CDF" };
    const { provider, calls } = fixture(
      reply(
        response({
          currency: "CDF",
          amount: "1000.00",
          totalFee: "5.00",
          amountDebited: "1000.00",
          amountCredited: "995.00",
        }),
      ),
      () => now,
      account,
      { ...connection, currencies: [{ code: "CDF", minor_unit_exponent: 2 }] },
    );
    const diagnostics: PaymentProviderDiagnostic[] = [];
    const retain = vi.fn();
    await expect(
      provider.create(
        provider.prepare(payment, reference),
        payment,
        reference,
        undefined,
        (event) => diagnostics.push(event),
        retain,
      ),
    ).rejects.toThrow("Payment provider outcome unknown");
    expect(diagnostics.at(-1)).toMatchObject({
      stage: "create",
      code: "PAYMENT_RESPONSE_REJECTED",
      validation_issues: ["AMOUNT_MISMATCH", "FEE_TOTAL_MISMATCH"],
    });
    expect(retain).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: "1000.00",
        totalFee: "5.00",
        amountDebited: "1000.00",
        amountCredited: "995.00",
      }),
    );
    expect(JSON.stringify(diagnostics)).not.toMatch(/1000|995|never-expose/);
    expect(calls.map((call) => call.request.method)).toEqual(["POST", "POST"]);
  });
  it("retains bounded financial response fields before validation without retaining messages, checkout tokens or card data", async () => {
    const { provider } = fixture(
      reply(
        response({
          feeMode: "ADD",
          pan: "do-not-retain-card-data",
          access_token: "do-not-retain-token",
        }),
      ),
    );
    const retain = vi.fn();
    await expect(
      provider.create(
        provider.prepare(input, reference),
        input,
        reference,
        undefined,
        undefined,
        retain,
      ),
    ).rejects.toThrow("Payment provider outcome unknown");
    expect(retain).toHaveBeenCalledExactlyOnceWith({
      id: providerId,
      thirdPartyReference: reference,
      feeMode: "ADD",
      currency: "USD",
      amount: "9999999999999999.99",
      totalFee: "0.01",
      amountDebited: "9999999999999999.99",
      amountCredited: "9999999999999999.98",
      status: "TS",
    });
    expect(JSON.stringify(retain.mock.calls)).not.toMatch(
      /never-expose|do-not-retain|checkout/,
    );
  });
  it("preserves HTTP evidence when response JSON cannot be parsed", async () => {
    const output = reply({});
    output.payload = Buffer.from("{invalid-json");
    const { provider } = fixture(output);
    const diagnostics: PaymentProviderDiagnostic[] = [];
    await expect(
      provider.create(
        provider.prepare(input, reference),
        input,
        reference,
        undefined,
        (value) => diagnostics.push(value),
      ),
    ).rejects.toThrow("Payment provider outcome unknown");
    expect(diagnostics.at(-1)).toEqual({
      stage: "create",
      code: "RESPONSE_FORMAT_REJECTED",
      observed_at: now,
      http_status: 200,
    });
    expect(JSON.stringify(diagnostics)).not.toContain("invalid-json");
  });
  it("records OAuth rejection without attempting financial dispatch", async () => {
    const { provider, transport } = fixture();
    const request = vi
      .spyOn(transport, "request")
      .mockResolvedValue(reply("private-auth-message", 401));
    const diagnostics: PaymentProviderDiagnostic[] = [];
    await expect(
      provider.create(
        provider.prepare(input, reference),
        input,
        reference,
        undefined,
        (value) => diagnostics.push(value),
      ),
    ).rejects.toBeInstanceOf(PaymentNotDispatched);
    expect(request).toHaveBeenCalledOnce();
    expect(diagnostics.at(-1)).toMatchObject({
      stage: "oauth",
      code: "HTTP_STATUS_REJECTED",
      http_status: 401,
    });
    expect(JSON.stringify(diagnostics)).not.toContain("private-auth-message");
  });
  it("records transport failure without inventing an HTTP response or retaining exception messages", async () => {
    const { provider, transport } = fixture();
    vi.spyOn(transport, "request")
      .mockResolvedValueOnce(
        reply({ access_token: "synthetic-token", token_type: "Bearer" }),
      )
      .mockRejectedValueOnce(new Error("private-network-message"));
    const diagnostics: PaymentProviderDiagnostic[] = [];
    await expect(
      provider.create(
        provider.prepare(input, reference),
        input,
        reference,
        undefined,
        (value) => diagnostics.push(value),
      ),
    ).rejects.toThrow("Payment provider outcome unknown");
    expect(diagnostics.at(-1)).toEqual({
      stage: "create",
      code: "TRANSPORT_FAILED",
      observed_at: now,
      http_status: null,
    });
    expect(
      diagnostics
        .filter((value) => value.stage === "create")
        .every((value) => value.http_status === null),
    ).toBe(true);
    expect(JSON.stringify(diagnostics)).not.toContain(
      "private-network-message",
    );
  });
  it("observes scoped verification and ignores observer failures without changing provider results", async () => {
    const { provider } = fixture();
    const diagnostics: PaymentProviderDiagnostic[] = [];
    expect(
      await provider.verify(providerId, input, reference, undefined, (value) =>
        diagnostics.push(value),
      ),
    ).toMatchObject({ state: "paid" });
    expect(diagnostics.at(-1)).toMatchObject({
      stage: "verify",
      code: "HTTP_RESPONSE_RECEIVED",
      http_status: 200,
    });
    const next = fixture();
    expect(
      await next.provider.create(
        next.provider.prepare(input, reference),
        input,
        reference,
        undefined,
        () => {
          throw new Error("observer failed");
        },
      ),
    ).toMatchObject({ state: "pending" });
  });
  it.each([
    { fee: "0.01", debit: "10000000000000000.00" },
    { fee: "9999999999999999.99", debit: "19999999999999999.98" },
  ])(
    "accepts the exact ADD carry digit without expanding input or fee bounds: %j",
    async ({ fee, debit }) => {
      const payment = { ...input, fee_mode: "ADD" as const };
      const facts = response({
        feeMode: "ADD",
        amountDebited: debit,
        totalFee: fee,
        amountCredited: "9999999999999999.99",
      });
      const { provider } = fixture(reply(facts), () => now, account, {
        ...connection,
        fee_mode: "ADD",
      });
      expect(
        await provider.create(
          provider.prepare(payment, reference),
          payment,
          reference,
        ),
      ).toMatchObject({ state: "pending" });
      expect(
        await provider.verify(providerId, payment, reference),
      ).toMatchObject({ state: "paid" });
      for (const change of [
        { amountDebited: "999999999999999999.99" },
        { totalFee: "10000000000000000.00" },
      ]) {
        const bad = fixture(
          reply({ ...facts, ...change }),
          () => now,
          account,
          { ...connection, fee_mode: "ADD" },
        );
        await expect(
          bad.provider.verify(providerId, payment, reference),
        ).rejects.toThrow();
      }
    },
  );
  it.each([
    { amount_minor: "100000", exponent: 2, wire: "1000" },
    { amount_minor: "1000", exponent: 0, wire: "1000" },
    { amount_minor: "1000000000", exponent: 6, wire: "1000" },
    {
      amount_minor: "999999999999999900",
      exponent: 2,
      wire: "9999999999999999",
    },
    { amount_minor: "100050", exponent: 2, wire: "1000.50" },
    { amount_minor: "1", exponent: 6, wire: "0.000001" },
  ])(
    "signs and transmits exact native amount $wire",
    async ({ amount_minor, exponent, wire }) => {
      const payment = { ...input, amount_minor, minor_unit_exponent: exponent };
      const { provider, calls } = fixture(
        reply(
          response({
            amount: wire,
            amountDebited: wire,
            amountCredited: wire,
            totalFee: "0",
          }),
        ),
        () => now,
        account,
        {
          ...connection,
          currencies: [{ code: "USD", minor_unit_exponent: exponent }],
        },
      );
      const prepared = provider.prepare(payment, reference);
      expect(prepared.body.toString()).toContain(`"amount":${wire},`);
      await provider.create(prepared, payment, reference);
      const request = calls[1]!.request;
      expect(Buffer.from(request.body)).toEqual(prepared.body);
      expect(
        verify(
          "sha256",
          request.body,
          {
            key: keys.publicKey,
            padding: constants.RSA_PKCS1_PADDING,
          },
          Buffer.from(request.headers["x-signature"]!, "base64"),
        ),
      ).toBe(true);
    },
  );

  it.each([
    "DRC_MPESA",
    "DRC_AIRTEL_MONEY",
    "DRC_ORANGE_MONEY",
    "DRC_AFRIMONEY",
    "DRC_RAKKACASH",
    "DRC_FIRSTBANK",
    "DRC_ECOBANKPAY",
    "DRC_VISA_CP",
    "DRC_VISA_CNP",
    "DRC_FINCA",
  ])(
    "accepts the documented ADD creation response without status and preserves approved operator %s",
    async (operator) => {
      const payment: CreatePayment = {
        ...input,
        operator,
        amount_minor: "500",
        fee_mode: "ADD",
        email: "synthetic@example.test",
      };
      const documentedReference = "1747048220";
      const documentedResponse = {
        id: "test-txn-123",
        thirdPartyReference: documentedReference,
        feeMode: "ADD",
        currency: "USD",
        amount: "5.00",
        totalFee: "1.24",
        amountDebited: "6.24",
        amountCredited: "5.00",
        url: null,
        qr: null,
      };
      const { provider, calls } = fixture(
        reply(documentedResponse),
        () => now,
        account,
        { ...connection, operators: [operator], fee_mode: "ADD" },
      );
      expect(() =>
        provider.prepare(
          { ...payment, operator: operator.toLowerCase() },
          documentedReference,
        ),
      ).toThrow(PaymentNotDispatched);
      expect(calls).toHaveLength(0);
      const prepared = provider.prepare(payment, documentedReference);
      const request = JSON.parse(prepared.body.toString());
      expect(request.operator).toBe(operator);
      expect(request.thirdPartyReference).toBe(documentedReference);
      expect(
        await provider.create(prepared, payment, documentedReference),
      ).toEqual({
        id: "test-txn-123",
        state: "pending",
        checkout_url: null,
      });
      expect(calls.map((call) => call.request.method)).toEqual([
        "POST",
        "POST",
      ]);
    },
  );

  it("signs configured ADD requests and independently checks the customer surcharge and merchant net", async () => {
    const payment = {
      ...input,
      amount_minor: "10000",
      fee_mode: "ADD" as const,
    };
    const facts = response({
      feeMode: "ADD",
      amount: "100.00",
      amountDebited: "100.25",
      totalFee: "0.25",
      amountCredited: "100.00",
    });
    const { provider, calls } = fixture(reply(facts), () => now, account, {
      ...connection,
      fee_mode: "ADD",
    });
    const prepared = provider.prepare(payment, reference);
    expect(provider.binding).toBe(fixture().provider.binding);
    expect(JSON.parse(prepared.body.toString())).not.toHaveProperty("feeMode");
    expect(await provider.create(prepared, payment, reference)).toMatchObject({
      state: "pending",
    });
    expect(calls[1]?.request.body).toEqual(prepared.body);
    expect(
      verify(
        "sha256",
        calls[1]!.request.body,
        { key: keys.publicKey, padding: constants.RSA_PKCS1_PADDING },
        Buffer.from(calls[1]!.request.headers["x-signature"]!, "base64"),
      ),
    ).toBe(true);
    expect(await provider.verify(providerId, payment, reference)).toMatchObject(
      { state: "paid" },
    );
    for (const change of [
      { amountDebited: "100.26" },
      { amountCredited: "99.99" },
      { feeMode: "DEDUCT" },
    ]) {
      const bad = fixture(reply({ ...facts, ...change }), () => now, account, {
        ...connection,
        fee_mode: "ADD",
      });
      await expect(
        bad.provider.verify(providerId, payment, reference),
      ).rejects.toThrow();
    }
    expect(() =>
      provider.prepare({ ...payment, fee_mode: "DEDUCT" }, reference),
    ).toThrow();
  });
  it.each([
    {
      profile: undefined,
      auth: "https://auth-dev-pg.makuta.cash",
      gateway: "https://dev-pg.makuta.cash",
    },
    {
      profile: "dedicated_uat",
      auth: "https://auth-dev-pg.makuta.cash",
      gateway: "https://dev-pg.makuta.cash",
    },
    {
      profile: "shared_gateway_dev_scope",
      auth: "https://auth-pg.makuta.cash",
      gateway: "https://pg.makuta.cash",
    },
  ] as const)(
    "uses fixed pinned $profile endpoints, dev-scoped OAuth, and exact signed lossless bytes",
    async ({ profile, auth, gateway }) => {
      const checkout = gateway + "/process/checkout?token=synthetic";
      const { provider, calls } = fixture(
        reply(response({ url: checkout })),
        () => now,
        {
          ...account,
          ...(profile === undefined ? {} : { endpoint_profile: profile }),
        },
        { ...connection, checkout_origins: [gateway] },
      );
      const prepared = provider.prepare(input, reference);
      expect(prepared.body.toString()).toContain(
        '"amount":9999999999999999.99',
      );
      expect(Object.keys(JSON.parse(prepared.body.toString())).sort()).toEqual(
        [
          "operator",
          "accountNumber",
          "currency",
          "amount",
          "thirdPartyReference",
          "reason",
          "email",
        ].sort(),
      );
      expect(JSON.parse(prepared.body.toString()).email).toBe("");
      const result = await provider.create(prepared, input, reference);
      expect(result).toEqual({
        id: providerId,
        checkout_url: checkout,
        state: "pending",
      });
      expect(Object.keys(result).sort()).toEqual([
        "checkout_url",
        "id",
        "state",
      ]);
      expect(calls).toHaveLength(2);
      const [oauth, financial] = calls as [Call, Call];
      expect(oauth.request.url).toBe(auth + "/oauth2/token");
      expect(oauth.policy.addresses).toEqual(["8.8.8.8"]);
      expect(oauth.request.headers.authorization).toBe(
        "Basic " +
          Buffer.from("client-fixture:synthetic-client-secret").toString(
            "base64",
          ),
      );
      expect(Buffer.from(oauth.request.body).toString()).toBe(
        "grant_type=client_credentials&scope=dev%2Fctob",
      );
      expect(financial.request.url).toBe(gateway + "/api/transactions/ctob");
      expect(financial.policy.addresses).toEqual(["1.1.1.1"]);
      expect(financial.signal).toBe(oauth.signal);
      expect(financial.request.headers["x-extension"]).toBe(account.extension);
      expect(Buffer.from(financial.request.body)).toEqual(prepared.body);
      expect(
        verify(
          "sha256",
          financial.request.body,
          {
            key: keys.publicKey,
            padding: constants.RSA_PKCS1_PADDING,
          },
          Buffer.from(financial.request.headers["x-signature"]!, "base64"),
        ),
      ).toBe(true);
      await provider.verify(providerId, input, reference);
      expect(calls).toHaveLength(4);
      expect(Buffer.from(calls[2]!.request.body).toString()).toContain(
        "scope=dev%2Ftxn",
      );
      const get = calls[3]!.request;
      const path = "/api/transactions/opaque%3Atxn-1";
      expect(get.url).toBe(gateway + path);
      expect(get.method).toBe("GET");
      expect(get.body).toHaveLength(0);
      expect(
        verify(
          "sha256",
          Buffer.from(path),
          keys.publicKey,
          Buffer.from(get.headers["x-signature"]!, "base64"),
        ),
      ).toBe(true);
    },
  );

  it("form-encodes each OAuth Basic credential without altering credential spaces or Unicode", async () => {
    const specialSecretFile = join(directory, "special-oauth-secret");
    writeFileSync(specialSecretFile, " secret +%密碼: \n", { mode: 0o600 });
    const { provider, calls } = fixture(undefined, () => now, {
      ...account,
      client_id: "client +%é",
      client_secret_file: specialSecretFile,
    });
    await provider.create(provider.prepare(input, reference), input, reference);
    const authorization = calls[0]!.request.headers.authorization!;
    expect(authorization.startsWith("Basic ")).toBe(true);
    expect(
      Buffer.from(authorization.slice("Basic ".length), "base64").toString(),
    ).toBe("client+%2B%25%C3%A9:+secret+%2B%25%E5%AF%86%E7%A2%BC%3A+");
  });

  it("binds the fixed endpoint profile and rejects arbitrary endpoint profiles", () => {
    const defaultProvider = fixture().provider;
    const dedicated = fixture(undefined, () => now, {
      ...account,
      endpoint_profile: "dedicated_uat",
    }).provider;
    const shared = fixture(undefined, () => now, {
      ...account,
      endpoint_profile: "shared_gateway_dev_scope",
    }).provider;
    expect(dedicated.binding).toBe(defaultProvider.binding);
    expect(shared.binding).not.toBe(defaultProvider.binding);
    expect(shared.realm).toBe(defaultProvider.realm);
    expect(() =>
      fixture(undefined, () => now, {
        ...account,
        endpoint_profile: "https://evil.example",
      } as unknown as MakutaAccount),
    ).toThrow("Invalid MAKUTA provider configuration");
  });

  it.each([
    ["TS", "paid"],
    ["TF", "failed"],
    ["TP", "pending"],
  ])("consultation alone maps %s to %s", async (status, state) => {
    const { provider } = fixture(reply(response({ status })));
    expect((await provider.verify(providerId, input, reference)).state).toBe(
      state,
    );
  });

  it.each([
    { code: "CDF", minor_unit_exponent: 2 },
    { code: "USD", minor_unit_exponent: 3 },
  ])(
    "reconciles recorded money after creation capabilities renew to %j",
    async (currency) => {
      const renewedConnection = {
        ...connection,
        approval_reference: "renewed-route-approval",
        approved_at: now - 30,
        expires_at: now + 120,
        currencies: [currency],
      };
      const { provider, calls } = fixture(
        undefined,
        () => now,
        account,
        renewedConnection,
      );
      expect(provider.binding).toBe(fixture().provider.binding);
      expect(() => provider.prepare(input, reference)).toThrow(
        PaymentNotDispatched,
      );
      expect(() =>
        provider.prepare(
          {
            ...input,
            currency: currency.code,
            minor_unit_exponent: currency.minor_unit_exponent,
          },
          reference,
        ),
      ).not.toThrow();
      expect(calls).toHaveLength(0);
      expect((await provider.verify(providerId, input, reference)).state).toBe(
        "paid",
      );
      expect(calls).toHaveLength(2);
      expect(calls[1]!.request.method).toBe("GET");
      const contradictory = fixture(
        reply(response({ amount: "9999999999999999.98" })),
        () => now,
        account,
        renewedConnection,
      );
      await expect(
        contradictory.provider.verify(providerId, input, reference),
      ).rejects.toThrow("Payment provider outcome unknown");
    },
  );

  it.each([
    { currency: "usd" },
    { minor_unit_exponent: -1 },
    { minor_unit_exponent: 7 },
    { minor_unit_exponent: 1.5 },
    { amount_minor: "0" },
    { amount_minor: "1.5" },
  ])(
    "rejects malformed recorded amounts before verification I/O: %j",
    async (change) => {
      const { provider, calls } = fixture();
      await expect(
        provider.verify(providerId, { ...input, ...change }, reference),
      ).rejects.toThrow("Payment provider outcome unknown");
      expect(calls).toHaveLength(0);
    },
  );

  it("reconciles numeric monetary lexemes without binary floating-point rounding", async () => {
    const text = JSON.stringify(response())
      .replace('"9999999999999999.99"', "9999999999999999.99")
      .replace('"9999999999999999.99"', "9999999999999999.99")
      .replace('"9999999999999999.98"', "9999999999999999.98")
      .replace('"0.01"', "0.01");
    const { provider } = fixture(reply(text));
    expect((await provider.verify(providerId, input, reference)).state).toBe(
      "paid",
    );
  });

  it.each([
    { thirdPartyReference: "other-reference" },
    { id: "wrong-id" },
    { currency: "CDF" },
    { amount: "9999999999999999.98" },
    { feeMode: "ADD" },
    { amountDebited: "10000000000000000.00" },
    { totalFee: "0.02" },
    { amountCredited: "-1" },
    { totalFee: "0.001" },
    { status: "SUCCESS" },
    { status: undefined },
    { url: "https://unapproved.example/checkout" },
  ])(
    "rejects contradictory or unsupported consultation data: %j",
    async (changes) => {
      const { provider, calls } = fixture(reply(response(changes)));
      await expect(
        provider.verify(providerId, input, reference),
      ).rejects.toThrow("Payment provider outcome unknown");
      expect(calls).toHaveLength(2);
    },
  );

  it.each([
    reply("not JSON"),
    reply(response({ thirdPartyReference: "other" })),
    reply(response(), 302),
    reply(response(), 500),
    reply('{"id":"a","id":"b"}'),
    reply(response({ url: "https://evil.example/" })),
  ])("never marks a POST failure safe to retry", async (output) => {
    const { provider, calls } = fixture(output);
    const error = await provider
      .create(provider.prepare(input, reference), input, reference)
      .catch((error: unknown) => error);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(PaymentNotDispatched);
    expect((error as Error).message).toBe("Payment provider outcome unknown");
    expect(calls).toHaveLength(2);
  });

  it.each([
    reply({ access_token: "invalid\nheader", token_type: "Bearer" }),
    reply({ access_token: "a" + "=".repeat(4096), token_type: "Bearer" }),
    reply({ access_token: "token", token_type: "Basic" }),
    reply({ access_token: "token", token_type: "Bearer", scope: "prod/ctob" }),
    reply({ access_token: "token", token_type: "Bearer" }, 302),
    reply("untrusted-secret-provider-error", 401),
  ])(
    "OAuth failures are not dispatched and never reach financial POST",
    async (output) => {
      const { provider, calls, transport } = fixture();
      transport.request = async (policy, request, limit, signal) => {
        calls.push({ policy, request, limit, signal });
        return output;
      };
      await expect(
        provider.create(provider.prepare(input, reference), input, reference),
      ).rejects.toBeInstanceOf(PaymentNotDispatched);
      expect(calls).toHaveLength(1);
    },
  );

  it.each(["create", "verify"] as const)(
    "withholds %s financial dispatch when post-OAuth authorization rejects",
    async (operation) => {
      const { provider, calls } = fixture();
      const authorize = vi.fn(async () => {
        expect(calls).toHaveLength(1);
        expect(calls[0]!.request.url).toBe(
          "https://auth-dev-pg.makuta.cash/oauth2/token",
        );
        throw new Error("Authorization revoked");
      });
      const result =
        operation === "create"
          ? provider.create(
              provider.prepare(input, reference),
              input,
              reference,
              authorize,
            )
          : provider.verify(providerId, input, reference, authorize);
      if (operation === "create")
        await expect(result).rejects.toBeInstanceOf(PaymentNotDispatched);
      else
        await expect(result).rejects.toThrow(
          "Payment provider outcome unknown",
        );
      expect(authorize).toHaveBeenCalledOnce();
      expect(calls).toHaveLength(1);
    },
  );

  it("treats a thrown financial transport error as unknown without leaking payload", async () => {
    const { provider, calls, transport } = fixture();
    const request = transport.request.bind(transport);
    transport.request = async (...args) => {
      if (calls.length)
        throw new Error("untrusted-provider-payload-with-secret");
      return request(...args);
    };
    await expect(
      provider.create(provider.prepare(input, reference), input, reference),
    ).rejects.toThrow(/^Payment provider outcome unknown$/);
  });

  it("rejects expired approvals, unapproved capabilities and invented operators before I/O", async () => {
    let time = now;
    const { provider, calls } = fixture(undefined, () => time);
    for (const change of [
      { operator: "DRC_MASTERCARD" },
      { operator: "DRC_AIRTEL_MONEY" },
      { currency: "CDF" },
      { minor_unit_exponent: 3 },
    ])
      expect(() =>
        provider.prepare({ ...input, ...change }, reference),
      ).toThrow(PaymentNotDispatched);
    const prepared = provider.prepare(input, reference);
    time += 60;
    await expect(
      provider.create(prepared, input, reference),
    ).rejects.toBeInstanceOf(PaymentNotDispatched);
    expect(calls).toHaveLength(0);
  });

  it.each([now - 61, now + 60])(
    "loads structurally valid providers outside approval windows (%s), but blocks calls",
    async (time) => {
      const clock = vi.fn(() => time);
      const { provider, calls } = fixture(undefined, clock);
      expect(clock).not.toHaveBeenCalled();
      expect(() => provider.prepare(input, reference)).toThrow(
        PaymentNotDispatched,
      );
      await expect(
        provider.verify(providerId, input, reference),
      ).rejects.toThrow("Payment provider outcome unknown");
      expect(calls).toHaveLength(0);
    },
  );

  it("signs and transmits the supplied mobile-wallet email", async () => {
    const { provider, calls } = fixture();
    const payment = { ...input, email: "synthetic@example.test" };
    const prepared = provider.prepare(payment, reference);
    expect(JSON.parse(prepared.body.toString()).email).toBe(payment.email);
    await provider.create(prepared, payment, reference);
    const financial = calls[1]!.request;
    expect(Buffer.from(financial.body)).toEqual(prepared.body);
    expect(
      verify(
        "sha256",
        financial.body,
        { key: keys.publicKey, padding: constants.RSA_PKCS1_PADDING },
        Buffer.from(financial.headers["x-signature"]!, "base64"),
      ),
    ).toBe(true);
  });

  it("requires email specifically for native Visa CNP preparation", () => {
    const { provider, calls } = fixture();
    const cnp = { ...input, operator: "DRC_VISA_CNP" };
    let rejection: unknown;
    try {
      provider.prepare(cnp, reference);
    } catch (error) {
      rejection = error;
    }
    expect(rejection).toBeInstanceOf(ControlRejected);
    expect(rejection).toMatchObject({
      status: 422,
      code: "PAYMENT_INPUT_INVALID",
    });
    const prepared = provider.prepare(
      { ...cnp, email: "synthetic@example.test" },
      reference,
    );
    expect(JSON.parse(prepared.body.toString())).toMatchObject({
      operator: "DRC_VISA_CNP",
      email: "synthetic@example.test",
    });
    expect(calls).toHaveLength(0);
  });

  it("keeps local financial preflight rejection provably not dispatched", async () => {
    const { provider, calls } = fixture();
    const instrumentation = channel("http.client.request.start");
    const subscriber = () => {};
    try {
      await expect(
        provider.create(
          provider.prepare(input, reference),
          input,
          reference,
          async () => {
            instrumentation.subscribe(subscriber);
          },
        ),
      ).rejects.toBeInstanceOf(PaymentNotDispatched);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.request.url).toBe(
        "https://auth-dev-pg.makuta.cash/oauth2/token",
      );
    } finally {
      instrumentation.unsubscribe(subscriber);
    }
  });

  it("checks expiry again after OAuth and rejects tampered prepared bytes", async () => {
    let time = now;
    const { provider, transport, calls } = fixture(undefined, () => time);
    const prepared = provider.prepare(input, reference);
    prepared.body[0] = 0;
    await expect(
      provider.create(prepared, input, reference),
    ).rejects.toBeInstanceOf(PaymentNotDispatched);
    expect(calls).toHaveLength(0);
    const request = transport.request.bind(transport);
    transport.request = async (...args) => {
      const result = await request(...args);
      time += 60;
      return result;
    };
    await expect(
      provider.create(provider.prepare(input, reference), input, reference),
    ).rejects.toBeInstanceOf(PaymentNotDispatched);
    expect(calls).toHaveLength(1);
  });

  it("accepts a slow creation response beyond the previous deadline without resending", async () => {
    vi.useFakeTimers();
    try {
      const { provider, transport, calls } = fixture();
      const request = transport.request.bind(transport);
      transport.request = async (...args) => {
        await new Promise((resolve) =>
          setTimeout(resolve, calls.length ? 35000 : 10000),
        );
        return request(...args);
      };
      const result = provider
        .create(provider.prepare(input, reference), input, reference)
        .then(
          (value) => ({ value }),
          (error: unknown) => ({ error }),
        );
      await vi.advanceTimersByTimeAsync(45000);
      expect(await result).toMatchObject({
        value: { id: providerId, state: "pending" },
      });
      expect(calls).toHaveLength(2);
      expect(calls[1]!.signal.aborted).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([undefined, 15, 90, 120])(
    "shares one configured creation deadline between OAuth and financial dispatch (%s)",
    async (seconds) => {
      vi.useFakeTimers();
      try {
        const { provider, transport, calls } = fixture(undefined, undefined, {
          ...account,
          ...(seconds === undefined ? {} : { create_timeout_seconds: seconds }),
        });
        const deadline = (seconds ?? 60) * 1000;
        const request = transport.request.bind(transport);
        transport.request = async (...args) => {
          await new Promise((resolve) =>
            setTimeout(resolve, calls.length ? 6000 : deadline - 5000),
          );
          return request(...args);
        };
        const result = provider
          .create(provider.prepare(input, reference), input, reference)
          .catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(deadline);
        const error = await result;
        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(PaymentNotDispatched);
        expect(calls).toHaveLength(1);
        expect(calls[0]!.signal.aborted).toBe(true);
        await vi.advanceTimersByTimeAsync(1000);
        expect(calls).toHaveLength(2);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([0, 14, 121, 15.5, NaN, Infinity, "60", null])(
    "rejects an invalid operator creation timeout (%s)",
    (seconds) => {
      expect(() =>
        fixture(undefined, undefined, {
          ...account,
          create_timeout_seconds: seconds as number,
        }),
      ).toThrow("Invalid MAKUTA provider configuration");
    },
  );

  it("preserves payment authority when only the operator timeout changes", () => {
    const { provider } = fixture();
    for (const create_timeout_seconds of [15, 90, 120]) {
      const configured = fixture(undefined, undefined, {
        ...account,
        create_timeout_seconds,
      });
      expect(configured.provider.binding).toBe(provider.binding);
    }
  });

  it("enforces the response cap, JSON media type and no encoded financial responses", async () => {
    const outputs = [
      { ...reply(response()), headers: { "content-type": "text/html" } },
      {
        ...reply(response()),
        headers: {
          "content-type": "application/json",
          "content-encoding": "gzip",
        },
      },
      reply(" ".repeat(65537)),
    ];
    for (const output of outputs) {
      const { provider } = fixture(output);
      await expect(
        provider.create(provider.prepare(input, reference), input, reference),
      ).rejects.toThrow("Payment provider outcome unknown");
    }
  });

  it("binds shared immutable credential authority, not route scope or approval dates", () => {
    const first = fixture().provider;
    const otherRoute = {
      ...connection,
      tenant_id: "another-tenant",
      application_id: "d".repeat(32),
      approved_at: now - 30,
      expires_at: now + 30,
    };
    expect(
      fixture(
        undefined,
        () => now,
        { ...account, expires_at: now + 30 },
        otherRoute,
      ).provider.binding,
    ).toBe(first.binding);
    expect(
      fixture(undefined, () => now, {
        ...account,
        credential_revision: "revision-2",
      }).provider.binding,
    ).not.toBe(first.binding);
    const anotherSecret = join(directory, "another-secret");
    writeFileSync(anotherSecret, "changed-synthetic-secret", { mode: 0o600 });
    expect(
      fixture(undefined, () => now, {
        ...account,
        client_secret_file: anotherSecret,
      }).provider.binding,
    ).not.toBe(first.binding);
    const anotherKey = join(directory, "another-key.pem");
    writeFileSync(
      anotherKey,
      generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
        type: "pkcs8",
        format: "pem",
      }),
      { mode: 0o600 },
    );
    expect(
      fixture(undefined, () => now, {
        ...account,
        private_key_file: anotherKey,
      }).provider.binding,
    ).not.toBe(first.binding);
    expect(first.realm).toBe("makuta.uat");
    expect(JSON.stringify(first)).not.toContain("synthetic-client-secret");
  });

  it("requires public IPv4 pins and owner-only nonlinked PKCS8 RSA >=2048 key files", () => {
    expect(() =>
      fixture(undefined, () => now, {
        ...account,
        gateway_addresses: ["127.0.0.1"],
      }),
    ).toThrow("Invalid MAKUTA provider configuration");
    const invalidFiles: string[] = [];
    for (const [name, pem] of [
      ["pkcs1", keys.privateKey.export({ type: "pkcs1", format: "pem" })],
      [
        "small",
        generateKeyPairSync("rsa", { modulusLength: 1024 }).privateKey.export({
          type: "pkcs8",
          format: "pem",
        }),
      ],
      [
        "ec",
        generateKeyPairSync("ec", {
          namedCurve: "prime256v1",
        }).privateKey.export({ type: "pkcs8", format: "pem" }),
      ],
    ]) {
      const file = join(directory, String(name));
      writeFileSync(file, pem!, { mode: 0o600 });
      invalidFiles.push(file);
    }
    const symlink = join(directory, "symlink");
    symlinkSync(privateFile, symlink);
    invalidFiles.push(symlink);
    for (const private_key_file of invalidFiles)
      expect(() =>
        fixture(undefined, () => now, { ...account, private_key_file }),
      ).toThrow("Invalid MAKUTA provider configuration");
    chmodSync(secretFile, 0o640);
    expect(() => fixture()).toThrow("Invalid MAKUTA provider configuration");
    chmodSync(secretFile, 0o600);
    const hardlink = join(directory, "hardlink");
    linkSync(privateFile, hardlink);
    try {
      expect(() => fixture()).toThrow("Invalid MAKUTA provider configuration");
    } finally {
      rmSync(hardlink);
    }
  });
});

describe("native orphan callback reference lookup", () => {
  const serverReference = "abcdef0123456789".repeat(2);

  it.each([
    {
      profile: "dedicated_uat",
      auth: "https://auth-dev-pg.makuta.cash",
      gateway: "https://dev-pg.makuta.cash",
    },
    {
      profile: "shared_gateway_dev_scope",
      auth: "https://auth-pg.makuta.cash",
      gateway: "https://pg.makuta.cash",
    },
  ] as const)(
    "returns only the server reference through signed, authorized $profile GET",
    async ({ profile, auth, gateway }) => {
      const { provider, calls } = fixture(
        reply(
          response({
            thirdPartyReference: serverReference,
            amount: "not-used-to-settle",
            status: "not-used-to-settle",
          }),
        ),
        () => now,
        { ...account, endpoint_profile: profile },
      );
      const authorize = vi.fn(async () => {
        expect(calls).toHaveLength(1);
        expect(calls[0]!.request.url).toBe(auth + "/oauth2/token");
      });
      expect(await provider.lookupReference(providerId, authorize)).toBe(
        serverReference,
      );
      expect(authorize).toHaveBeenCalledTimes(2);
      expect(calls).toHaveLength(2);
      expect(Buffer.from(calls[0]!.request.body).toString()).toBe(
        "grant_type=client_credentials&scope=dev%2Ftxn",
      );
      const lookup = calls[1]!;
      const path = "/api/transactions/opaque%3Atxn-1";
      expect(lookup.request.url).toBe(gateway + path);
      expect(lookup.request.method).toBe("GET");
      expect(lookup.request.body).toHaveLength(0);
      expect(lookup.request.headers.authorization).toBe(
        "Bearer synthetic-token",
      );
      expect(lookup.request.headers["x-extension"]).toBe(account.extension);
      expect(lookup.policy.addresses).toEqual(["1.1.1.1"]);
      expect(lookup.signal).toBe(calls[0]!.signal);
      expect(lookup.limit).toBe(65536);
      expect(
        verify(
          "sha256",
          Buffer.from(path),
          {
            key: keys.publicKey,
            padding: constants.RSA_PKCS1_PADDING,
          },
          Buffer.from(lookup.request.headers["x-signature"]!, "base64"),
        ),
      ).toBe(true);
    },
  );

  it.each([
    undefined,
    null,
    "",
    "a".repeat(31),
    "a".repeat(33),
    "A".repeat(32),
    "g".repeat(32),
    "a".repeat(32) + "\n",
    "immutable-reference",
    123,
    {},
  ])(
    "rejects malformed or non-server references (%j)",
    async (thirdPartyReference) => {
      const { provider, calls } = fixture(
        reply(response({ thirdPartyReference })),
      );
      await expect(
        provider.lookupReference(providerId, async () => {}),
      ).rejects.toThrow(/^Payment provider outcome unknown$/);
      expect(calls).toHaveLength(2);
      expect(calls[1]!.request.method).toBe("GET");
    },
  );

  it.each([undefined, "different-provider-id"])(
    "rejects a response for a different or missing transaction ID (%j)",
    async (id) => {
      const { provider } = fixture(
        reply(
          response({
            id,
            thirdPartyReference: serverReference,
          }),
        ),
      );
      await expect(
        provider.lookupReference(providerId, async () => {}),
      ).rejects.toThrow(/^Payment provider outcome unknown$/);
    },
  );

  it.each(["", "../transaction", "opaque:txn-1\n"])(
    "rejects malformed callback transaction IDs before OAuth (%j)",
    async (id) => {
      const { provider, calls } = fixture();
      const authorize = vi.fn(async () => {});
      await expect(provider.lookupReference(id, authorize)).rejects.toThrow(
        /^Payment provider outcome unknown$/,
      );
      expect(calls).toHaveLength(0);
      expect(authorize).not.toHaveBeenCalled();
    },
  );

  it.each([now - 61, now + 60])(
    "does not dispatch outside approved windows (%s)",
    async (time) => {
      const { provider, calls } = fixture(undefined, () => time);
      const authorize = vi.fn(async () => {});
      await expect(
        provider.lookupReference(providerId, authorize),
      ).rejects.toThrow(/^Payment provider outcome unknown$/);
      expect(calls).toHaveLength(0);
      expect(authorize).not.toHaveBeenCalled();
    },
  );

  it("withholds GET when post-OAuth authorization fails", async () => {
    const { provider, calls } = fixture();
    const authorize = vi.fn(async () => {
      expect(calls).toHaveLength(1);
      throw new Error("Untrusted authorization detail");
    });
    await expect(
      provider.lookupReference(providerId, authorize),
    ).rejects.toThrow(/^Payment provider outcome unknown$/);
    expect(authorize).toHaveBeenCalledOnce();
    expect(calls).toHaveLength(1);
  });

  it("rechecks approval expiry after authorization and before GET", async () => {
    let time = now;
    const { provider, calls } = fixture(undefined, () => time);
    await expect(
      provider.lookupReference(providerId, async () => {
        time += 60;
      }),
    ).rejects.toThrow(/^Payment provider outcome unknown$/);
    expect(calls).toHaveLength(1);
  });

  it.each([
    reply(response({ thirdPartyReference: serverReference }), 302),
    reply(" ".repeat(65537)),
    reply('{"id":"a","id":"b"}'),
  ])(
    "rejects redirects, oversized and ambiguous lookup responses",
    async (output) => {
      const { provider, calls } = fixture(output);
      await expect(
        provider.lookupReference(providerId, async () => {}),
      ).rejects.toThrow(/^Payment provider outcome unknown$/);
      expect(calls).toHaveLength(2);
    },
  );

  it("bounds OAuth and lookup with one 15-second deadline without retry", async () => {
    vi.useFakeTimers();
    try {
      const { provider, calls, transport } = fixture();
      const request = transport.request.bind(transport);
      transport.request = async (...args) => {
        const result = await request(...args);
        if (args[1].method === "GET") return new Promise<HttpReply>(() => {});
        return result;
      };
      const result = provider
        .lookupReference(providerId, async () => {})
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(15000);
      expect(await result).toMatchObject({
        message: "Payment provider outcome unknown",
      });
      expect(calls).toHaveLength(2);
      expect(calls[1]!.signal).toBe(calls[0]!.signal);
      expect(calls[1]!.signal.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("payment wire validation", () => {
  it("preserves numeric response lexemes and rejects duplicate/deep/non-object JSON", () => {
    expect(
      parsePaymentResponse(
        '{"amount":9999999999999999.99,"nested":{"a":1e-2}}',
      ),
    ).toEqual({ amount: "9999999999999999.99", nested: { a: "1e-2" } });
    for (const text of [
      '{"amount":1,"amount":2}',
      '{"amount":1,"\\u0061mount":2}',
      "[]",
      "null",
      '{"a":' + "[".repeat(130) + "0" + "]".repeat(130) + "}",
    ])
      expect(() => parsePaymentResponse(text)).toThrow();
  });

  it("validates exact approved HTTPS checkout origins without rewriting returned URLs", () => {
    const origins = ["https://checkout.example"];
    const valid = "https://checkout.example/pay?opaque=abc%2Fdef";
    expect(safePaymentUrl(valid, origins)).toBe(valid);
    expect(safePaymentUrl(null, origins)).toBeNull();
    expect(safePaymentUrl(undefined, origins)).toBeNull();
    for (const value of [
      "http://checkout.example/pay",
      "https://checkout.example.evil/pay",
      "https://checkout.example@evil.example/pay",
      "https://@checkout.example/pay",
      "https://checkout.example\\@evil.example/pay",
      "https://checkout.example/pay#fragment",
      "https://checkout.example/pay\n",
      "https://checkout.example/%0d%0aevil",
      "//checkout.example/pay",
      "",
    ])
      expect(() => safePaymentUrl(value, origins)).toThrow(
        "Invalid payment URL",
      );
  });
});

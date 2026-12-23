import { describe, expect, it } from "vitest";
import {
  paymentCreationEvidence,
  paymentResponseIssues,
} from "../../apps/api/src/application/payment-creation-evidence.js";
import type { PaymentRecord } from "../../apps/api/src/application/payment-service.js";
import {
  paymentProviderDiagnostics,
  paymentResponse,
} from "../../apps/api/src/application/payments.js";

function record(): PaymentRecord {
  return {
    input: {
      request_id: "a".repeat(32),
      business_reference: "synthetic-order",
      operator: "DRC_MPESA",
      account_number: "+243800000001",
      reason: "SyntheticTest",
      amount_minor: "100005",
      currency: "CDF",
      minor_unit_exponent: 2,
      confirmProviderCalls: true,
    },
    view: {
      id: "b".repeat(32),
      connection_id: "c".repeat(32),
      mode: "servinexa_makuta",
      business_reference: "synthetic-order",
      provider_reference: "synthetic-reference",
      provider_transaction_id: null,
      operator: "DRC_MPESA",
      state: "unknown",
      checkout_url: null,
      created_at: 1700000000,
      checked_at: null,
      callback_received: false,
      amount_minor: "100005",
      currency: "CDF",
      minor_unit_exponent: 2,
    },
    creation_response: {
      id: "synthetic-returned-id",
      thirdPartyReference: "synthetic-reference",
      currency: "CDF",
      feeMode: "DEDUCT",
      amount: "1000.00",
      totalFee: "5.00",
      amountDebited: "1000.00",
      amountCredited: "995.00",
    },
    provider_diagnostics: {
      creation: [
        {
          stage: "create",
          code: "HTTP_RESPONSE_RECEIVED",
          observed_at: 1700000001.125,
          http_status: 200,
          correlation_id: "12345678-1234-1234-1234-123456789abc",
        },
      ],
    },
  };
}

describe("bounded payment creation evidence", () => {
  it.each(["recorded", "reconstructed"] as const)(
    "redacts sensitive echoes from %s evidence, including formatted IDs and exact scientific-notation values, without modifying retained fields",
    (validation_basis) => {
      const original = record();
      original.input.account_number = "+243800000000";
      Object.assign(original.creation_response!, {
        id: "txn-243.800.000.000",
        amount: "2.438e11",
        totalFee: "243800000000.00",
        amountDebited: "243800000000",
        amountCredited: "2438000000000e-1",
      });
      if (validation_basis === "recorded")
        original.provider_diagnostics!.creation!.push({
          stage: "create",
          code: "PAYMENT_RESPONSE_REJECTED",
          observed_at: 1700000001.126,
          http_status: null,
          validation_issues: ["AMOUNT_MISMATCH", "FEE_TOTAL_MISMATCH"],
        });
      const before = structuredClone(original);
      const evidence = paymentCreationEvidence(original)!;
      expect(evidence.validation_basis).toBe(validation_basis);
      expect(evidence.validation_issues).toEqual([
        "AMOUNT_MISMATCH",
        "FEE_TOTAL_MISMATCH",
      ]);
      expect(evidence.comparison).toMatchObject({
        requested_amount: "1000.05",
        returned_amount: null,
        returned_fee: null,
        returned_debit: null,
        returned_credit: null,
        returned_transaction_id: null,
        redacted_fields: [
          "returned_amount",
          "returned_fee",
          "returned_debit",
          "returned_credit",
          "returned_transaction_id",
        ],
      });
      expect(JSON.stringify(evidence)).not.toMatch(
        /243800000000|2\.438e11|txn-243\.800\.000\.000/,
      );
      expect(original).toEqual(before);
    },
  );
  it.each([
    { status: null },
    { status: ["TS"] },
    { status: { toString: null, valueOf: null } },
  ])(
    "rejects a non-string status without coercion while retaining otherwise valid financial fields: $status",
    ({ status }) => {
      const original = record();
      const source = {
        ...original.creation_response,
        amount: "1000.05",
        amountDebited: "1000.05",
        amountCredited: "995.05",
        status,
      };
      expect(
        paymentResponseIssues(
          source,
          original.input,
          "synthetic-reference",
          "DEDUCT",
          true,
        ),
      ).toEqual(["STATUS_INVALID"]);
      const retained = paymentResponse(source);
      expect(retained).toMatchObject({
        amount: "1000.05",
        totalFee: "5.00",
        amountDebited: "1000.05",
        amountCredited: "995.05",
      });
      expect(retained).not.toHaveProperty("status");
    },
  );
  it("reconstructs exact financial comparisons for older records without pretending they were recorded rejection reasons", () => {
    const original = record();
    const before = structuredClone(original);
    Object.assign(original.creation_response!, {
      message: "private-provider-message",
      access_token: "private-provider-token",
      url: "https://checkout.example.test/private-token",
      pan: "private-card-data",
    });
    const evidence = paymentCreationEvidence(original)!;
    expect(evidence.validation_basis).toBe("reconstructed");
    expect(evidence.validation_issues).toEqual([
      "AMOUNT_MISMATCH",
      "FEE_TOTAL_MISMATCH",
    ]);
    expect(evidence.comparison).toEqual({
      requested_amount: "1000.05",
      requested_currency: "CDF",
      requested_fee_mode: "DEDUCT",
      returned_amount: "1000.00",
      returned_currency: "CDF",
      returned_fee_mode: "DEDUCT",
      returned_fee: "5.00",
      returned_debit: "1000.00",
      returned_credit: "995.00",
      returned_transaction_id: "synthetic-returned-id",
      reference_matches: true,
    });
    expect(evidence.events).toEqual([
      {
        stage: "create",
        code: "HTTP_RESPONSE_RECEIVED",
        observed_at: 1700000001.125,
        http_status: 200,
      },
    ]);
    expect(original.view).toEqual(before.view);
    expect(JSON.stringify(evidence)).not.toMatch(
      /private-|243800000001|correlation_id|account_number|access_token/,
    );
  });

  it("preserves actual rejection reasons and filters untrusted diagnostics instead of inventing missing response values", () => {
    const original = record();
    original.creation_response = undefined;
    original.provider_diagnostics!.creation!.push({
      stage: "create",
      code: "PAYMENT_RESPONSE_REJECTED",
      observed_at: 1700000001.126,
      http_status: null,
      validation_issues: ["AMOUNT_INVALID", "AMOUNT_INVALID"],
    });
    const last = original.provider_diagnostics!.creation!.at(-1)!;
    Object.assign(last, {
      validation_issues: ["AMOUNT_INVALID", "private-provider-token", {}],
      payload: "private-provider-body",
    });
    const evidence = paymentCreationEvidence(original)!;
    expect(evidence.validation_basis).toBe("recorded");
    expect(evidence.validation_issues).toEqual(["AMOUNT_INVALID"]);
    expect(evidence.comparison).toBeNull();
    expect(JSON.stringify(evidence)).not.toContain("private-");
    expect(paymentProviderDiagnostics([last])[0]!.validation_issues).toEqual([
      "AMOUNT_INVALID",
    ]);
  });

  it("does not mistake an OAuth response or a transport timeout for a financial response", () => {
    const original = record();
    original.creation_response = undefined;
    original.provider_diagnostics!.creation = [
      {
        stage: "oauth",
        code: "HTTP_RESPONSE_RECEIVED",
        observed_at: 1700000001,
        http_status: 200,
      },
      {
        stage: "create",
        code: "TIMEOUT",
        observed_at: 1700000121,
        http_status: null,
      },
    ];
    expect(paymentCreationEvidence(original)).toMatchObject({
      validation_basis: null,
      validation_issues: [],
      comparison: null,
      events: [
        { stage: "oauth", http_status: 200 },
        { stage: "create", code: "TIMEOUT", http_status: null },
      ],
    });
  });

  it("accepts ADD surcharge arithmetic while distinguishing excess precision from a different amount", () => {
    const original = record();
    const input = {
      ...original.input,
      amount_minor: "500",
      currency: "USD",
      fee_mode: "ADD" as const,
    };
    const response = {
      id: "test-txn-123",
      thirdPartyReference: "1747048220",
      feeMode: "ADD",
      currency: "USD",
      amount: "5.00",
      totalFee: "1.24",
      amountDebited: "6.24",
      amountCredited: "5.00",
      url: null,
      qr: null,
    };
    expect(
      paymentResponseIssues(response, input, "1747048220", "ADD", true),
    ).toEqual([]);
    expect(
      paymentResponseIssues(
        { ...response, amount: "5.001" },
        input,
        "1747048220",
        "ADD",
        true,
      ),
    ).toEqual(["AMOUNT_INVALID"]);
    expect(
      paymentResponseIssues(
        { ...response, amount: "5.01" },
        input,
        "1747048220",
        "ADD",
        true,
      ),
    ).toEqual(["AMOUNT_MISMATCH"]);
  });
});

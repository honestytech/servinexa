import { describe, expect, it, vi } from "vitest";
import type { CommerceCheckoutView } from "@servinexa/contracts";
import {
  commerceGatewayConfiguration,
  commerceGatewayResult,
  assertCommerceCommand,
  type CommerceGatewayRequest,
} from "../../apps/api/src/application/commerce-checkout.js";
import { CommerceGateway } from "../../apps/api/src/infrastructure/commerce-gateway.js";
import type { PinnedTransport } from "../../apps/api/src/infrastructure/http-egress.js";
import {
  checkoutSnapshotFixture,
  commerceGatewayFixture,
  commerceGatewayReply,
} from "../fixtures/commerce-checkout.js";
const request = (): CommerceGatewayRequest => ({
  merchant_id: "owned-shop",
  schema_version: 1,
  operation_id: "a".repeat(32),
  command: "checkout.create",
  original_command: "checkout.create",
  request_reference: "b".repeat(32),
  catalog_id: "12345",
  items: [{ retailer_id: "dress-red-M", quantity: 2 }],
  expected: null,
});
describe("provider-neutral checkout trust and transition policy", () => {
  it("preserves exact authoritative totals and rejects unapproved checkout origins and changed settlement facts", () => {
    const input = request();
    expect(
      commerceGatewayResult(
        commerceGatewayReply(input),
        input,
        commerceGatewayFixture,
        1000,
      ),
    ).toMatchObject({
      outcome: "succeeded",
      snapshot: { amount_minor: "3998", payment: "pending", stock: "reserved" },
    });
    for (const checkout_url of [
      "http://pay.example/x",
      "https://evil.example/x",
      "https://user:pass@pay.example/x",
      "https://pay.example/x#secret",
    ]) {
      expect(() =>
        commerceGatewayResult(
          commerceGatewayReply(input, {
            ...checkoutSnapshotFixture(),
            checkout_url,
          }),
          input,
          commerceGatewayFixture,
          1000,
        ),
      ).toThrow();
    }
    const verify = {
      ...input,
      command: "payment.verify" as const,
      original_command: "payment.verify" as const,
      expected: checkoutSnapshotFixture(),
    };
    for (const change of [
      { amount_minor: "1" },
      { currency: "EUR" },
      { order_id: "another" },
      { reservation_id: "another" },
      { checkout_id: "another" },
      { amount_minor: 3998 },
      { stock: "committed" },
      { catalog: "updated" },
    ]) {
      expect(() =>
        commerceGatewayResult(
          {
            ...commerceGatewayReply(verify),
            snapshot: {
              ...checkoutSnapshotFixture(),
              payment: "paid",
              ...change,
            },
          },
          verify,
          commerceGatewayFixture,
          1000,
        ),
      ).toThrow();
    }
    expect(() =>
      commerceGatewayResult(
        commerceGatewayReply(input, {
          ...checkoutSnapshotFixture(),
          expires_at: 1e300,
        }),
        input,
        commerceGatewayFixture,
        1000,
      ),
    ).toThrow();
  });
  it("never permits stock deduction before verified payment, reopening cancelled checkout or writing through uncertainty", () => {
    const current: CommerceCheckoutView = {
      revision: 2,
      snapshot: checkoutSnapshotFixture(),
      operation: {
        id: "a".repeat(32),
        command: "checkout.create",
        state: "succeeded",
      },
    };
    expect(() => assertCommerceCommand("stock.commit", current)).toThrow(
      "COMMERCE_STATE_CONFLICT",
    );
    current.snapshot!.payment = "paid";
    expect(() => assertCommerceCommand("stock.commit", current)).not.toThrow();
    expect(() => assertCommerceCommand("checkout.cancel", current)).toThrow();
    current.operation.state = "unknown";
    expect(() => assertCommerceCommand("stock.commit", current)).toThrow(
      "COMMERCE_RECONCILIATION_REQUIRED",
    );
    current.operation.state = "succeeded";
    current.snapshot!.stock = "released";
    expect(() => assertCommerceCommand("checkout.create", current)).toThrow();
  });
  it("accepts terminal not-executed proof only for reconciliation, not ordinary provider failures", () => {
    const input = request(),
      reply = {
        merchant_id: input.merchant_id,
        schema_version: 1,
        operation_id: input.operation_id,
        command: input.command,
        outcome: "rejected",
        code: "not_executed",
      };
    expect(() =>
      commerceGatewayResult(reply, input, commerceGatewayFixture, 1000),
    ).toThrow();
    expect(
      commerceGatewayResult(
        reply,
        { ...input, command: "operation.lookup" },
        commerceGatewayFixture,
        1000,
      ),
    ).toEqual({ outcome: "rejected", code: "not_executed" });
    expect(() =>
      commerceGatewayConfiguration({
        ...commerceGatewayFixture,
        checkout_origins: ["https://pay.example/"],
      }),
    ).toThrow();
  });
});
describe("bounded approved merchant gateway transport", () => {
  it("uses pinned HTTPS, a fixed approved path and a one-use key without automatic writes or retries", async () => {
    const send = vi.fn<PinnedTransport["request"]>().mockResolvedValue({
      status: 200,
      headers: { "content-type": "application/json" },
      payload: Buffer.from(JSON.stringify(commerceGatewayReply(request()))),
    });
    const gateway = new CommerceGateway(commerceGatewayFixture, {
      request: send,
    });
    expect(send).not.toHaveBeenCalled();
    await gateway.request(request(), "synthetic-merchant-secret");
    const [policy, prepared, limit, signal, , statuses] = send.mock.calls[0]!;
    expect(policy.local_fixture).toBe(false);
    expect(policy.addresses).toEqual(["8.8.8.8"]);
    expect(prepared.url).toBe("https://merchant.example/servinexa/commerce");
    expect(prepared.headers["idempotency-key"]).toBe(request().operation_id);
    expect(prepared.url).not.toContain("synthetic-merchant-secret");
    expect(limit).toBe(32768);
    expect(signal.aborted).toBe(false);
    expect(statuses).toEqual([200]);
    await gateway.request(
      { ...request(), command: "operation.lookup" },
      "synthetic-merchant-secret",
    );
    expect(send.mock.calls[1]![1].headers).not.toHaveProperty(
      "idempotency-key",
    );
    send.mockRejectedValue(new Error("synthetic private provider detail"));
    await expect(
      gateway.request(request(), "synthetic-merchant-secret"),
    ).rejects.toMatchObject({ code: "COMMERCE_OUTCOME_UNKNOWN" });
    expect(send).toHaveBeenCalledTimes(3);
  });
  it("rejects private pins, redirects, malformed bodies and secret echoes without exposing raw provider output", async () => {
    expect(
      () =>
        new CommerceGateway({
          ...commerceGatewayFixture,
          addresses: ["127.0.0.1"],
        }),
    ).toThrow();
    for (const response of [
      {
        status: 302,
        headers: { "content-type": "application/json" },
        payload: Buffer.from("{}"),
      },
      {
        status: 200,
        headers: { "content-type": "text/plain" },
        payload: Buffer.from("{}"),
      },
      {
        status: 200,
        headers: { "content-type": "application/json" },
        payload: Buffer.from('{"token":"synthetic-merchant-secret"}'),
      },
      {
        status: 200,
        headers: { "content-type": "application/json" },
        payload: Buffer.from("{"),
      },
    ]) {
      const send = vi
        .fn<PinnedTransport["request"]>()
        .mockResolvedValue(response);
      await expect(
        new CommerceGateway(commerceGatewayFixture, { request: send }).request(
          request(),
          "synthetic-merchant-secret",
        ),
      ).rejects.toMatchObject({ code: "COMMERCE_OUTCOME_UNKNOWN" });
      expect(send).toHaveBeenCalledOnce();
    }
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  MAKUTA_UAT_CALLBACK_PATH,
  MAKUTA_UAT_RETURN_PATH,
} from "@servinexa/contracts";
import { createApp } from "../../apps/api/src/app.js";
import {
  ControlRejected,
  type ControlPlane,
} from "../../apps/api/src/application/control-plane.js";
import type { PaymentService } from "../../apps/api/src/application/payment-service.js";

const appId = "a".repeat(32),
  connectionId = "b".repeat(32),
  paymentId = "c".repeat(32);
const identity = {
  actor_id: "synthetic",
  tenant_id: "owned",
  role: "admin",
  development: false,
};
const control = {
  options: {
    identity: {
      development: false,
      verify: async (token: unknown) => {
        if (token !== "synthetic-owned-token")
          throw new ControlRejected(401, "AUTH_REQUIRED");
        return identity;
      },
    },
  },
} as unknown as ControlPlane;
const headers = { authorization: "Bearer synthetic-owned-token" };
describe("authenticated UAT payment HTTP composition", () => {
  it("keeps the default disabled and public URLs absent", async () => {
    const app = createApp(control);
    try {
      expect(
        (await app.inject(`/control/api/payments/apps/${appId}/status`))
          .statusCode,
      ).toBe(401);
      expect(
        (
          await app.inject({
            url: `/control/api/payments/apps/${appId}/status`,
            headers,
          })
        ).json(),
      ).toEqual({
        enabled: false,
        connections: [],
      });
      expect((await app.inject(MAKUTA_UAT_RETURN_PATH)).statusCode).toBe(404);
      expect(
        (
          await app.inject({
            method: "POST",
            url: MAKUTA_UAT_CALLBACK_PATH,
            payload: { txnId: "unknown" },
          })
        ).statusCode,
      ).toBe(404);
    } finally {
      await app.close();
    }
  });
  it("validates scopes and bounds without initiating provider calls on reads", async () => {
    const status = vi.fn(async () => ({ enabled: true, connections: [] }));
    const page = vi.fn(async () => ({
      items: [],
      total: 0,
      next_cursor: null,
    }));
    const create = vi.fn(async () => ({})),
      verify = vi.fn(async () => ({}));
    const app = createApp(control, {
      payments: { status, page, create, verify } as unknown as PaymentService,
    });
    const root = `/control/api/payments/apps/${appId}/connections/${connectionId}/payments`;
    try {
      expect((await app.inject({ url: root, headers })).statusCode).toBe(200);
      expect(page).toHaveBeenCalledWith(
        identity,
        appId,
        connectionId,
        undefined,
      );
      expect(
        (await app.inject({ url: root + "?request_id=" + paymentId, headers }))
          .statusCode,
      ).toBe(200);
      expect(page).toHaveBeenLastCalledWith(
        identity,
        appId,
        connectionId,
        undefined,
        paymentId,
      );
      for (const query of [
        "request_id=invalid",
        "request_id=" + paymentId + "&cursor=opaque",
      ])
        expect(
          (await app.inject({ url: root + "?" + query, headers })).statusCode,
        ).toBe(422);
      expect(
        (await app.inject({ url: root + "?tenant_id=other", headers }))
          .statusCode,
      ).toBe(422);
      expect(
        (
          await app.inject({
            url: root + "?cursor=" + "a".repeat(257),
            headers,
          })
        ).statusCode,
      ).toBe(422);
      expect(
        (await app.inject({ url: root.replace(appId, "invalid"), headers }))
          .statusCode,
      ).toBe(422);
      expect(
        (
          await app.inject({
            url: root,
            method: "POST",
            headers,
            payload: { data: "x".repeat(4096) },
          })
        ).statusCode,
      ).toBe(413);
      expect(create).not.toHaveBeenCalled();
      expect(verify).not.toHaveBeenCalled();
      expect(
        (
          await app.inject({
            url: root,
            method: "POST",
            headers,
            payload: { confirmProviderCalls: true },
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await app.inject({
            url: root + `/${paymentId}/verify`,
            method: "POST",
            headers,
            payload: { confirmProviderCalls: true },
          })
        ).statusCode,
      ).toBe(200);
    } finally {
      await app.close();
    }
  });
  it("never trusts callback status, query parameters, or spoofed forwarding headers", async () => {
    const record = vi.fn(async () => {});
    const app = createApp(control, {
      payments: {} as PaymentService,
      paymentCallbacks: {
        addresses: ["8.8.8.8"],
        proxy_addresses: ["127.0.0.1"],
        record,
      },
    });
    try {
      const payload = {
        txnId: "synthetic-txn",
        status: "TS",
        message: "do-not-store-this",
      };
      expect(
        (
          await app.inject({
            method: "POST",
            url: MAKUTA_UAT_CALLBACK_PATH,
            payload,
            headers: { "x-forwarded-for": "8.8.8.8" },
          })
        ).statusCode,
      ).toBe(403);
      expect(record).not.toHaveBeenCalled();
      await app.inject({
        method: "POST",
        url: MAKUTA_UAT_CALLBACK_PATH,
        payload,
        headers: { "x-servinexa-payment-source-ip": "8.8.8.8" },
      });
      expect(record).toHaveBeenCalledExactlyOnceWith("synthetic-txn");
      const returned = await app.inject(
        MAKUTA_UAT_RETURN_PATH + "?status=TS&otp=do-not-reflect-this",
      );
      expect(returned.statusCode).toBe(200);
      expect(returned.body).toContain("does not confirm payment");
      expect(returned.body).not.toMatch(/do-not-reflect-this|status=TS/);
      expect(returned.headers["cache-control"]).toBe("no-store");
      expect(
        (
          await app.inject({
            url: MAKUTA_UAT_RETURN_PATH,
            headers: { "accept-language": "fr" },
          })
        ).body,
      ).toContain("ne confirme pas");
    } finally {
      await app.close();
    }
  });
  it("accepts only the exact approved Docker proxy and overwritten provider source", async () => {
    const record = vi.fn(async () => {});
    const app = createApp(control, {
      payments: {} as PaymentService,
      paymentCallbacks: {
        addresses: ["8.8.8.8"],
        proxy_addresses: ["172.17.0.1"],
        record,
      },
    });
    const callback = (peer: string, header: string) =>
      app.inject({
        method: "POST",
        url: MAKUTA_UAT_CALLBACK_PATH,
        remoteAddress: peer,
        headers: { "x-servinexa-payment-source-ip": header },
        payload: { txnId: "synthetic-txn" },
      });
    try {
      expect((await callback("172.17.0.2", "8.8.8.8")).statusCode).toBe(403);
      expect((await callback("172.17.0.1", "8.8.4.4")).statusCode).toBe(403);
      expect((await callback("172.17.0.1", "8.8.8.8")).statusCode).toBe(200);
      expect(record).toHaveBeenCalledExactlyOnceWith("synthetic-txn");
    } finally {
      await app.close();
    }
  });
  it("rejects malformed callback bodies instead of falsely acknowledging delivery", async () => {
    const record = vi.fn(async () => {});
    const app = createApp(control, {
      payments: {} as PaymentService,
      paymentCallbacks: {
        addresses: ["8.8.8.8"],
        proxy_addresses: ["127.0.0.1"],
        record,
      },
    });
    try {
      for (const payload of [
        {},
        { txnId: "" },
        { txnId: "bad\n" },
        { txnId: 123 },
        [],
      ])
        expect(
          (
            await app.inject({
              method: "POST",
              url: MAKUTA_UAT_CALLBACK_PATH,
              headers: { "x-servinexa-payment-source-ip": "8.8.8.8" },
              payload,
            })
          ).statusCode,
        ).toBe(422);
      expect(record).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
  it("does not acknowledge a callback when durable handoff fails", async () => {
    const app = createApp(control, {
      payments: {} as PaymentService,
      paymentCallbacks: {
        addresses: ["8.8.8.8"],
        proxy_addresses: ["127.0.0.1"],
        record: vi.fn(async () => {
          throw new ControlRejected(503, "PAYMENT_CALLBACK_BUSY");
        }),
      },
    });
    try {
      expect(
        (
          await app.inject({
            method: "POST",
            url: MAKUTA_UAT_CALLBACK_PATH,
            headers: { "x-servinexa-payment-source-ip": "8.8.8.8" },
            payload: { txnId: "synthetic-txn" },
          })
        ).statusCode,
      ).toBe(503);
    } finally {
      await app.close();
    }
  });
  it("durably hands off a bounded callback reference without trusting customer-supplied scope", async () => {
    const record = vi.fn(async () => {});
    const app = createApp(control, {
      payments: {} as PaymentService,
      paymentCallbacks: {
        addresses: ["8.8.8.8"],
        proxy_addresses: ["127.0.0.1"],
        record,
      },
    });
    const callback = (payload: Record<string, unknown>) =>
      app.inject({
        method: "POST",
        url: MAKUTA_UAT_CALLBACK_PATH,
        headers: { "x-servinexa-payment-source-ip": "8.8.8.8" },
        payload,
      });
    try {
      expect(
        (
          await callback({
            txnId: "synthetic-txn",
            thirdPartyReference: paymentId,
            tenant_id: "attacker",
            state: "TS",
            amount: "do-not-store",
          })
        ).statusCode,
      ).toBe(200);
      expect(record).toHaveBeenCalledExactlyOnceWith(
        "synthetic-txn",
        paymentId,
      );
      for (const reference of [
        "../other",
        "",
        "a".repeat(33),
        "a".repeat(32) + "\n",
      ]) {
        await callback({
          txnId: "synthetic-txn",
          thirdPartyReference: reference,
        });
      }
      expect(record).toHaveBeenCalledTimes(5);
      expect(record).toHaveBeenLastCalledWith("synthetic-txn");
      expect(
        (await callback({ txnId: "synthetic-txn", data: "x".repeat(2048) }))
          .statusCode,
      ).toBe(413);
    } finally {
      await app.close();
    }
  });
});

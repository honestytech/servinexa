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
    validationKey: new Uint8Array(32).fill(1),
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
  it("passes MAKUTA's existing final-result contract without requiring signatures, credentials or an IP allowlist", async () => {
    const complete = vi.fn(async () => {});
    const record = vi.fn(async () => {});
    const app = createApp(control, {
      payments: {} as PaymentService,
      paymentCallbacks: { record, complete },
    });
    try {
      for (const remoteAddress of ["8.8.8.8", "2001:4860:4860::8888"]) {
        expect(
          (
            await app.inject({
              method: "POST",
              url: MAKUTA_UAT_CALLBACK_PATH,
              remoteAddress,
              payload: {
                scope: "ctob",
                status: "TS",
                txnId: "synthetic-txn",
                message: "do-not-forward",
                callbackReference: "synthetic-callback",
              },
            })
          ).statusCode,
        ).toBe(200);
        expect(complete).toHaveBeenLastCalledWith(
          {
            scope: "ctob",
            status: "TS",
            txnId: "synthetic-txn",
            message: "do-not-forward",
            callbackReference: "synthetic-callback",
          },
          remoteAddress,
        );
      }
      for (const change of [
        { status: ["TS"] },
        { status: "unknown" },
        { scope: "btoc" },
        { callbackReference: {} },
        { callbackReference: null },
        { callbackReference: "x".repeat(257) },
        { message: {} },
        { message: "x".repeat(1025) },
      ])
        expect(
          (
            await app.inject({
              method: "POST",
              url: MAKUTA_UAT_CALLBACK_PATH,
              payload: {
                scope: "ctob",
                status: "TS",
                txnId: "synthetic-txn",
                ...change,
              },
            })
          ).statusCode,
        ).toBe(422);
      expect(record).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
  it("retains incomplete hints without treating a merchant reference as callback identity", async () => {
    const complete = vi.fn(async () => {});
    const record = vi.fn(async () => {});
    const app = createApp(control, {
      payments: {} as PaymentService,
      paymentCallbacks: { record, complete },
    });
    try {
      for (const payload of [
        { txnId: "synthetic-txn", status: "TS" },
        { txnId: "synthetic-txn", scope: "ctob" },
      ]) {
        expect(
          (
            await app.inject({
              method: "POST",
              url: MAKUTA_UAT_CALLBACK_PATH,
              remoteAddress: "8.8.8.8",
              payload,
            })
          ).statusCode,
        ).toBe(200);
      }
      expect(record).toHaveBeenCalledTimes(2);
      expect(complete).not.toHaveBeenCalled();
      expect(
        (
          await app.inject({
            method: "POST",
            url: MAKUTA_UAT_CALLBACK_PATH,
            remoteAddress: "8.8.8.8",
            payload: {
              txnId: "synthetic-txn",
              scope: "ctob",
              status: "TS",
              thirdPartyReference: paymentId,
            },
          })
        ).statusCode,
      ).toBe(200);
      expect(complete).toHaveBeenCalledExactlyOnceWith(
        { txnId: "synthetic-txn", scope: "ctob", status: "TS" },
        "8.8.8.8",
      );
    } finally {
      await app.close();
    }
  });
  it("does not register native callbacks for an enabled service without native callback handling", async () => {
    const app = createApp(control, { payments: {} as PaymentService });
    try {
      expect(
        (
          await app.inject({
            method: "POST",
            url: MAKUTA_UAT_CALLBACK_PATH,
            payload: { txnId: "synthetic-txn" },
          })
        ).statusCode,
      ).toBe(404);
    } finally {
      await app.close();
    }
  });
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
      ).toBe(200);
      expect(record).toHaveBeenCalledExactlyOnceWith(
        "synthetic-txn",
        undefined,
        "127.0.0.1",
      );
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
  it.each([
    "8.8.8.8",
    "1.1.1.1",
    "2001:4860:4860::8888",
    "::ffff:808:808",
    "127.0.0.1",
    "172.17.0.1",
  ])(
    "accepts an untrusted callback hint from %s without IP configuration",
    async (peer) => {
      const record = vi.fn(async () => {});
      const app = createApp(control, {
        payments: {} as PaymentService,
        paymentCallbacks: {
          record,
        },
      });
      try {
        expect(
          (
            await app.inject({
              method: "POST",
              url: MAKUTA_UAT_CALLBACK_PATH,
              remoteAddress: peer,
              headers: {
                "x-servinexa-payment-source-ip": "not-an-address",
                "x-forwarded-for": "untrusted",
              },
              payload: { txnId: "synthetic-txn", status: "TS" },
            })
          ).statusCode,
        ).toBe(200);
        expect(record).toHaveBeenCalledExactlyOnceWith(
          "synthetic-txn",
          undefined,
          peer,
        );
      } finally {
        await app.close();
      }
    },
  );
  it("attributes anonymous admission to an overwritten source header only through a configured proxy, even without filtering", async () => {
    const record = vi.fn(async () => {});
    const app = createApp(control, {
      payments: {} as PaymentService,
      paymentCallbacks: { record, proxy_addresses: ["172.17.0.1"] },
    });
    try {
      for (const peer of ["172.17.0.1", "172.17.0.2"]) {
        expect(
          (
            await app.inject({
              method: "POST",
              url: MAKUTA_UAT_CALLBACK_PATH,
              remoteAddress: peer,
              headers: { "x-servinexa-payment-source-ip": "8.8.8.8" },
              payload: { txnId: "synthetic-txn" },
            })
          ).statusCode,
        ).toBe(200);
        expect(record).toHaveBeenLastCalledWith(
          "synthetic-txn",
          undefined,
          peer === "172.17.0.1" ? "8.8.8.8" : peer,
        );
      }
    } finally {
      await app.close();
    }
  });
  it("enforces an enabled allowlist and trusts source headers only from exact configured proxy peers", async () => {
    const record = vi.fn(async () => {});
    const app = createApp(control, {
      payments: {} as PaymentService,
      paymentCallbacks: {
        record,
        ip_filter: {
          addresses: ["8.8.8.8"],
          proxy_addresses: ["172.17.0.1"],
        },
      },
    });
    const cases: {
      peer: string;
      headers?: Record<string, string>;
      status: number;
    }[] = [
      { peer: "8.8.8.8", status: 200 },
      { peer: "::ffff:8.8.8.8", status: 200 },
      { peer: "1.1.1.1", status: 403 },
      {
        peer: "1.1.1.1",
        headers: {
          "x-servinexa-payment-source-ip": "8.8.8.8",
          "x-forwarded-for": "8.8.8.8",
        },
        status: 403,
      },
      {
        peer: "172.17.0.2",
        headers: { "x-servinexa-payment-source-ip": "8.8.8.8" },
        status: 403,
      },
      {
        peer: "172.17.0.1",
        headers: { "x-servinexa-payment-source-ip": "8.8.8.8" },
        status: 200,
      },
      {
        peer: "::ffff:172.17.0.1",
        headers: { "x-servinexa-payment-source-ip": "::ffff:8.8.8.8" },
        status: 200,
      },
      { peer: "172.17.0.1", status: 403 },
      {
        peer: "172.17.0.1",
        headers: { "x-forwarded-for": "8.8.8.8" },
        status: 403,
      },
      {
        peer: "172.17.0.1",
        headers: { "x-servinexa-payment-source-ip": "invalid" },
        status: 403,
      },
      {
        peer: "172.17.0.1",
        headers: { "x-servinexa-payment-source-ip": "8.8.8.8, 1.1.1.1" },
        status: 403,
      },
    ];
    let accepted = 0;
    try {
      for (const { peer, headers, status } of cases) {
        const response = await app.inject({
          method: "POST",
          url: MAKUTA_UAT_CALLBACK_PATH,
          remoteAddress: peer,
          headers: headers ?? {},
          payload: { txnId: "synthetic-txn", status: "TS" },
        });
        expect(response.statusCode).toBe(status);
        if (status === 200) accepted++;
        else
          expect(response.json()).toEqual({
            error: "PAYMENT_CALLBACK_SOURCE_REJECTED",
          });
        expect(record).toHaveBeenCalledTimes(accepted);
      }
      expect(record.mock.calls).toEqual(
        Array.from({ length: accepted }, () => [
          "synthetic-txn",
          undefined,
          "8.8.8.8",
        ]),
      );
    } finally {
      await app.close();
    }
  });
  it("rejects malformed callback bodies instead of falsely acknowledging delivery", async () => {
    const record = vi.fn(async () => {});
    const app = createApp(control, {
      payments: {} as PaymentService,
      paymentCallbacks: {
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
        record,
      },
    });
    const callback = (payload: Record<string, unknown>) =>
      app.inject({
        method: "POST",
        url: MAKUTA_UAT_CALLBACK_PATH,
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
        "127.0.0.1",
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
      expect(record).toHaveBeenLastCalledWith(
        "synthetic-txn",
        undefined,
        "127.0.0.1",
      );
      expect(
        (await callback({ txnId: "synthetic-txn", data: "x".repeat(2048) }))
          .statusCode,
      ).toBe(413);
    } finally {
      await app.close();
    }
  });
});

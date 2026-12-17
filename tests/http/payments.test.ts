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
      await app.inject({
        method: "POST",
        url: MAKUTA_UAT_CALLBACK_PATH,
        payload,
        headers: { "x-forwarded-for": "8.8.8.8" },
      });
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
});

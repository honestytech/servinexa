import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../apps/api/src/app.js";
import { registerNativeMeta } from "../../apps/api/src/http/meta-whatsapp.js";
import type { PostgresMetaStore } from "../../apps/api/src/infrastructure/meta-whatsapp-store.js";
import type { MetaConnection } from "../../apps/api/src/application/meta-whatsapp.js";
import { ControlRejected } from "../../apps/api/src/application/control-policy.js";

const config = {
  purpose: "meta-webhook-verification" as const,
  appSlot: "servinexa-connect",
  verifyToken: randomBytes(32).toString("hex"),
};
const apps: ReturnType<typeof createApp>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});
function fixture(enabled = true) {
  const app = createApp(
    undefined,
    enabled ? { metaWebhookVerification: config } : {},
  );
  apps.push(app);
  return app;
}
function query(changes: Record<string, string> = {}) {
  return (
    "?" +
    new URLSearchParams({
      "hub.mode": "subscribe",
      "hub.verify_token": config.verifyToken,
      "hub.challenge": "123456789",
      ...changes,
    })
  );
}
const paths = [
  "/api/v1/webhooks/meta/whatsapp/servinexa-connect",
  "/webhooks/meta/whatsapp/servinexa-connect",
] as const;
describe.each(paths)("Meta callback verification (%s)", (path) => {
  it("is absent by default and verifies anonymously only for the configured app and token", async () => {
    const disabled = fixture(false);
    for (const method of ["GET", "POST"] as const)
      expect((await disabled.inject({ method, url: path })).statusCode).toBe(
        404,
      );
    const app = fixture();
    const response = await app.inject(path + query());
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("123456789");
    expect(response.headers["content-type"]).toContain("text/plain");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers.location).toBeUndefined();
    expect(
      (
        await app.inject(
          path.replace("servinexa-connect", "another-app") + query(),
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: "HEAD", url: path + query() })).statusCode,
    ).toBe(404);
  });
  it("rejects wrong or ambiguous tokens, missing parameters and unsafe challenges without echoing them", async () => {
    const app = fixture();
    for (const suffix of [
      "",
      query({ "hub.mode": "unsubscribe" }),
      query({ "hub.verify_token": "wrong" }),
      query({ "hub.verify_token": "x".repeat(4097) }),
      query({ "hub.challenge": "" }),
      query({ "hub.challenge": "x".repeat(513) }),
      query({ "hub.challenge": "<script>" }),
      query({ "hub.challenge": "123\n" }),
      query() + "&hub.verify_token=another",
      query() + "&hub.challenge=another",
      query() + "&hub.mode=subscribe",
    ]) {
      const response = await app.inject(path + suffix);
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: "META_VERIFICATION_DENIED" });
      expect(response.body).not.toContain(config.verifyToken);
      expect(response.headers["cache-control"]).toBe("no-store");
    }
  });
  it("never acknowledges a delivery or parses its payload in verification-only mode", async () => {
    const app = fixture();
    for (const [headers, payload] of [
      [
        { "content-type": "application/json" },
        '{"object":"whatsapp_business_account"}',
      ],
      [{ "content-type": "application/json" }, "not-json"],
      [{ "content-type": "application/octet-stream" }, "x".repeat(300 * 1024)],
    ] as const) {
      const response = await app.inject({
        method: "POST",
        url: path,
        headers,
        payload,
      });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ error: "META_INGRESS_NOT_ACTIVATED" });
      expect(response.headers["retry-after"]).toBe("60");
      expect(response.headers["cache-control"]).toBe("no-store");
    }
  });
});
it("keeps challenge verification compatible with the durable native adapter", async () => {
  const app = fixture(false);
  const connections = vi.fn(async () => [
    { secrets: { verify_token: "verify-ref" } } as MetaConnection,
  ]);
  const accept = vi.fn();
  const resolve = vi.fn(async () => config.verifyToken);
  registerNativeMeta(
    app,
    { connections, accept } as unknown as PostgresMetaStore,
    { resolve },
  );
  for (const path of [paths[1]]) {
    expect((await app.inject(path + query())).body).toBe("123456789");
    expect(
      (await app.inject(path + query({ "hub.verify_token": "wrong" })))
        .statusCode,
    ).toBe(403);
  }
  expect(connections).toHaveBeenCalledWith(config.appSlot);
  expect(resolve).toHaveBeenCalledWith(expect.anything(), "verify-ref");
  expect(accept).not.toHaveBeenCalled();
});
it("passes exact raw bytes to durable ingress and waits for persistence before acknowledging", async () => {
  let commit!: () => void;
  const pending = new Promise<void>((resolve) => {
    commit = resolve;
  });
  const receive = vi.fn(() => pending);
  const app = createApp(undefined, {
    metaWebhookIngress: { ...config, receive },
  });
  apps.push(app);
  const bytes = Buffer.from('{\n "synthetic": 9007199254740993\n}');
  let finished = false;
  const response = app
    .inject({
      method: "POST",
      url: paths[0],
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": "synthetic-signature",
      },
      payload: bytes,
    })
    .then((result) => {
      finished = true;
      return result;
    });
  await vi.waitFor(() =>
    expect(receive).toHaveBeenCalledWith("synthetic-signature", bytes),
  );
  expect(finished).toBe(false);
  commit();
  expect((await response).statusCode).toBe(200);
  receive.mockRejectedValueOnce(
    new ControlRejected(503, "META_WEBHOOK_INBOX_LIMIT"),
  );
  const rejected = await app.inject({
    method: "POST",
    url: paths[0],
    headers: { "content-type": "application/json" },
    payload: "{}",
  });
  expect(rejected.statusCode).toBe(503);
  expect(rejected.json()).toEqual({ error: "META_WEBHOOK_INBOX_LIMIT" });
});

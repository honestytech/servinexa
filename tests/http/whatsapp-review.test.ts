import {
  chmodSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../apps/api/src/app.js";
import {
  WhatsAppReview,
  type WhatsAppReviewSender,
  type WhatsAppReviewStore,
} from "../../apps/api/src/application/whatsapp-review.js";
import { registerWhatsAppReview } from "../../apps/api/src/http/whatsapp-review.js";
import {
  validateWhatsAppReviewConfiguration,
  whatsAppReviewConfiguration,
  whatsAppReviewTarget,
  type WhatsAppReviewConfiguration,
} from "../../apps/api/src/config/whatsapp-review.js";
import { MetaReviewSender } from "../../apps/api/src/infrastructure/whatsapp-review-sender.js";
import {
  PinnedTransport,
  type HttpReply,
} from "../../apps/api/src/infrastructure/http-egress.js";
import { reviewConfig, reviewOperator } from "../fixtures/whatsapp-review.js";

const challenge = "00000000-0000-4000-8000-000000000001";
const root = "/control/api/operator/whatsapp-review";
const parameterizedConfig: WhatsAppReviewConfiguration = {
  ...reviewConfig,
  graphVersion: "v25.0",
  template: "jaspers_market_order_confirmation_v1",
  language: "en_US",
  templateBodyParameters: [
    "Synthetic Customer",
    "ORDER-SYNTHETIC-001",
    "December 1, 2026",
  ],
};
function fixture(config = reviewConfig) {
  const store: WhatsAppReviewStore = {
    outcome: vi.fn(async () => null),
    prepare: vi.fn(async () => ({ challenge, expires_at: 500 })),
    claim: vi.fn(async () => ({ dispatch: true, outcome: "unknown" as const })),
    finish: vi.fn(async () => {}),
  };
  const sender = {
    send: vi.fn<WhatsAppReviewSender["send"]>(async () => ({
      outcome: "accepted",
    })),
  };
  const revalidate = vi.fn(async () => {});
  const service = new WhatsAppReview(
    whatsAppReviewTarget(config),
    store,
    sender,
    revalidate,
  );
  return { service, store, sender, revalidate };
}
describe("protected WhatsApp review configuration", () => {
  const created: string[] = [];
  afterEach(() => {
    for (const path of created.splice(0))
      rmSync(path, { recursive: true, force: true });
  });
  it("is off by default and requires every exact protected fact, approved public pins and explicit current version", () => {
    expect(whatsAppReviewConfiguration({})).toBeUndefined();
    expect(() =>
      whatsAppReviewConfiguration({ SERVINEXA_WHATSAPP_REVIEW: "enabled" }),
    ).toThrow();
    expect(() =>
      whatsAppReviewConfiguration({
        SERVINEXA_WHATSAPP_REVIEW_CONFIG_FILE: "/not-read",
      }),
    ).toThrow();
    expect(validateWhatsAppReviewConfiguration(reviewConfig)).toEqual(
      reviewConfig,
    );
    for (const field of Object.keys(reviewConfig)) {
      const source = { ...reviewConfig } as Record<string, unknown>;
      delete source[field];
      expect(
        () => validateWhatsAppReviewConfiguration(source),
        field,
      ).toThrow();
    }
    for (const source of [
      { ...reviewConfig, graphVersion: "v20.0" },
      { ...reviewConfig, graphVersion: "v26.0" },
      { ...reviewConfig, graphAddresses: ["127.0.0.1"] },
      { ...reviewConfig, graphAddresses: ["10.1.2.3"] },
      { ...reviewConfig, graphAddresses: [] },
      { ...reviewConfig, recipientVerified: false },
      { ...reviewConfig, template: "" },
      { ...reviewConfig, language: "" },
      { ...reviewConfig, endpoint: "https://example.test" },
    ])
      expect(() => validateWhatsAppReviewConfiguration(source)).toThrow();
  });
  it("allows explicit v25/v27 and bounded ordered well-formed text body parameters without defaults", () => {
    expect(validateWhatsAppReviewConfiguration(parameterizedConfig)).toEqual(
      parameterizedConfig,
    );
    expect(
      validateWhatsAppReviewConfiguration({
        ...parameterizedConfig,
        graphVersion: "v27.0",
      }).graphVersion,
    ).toBe("v27.0");
    expect(
      validateWhatsAppReviewConfiguration({
        ...reviewConfig,
        graphVersion: "v25.0",
      }),
    ).not.toHaveProperty("templateBodyParameters");
    expect(
      validateWhatsAppReviewConfiguration({
        ...reviewConfig,
        templateBodyParameters: ["Élodie 😀", "x".repeat(1024)],
      }).templateBodyParameters,
    ).toEqual(["Élodie 😀", "x".repeat(1024)]);
    expect(
      validateWhatsAppReviewConfiguration({
        ...reviewConfig,
        templateBodyParameters: Array(10).fill("value"),
      }).templateBodyParameters,
    ).toHaveLength(10);
    for (const parameters of [
      undefined,
      null,
      "",
      [],
      Array(1),
      Array(11).fill("value"),
      [""],
      [" \t\n"],
      [42],
      [{ type: "text", text: "value" }],
      ["x".repeat(1025)],
      ["\ud800"],
      ["\udc00"],
    ]) {
      expect(() =>
        validateWhatsAppReviewConfiguration({
          ...reviewConfig,
          templateBodyParameters: parameters,
        }),
      ).toThrow("Invalid protected");
    }
    expect(() =>
      validateWhatsAppReviewConfiguration({
        ...reviewConfig,
        templateBodyParameters: Array(10).fill("é".repeat(1024)),
      }),
    ).toThrow("Invalid protected");
  });
  it("binds parameter contents, order, presence and the explicit version into the protected fingerprint only", async () => {
    const target = whatsAppReviewTarget(parameterizedConfig);
    const withoutParameters = { ...parameterizedConfig };
    delete withoutParameters.templateBodyParameters;
    for (const config of [
      withoutParameters,
      { ...parameterizedConfig, graphVersion: "v27.0" as const },
      {
        ...parameterizedConfig,
        templateBodyParameters: [
          "Changed Customer",
          "ORDER-SYNTHETIC-001",
          "December 1, 2026",
        ],
      },
      {
        ...parameterizedConfig,
        templateBodyParameters: [
          ...parameterizedConfig.templateBodyParameters!,
        ].reverse(),
      },
    ])
      expect(whatsAppReviewTarget(config).fingerprint).not.toBe(
        target.fingerprint,
      );
    const f = fixture(parameterizedConfig);
    const status = await f.service.status(reviewOperator);
    expect(status).toEqual({
      configured: true,
      template: parameterizedConfig.template,
      language: "en_US",
      masked_recipient: "••••••99",
      outcome: null,
    });
    expect(target).not.toHaveProperty("templateBodyParameters");
    for (const parameter of parameterizedConfig.templateBodyParameters!)
      expect(JSON.stringify({ status, target })).not.toContain(parameter);
  });
  it("only reads an owner-only regular config file and never echoes malformed secrets", () => {
    const directory = resolve(
      "test-results/whatsapp-review-config-" + randomUUID(),
    );
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    created.push(directory);
    const path = directory + "/config.json";
    writeFileSync(path, JSON.stringify(reviewConfig), { mode: 0o600 });
    const env = {
      SERVINEXA_WHATSAPP_REVIEW: "meta_test_sender",
      SERVINEXA_WHATSAPP_REVIEW_CONFIG_FILE: path,
    };
    expect(whatsAppReviewConfiguration(env)).toEqual(reviewConfig);
    writeFileSync(path, JSON.stringify(parameterizedConfig));
    expect(whatsAppReviewConfiguration(env)).toEqual(parameterizedConfig);
    writeFileSync(
      path,
      JSON.stringify({
        ...reviewConfig,
        templateBodyParameters: Array(10).fill("😀".repeat(512)),
      }),
    );
    expect(() => whatsAppReviewConfiguration(env)).toThrow("Owner-only");
    writeFileSync(path, JSON.stringify(reviewConfig));
    chmodSync(path, 0o644);
    expect(() => whatsAppReviewConfiguration(env)).toThrow("Owner-only");
    chmodSync(path, 0o600);
    symlinkSync(path, directory + "/link");
    expect(() =>
      whatsAppReviewConfiguration({
        ...env,
        SERVINEXA_WHATSAPP_REVIEW_CONFIG_FILE: directory + "/link",
      }),
    ).toThrow("Owner-only");
    writeFileSync(path, reviewConfig.accessToken);
    expect(() => whatsAppReviewConfiguration(env)).toThrow(
      /^Owner-only WhatsApp review configuration required$/,
    );
  });
});
describe("operator-only routes and one-use orchestration", () => {
  it("rejects customer admin/editor/viewer, development operators and scoped/service-like actors before metadata", async () => {
    const f = fixture();
    for (const actor of [
      ...(["admin", "editor", "viewer"] as const).map((role) => ({
        ...reviewOperator,
        role,
        tenant_id: "tenant",
      })),
      { ...reviewOperator, development: true },
      { ...reviewOperator, tenant_id: "tenant" },
    ]) {
      await expect(f.service.status(actor)).rejects.toMatchObject({
        status: 403,
      });
      await expect(f.service.prepare(actor)).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        f.service.send(actor, { challenge, confirmed: true }),
      ).rejects.toMatchObject({ status: 403 });
    }
    expect(f.sender.send).not.toHaveBeenCalled();
    f.revalidate.mockRejectedValueOnce(new Error("revoked"));
    await expect(f.service.status(reviewOperator)).rejects.toThrow("revoked");
  });
  it("exposes only safe metadata and requires exact explicit confirmation", async () => {
    const f = fixture();
    const app = createApp();
    registerWhatsAppReview(app, () => reviewOperator, f.service);
    try {
      const status = await app.inject({ method: "GET", url: root });
      expect(status.json()).toEqual({
        configured: true,
        template: reviewConfig.template,
        language: "fr",
        masked_recipient: "••••••99",
        outcome: null,
      });
      expect(status.body).not.toContain(reviewConfig.accessToken);
      expect(status.body).not.toContain(reviewConfig.phoneNumberId);
      expect(status.body).not.toContain(reviewConfig.recipient);
      for (const payload of [
        {},
        { challenge },
        { challenge, confirmed: false },
        { challenge, confirmed: true, to: reviewConfig.recipient },
        {
          challenge,
          confirmed: true,
          templateBodyParameters: ["browser text"],
        },
        { challenge: "invalid", confirmed: true },
      ]) {
        expect(
          (await app.inject({ method: "POST", url: root + "/send", payload }))
            .statusCode,
        ).toBe(422);
      }
      expect(
        (
          await app.inject({
            method: "POST",
            url: root + "/confirmations",
            payload: {},
          })
        ).json(),
      ).toEqual({ challenge, expires_at: 500 });
      expect(f.sender.send).not.toHaveBeenCalled();
      expect(
        (
          await app.inject({
            method: "POST",
            url: root + "/send",
            payload: { challenge, confirmed: true },
          })
        ).json(),
      ).toEqual({ outcome: "accepted" });
      expect(f.store.finish).toHaveBeenCalledWith(challenge, "accepted");
    } finally {
      await app.close();
    }
  });
  it("never dispatches consumed/ambiguous fences or persistence failures and sanitizes thrown adapter failures", async () => {
    const f = fixture();
    vi.mocked(f.store.claim).mockResolvedValueOnce({
      dispatch: false,
      outcome: "unknown",
    });
    expect(
      await f.service.send(reviewOperator, { challenge, confirmed: true }),
    ).toEqual({ outcome: "unknown" });
    expect(f.sender.send).not.toHaveBeenCalled();
    vi.mocked(f.store.claim).mockRejectedValueOnce(new Error("database down"));
    await expect(
      f.service.send(reviewOperator, { challenge, confirmed: true }),
    ).rejects.toThrow();
    expect(f.sender.send).not.toHaveBeenCalled();
    f.sender.send.mockRejectedValueOnce(new Error(reviewConfig.accessToken));
    expect(
      await f.service.send(reviewOperator, { challenge, confirmed: true }),
    ).toEqual({ outcome: "unknown" });
    vi.mocked(f.store.finish).mockRejectedValueOnce(
      new Error("uncertain commit"),
    );
    expect(
      await f.service.send(reviewOperator, { challenge, confirmed: true }),
    ).toEqual({ outcome: "unknown" });
  });
  it("is safe and unavailable when disabled", async () => {
    const app = createApp();
    registerWhatsAppReview(app, () => reviewOperator);
    try {
      expect((await app.inject(root)).json()).toEqual({ configured: false });
      expect(
        (
          await app.inject({
            method: "POST",
            url: root + "/send",
            payload: { challenge, confirmed: true },
          })
        ).statusCode,
      ).toBe(404);
    } finally {
      await app.close();
    }
  });
  it("exposes only the immediate allowlisted code after durable finish, never on replay or uncertain persistence", async () => {
    const f = fixture();
    const rejection = {
      outcome: "rejected" as const,
      diagnostic: {
        code: 190 as const,
        error_subcode: 463,
        message: "private",
      },
      payload: reviewConfig.accessToken,
    };
    f.sender.send.mockResolvedValue(rejection);
    const app = createApp();
    registerWhatsAppReview(app, () => reviewOperator, f.service);
    const send = async () =>
      (
        await app.inject({
          method: "POST",
          url: root + "/send",
          payload: { challenge, confirmed: true },
        })
      ).json();
    try {
      expect(await send()).toEqual({
        outcome: "rejected",
        diagnostic: { code: 190 },
      });
      expect(f.store.finish).toHaveBeenLastCalledWith(challenge, "rejected");
      vi.mocked(f.store.claim).mockResolvedValueOnce({
        dispatch: false,
        outcome: "rejected",
      });
      expect(await send()).toEqual({ outcome: "rejected" });
      expect(f.sender.send).toHaveBeenCalledTimes(1);
      vi.mocked(f.store.finish).mockRejectedValueOnce(new Error("uncertain"));
      expect(await send()).toEqual({ outcome: "unknown" });
      for (const outcome of ["accepted", "unknown"] as const) {
        f.sender.send.mockResolvedValueOnce({ ...rejection, outcome });
        expect(await send()).toEqual({ outcome });
      }
    } finally {
      await app.close();
    }
  });
});
describe("real fixed-origin Meta adapter with synthetic injected transport", () => {
  function adapter(reply: Partial<HttpReply> = {}, config = reviewConfig) {
    const transport = new PinnedTransport();
    const request = vi.spyOn(transport, "request").mockResolvedValue({
      status: 200,
      headers: { "content-type": "application/json" },
      payload: Buffer.from(
        JSON.stringify({
          messaging_product: "whatsapp",
          messages: [{ id: "wamid.synthetic" }],
        }),
      ),
      ...reply,
    });
    return { sender: new MetaReviewSender(config, transport), request };
  }
  it("posts the exact configured template and credentials only server-side, with a timeout and bounded body", async () => {
    const f = adapter();
    expect(await f.sender.send()).toEqual({ outcome: "accepted" });
    expect(f.request).toHaveBeenCalledTimes(1);
    const [policy, prepared, limit, signal, certificate, statuses] =
      f.request.mock.calls[0]!;
    expect(policy.origin).toBe("https://graph.facebook.com");
    expect(policy.addresses).toEqual(reviewConfig.graphAddresses);
    expect(prepared.url).toBe(
      `https://graph.facebook.com/v27.0/${reviewConfig.phoneNumberId}/messages`,
    );
    expect(prepared.method).toBe("POST");
    expect(prepared.headers.authorization).toBe(
      "Bearer " + reviewConfig.accessToken,
    );
    expect(JSON.parse(Buffer.from(prepared.body).toString())).toEqual({
      messaging_product: "whatsapp",
      to: reviewConfig.recipient,
      type: "template",
      template: { name: reviewConfig.template, language: { code: "fr" } },
    });
    expect(limit).toBe(16384);
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(certificate).toBeUndefined();
    expect(statuses).not.toContain(302);
  });
  it("preserves supplied v25.0 and three ordered text body parameters exactly in the server-only request", async () => {
    const f = adapter({}, parameterizedConfig);
    expect(await f.sender.send()).toEqual({ outcome: "accepted" });
    expect(f.request).toHaveBeenCalledTimes(1);
    const prepared = f.request.mock.calls[0]![1];
    expect(prepared.url).toBe(
      `https://graph.facebook.com/v25.0/${reviewConfig.phoneNumberId}/messages`,
    );
    expect(JSON.parse(Buffer.from(prepared.body).toString())).toEqual({
      messaging_product: "whatsapp",
      to: reviewConfig.recipient,
      type: "template",
      template: {
        name: "jaspers_market_order_confirmation_v1",
        language: { code: "en_US" },
        components: [
          {
            type: "body",
            parameters: parameterizedConfig.templateBodyParameters!.map(
              (text) => ({ type: "text", text }),
            ),
          },
        ],
      },
    });
  });
  it.each([400, 401, 403, 404, 429])(
    "reduces a valid Meta %s error to rejection without a payload leak",
    async (status) => {
      const f = adapter({
        status,
        payload: Buffer.from(
          JSON.stringify({
            error: { code: 190, message: reviewConfig.accessToken },
          }),
        ),
      });
      expect(await f.sender.send()).toEqual({
        outcome: "rejected",
        diagnostic: { code: 190 },
      });
      expect(f.request).toHaveBeenCalledTimes(1);
    },
  );
  it.each([10, 190, 200, 131030, 132000, 132001])(
    "projects only allowlisted code %s, ignoring all provider details and subcodes",
    async (code) => {
      const f = adapter({
        status: 400,
        payload: Buffer.from(
          JSON.stringify({
            error: {
              code,
              error_subcode: { private: reviewConfig.accessToken },
              message: reviewConfig.recipient,
              error_data: { details: reviewConfig.accessToken },
              fbtrace_id: "private-trace",
            },
          }),
        ),
      });
      expect(await f.sender.send()).toEqual({
        outcome: "rejected",
        diagnostic: { code },
      });
    },
  );
  it.each([
    [987654321, "rejected"],
    [-190, "rejected"],
    ["190", "unknown"],
    [190.5, "unknown"],
    [null, "unknown"],
    [Number.MAX_SAFE_INTEGER + 1, "unknown"],
  ])(
    "never echoes unrecognized or malformed code %s",
    async (code, outcome) => {
      const f = adapter({
        status: 400,
        payload: Buffer.from(
          JSON.stringify({
            error: {
              code,
              error_subcode: 190,
              message: reviewConfig.accessToken,
            },
          }),
        ),
      });
      expect(await f.sender.send()).toEqual({ outcome });
    },
  );
  it.each([
    { status: 302 },
    { status: 500 },
    { payload: Buffer.from("{") },
    { payload: Buffer.from('{"messages":[{"id":"invalid"}]}') },
    { headers: { "content-type": "text/html" } },
    { status: 400, payload: Buffer.from('{"error":"unstructured"}') },
    { status: 200, payload: Buffer.from('{"error":{"code":190}}') },
    {
      status: 400,
      payload: Buffer.from(
        '{"error":{"code":190},"messages":[{"id":"wamid.synthetic"}]}',
      ),
    },
  ])("treats ambiguous response as unknown without retries", async (reply) => {
    const f = adapter(reply);
    expect(await f.sender.send()).toEqual({ outcome: "unknown" });
    expect(f.request).toHaveBeenCalledTimes(1);
  });
  it("sanitizes timeouts, resource and transport errors and does not retry", async () => {
    const f = adapter();
    f.request.mockRejectedValueOnce(new Error(reviewConfig.accessToken));
    expect(await f.sender.send()).toEqual({ outcome: "unknown" });
    expect(f.request).toHaveBeenCalledTimes(1);
  });
});

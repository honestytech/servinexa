import { afterEach, describe, expect, it, vi } from "vitest";
import { ControlClient } from "@servinexa/api-client";
import type { ControlIdentity } from "@servinexa/contracts";
import type { CanonicalChannels } from "../../apps/api/src/application/channels.js";
import { createApp } from "../../apps/api/src/app.js";
import {
  ControlPlane,
  ControlRejected,
} from "../../apps/api/src/application/control-plane.js";
import {
  UssdFault,
  type CanonicalUssd,
} from "../../apps/api/src/application/ussd.js";

afterEach(() => vi.unstubAllGlobals());

describe("versioned API paths", () => {
  it.each([
    ["/control/api/studio/apps/:id", "/api/v1/control/studio/apps/:id"],
    [
      "/control/service-api/apps/:id/metadata",
      "/api/v1/service/apps/:id/metadata",
    ],
    ["/runtime/api/hybrid/:id", "/api/v1/runtime/hybrid/:id"],
    [
      "/public/web-chat/:id/conversations",
      "/api/v1/public/web-chat/:id/conversations",
    ],
    ["/channels/whatsapp/:id/webhook", "/api/v1/webhooks/whatsapp/:id"],
    [
      "/channels/whatsapp/twilio/:id/webhook",
      "/api/v1/webhooks/whatsapp/twilio/:id",
    ],
    ["/webhooks/meta/whatsapp/:id", "/api/v1/webhooks/meta/whatsapp/:id"],
  ])(
    "preserves scoped hooks, validation, parameters and errors for %s",
    async (legacy, canonical) => {
      const app = createApp();
      const handle = vi.fn(async () => ({ accepted: true }));
      await app.register(async (scoped) => {
        scoped.addHook("onRequest", async (request) => {
          if (request.headers.authorization !== "Bearer synthetic")
            throw new ControlRejected(401, "AUTH_REQUIRED");
        });
        scoped.post(
          legacy,
          {
            schema: {
              params: {
                type: "object",
                properties: { id: { type: "string", const: "owned" } },
                required: ["id"],
              },
              body: {
                type: "object",
                properties: { confirmed: { const: true } },
                required: ["confirmed"],
                additionalProperties: false,
              },
            },
          },
          async (request) => {
            expect(request.params).toEqual({ id: "owned" });
            expect(request.query).toEqual({ sequence: "2" });
            return handle();
          },
        );
      });
      try {
        for (const path of [legacy, canonical]) {
          const url = path.replace(":id", "owned") + "?sequence=2";
          const options = {
            method: "POST" as const,
            url,
            payload: { confirmed: true },
          };
          expect((await app.inject(options)).statusCode).toBe(401);
          const headers = { authorization: "Bearer synthetic" };
          expect(
            (await app.inject({ ...options, headers, payload: {} })).statusCode,
          ).toBe(422);
          const response = await app.inject({ ...options, headers });
          expect(response.statusCode).toBe(200);
          expect(response.headers.location).toBeUndefined();
          expect(response.json()).toEqual({ accepted: true });
          expect(
            (
              await app.inject({
                ...options,
                headers,
                url: url.replace("owned", "foreign"),
              })
            ).statusCode,
          ).toBe(422);
        }
        expect(handle).toHaveBeenCalledTimes(2);
      } finally {
        await app.close();
      }
    },
  );

  it("requests exact-contract latest mocks through the typed client without a pagination fallback", async () => {
    const fetch = vi.fn(async () => Response.json(null));
    vi.stubGlobal("fetch", fetch);
    const signal = new AbortController().signal;
    const app = "a".repeat(32), contract = "b".repeat(64);
    expect(await new ControlClient("synthetic").latestMockResponse(app, contract, signal)).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(
      `/servinexa-api/api/v1/control/connect/apps/${app}/mock-responses/${contract}`,
      expect.objectContaining({method: "GET", signal, cache: "no-store"}),
    );
  });
  it("shares admission budgets between old and canonical URLs and preserves HEAD policy", async () => {
    const app = createApp(undefined, {
      httpAdmission: {
        concurrent: 2,
        requestsPerMinute: 2,
        perIpPerMinute: 2,
        trackedIps: 2,
      },
    });
    app.get("/control/api/work", async () => ({ ok: true }));
    app.get(
      "/control/api/no-head",
      { exposeHeadRoute: false },
      async () => ({}),
    );
    try {
      expect((await app.inject("/control/api/work")).statusCode).toBe(200);
      expect(
        (await app.inject({ method: "HEAD", url: "/api/v1/control/work" }))
          .statusCode,
      ).toBe(200);
      expect((await app.inject("/api/v1/control/work")).statusCode).toBe(429);
      expect(
        app.hasRoute({ method: "HEAD", url: "/api/v1/control/no-head" }),
      ).toBe(false);
      expect((await app.inject("/health")).statusCode).toBe(200);
      expect(app.hasRoute({ method: "GET", url: "/api/v1/health" })).toBe(
        false,
      );
    } finally {
      await app.close();
    }
  });

  it("keeps USSD optional and authenticates before parsing on both URLs", async () => {
    const disabled = createApp();
    try {
      expect(
        (await disabled.inject({ method: "POST", url: "/api/v1/ussd" }))
          .statusCode,
      ).toBe(404);
    } finally {
      await disabled.close();
    }
    const process = vi.fn(async () => ({
      response: { USSD_BODY: "Synthetic response", END_OF_SESSION: "FALSE" },
    }));
    const carrier = {
      verify(header: unknown) {
        if (header !== "Bearer synthetic")
          throw new UssdFault(401, "Authentication required", 401);
        return "owned";
      },
      isCredential: () => false,
    };
    const app = createApp(undefined, {
      ussd: {
        options: { production: false },
        process,
      } as unknown as CanonicalUssd,
      carrier,
    });
    const fields = {
      SEQUENCE: "1",
      END_OF_SESSION: "FALSE",
      LANGUAGE: "ENG",
      SESSION_ID: "synthetic",
      SERVICE_KEY: "synthetic",
      USSD_BODY: "",
      MOBILE_NUMBER: "12025550123",
    };
    const payload =
      "<methodCall><methodName>USSD_MESSAGE</methodName><params><param><value><struct>" +
      Object.entries(fields)
        .map(
          ([name, value]) =>
            `<member><name>${name}</name><value><string>${value}</string></value></member>`,
        )
        .join("") +
      "</struct></value></param></params></methodCall>";
    try {
      for (const url of ["/api/v1/ussd/endpoint", "/api/v1/ussd"]) {
        const options = {
          method: "POST" as const,
          url,
          headers: { "content-type": "application/xml" },
        };
        expect(
          (await app.inject({ ...options, payload: "<invalid" })).statusCode,
        ).toBe(401);
        const response = await app.inject({
          ...options,
          headers: { ...options.headers, authorization: "Bearer synthetic" },
          payload,
        });
        expect(response.statusCode).toBe(200);
        expect(response.headers["content-type"]).toContain("application/xml");
        expect(response.body).toContain("Synthetic response");
      }
      expect(process).toHaveBeenCalledTimes(2);
      expect(process).toHaveBeenLastCalledWith("owned", fields);
    } finally {
      await app.close();
    }
  });

  it("retains the channel identity verifier instead of selecting human auth for canonical Web Chat", async () => {
    const human: ControlIdentity = {
      actor_id: "human",
      role: "admin" as const,
      tenant_id: "owned",
      development: true,
      production_allowed: false,
    };
    const chat: ControlIdentity = {
      actor_id: "chat",
      role: "viewer" as const,
      tenant_id: "owned",
      development: true,
      production_allowed: false,
    };
    const identity = {
      development: true,
      verify: vi.fn(async () => human),
      isCredential: () => false,
    };
    const chatIdentity = {
      development: true,
      verify: vi.fn(async () => chat),
      isCredential: () => false,
    };
    const control = new ControlPlane({
      identity,
      validationKey: new Uint8Array(32),
      templates: [],
      clock: () => 0,
      newId: () => "synthetic",
      repository: {
        collection: async () => { throw new Error("No collection access expected"); },
        application: async () => undefined,
        integrationReferences: async () => [],
        applications: async () => [],
        sandboxUsage: async () => null,
        createApplication: async () => {},
        tenants: async () => [],
        createTenant: async () => {},
        workspace: async () => {
          throw new Error("No workspace access expected");
        },
      },
      runtime: {
        run: async () => {
          throw new Error("No execution expected");
        },
      },
      integrations: { validate() {} },
    });
    const channels = {
      chat: vi.fn(async (actor: ControlIdentity) => ({
        actor: actor.actor_id,
      })),
    };
    const configured = createApp(control, {
      chatIdentity,
      channels: channels as unknown as CanonicalChannels,
    });
    try {
      for (const root of ["/control/api", "/api/v1/control"]) {
        const response = await configured.inject({
          url: root + "/channels/web-chat/conversations/" + "a".repeat(32),
          headers: { authorization: "Bearer synthetic-chat" },
        });
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ actor: "chat" });
      }
      expect(identity.verify).not.toHaveBeenCalled();
      expect(chatIdentity.verify).toHaveBeenCalledTimes(2);
      expect(
        (await configured.inject("/api/v1/control/platform/me")).json(),
      ).toMatchObject(human);
      expect(identity.verify).toHaveBeenCalledOnce();
    } finally {
      await configured.close();
    }
  });

  it("uses canonical paths for first-party JSON and document requests without changing the proxy base", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({ accepted: true }),
    );
    vi.stubGlobal("fetch", fetcher);
    const client = new ControlClient("synthetic", "/admin/servinexa-api");
    await client.request("/studio/apps?offset=50");
    await client.upload(
      "/platform/onboarding/documents",
      new File(["synthetic"], "fixture.txt", { type: "text/plain" }),
    );
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "/admin/servinexa-api/api/v1/control/studio/apps?offset=50",
      "/admin/servinexa-api/api/v1/control/platform/onboarding/documents",
    ]);
  });
});

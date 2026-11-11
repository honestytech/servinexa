import { createApp } from "../../apps/api/src/app.js";
import { request } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { httpAdmissionConfiguration } from "../../apps/api/src/config/http-admission.js";
import { registerHttpAdmission } from "../../apps/api/src/http/http-admission.js";

describe("bounded HTTP admission", () => {
  const defaults = {
    concurrent: 2,
    requestsPerMinute: 10,
    perIpPerMinute: 2,
    trackedIps: 2,
  };
  it("uses socket identities, bounds tracked IPs, resets windows and preserves cheap health checks", async () => {
    let now = 1000;
    const app = createApp();
    registerHttpAdmission(app, defaults, () => now);
    app.get("/work", async () => ({ ok: true }));
    try {
      for (let i = 0; i < 2; i++)
        expect(
          (
            await app.inject({
              url: "/work",
              headers: { "x-forwarded-for": "forged-" + i },
              remoteAddress: "192.0.2.1",
            })
          ).statusCode,
        ).toBe(200);
      const limited = await app.inject({
        url: "/work",
        headers: { "x-forwarded-for": "another" },
        remoteAddress: "192.0.2.1",
      });
      expect(limited.statusCode).toBe(429);
      expect(limited.headers["retry-after"]).toBe("59");
      expect(
        (await app.inject({ url: "/work", remoteAddress: "192.0.2.2" }))
          .statusCode,
      ).toBe(200);
      expect(
        (await app.inject({ url: "/work", remoteAddress: "192.0.2.3" }))
          .statusCode,
      ).toBe(429);
      expect((await app.inject("/health")).statusCode).toBe(200);
      now += 60000;
      expect(
        (await app.inject({ url: "/work", remoteAddress: "192.0.2.3" }))
          .statusCode,
      ).toBe(200);
    } finally {
      await app.close();
    }
  });
  it("releases concurrency after completed and failed handlers", async () => {
    const app = createApp();
    registerHttpAdmission(app, {
      ...defaults,
      concurrent: 1,
      perIpPerMinute: 10,
    });
    let complete: () => void = () => {};
    let started: () => void = () => {};
    const active = new Promise<void>((resolve) => {
      started = resolve;
    });
    app.get("/held", async () => {
      started();
      await new Promise<void>((resolve) => {
        complete = resolve;
      });
      return { ok: true };
    });
    app.get("/failure", async () => {
      throw new Error("Synthetic handler failure");
    });
    const held = app.inject("/held");
    try {
      await active;
      expect((await app.inject("/failure")).json().error).toBe(
        "HTTP_CONCURRENCY_LIMIT",
      );
      complete();
      expect((await held).statusCode).toBe(200);
      expect((await app.inject("/failure")).json().error).toBe(
        "CONTROL_PLANE_UNAVAILABLE",
      );
      expect((await app.inject("/failure")).json().error).toBe(
        "CONTROL_PLANE_UNAVAILABLE",
      );
    } finally {
      complete();
      await app.close();
    }
  });
  it("does not free an active handler lease when its client disconnects", async () => {
    const app = createApp();
    registerHttpAdmission(app, {
      ...defaults,
      concurrent: 1,
      perIpPerMinute: 10,
    });
    let complete: () => void = () => {};
    let started: () => void = () => {};
    const active = new Promise<void>((resolve) => {
      started = resolve;
    });
    app.get("/held", async () => {
      started();
      await new Promise<void>((resolve) => {
        complete = resolve;
      });
      return { ok: true };
    });
    app.get("/work", async () => ({ ok: true }));
    const origin = await app.listen({ host: "127.0.0.1", port: 0 });
    const client = request(origin + "/held");
    client.on("error", () => {});
    client.end();
    try {
      await active;
      const closed = new Promise<void>((resolve) => {
        client.once("close", resolve);
      });
      client.destroy();
      await closed;
      expect((await app.inject("/work")).json().error).toBe(
        "HTTP_CONCURRENCY_LIMIT",
      );
      complete();
      await vi.waitFor(async () => {
        expect((await app.inject("/work")).statusCode).toBe(200);
      });
    } finally {
      complete();
      client.destroy();
      await app.close();
    }
  });
  it("enforces the instance budget across distinct socket IPs", async () => {
    const app = createApp(undefined, {
      httpAdmission: {
        ...defaults,
        requestsPerMinute: 2,
        perIpPerMinute: 2,
        trackedIps: 3,
      },
    });
    app.get("/work", async () => ({ ok: true }));
    try {
      for (let i = 1; i <= 2; i++)
        expect(
          (await app.inject({ url: "/work", remoteAddress: "192.0.2." + i }))
            .statusCode,
        ).toBe(200);
      expect(
        (await app.inject({ url: "/work", remoteAddress: "192.0.2.3" }))
          .statusCode,
      ).toBe(429);
    } finally {
      await app.close();
    }
  });
  it("is opt-in and rejects invalid configured budgets", () => {
    expect(httpAdmissionConfiguration({})).toBeUndefined();
    expect(() =>
      httpAdmissionConfiguration({ SERVINEXA_HTTP_ADMISSION: "unknown" }),
    ).toThrow();
    expect(() =>
      httpAdmissionConfiguration({
        SERVINEXA_HTTP_ADMISSION: "bounded",
        SERVINEXA_HTTP_CONCURRENT: "NaN",
      }),
    ).toThrow();
    expect(() =>
      httpAdmissionConfiguration({
        SERVINEXA_HTTP_ADMISSION: "bounded",
        SERVINEXA_HTTP_TRACKED_IPS: "1000000",
      }),
    ).toThrow();
    expect(
      httpAdmissionConfiguration({ SERVINEXA_HTTP_ADMISSION: "bounded" }),
    ).toMatchObject({ concurrent: 64 });
  });
});

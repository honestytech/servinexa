import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import {
  EgressPolicy,
  HttpResponseRejected,
  PinnedTransport,
  type HttpResponseMetadata,
} from "../../apps/api/src/infrastructure/http-egress.js";

it.each([true, false])(
  "enforces the final dispatch authorization before sending HTTP bytes: %s",
  async (authorized) => {
    let received = 0;
    const observations: string[] = [];
    const server = createServer((_request, response) => {
      received++;
      response.end("{}");
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    try {
      const request = new PinnedTransport().request(
        new EgressPolicy({
          origin,
          addresses: ["127.0.0.1"],
          local_fixture: true,
        }),
        {
          method: "POST",
          url: origin + "/",
          headers: {},
          body: Buffer.from("{}"),
        },
        1024,
        AbortSignal.timeout(3000),
        undefined,
        undefined,
        undefined,
        () => {
          observations.push("dispatched");
          throw new Error("Synthetic observer failure");
        },
        async () => {
          observations.push("authorized");
          if (!authorized) throw new Error("Synthetic revoked authority");
        },
      );
      if (authorized) {
        await expect(request).resolves.toMatchObject({ status: 200 });
        expect(observations).toEqual(["authorized", "dispatched"]);
        expect(received).toBe(1);
      } else {
        await expect(request).rejects.toThrow();
        expect(observations).toEqual(["authorized"]);
        expect(received).toBe(0);
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  },
);

it.each([
  "encoded",
  "declared-size",
  "stream-size",
  "incomplete",
  "timeout",
] as const)(
  "retains bounded redacted HTTP metadata while still rejecting %s bodies",
  async (kind) => {
    const token = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    const correlation = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    const server = createServer((_request, response) => {
      response.writeHead(200, {
        "content-type": "application/json",
        "x-request-id": correlation,
        "x-correlation-id": token,
        "x-private-response": "never-retain-header",
        ...(kind === "encoded" ? { "content-encoding": "gzip" } : {}),
        ...(kind === "declared-size" || kind === "incomplete"
          ? { "content-length": "1000" }
          : {}),
      });
      if (kind === "incomplete" || kind === "timeout") {
        response.flushHeaders();
        response.write("private-body");
        if (kind === "incomplete") setImmediate(() => response.destroy());
      } else response.end("private-body".repeat(10));
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    try {
      const received: HttpResponseMetadata[] = [];
      let dispatched = false;
      const error = await new PinnedTransport()
        .request(
          new EgressPolicy({
            origin,
            addresses: ["127.0.0.1"],
            local_fixture: true,
          }),
          {
            method: "GET",
            url: origin + "/",
            headers: { authorization: "Bearer " + token },
            body: new Uint8Array(),
          },
          kind === "incomplete" || kind === "timeout" ? 1024 : 32,
          AbortSignal.timeout(kind === "timeout" ? 100 : 3000),
          undefined,
          undefined,
          (metadata) => {
            received.push(metadata);
            if (kind === "encoded")
              throw new Error("synthetic observer failure");
          },
          () => {
            dispatched = true;
          },
        )
        .catch((cause: unknown) => cause);
      expect(error).toBeInstanceOf(HttpResponseRejected);
      expect(dispatched).toBe(true);
      expect((error as HttpResponseRejected).response).toEqual({
        status: 200,
        headers: { "x-request-id": correlation },
      });
      expect(received).toEqual([(error as HttpResponseRejected).response]);
      expect(
        JSON.stringify((error as HttpResponseRejected).response),
      ).not.toMatch(/aaaaaaaa|private-body|never-retain-header/);
      expect(JSON.stringify(error)).not.toContain(correlation);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  },
);

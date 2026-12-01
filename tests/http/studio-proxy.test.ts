import { createServer } from "node:http";
import { once } from "node:events";
import { afterAll, beforeAll, expect, it } from "vitest";
import { studioProxy } from "../control/proxy.ts";

const servers = ["web", "operator", "api"].map((source) =>
  createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ source, path: request.url }));
  }),
);
const addresses: string[] = [];
let proxy: Awaited<ReturnType<typeof studioProxy>>;
beforeAll(async () => {
  for (const server of servers) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Owned port required");
    addresses.push(`http://127.0.0.1:${address.port}`);
  }
  proxy = await studioProxy(addresses[0]!, addresses[1]!, addresses[2]!);
});
afterAll(async () => {
  await proxy?.close();
  await Promise.all(
    servers.map(
      (server) => new Promise<void>((resolve) => server.close(() => resolve())),
    ),
  );
});

it.each([
  ["/studio?application=synthetic", "web", "/studio?application=synthetic"],
  ["/admin", "operator", "/admin"],
  ["/servinexa-api/control/api/studio/apps", "api", "/control/api/studio/apps"],
  [
    "/admin/servinexa-api/control/api/platform/tenants?limit=50",
    "api",
    "/control/api/platform/tenants?limit=50",
  ],
  ["/servinexa-api//not-a-host.invalid", "api", "//not-a-host.invalid"],
])(
  "routes %s only to the selected owned fixture",
  async (path, source, upstreamPath) => {
    const response = await fetch(proxy.url + path);
    expect(await response.json()).toEqual({ source, path: upstreamPath });
  },
);

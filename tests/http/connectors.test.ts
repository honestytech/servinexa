import { execFileSync } from "node:child_process";
import net from "node:net";
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
import { channel } from "node:diagnostics_channel";
import { expect, test, vi } from "vitest";
import { canonicalJson, parseJson } from "@servinexa/contracts";
import { ConnectorClient, parseConnector, pointer, type RestRequest } from "../../apps/api/src/application/connectors.js";
import { connectPinned, EgressPolicy, PinnedTransport, assertPrivateTransport } from "../../apps/api/src/infrastructure/http-egress.js";
import { EnvironmentSecrets } from "../../apps/api/src/infrastructure/http-capabilities.js";
import { fixture } from "./fixtures.js";

const secrets = { CONNECTOR_PASSWORD: "synthetic-test-password-00001", CONNECTOR_USERNAME: "fixture-user" };
function oracle(mode: string, data: unknown): unknown {
  return parseJson(execFileSync(".venv/bin/python", ["tests/http/reference.py", mode], { input: canonicalJson(data), encoding: "utf8" }));
}
test.each(["none", "header", "bearer", "basic", "api_key"] as const)("REST authentication %s matches frozen Python", auth => {
  const config = { base_url: "https://approved.example", auth_type: auth, ...(auth === "none" ? {} : { auth_secret: "CONNECTOR_PASSWORD" }), ...(auth === "basic" ? { auth_username_secret: "CONNECTOR_USERNAME" } : {}), auth_header: auth === "api_key" || auth === "header" ? "X-API-Key" : "Authorization", headers: { "X-Label": "label" } };
  const connector = parseConnector(config), action = { method: "GET", path: "/lookup/{id}", body_type: "none" as const };
  const variables = { id: "a/b café" }, client = new ConnectorClient(new Set(["approved.example"]), ref => secrets[ref as keyof typeof secrets]);
  const prepared = client.prepareRequest(connector, action, variables, "fixture-idem-key");
  expect({ url: prepared.url, headers: prepared.headers, body: new TextDecoder().decode(prepared.body), fields: [] }).toEqual(oracle("request", { connector: config, action, variables, secrets }));
});
test.each(["legacy", "none", "json", "form", "raw"] as const)("REST %s encoding and repeated fields match Python semantically", kind => {
  const config = { base_url: "https://approved.example/base", auth_type: "none", query_params: { repeat: ["one", "two"], replaced: "old" } };
  const variables = { text: "café + space", count: 3, flag: true };
  const action: RestRequest & { idempotent: boolean } = { method: "POST", path: "/echo", body_type: kind, body: { text: "{text}", count: "{count}", flag: "{flag}" }, query_params: { replaced: "new" }, form_fields: { repeat: ["{text}", "again"] }, raw_body: "{text}", idempotent: true };
  const prepared = new ConnectorClient(new Set(["approved.example"]), () => "").prepareRequest(parseConnector(config), action, variables, "fixture-idem-key");
  const expected = oracle("request", { connector: config, action, variables }) as { url: string; headers: object; body: string };
  expect(prepared.url).toBe(expected.url); expect(prepared.headers).toEqual(expected.headers);
  const body = new TextDecoder().decode(prepared.body);
  if (kind === "json" || kind === "legacy") expect(parseJson(body)).toEqual(parseJson(expected.body));
  else expect(body).toBe(expected.body);
});
test("shared encoder handles query API keys, multipart text fields, templates and lossless numeric JSON", () => {
  const client = new ConnectorClient(new Set(["approved.example"]), () => "credential"), connector = parseConnector({ base_url: "https://approved.example", auth_type: "api_key", auth_location: "query", auth_header: "key", auth_secret: "CONNECTOR_PASSWORD" });
  const request = client.prepareRequest(connector, { method: "GET", path: "/", body: { flag: "{flag}" } }, { flag: true }, "fixture");
  expect(new URL(request.url).searchParams.get("key")).toBe("credential"); expect(new URL(request.url).searchParams.get("flag")).toBe("true");
  const plain = parseConnector({ base_url: connector.base_url, auth_type: "none" });
  const multipart = client.prepareRequest(plain, { method: "POST", path: "/", body_type: "multipart", form_fields: { item: ["one", "two"] } }, {}, "fixture", "fixture-boundary-1234");
  expect(new TextDecoder().decode(multipart.body).match(/name="item"/g)).toHaveLength(2);
  const numeric = client.prepareRequest(plain, { method: "POST", path: "/", body_type: "json", body: { n: "{n}" } }, { n: 9007199254740993n }, "fixture");
  expect(new TextDecoder().decode(numeric.body)).toContain("9007199254740993");
});
test.each(["host", "content-length", "connection", "authorization", "x-api-key", "proxy-any"])("untrusted static %s headers and credentials are rejected", header => {
  expect(() => parseConnector({ base_url: "https://approved.example", headers: { [header]: "raw" } })).toThrow();
});
test("CRLF, basic username delimiters and header overrides cannot inject requests", () => {
  const client = new ConnectorClient(new Set(["approved.example"]), ref => ref === "CONNECTOR_USERNAME" ? "bad:user" : "password");
  expect(() => client.prepareRequest(parseConnector({ base_url: "https://approved.example", auth_type: "basic", auth_secret: "CONNECTOR_PASSWORD", auth_username_secret: "CONNECTOR_USERNAME" }), { method: "GET", path: "/", body_type: "none" }, {}, "fixture")).toThrow("InvalidAuthenticationReference");
  const config = parseConnector({ base_url: "https://approved.example", headers: { "X-Value": "{input}" }, auth_type: "none" });
  expect(() => client.prepareRequest(config, { method: "GET", path: "/", body_type: "none" }, { input: "a\r\nInjected: true" }, "fixture")).toThrow("InvalidRequestHeaders");
});
test("legacy parameter configuration retains Python's ASCII-escaped size budget", () => {
  expect(() => parseConnector({ base_url: "https://approved.example", query_params: { value: "é".repeat(1500) } })).toThrow("InvalidConnectorConfiguration");
});
test("Basic credentials retain UTF-8/base64 semantics while header credentials use the shared ASCII policy", () => {
  const username = "owned-user-é🔐", password = "provider\ncredential-é🔐";
  const client = new ConnectorClient(new Set(["approved.example"]), ref =>
    ref === "CONNECTOR_USERNAME" ? username : password);
  const connector = parseConnector({
    base_url: "https://approved.example", auth_type: "basic",
    auth_secret: "CONNECTOR_PASSWORD", auth_username_secret: "CONNECTOR_USERNAME",
  });
  const action = {method: "GET", path: "/", body_type: "none" as const};
  expect(client.prepareRequest(connector, action, {}, "fixture").headers.authorization)
    .toBe("Basic " + Buffer.from(username + ":" + password, "utf8").toString("base64"));
  const header = parseConnector({...connector, auth_type: "bearer", auth_username_secret: null});
  for (const secret of ["providerécredential", "provider🔐credential", "provider\x7fcredential", "provider\x01credential"]) {
    const invalid = new ConnectorClient(new Set(["approved.example"]), () => secret);
    expect(() => invalid.prepareRequest(header, action, {}, "fixture")).toThrow("InvalidRequestHeaders");
  }
  const tab = new ConnectorClient(new Set(["approved.example"]), () => "provider\tcredential");
  expect(tab.prepareRequest(header, action, {}, "fixture").headers.authorization).toBe("Bearer provider\tcredential");
});
test("pointers preserve scalar types, escaped names and canonical indexes without prototype traversal", () => {
  const data = parseJson('{"a/b":{"~x":[true,9007199254740993,1.0]},"constructor":"owned"}');
  expect(pointer(data, "/a~1b/~0x/0", 4096, true)).toBe(true);
  expect(pointer(data, "/a~1b/~0x/1", 4096, true)).toBe(9007199254740993n);
  for (const path of ["/a~1b/~0x/-1", "/a~1b/~0x/01", "/__proto__"]) expect(() => pointer(data, path, 4096, true)).toThrow();
});
test("default-deny egress decisions agree with Python for public, metadata and private endpoints", () => {
  const addresses = ["8.8.8.8", "127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fc00::1", "fe80::1", "::ffff:8.8.8.8", "2002:0808:0808::1", "64:ff9b::a9fe:a9fe"];
  const cases = addresses.map(address => ({ origin: "https://approved.example", addresses: [address] }));
  for (const origin of ["http://approved.example", "https://metadata.google.internal", "https://service.internal", "https://localhost", "https://approved.example/path", "https://approved.example?secret=x", "https://*.example.com", "https://approved", "https://evil;.example.com", "https://2130706433"]) cases.push({ origin, addresses: ["8.8.8.8"] });
  const decisions = cases.map(source => { try { new EgressPolicy(source); return true; } catch { return false; } });
  expect(decisions).toEqual(oracle("egress", cases));
  const policy = new EgressPolicy({ origin: "https://approved.example", addresses: ["8.8.8.8"] });
  for (const url of ["https://other.example", "http://approved.example", "https://approved.example:444", "https://user:password@approved.example", "https://approved.example/#fragment"]) expect(() => policy.approve(url)).toThrow();
});
test("WHATWG IPv4 aliases are deliberately stricter than the Python hostname parser", () => {
  const source = { origin: "https://127.1", addresses: ["8.8.8.8"] };
  expect(oracle("egress", [source])).toEqual([true]);
  expect(() => new EgressPolicy(source)).toThrow("EgressRejected");
});
test("pinned peer mismatch closes the socket and never connects using a hostname", async () => {
  const socket = new net.Socket();
  Object.defineProperties(socket, { remoteAddress: { value: "169.254.169.254" }, remotePort: { value: 443 } });
  const spy = vi.spyOn(net, "connect").mockImplementation(() => { queueMicrotask(() => socket.emit("connect")); return socket; });
  syncBuiltinESMExports();
  try {
    await expect(connectPinned(new EgressPolicy({ origin: "https://approved.example", addresses: ["8.8.8.8"] }), AbortSignal.timeout(1000))).rejects.toThrow("PinnedConnectionRejected");
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ host: "8.8.8.8", family: 4 })); expect(socket.destroyed).toBe(true);
  } finally { spy.mockRestore(); syncBuiltinESMExports(); }
});
test("real fixture transport ignores changing DNS and proxy environment", async () => {
  const server = await fixture(), spy = vi.spyOn(dns, "lookup").mockImplementation(() => { throw new Error("DNS rebinding attempted"); });
  syncBuiltinESMExports();
  try {
    const reply = await new PinnedTransport().request(new EgressPolicy({ origin: server.origin, addresses: ["127.0.0.1"], local_fixture: true }), { method: "GET", url: server.origin + "/", headers: {}, body: new Uint8Array() }, 65536, AbortSignal.timeout(1000));
    expect(reply.status).toBe(200); expect(spy).not.toHaveBeenCalled();
  } finally { spy.mockRestore(); syncBuiltinESMExports(); await server.close(); }
});
test("credential-bearing Node diagnostics and debug logging fail closed", () => {
  const subscriber = () => {}, trace = channel("http.client.request.start");
  trace.subscribe(subscriber);
  try { expect(assertPrivateTransport).toThrow("PrivateTransportInstrumentationRequired"); } finally { trace.unsubscribe(subscriber); }
  const script = 'import {assertPrivateTransport} from "./apps/api/dist/infrastructure/http-egress.js"; try {assertPrivateTransport(); process.exit(2)} catch {process.stdout.write("rejected")}';
  expect(execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, NODE_DEBUG: "http" }, encoding: "utf8" })).toBe("rejected");
});
test("secret aliases resolve afresh and do not cross tenant or integration revision", () => {
  const name = "SERVINEXA_SCOPED_FIXTURE_SECRET", prior = process.env[name];
  const provider = new EnvironmentSecrets([{ tenant: "default", revision: "fixture.lookup", reference: "CONNECTOR_PASSWORD", environment: name }]);
  try {
    process.env[name] = "first"; expect(provider.resolve("default", "fixture.lookup", "CONNECTOR_PASSWORD")).toBe("first");
    process.env[name] = "rotated"; expect(provider.resolve("default", "fixture.lookup", "CONNECTOR_PASSWORD")).toBe("rotated");
    expect(() => provider.resolve("other", "fixture.lookup", "CONNECTOR_PASSWORD")).toThrow("UnavailableScopedSecret");
    expect(() => provider.resolve("default", "other.revision", "CONNECTOR_PASSWORD")).toThrow("UnavailableScopedSecret");
  } finally { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; }
});

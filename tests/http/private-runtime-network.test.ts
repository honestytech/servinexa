import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  ApprovedCustomerNetwork,
  connectPinned,
  EgressPolicy,
  PinnedTransport,
  type CustomerNetworkConfiguration,
} from "../../apps/api/src/infrastructure/http-egress.js";

const approval = (
  origin = "https://business.customer.internal",
  addresses = ["10.40.0.8"],
): CustomerNetworkConfiguration => ({
  kind: "servinexa.customer-private-network/1",
  approvalRef: "owned-customer-network",
  approvedBy: "owned-network-approver",
  approvedAt: 100,
  expiresAt: 200,
  endpoints: [{ origin, addresses }],
});

test("private Runtime authorization is exact, time-bounded and never changes managed defaults", async () => {
  let now = 150;
  const source = {
    origin: "https://business.customer.internal",
    addresses: ["10.40.0.8"],
  };
  expect(() => new EgressPolicy(source)).toThrow("EgressRejected");
  const network = new ApprovedCustomerNetwork(approval(), undefined, () => now);
  const policy = new EgressPolicy(source, network);
  policy.approve(source.origin + "/approved-action");
  for (const changed of [
    { ...source, origin: "https://other.customer.internal" },
    { ...source, addresses: ["10.40.0.9"] },
    { ...source, origin: "http://business.customer.internal" },
  ])
    expect(() => new EgressPolicy(changed, network)).toThrow("EgressRejected");
  now = 200;
  expect(() => policy.approve(source.origin)).toThrow("EgressRejected");
  await expect(connectPinned(policy, AbortSignal.timeout(100))).rejects.toThrow(
    "EgressRejected",
  );
});

test("private approvals cannot authorize metadata, loopback, translated addresses or unpinned certificates", () => {
  for (const address of [
    "127.0.0.1",
    "::1",
    "169.254.169.254",
    "0.0.0.0",
    "224.0.0.1",
    "100.64.0.1",
    "::ffff:10.1.1.1",
    "fe80::1",
  ]) {
    expect(
      () =>
        new ApprovedCustomerNetwork(
          approval(undefined, [address]),
          undefined,
          () => 150,
        ),
    ).toThrow("EgressRejected");
  }
  expect(
    () =>
      new ApprovedCustomerNetwork(
        approval("https://metadata.google.internal"),
        undefined,
        () => 150,
      ),
  ).toThrow("EgressRejected");
  expect(
    () =>
      new ApprovedCustomerNetwork(
        { ...approval(), certificateDigest: "a".repeat(64) },
        "unapproved",
        () => 150,
      ),
  ).toThrow("EgressRejected");
  expect(
    () => new ApprovedCustomerNetwork(approval(), "unapproved", () => 150),
  ).toThrow("EgressRejected");
  const ula = new ApprovedCustomerNetwork(
    approval("https://private.customer.internal", ["fd00::10"]),
    undefined,
    () => 150,
  );
  expect(
    new EgressPolicy(
      { origin: "https://private.customer.internal", addresses: ["fd00::10"] },
      ula,
    ).addresses,
  ).toEqual(["fd00::10"]);
});

test("approved production private pins reach only an owned TLS endpoint with the signed CA and verified hostname", async () => {
  const address = Object.values(networkInterfaces())
    .flat()
    .find(
      (entry) =>
        entry &&
        entry.family === "IPv4" &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address),
    )?.address;
  if (!address)
    throw new Error(
      "An owned RFC1918 interface is required for private TLS qualification",
    );
  const directory = mkdtempSync(join(tmpdir(), "servinexa-private-runtime-"));
  const server = createServer();
  let requests = 0;
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-keyout",
        join(directory, "key.pem"),
        "-out",
        join(directory, "ca.pem"),
        "-subj",
        "/CN=business.customer.internal",
        "-addext",
        "subjectAltName=DNS:business.customer.internal",
      ],
      { stdio: "pipe" },
    );
    const certificate = readFileSync(join(directory, "ca.pem"), "utf8");
    server.setSecureContext({
      key: readFileSync(join(directory, "key.pem")),
      cert: certificate,
    });
    server.on("request", (_request, response) => {
      requests++;
      response
        .writeHead(200, { "content-type": "application/json" })
        .end('{"reference":"owned-private-result"}');
    });
    server.listen(0, address);
    await once(server, "listening");
    const bound = server.address();
    if (!bound || typeof bound === "string")
      throw new Error("Owned private endpoint unavailable");
    const origin = `https://business.customer.internal:${bound.port}`;
    const source = { origin, addresses: [address] };
    const network = new ApprovedCustomerNetwork(
      {
        ...approval(origin, [address]),
        certificateDigest: createHash("sha256")
          .update(certificate)
          .digest("hex"),
      },
      certificate,
      () => 150,
    );
    expect(() => new EgressPolicy(source)).toThrow("EgressRejected");
    const reply = await new PinnedTransport().request(
      new EgressPolicy(source, network),
      {
        method: "GET",
        url: origin + "/result",
        headers: {},
        body: new Uint8Array(),
      },
      4096,
      AbortSignal.timeout(3000),
    );
    expect(reply.status).toBe(200);
    expect(Buffer.from(reply.payload).toString()).toBe(
      '{"reference":"owned-private-result"}',
    );
    expect(requests).toBe(1);
  } finally {
    server.closeAllConnections();
    if (server.listening)
      await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(directory, { recursive: true, force: true });
  }
});

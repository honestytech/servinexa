import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ConnectorError } from "../../apps/api/src/application/connectors.js";
import {
  httpRequestBodyDigest,
  parseHttpRequestProof,
  signHttpRequestProof,
} from "../../apps/api/src/infrastructure/http-request-proof.js";

const origin = "https://provider.example";
const source = {
  profile: "ed25519_request_jwt_v1",
  header: "x-request-proof",
  private_key_reference: "CONNECTOR_SIGNING_KEY",
  key_id: "key_1-",
  issuer: "servinexa",
  audience: origin,
  claims: { purpose: "fixture" },
};
const keys = generateKeyPairSync("ed25519");
const privateKey = keys.privateKey.export({ format: "pem", type: "pkcs8" });
const options = {
  privateKey: privateKey.toString(),
  subject: "opaque-subject:123",
  method: "POST",
  target: "/v1/items?filter=a%20b",
  body: Buffer.from('{"z":2,"a":1}'),
  confirmed: true,
  now: 1000.75,
};
const config = () => parseHttpRequestProof(source, origin);
const decode = (token: string, index: number) =>
  JSON.parse(
    Buffer.from(token.split(".")[index]!, "base64url").toString(),
  ) as Record<string, unknown>;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

describe("Ed25519 request-bound HTTP proof", () => {
  it("verifies the exact JWT header, signature and request bindings", () => {
    const { token, expiresAt } = signHttpRequestProof(config(), options);
    const parts = token.split(".");
    expect(decode(token, 0)).toEqual({
      alg: "EdDSA",
      typ: "JWT",
      kid: "key_1-",
    });
    expect(
      verify(
        null,
        Buffer.from(parts[0] + "." + parts[1]),
        keys.publicKey,
        Buffer.from(parts[2]!, "base64url"),
      ),
    ).toBe(true);
    expect(decode(token, 1)).toEqual({
      purpose: "fixture",
      iss: source.issuer,
      aud: origin,
      sub: options.subject,
      method: "POST",
      target: options.target,
      body_sha256: hash('{"a":1,"z":2}'),
      iat: 1000,
      exp: 1060,
      confirmation: "confirmed",
    });
    expect(expiresAt).toBe(1060);
    expect(token.length).toBeLessThanOrEqual(6144);
    for (const change of [
      { subject: "other-subject" },
      { method: "PUT" },
      { target: "/v1/items?filter=different" },
      { body: Buffer.from('{"a":2}') },
      { confirmed: false },
    ]) {
      const changed = signHttpRequestProof(config(), { ...options, ...change });
      expect(changed.token).not.toBe(token);
      if (change.confirmed === false)
        expect(decode(changed.token, 1)).not.toHaveProperty("confirmation");
    }
  });

  it("canonicalizes JS-parsed JSON recursively with UTF-16 key ordering", () => {
    const body = Buffer.from(
      '{"z":[{"2":2,"10":10,"é":"été","\\ud83d\\ude00":1,"\\ue000":2}],"a":-0}',
    );
    const canonical = '{"a":0,"z":[{"10":10,"2":2,"é":"été","😀":1,"":2}]}';
    expect(httpRequestBodyDigest(body)).toBe(hash(canonical));
    expect(httpRequestBodyDigest(Buffer.from(canonical))).toBe(hash(canonical));
    expect(httpRequestBodyDigest(Buffer.from('{"x":1,"x":2}'))).toBe(
      hash('{"x":2}'),
    );
    expect(
      httpRequestBodyDigest(Buffer.from('{"x":9007199254740993}')),
    ).toBe(hash('{"x":9007199254740992}'));
    expect(httpRequestBodyDigest(Buffer.from("[1,2]"))).not.toBe(
      httpRequestBodyDigest(Buffer.from("[2,1]")),
    );
    for (const scalar of ['"é😀"', "12.5", "true", "null"])
      expect(httpRequestBodyDigest(Buffer.from(scalar))).toBe(hash(scalar));
  });

  it("binds a bodyless request to canonical null", () => {
    const { token } = signHttpRequestProof(config(), {
      ...options,
      method: "GET",
      target: "/",
      body: new Uint8Array(),
      confirmed: false,
    });
    expect(decode(token, 1).body_sha256).toBe(hash("null"));
    expect(decode(token, 1)).not.toHaveProperty("confirmation");
  });

  it("defaults the TTL and limits it by the supplied expiry", () => {
    expect(config().ttl_seconds).toBe(60);
    expect(
      signHttpRequestProof(config(), { ...options, expiresAt: 1010.9 })
        .expiresAt,
    ).toBe(1010);
    expect(
      signHttpRequestProof(
        parseHttpRequestProof({ ...source, ttl_seconds: 1 }, origin),
        options,
      ).expiresAt,
    ).toBe(1001);
    for (const expiresAt of [999, 1000, 1000.9, NaN, Infinity, -Infinity])
      expect(() =>
        signHttpRequestProof(config(), { ...options, expiresAt }),
      ).toThrow(ConnectorError);
    for (const now of [NaN, Infinity, -1, Number.MAX_SAFE_INTEGER])
      expect(() => signHttpRequestProof(config(), { ...options, now })).toThrow(
        ConnectorError,
      );
  });

  it.each([
    "iss",
    "aud",
    "sub",
    "method",
    "target",
    "body_sha256",
    "iat",
    "exp",
    "confirmation",
  ])(
    "rejects reserved static claim %s even when signing unparsed config",
    (name) => {
      const claims = { [name]: "forged" };
      expect(() =>
        parseHttpRequestProof({ ...source, claims }, origin),
      ).toThrow(ConnectorError);
      expect(() =>
        signHttpRequestProof({ ...config(), claims }, options),
      ).toThrow(ConnectorError);
    },
  );

  it.each([
    { extra: true },
    { profile: "other" },
    { audience: origin + "/" },
    { audience: "https://other.example" },
    { private_key_reference: "SECRET_KEY" },
    { private_key_reference: "CONNECTOR_KEY\n" },
    { key_id: "key.with.dots" },
    { key_id: "x".repeat(65) },
    { issuer: "" },
    { issuer: "x".repeat(257) },
    { issuer: "unsafe\nissuer" },
    { claims: [] },
    { claims: { nested: {} } },
    { claims: { extra: "x".repeat(257) } },
    {
      claims: Object.fromEntries(
        Array.from({ length: 17 }, (_, i) => ["k" + i, "v"]),
      ),
    },
    { ttl_seconds: 0 },
    { ttl_seconds: 121 },
    { ttl_seconds: 1.5 },
    { ttl_seconds: null },
  ])("rejects invalid proof configuration %j", (change) => {
    expect(() =>
      parseHttpRequestProof({ ...source, ...change }, origin),
    ).toThrow(ConnectorError);
  });

  it.each([
    "Authorization",
    "authorization",
    "cookie",
    "x-api-key",
    "api-key",
    "proxy-authorization",
    "proxy-connection",
    "connection",
    "keep-alive",
    "transfer-encoding",
    "upgrade",
    "te",
    "trailer",
    "host",
    "content-length",
    "accept-encoding",
    "idempotency-key",
    "forwarded",
    "x-forwarded-for",
    "x-servinexa-invocation-id",
    "x-real-ip",
    "x-original-url",
    "x-rewrite-url",
    "x-proof\r\ninjected",
    "x_proof",
  ])("rejects unsafe or managed proof header %s", (header) => {
    expect(() => parseHttpRequestProof({ ...source, header }, origin)).toThrow(
      ConnectorError,
    );
  });

  it.each([
    "",
    "//other.example/path",
    "https://other.example/path",
    "/a#fragment",
    "/a\\b",
    "/a b",
    "/a\nb",
    "/a/%0d",
    "/%5cother",
    "/a/../b",
    "/bad%",
  ])("rejects unsafe request target %j", (target) => {
    expect(() =>
      signHttpRequestProof(config(), { ...options, target }),
    ).toThrow(ConnectorError);
  });

  it.each(["", "has space", "é", "x\n", "x".repeat(129)])(
    "rejects invalid opaque subject %j",
    (subject) => {
      expect(() =>
        signHttpRequestProof(config(), { ...options, subject }),
      ).toThrow(ConnectorError);
    },
  );

  it("rejects invalid, oversized and non-UTF-8 JSON bodies", () => {
    for (const body of [
      Buffer.from(" "),
      Buffer.from("{"),
      Buffer.from("undefined"),
      Buffer.from([0xff]),
      Buffer.from("\ufeffnull"),
      Buffer.alloc(65537, 32),
    ]) {
      expect(() => httpRequestBodyDigest(body)).toThrow(ConnectorError);
      expect(() =>
        signHttpRequestProof(config(), { ...options, body }),
      ).toThrow(ConnectorError);
    }
    expect(httpRequestBodyDigest(Buffer.from(" ".repeat(65532) + "null"))).toBe(
      hash("null"),
    );
  });

  it("rejects invalid keys with sanitized errors", () => {
    const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    for (const invalidKey of [
      "sensitive-private-key",
      keys.publicKey.export({ format: "pem", type: "spki" }).toString(),
      ec.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
      "-----BEGIN PRIVATE KEY-----\ninvalid\n-----END PRIVATE KEY-----",
      options.privateKey + "x".repeat(4096),
    ]) {
      expect(() =>
        signHttpRequestProof(config(), { ...options, privateKey: invalidKey }),
      ).toThrowError(new ConnectorError("InvalidHttpRequestProof"));
    }
  });

  it("enforces the final token bound after UTF-8 encoding", () => {
    const large = parseHttpRequestProof(
      {
        ...source,
        issuer: "é".repeat(256),
        claims: { first: "é".repeat(256), second: "é".repeat(256) },
      },
      origin,
    );
    expect(() =>
      signHttpRequestProof(large, {
        ...options,
        target: "/" + "a".repeat(2047),
        subject: "s".repeat(128),
      }),
    ).not.toThrow();
    const larger = parseHttpRequestProof(
      {
        ...large,
        issuer: "界".repeat(256),
        claims: {
          ...large.claims,
          third: "é".repeat(256),
        },
      },
      origin,
    );
    expect(() =>
      signHttpRequestProof(larger, {
        ...options,
        target: "/" + "a".repeat(2047),
        subject: "s".repeat(128),
      }),
    ).toThrowError(new ConnectorError("InvalidHttpRequestProof"));
  });
});

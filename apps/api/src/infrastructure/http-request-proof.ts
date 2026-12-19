import { createHash, createPrivateKey, sign } from "node:crypto";
import { ConnectorError } from "../application/connectors.js";

export interface HttpRequestProof {
  profile: "ed25519_request_jwt_v1";
  header: string;
  private_key_reference: string;
  key_id: string;
  issuer: string;
  audience: string;
  claims?: Record<string, string>;
  ttl_seconds?: number;
}

const fields = new Set([
  "profile",
  "header",
  "private_key_reference",
  "key_id",
  "issuer",
  "audience",
  "claims",
  "ttl_seconds",
]);
const reserved = new Set([
  "iss",
  "aud",
  "sub",
  "method",
  "target",
  "body_sha256",
  "iat",
  "exp",
  "confirmation",
]);
const managedHeaders = new Set([
  "authorization",
  "www-authenticate",
  "authentication-info",
  "cookie",
  "set-cookie",
  "x-api-key",
  "api-key",
  "x-auth-token",
  "host",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "te",
  "trailer",
  "content-length",
  "content-type",
  "content-encoding",
  "accept",
  "accept-encoding",
  "idempotency-key",
  "forwarded",
  "via",
  "x-real-ip",
  "x-original-url",
  "x-rewrite-url",
]);
const reject = (): never => {
  throw new ConnectorError("InvalidHttpRequestProof");
};
const text = (value: unknown, max: number): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= max &&
  value.isWellFormed() &&
  !Array.from(value).some(
    (character) =>
      character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
  );
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null &&
  typeof value === "object" &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

export function parseHttpRequestProof(
  source: unknown,
  origin: string,
): HttpRequestProof {
  try {
    if (
      !record(source) ||
      Reflect.ownKeys(source).some(
        (key) => typeof key !== "string" || !fields.has(key),
      )
    )
      return reject();
    const url = new URL(origin);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.origin !== origin ||
      source.profile !== "ed25519_request_jwt_v1" ||
      source.audience !== origin ||
      !text(source.header, 64) ||
      !/^[a-z][a-z0-9-]*$/.test(source.header) ||
      managedHeaders.has(source.header) ||
      /^(?:proxy-|x-forwarded-|x-servinexa-)/.test(source.header) ||
      !text(source.private_key_reference, 128) ||
      !/^CONNECTOR_[A-Z0-9_]+$/.test(source.private_key_reference) ||
      !text(source.key_id, 64) ||
      !/^[A-Za-z0-9_-]+$/.test(source.key_id) ||
      !text(source.issuer, 256)
    )
      return reject();
    const ttl = source.ttl_seconds === undefined ? 60 : source.ttl_seconds;
    if (
      typeof ttl !== "number" ||
      !Number.isInteger(ttl) ||
      ttl < 1 ||
      ttl > 120
    )
      return reject();
    let claims: Record<string, string> | undefined;
    if (Object.hasOwn(source, "claims")) {
      const authoredClaims = source.claims;
      if (
        !record(authoredClaims) ||
        Reflect.ownKeys(authoredClaims).length > 16 ||
        Reflect.ownKeys(authoredClaims).some(
          (key) =>
            typeof key !== "string" ||
            !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) ||
            reserved.has(key) ||
            !text(authoredClaims[key], 256),
        ) ||
        Buffer.byteLength(JSON.stringify(authoredClaims)) > 2048
      )
        return reject();
      claims = { ...(authoredClaims as Record<string, string>) };
    }
    return {
      profile: "ed25519_request_jwt_v1",
      header: source.header,
      private_key_reference: source.private_key_reference,
      key_id: source.key_id,
      issuer: source.issuer,
      audience: origin,
      ...(claims === undefined ? {} : { claims }),
      ttl_seconds: ttl,
    };
  } catch {
    return reject();
  }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object") {
    const object = value as Record<string, unknown>;
    // Build the string directly: JSON.stringify would reorder integer-like keys.
    return (
      "{" +
      Object.keys(object)
        .sort()
        .map((key) => JSON.stringify(key) + ":" + canonical(object[key]))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(value);
}

export function httpRequestBodyDigest(body: Uint8Array): string {
  try {
    if (!(body instanceof Uint8Array) || body.byteLength > 65536)
      return reject();
    const value: unknown =
      body.byteLength === 0
        ? null
        : JSON.parse(
            new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
              body,
            ),
          );
    return createHash("sha256").update(canonical(value)).digest("hex");
  } catch {
    return reject();
  }
}

export function signHttpRequestProof(
  config: HttpRequestProof,
  options: {
    privateKey: string;
    subject: string;
    method: string;
    target: string;
    body: Uint8Array;
    confirmed: boolean;
    now: number;
    expiresAt?: number | undefined;
  },
): { token: string; expiresAt: number } {
  try {
    const proof = parseHttpRequestProof(config, config.audience);
    if (
      typeof options.subject !== "string" ||
      !/^[\x21-\x7e]{1,128}$/.test(options.subject) ||
      !/^(?:GET|HEAD|OPTIONS|POST|PUT|PATCH|DELETE)$/.test(options.method) ||
      typeof options.confirmed !== "boolean" ||
      !text(options.target, 2048) ||
      !options.target.startsWith("/") ||
      options.target.startsWith("//") ||
      /[\s\\#]|%(?![0-9a-f]{2})|%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/i.test(
        options.target,
      ) ||
      new URL(options.target, proof.audience).href !==
        proof.audience + options.target ||
      !Number.isFinite(options.now) ||
      (options.expiresAt !== undefined && !Number.isFinite(options.expiresAt))
    )
      return reject();
    const issuedAt = Math.floor(options.now);
    const expiresAt = Math.min(
      issuedAt + (proof.ttl_seconds ?? 60),
      options.expiresAt === undefined
        ? Infinity
        : Math.floor(options.expiresAt),
    );
    if (
      !Number.isSafeInteger(issuedAt) ||
      issuedAt < 0 ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt <= options.now
    )
      return reject();
    const bodyDigest = httpRequestBodyDigest(options.body);
    if (
      typeof options.privateKey !== "string" ||
      Buffer.byteLength(options.privateKey) > 4096 ||
      !/^-----BEGIN PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PRIVATE KEY-----\r?\n?$/.test(
        options.privateKey,
      )
    )
      return reject();
    const key = createPrivateKey({
      key: options.privateKey,
      format: "pem",
      type: "pkcs8",
    });
    if (key.asymmetricKeyType !== "ed25519") return reject();
    const encode = (value: unknown) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const unsigned =
      encode({ alg: "EdDSA", typ: "JWT", kid: proof.key_id }) +
      "." +
      encode({
        ...proof.claims,
        iss: proof.issuer,
        aud: proof.audience,
        sub: options.subject,
        method: options.method,
        target: options.target,
        body_sha256: bodyDigest,
        iat: issuedAt,
        exp: expiresAt,
        ...(options.confirmed ? { confirmation: "confirmed" } : {}),
      });
    const token =
      unsigned +
      "." +
      sign(null, Buffer.from(unsigned), key).toString("base64url");
    if (token.length > 6144) return reject();
    return { token, expiresAt };
  } catch {
    return reject();
  }
}

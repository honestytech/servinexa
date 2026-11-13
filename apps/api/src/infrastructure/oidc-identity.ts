import {
  createLocalJWKSet,
  jwtVerify,
  type JSONWebKeySet,
  type JWTPayload,
} from "jose";
import { createHash, timingSafeEqual } from "node:crypto";
import {
  ControlRejected,
  type ControlVerifier,
} from "../application/control-plane.js";
import type { PlatformRepository } from "../application/platform.js";
import type { ControlIdentity } from "@servinexa/contracts";

export interface OidcFixtureOptions {
  issuer: string;
  clientId: string;
  redirectUri: string;
  keys: JSONWebKeySet;
  clock: () => number;
  members: PlatformRepository;
  operators: readonly string[];
  operatorEmailDomains: readonly string[];
  exchange: (values: {
    code: string;
    verifier: string;
    redirectUri: string;
    clientId: string;
  }) => Promise<string>;
}
// Verified OIDC semantics with a server-owned isolated provider; production discovery/egress is not activated.
export class LocalOidcIdentity implements ControlVerifier {
  readonly development = true;
  readonly #keys;
  constructor(
    readonly options: OidcFixtureOptions,
    private readonly fallback?: ControlVerifier,
  ) {
    if (
      process.env.NODE_ENV === "production" ||
      !options.issuer.startsWith("https://") ||
      new URL(options.redirectUri).hostname !== "127.0.0.1" ||
      !options.clientId
    )
      throw new Error("Isolated OIDC fixture configuration required");
    this.#keys = createLocalJWKSet(structuredClone(options.keys));
  }
  #local() {
    if (process.env.NODE_ENV === "production")
      throw new ControlRejected(401, "AUTH_REQUIRED");
  }
  async configuration() {
    this.#local();
    return {
      configured: true,
      development: true,
      production_allowed: false,
      authorization_endpoint: this.options.issuer + "/authorize",
      client_id: this.options.clientId,
      redirect_uri: this.options.redirectUri,
    };
  }
  async #claims(token: string): Promise<JWTPayload> {
    try {
      const { payload } = await jwtVerify(token, this.#keys, {
        issuer: this.options.issuer,
        audience: this.options.clientId,
        algorithms: ["RS256", "ES256"],
        requiredClaims: ["exp", "iat", "sub", "iss", "aud"],
        clockTolerance: 30,
        currentDate: new Date(this.options.clock() * 1000),
      });
      if (
        typeof payload.sub !== "string" ||
        !payload.sub ||
        typeof payload.iat !== "number" ||
        payload.iat > this.options.clock() + 30
      )
        throw new Error("Invalid subject/time");
      return payload;
    } catch {
      throw new ControlRejected(401, "OIDC_REJECTED");
    }
  }
  async verify(source: unknown): Promise<ControlIdentity> {
    this.#local();
    if (typeof source !== "string" || source.length > 16384)
      throw new ControlRejected(401, "AUTH_REQUIRED");
    if (this.fallback) {
      try {
        return await this.fallback.verify(source);
      } catch {
        /* Only independently verified JWTs may use the other path. */
      }
    }
    const claims = await this.#claims(source),
      email = claims.email;
    if (this.options.operators.includes(claims.sub!)) {
      if (
        this.options.operatorEmailDomains.length &&
        (claims.email_verified !== true ||
          typeof email !== "string" ||
          email.split("@").length !== 2 ||
          !email.split("@")[0] ||
          !this.options.operatorEmailDomains.includes(
            email.split("@")[1]!.toLowerCase(),
          ))
      )
        throw new ControlRejected(403, "OPERATOR_REQUIRED");
      return {
        actor_id:
          "operator." +
          createHash("sha256")
            .update(claims.iss + "|" + claims.sub)
            .digest("hex")
            .slice(0, 32),
        tenant_id: null,
        role: "operator",
        development: true,
        production_allowed: false,
      };
    }
    if (
      claims.email_verified !== true ||
      typeof email !== "string" ||
      !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)
    )
      throw new ControlRejected(403, "VERIFIED_INVITATION_REQUIRED");
    const member = await this.options.members.membership(
      claims.iss!,
      claims.sub!,
      email,
    );
    if (!member) throw new ControlRejected(403, "VERIFIED_INVITATION_REQUIRED");
    return {
      actor_id: "member." + member.id,
      tenant_id: member.tenant_id,
      role: member.role,
      development: true,
      production_allowed: false,
    };
  }
  async exchange(source: { code: string; verifier: string; nonce: string }) {
    this.#local();
    if (
      !source.code ||
      source.code.length > 4096 ||
      !/^[A-Za-z0-9._~-]{43,128}$/.test(source.verifier) ||
      source.nonce.length < 32 ||
      source.nonce.length > 128
    )
      throw new ControlRejected(422, "INVALID_EXCHANGE");
    try {
      const token = await this.options.exchange({
        code: source.code,
        verifier: source.verifier,
        redirectUri: this.options.redirectUri,
        clientId: this.options.clientId,
      });
      const claims = await this.#claims(token),
        actual = Buffer.from(
          typeof claims.nonce === "string" ? claims.nonce : "",
        ),
        expected = Buffer.from(source.nonce);
      if (
        actual.length !== expected.length ||
        !timingSafeEqual(actual, expected)
      )
        throw new Error("Nonce mismatch");
      return { token };
    } catch {
      throw new ControlRejected(401, "OIDC_EXCHANGE_REJECTED");
    }
  }
  isCredential(value: string) {
    return (
      this.fallback?.isCredential(value) === true ||
      (!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9-]+)?$/.test(value) &&
        /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value))
    );
  }
}

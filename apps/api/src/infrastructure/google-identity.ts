import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  createRemoteJWKSet,
  decodeProtectedHeader,
  jwtVerify,
  type JWTVerifyGetKey,
  type JWTPayload,
} from "jose";
import type { ControlIdentity } from "@servinexa/contracts";
import {
  ControlRejected,
  type ControlVerifier,
  type AuthExchange,
} from "../application/control-plane.js";
import { serviceTokenPattern } from "../application/service-access.js";
import type {
  AuthPortal,
  GoogleAuthConfiguration,
} from "../config/google-auth.js";
import {
  googleIssuer,
  type PostgresGoogleAuthStore,
} from "./google-auth-store.js";

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const challenge = (value: string) =>
  createHash("sha256").update(value).digest("base64url");
const opaque = /^svx_session_[A-Za-z0-9_-]{43}$/;
const proof = /^[A-Za-z0-9_-]{43}$/;
const emailPattern = /^[^@\s]{1,128}@[^@\s]{1,253}\.[^@\s]{2,63}$/;
const equal = (left: string, right: string) => {
  const a = Buffer.from(left),
    b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};
export class GoogleOidcProvider {
  private readonly keys: JWTVerifyGetKey;
  constructor(
    private readonly config: GoogleAuthConfiguration,
    keys?: JWTVerifyGetKey,
    private readonly request: typeof fetch = globalThis.fetch,
  ) {
    this.keys =
      keys ??
      createRemoteJWKSet(
        new URL("https://www.googleapis.com/oauth2/v3/certs"),
        {
          timeoutDuration: 5000,
          cooldownDuration: 30000,
          cacheMaxAge: 600000,
        },
      );
  }
  async exchange(
    code: string,
    verifier: string,
    redirectUri: string,
    nonce: string,
    now: number,
  ): Promise<JWTPayload> {
    const response = await this.request("https://oauth2.googleapis.com/token", {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        grant_type: "authorization_code",
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || !response.body)
      throw new Error("Google token exchange rejected");
    const reader = response.body.getReader(),
      chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > 65536) throw new Error("Google token response too large");
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      id_token?: unknown;
    };
    if (typeof body.id_token !== "string" || body.id_token.length > 16384)
      throw new Error("Google ID token required");
    const { payload } = await jwtVerify(body.id_token, this.keys, {
      issuer: [googleIssuer, "accounts.google.com"],
      audience: this.config.clientId,
      algorithms: ["RS256"],
      requiredClaims: ["sub", "iss", "aud", "exp", "iat", "nonce"],
      currentDate: new Date(now * 1000),
      clockTolerance: 30,
    });
    if (
      typeof payload.sub !== "string" ||
      !/^[A-Za-z0-9_-]{1,255}$/.test(payload.sub) ||
      typeof payload.iat !== "number" ||
      payload.iat > now + 30 ||
      typeof payload.exp !== "number" ||
      payload.exp <= now ||
      (payload.azp !== undefined && payload.azp !== this.config.clientId) ||
      (Array.isArray(payload.aud) &&
        payload.aud.length > 1 &&
        payload.azp !== this.config.clientId) ||
      typeof payload.nonce !== "string" ||
      !equal(payload.nonce, nonce) ||
      payload.email_verified !== true ||
      typeof payload.email !== "string" ||
      !emailPattern.test(payload.email) ||
      payload.email !== payload.email.trim()
    )
      throw new Error("Google claims rejected");
    return payload;
  }
}

export class GoogleControlIdentity implements ControlVerifier {
  readonly development = false;
  readonly #proofs = new WeakMap<ControlIdentity, string>();
  readonly #tenantDomains: Map<string, Set<string>>;
  readonly #sessionNamespace: string;
  private activeExchanges = 0;
  constructor(
    readonly config: GoogleAuthConfiguration,
    private readonly store: PostgresGoogleAuthStore,
    private readonly provider: GoogleOidcProvider,
    private readonly clock: () => number,
    private readonly customerSignup = false,
  ) {
    const domains = Object.entries(config.tenantDomains ?? {})
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([tenant, allowed]) => [tenant, [...allowed].sort()] as const);
    this.#tenantDomains = new Map(
      domains.map(([tenant, allowed]) => [tenant, new Set(allowed)]),
    );
    // Older ungoverned sessions must not bypass a newly enabled domain policy.
    this.#sessionNamespace = domains.length
      ? hash(JSON.stringify(domains))
      : "";
  }
  #sessionProof(token: string) {
    return hash(
      this.#sessionNamespace
        ? "servinexa.google.workspace.v1:" +
            this.#sessionNamespace +
            ":" +
            token
        : token,
    );
  }
  async configuration(portal: AuthPortal = "customer") {
    return {
      configured: true,
      development: false,
      production_allowed: false,
      provider: "google",
      signup_enabled: portal === "customer" && this.customerSignup,
      flow: "server_transaction",
      authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
      client_id: this.config.clientId,
      redirect_uri: this.config.redirects[portal],
    };
  }
  async start(source: {
    portal: AuthPortal;
    state: string;
    nonce: string;
    challenge: string;
  }) {
    if (
      !["customer", "operator"].includes(source.portal) ||
      !proof.test(source.state) ||
      !proof.test(source.nonce) ||
      !proof.test(source.challenge)
    )
      throw new ControlRejected(422, "INVALID_EXCHANGE");
    await this.store.start(
      hash(source.state),
      hash(source.nonce),
      source.challenge,
      source.portal,
      this.clock(),
    );
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: this.config.clientId,
      redirect_uri: this.config.redirects[source.portal],
      scope: "openid email profile",
      state: source.state,
      nonce: source.nonce,
      code_challenge: source.challenge,
      code_challenge_method: "S256",
      prompt: "select_account",
    }).toString();
    return { authorization_url: url.href };
  }
  async exchange(source: AuthExchange) {
    if (
      !source.code ||
      source.code.length > 4096 ||
      !/^[A-Za-z0-9._~-]{43,128}$/.test(source.verifier) ||
      !source.state ||
      !proof.test(source.state) ||
      !proof.test(source.nonce) ||
      !source.portal ||
      !["customer", "operator"].includes(source.portal)
    )
      throw new ControlRejected(422, "INVALID_EXCHANGE");
    if (this.activeExchanges >= 5)
      throw new ControlRejected(429, "SIGN_IN_BUSY");
    this.activeExchanges++;
    try {
      await this.store.consume(
        hash(source.state),
        hash(source.nonce),
        challenge(source.verifier),
        source.portal,
        this.clock(),
      );
      const claims = await this.provider.exchange(
        source.code,
        source.verifier,
        this.config.redirects[source.portal],
        source.nonce,
        this.clock(),
      );
      const subject = claims.sub!,
        email = String(claims.email).toLowerCase(),
        domain = email.split("@")[1]!;
      let memberId: string | null = null,
        operatorDomain: string | null = null;
      if (source.portal === "operator") {
        if (
          !this.config.operatorSubjects.includes(subject) ||
          !this.config.operatorDomains.includes(domain) ||
          claims.hd !== domain
        )
          throw new ControlRejected(403, "OPERATOR_REQUIRED");
        operatorDomain = domain;
      } else {
        if (this.config.operatorSubjects.includes(subject))
          throw new ControlRejected(403, "TENANT_IDENTITY_REQUIRED");
        const member = await this.store.member(
          subject,
          email,
          domain === "gmail.com" || claims.hd === domain,
          this.customerSignup ? { now: this.clock() } : undefined,
        );
        const allowed = this.#tenantDomains.get(member.tenant_id);
        if (
          allowed &&
          (typeof claims.hd !== "string" || !allowed.has(claims.hd))
        )
          throw new ControlRejected(403, "WORKSPACE_SSO_REQUIRED");
        memberId = member.id;
      }
      const token = "svx_session_" + randomBytes(32).toString("base64url");
      const now = this.clock(),
        expires = Math.min(now + this.config.sessionSeconds, claims.exp!);
      if (expires <= now)
        throw new ControlRejected(401, "OIDC_EXCHANGE_REJECTED");
      await this.store.issue({
        token_hash: this.#sessionProof(token),
        member_id: memberId,
        subject,
        operator_domain: operatorDomain,
        created_at: now,
        expires_at: expires,
      });
      return { token, expires_at: expires };
    } catch (error) {
      if (error instanceof ControlRejected) throw error;
      throw new ControlRejected(401, "OIDC_EXCHANGE_REJECTED");
    } finally {
      this.activeExchanges--;
    }
  }
  async verify(source: unknown): Promise<ControlIdentity> {
    if (typeof source !== "string" || !opaque.test(source))
      throw new ControlRejected(401, "AUTH_REQUIRED");
    const proof = this.#sessionProof(source);
    const actor = await this.#sessionIdentity(proof);
    this.#proofs.set(actor, proof);
    return actor;
  }
  async revalidate(
    actor: ControlIdentity,
    reader: Pick<PostgresGoogleAuthStore, "session"> = this.store,
  ): Promise<void> {
    const proof = this.#proofs.get(actor);
    if (!proof) throw new ControlRejected(401, "AUTH_REQUIRED");
    const current = await this.#sessionIdentity(proof, reader);
    if (
      current.actor_id !== actor.actor_id ||
      current.tenant_id !== actor.tenant_id ||
      current.role !== actor.role ||
      current.session_expires_at !== actor.session_expires_at
    )
      throw new ControlRejected(401, "AUTH_REQUIRED");
  }
  async #sessionIdentity(
    proof: string,
    reader: Pick<PostgresGoogleAuthStore, "session"> = this.store,
  ): Promise<ControlIdentity> {
    const session = await reader.session(proof, this.clock());
    if (!session) throw new ControlRejected(401, "AUTH_REQUIRED");
    const base = {
      development: false,
      production_allowed: false as const,
      session_expires_at: session.expires_at,
    };
    if (session.member_id) {
      if (
        this.config.operatorSubjects.includes(session.subject) ||
        session.identity !== googleIssuer + "|" + session.subject ||
        !session.tenant_id ||
        !["admin", "editor", "viewer"].includes(session.role ?? "")
      )
        throw new ControlRejected(401, "AUTH_REQUIRED");
      return {
        ...base,
        actor_id: "member." + session.member_id,
        tenant_id: session.tenant_id,
        role: session.role as "admin" | "editor" | "viewer",
      };
    }
    if (
      !this.config.operatorSubjects.includes(session.subject) ||
      !this.config.operatorDomains.includes(session.operator_domain ?? "")
    )
      throw new ControlRejected(401, "AUTH_REQUIRED");
    return {
      ...base,
      actor_id:
        "operator." + hash(googleIssuer + "|" + session.subject).slice(0, 32),
      tenant_id: null,
      role: "operator",
    };
  }
  async revoke(source: unknown) {
    if (typeof source === "string" && opaque.test(source))
      await this.store.revoke(this.#sessionProof(source), this.clock());
  }
  isCredential(value: string) {
    if (opaque.test(value) || serviceTokenPattern.test(value)) return true;
    if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value) &&
      !/^\d+\.\d+\.\d+(?:-[A-Za-z0-9-]+)?$/.test(value) &&
      (!/^[a-z][a-z0-9_-]*\.[a-z][a-z0-9_-]*\.[a-z][a-z0-9_-]*$/.test(value) ||
        value.split(".").some(part => part.length >= 20))) return true;
    try {
      const header = decodeProtectedHeader(value);
      return typeof header.alg === "string" && header.alg.trim().length > 0;
    } catch { return false; }
  }
}

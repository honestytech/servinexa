import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import {
  ExecutionRejected,
  identifier,
  type PrincipalRole,
  type PrincipalVerifier,
  type TrustedPrincipal,
} from "../application/authorization.js";

export function tokenDigest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
export function equalProof(left: string, right: string): boolean {
  const a = Buffer.from(left),
    b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
export const claimProofs = { digest: tokenDigest, equal: equalProof };
export const epochClock = () => Date.now() / 1000;
export const randomIdentifier = () => randomUUID().replaceAll("-", "");

export class DevelopmentAuthenticator implements PrincipalVerifier {
  readonly #credentials = new Map<string, TrustedPrincipal>();
  readonly #actors = new Map<string, TrustedPrincipal>();
  constructor(credentials: ReadonlyMap<string, TrustedPrincipal>) {
    for (const [token, source] of credentials) {
      if (
        typeof token !== "string" ||
        [...token].length < 32 ||
        !token.isWellFormed()
      )
        throw new Error(
          "Explicit development credentials require at least 32 characters",
        );
      identifier(source.tenant_id);
      identifier(source.actor_id);
      const principal: TrustedPrincipal = Object.freeze({
        ...source,
        expires_at: source.expires_at ?? Infinity,
        roles: Object.freeze([...new Set(source.roles)].sort()),
        grants: Object.freeze(
          source.grants.map((grant) =>
            Object.freeze({
              ...grant,
              risks: Object.freeze([...new Set(grant.risks)].sort()),
              resource_ids: Object.freeze(
                [...new Set(grant.resource_ids ?? [])].sort(),
              ),
            }),
          ),
        ),
      });
      const identity = source.tenant_id + "\0" + source.actor_id;
      const previous = this.#actors.get(identity);
      if (previous && JSON.stringify(previous) !== JSON.stringify(principal))
        throw new Error("Inconsistent actor grants");
      this.#credentials.set(tokenDigest(token), principal);
      this.#actors.set(identity, principal);
    }
  }
  verify(token: unknown, role: PrincipalRole, now: number): TrustedPrincipal {
    if (typeof token !== "string") throw new ExecutionRejected("AUTH_REQUIRED");
    const supplied = tokenDigest(token);
    for (const [key, principal] of this.#credentials) {
      if (
        equalProof(key, supplied) &&
        principal.roles.includes(role) &&
        (principal.expires_at ?? Infinity) > now
      )
        return principal;
    }
    throw new ExecutionRejected("AUTH_REQUIRED");
  }
  actor(tenant: string, actor: string, now: number): TrustedPrincipal {
    const principal = this.#actors.get(tenant + "\0" + actor);
    if (
      !principal ||
      !principal.roles.includes("customer") ||
      (principal.expires_at ?? Infinity) <= now
    )
      throw new ExecutionRejected("AUTH_REQUIRED");
    return principal;
  }
  isCredential(value: string): boolean {
    return this.#credentials.has(tokenDigest(value));
  }
  revoke(token: string): void {
    const key = tokenDigest(token),
      principal = this.#credentials.get(key);
    this.#credentials.delete(key);
    if (
      principal &&
      ![...this.#credentials.values()].some(
        (other) =>
          other.tenant_id === principal.tenant_id &&
          other.actor_id === principal.actor_id,
      )
    )
      this.#actors.delete(principal.tenant_id + "\0" + principal.actor_id);
  }
}

import { createHash, timingSafeEqual } from "node:crypto";
import type { ControlIdentity } from "@servinexa/contracts";
import {
  ControlRejected,
  type ControlVerifier,
} from "../application/control-plane.js";

export class DevelopmentControlIdentity implements ControlVerifier {
  readonly development = true;
  readonly #tokens = new Map<string, Readonly<ControlIdentity>>();
  constructor(
    credentials: ReadonlyMap<
      string,
      Omit<ControlIdentity, "development" | "production_allowed">
    >,
    environment: string,
  ) {
    if (
      !["development", "test"].includes(environment) ||
      process.env.NODE_ENV === "production"
    )
      throw new Error("Development identity is forbidden in production");
    for (const [token, identity] of credentials) {
      if (
        token.length < 32 ||
        !token.isWellFormed() ||
        (identity.role === "operator") !== (identity.tenant_id === null) ||
        !/^[A-Za-z0-9_.-]{1,64}$/.test(identity.actor_id) ||
        (identity.tenant_id !== null &&
          !/^[A-Za-z0-9_.-]{1,64}$/.test(identity.tenant_id))
      )
        throw new Error("Invalid development identity");
      this.#tokens.set(
        this.#digest(token),
        Object.freeze({
          ...identity,
          development: true,
          production_allowed: false,
        }),
      );
    }
  }
  #digest(value: string) {
    return createHash("sha256").update(value).digest("hex");
  }
  async verify(token: unknown): Promise<ControlIdentity> {
    if (process.env.NODE_ENV === "production" || typeof token !== "string")
      throw new ControlRejected(401, "AUTH_REQUIRED");
    const digest = Buffer.from(this.#digest(token));
    for (const [key, identity] of this.#tokens)
      if (timingSafeEqual(Buffer.from(key), digest)) return identity;
    throw new ControlRejected(401, "AUTH_REQUIRED");
  }
  isCredential(value: string) {
    return this.#tokens.has(this.#digest(value));
  }
}

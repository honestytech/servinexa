import type { ControlIdentity } from "@servinexa/contracts";
import type { Pool } from "pg";
import type {
  AuthExchange,
  ControlVerifier,
} from "../application/control-plane.js";
import type { AuthPortal } from "../config/google-auth.js";
import { GoogleControlIdentity } from "./google-identity.js";
import { PostgresGoogleAuthStore } from "./google-auth-store.js";
import { EmailAuth, emailSessionPattern } from "./email-auth.js";

export class CustomerControlIdentity implements ControlVerifier {
  readonly development = false;
  constructor(
    private readonly google: GoogleControlIdentity,
    private readonly googleStore: PostgresGoogleAuthStore,
    readonly email?: EmailAuth,
  ) {}
  async configuration(portal: AuthPortal = "customer") {
    return {
      ...(await this.google.configuration(portal)),
      ...(this.email && portal === "customer"
        ? { email_code: { configured: true, code_length: 8 } }
        : {}),
    };
  }
  start(source: Parameters<GoogleControlIdentity["start"]>[0]) {
    return this.google.start(source);
  }
  exchange(source: AuthExchange) {
    return this.google.exchange(source);
  }
  verify(token: unknown) {
    return this.email &&
      typeof token === "string" &&
      emailSessionPattern.test(token)
      ? this.email.verify(token)
      : this.google.verify(token);
  }
  revalidate(actor: ControlIdentity, reader?: Pick<Pool, "query">) {
    return this.email?.owns(actor)
      ? this.email.revalidate(actor, reader)
      : this.google.revalidate(
          actor,
          reader
            ? {
                session: (hash, now) =>
                  this.googleStore.session(hash, now, reader),
              }
            : undefined,
        );
  }
  async revoke(token: unknown) {
    if (
      this.email &&
      typeof token === "string" &&
      emailSessionPattern.test(token)
    )
      await this.email.revoke(token);
    else await this.google.revoke(token);
  }
  isCredential(value: string) {
    return emailSessionPattern.test(value) || this.google.isCredential(value);
  }
}

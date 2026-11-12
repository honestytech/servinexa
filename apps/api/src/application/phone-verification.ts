import {
  digest,
  internationalPhone,
  type InvocationRequest,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";

export interface PhoneVerificationScope {
  tenant: string;
  application: string;
  binding: string;
  conversation: string;
  mock: boolean;
}
export interface TwilioCredentials {
  revision: number;
  account_sid: string;
  service_sid: string;
  auth_token: string;
}
export interface PhoneVerificationProvider {
  start(credentials: TwilioCredentials, phone: string): Promise<string>;
  check(
    credentials: TwilioCredentials,
    verification: string,
    phone: string,
    code: string,
  ): Promise<boolean>;
}
export interface PhoneVerificationStore {
  configuration(scope: PhoneVerificationScope): Promise<TwilioCredentials>;
  limit(
    scope: PhoneVerificationScope,
    phone: string,
    operation: "send" | "check",
  ): Promise<void>;
  seal(scope: PhoneVerificationScope, request: string, value: unknown): string;
  open<T>(scope: PhoneVerificationScope, request: string, value: string): T;
}
export interface PhoneVerificationState {
  request: string;
  revision: number;
  step: "phone" | "code" | "approved" | "cancelled";
  expires_at: number;
  attempts: number;
  sent_at?: number;
  sealed?: string;
  error?: "invalid" | "unavailable" | "limited" | "expired";
}
interface Proof {
  phone: string;
  verification: string;
  approved: boolean;
}

export class PhoneVerification {
  constructor(
    private readonly store: PhoneVerificationStore,
    private readonly provider: PhoneVerificationProvider,
    private readonly clock: () => number,
  ) {}
  async verified(
    scope: PhoneVerificationScope, request: InvocationRequest, state: PhoneVerificationState | undefined,
  ) {
    if (scope.mock || !state || state.step !== "approved" || state.request !== digest(request) ||
      state.expires_at <= this.clock() || !state.sealed)
      throw new ControlRejected(403, "PHONE_VERIFICATION_REQUIRED");
    const credentials = await this.store.configuration(scope);
    const proof = this.store.open<Proof>(scope, state.request, state.sealed);
    if (credentials.revision !== state.revision || !proof.approved || !internationalPhone(proof.phone))
      throw new ControlRejected(403, "PHONE_VERIFICATION_REQUIRED");
    return { ...proof, revision: state.revision, expires_at: state.expires_at };
  }

  async require(
    scope: PhoneVerificationScope,
    request: InvocationRequest | { purpose: "connection_test"; id: string },
    previous: PhoneVerificationState | undefined,
    input: string | undefined,
    save: (state: PhoneVerificationState) => Promise<void>,
  ): Promise<{ allowed: boolean; invalid: boolean }> {
    const now = this.clock();
    const credentials = scope.mock
      ? undefined
      : await this.store.configuration(scope);
    const fingerprint = digest(request);
    let state: PhoneVerificationState =
      previous?.request === fingerprint &&
      previous.revision === (credentials?.revision ?? 0)
        ? { ...previous }
        : {
            request: fingerprint,
            revision: credentials?.revision ?? 0,
            step: "phone",
            expires_at: now + 300,
            attempts: 0,
          };
    if (state.step === "cancelled") return { allowed: false, invalid: false };
    if (state.expires_at <= now) {
      state = {
        request: fingerprint,
        revision: credentials?.revision ?? 0,
        step: "phone",
        expires_at: now + 300,
        attempts: 0,
        error: "expired",
      };
      await save(state);
      return { allowed: false, invalid: true };
    }
    if (state.step === "approved") {
      const proof = this.store.open<Proof>(scope, fingerprint, state.sealed!);
      if (!proof.approved || !internationalPhone(proof.phone))
        throw new ControlRejected(403, "PHONE_VERIFICATION_REQUIRED");
      return { allowed: true, invalid: false };
    }
    delete state.error;
    if (input === "0") {
      state.step = "cancelled";
      delete state.sealed;
      await save(state);
      return { allowed: false, invalid: false };
    }
    if (input === undefined) {
      await save(state);
      return { allowed: false, invalid: false };
    }
    if (state.step === "phone" || input === "resend") {
      let phone = input.trim();
      if (input === "resend" && state.sealed)
        phone = this.store.open<Proof>(scope, fingerprint, state.sealed).phone;
      if (!internationalPhone(phone)) {
        state.error = "invalid";
      } else if (state.sent_at !== undefined && now - state.sent_at < 60) {
        state.error = "limited";
      } else {
        state.sent_at = now;
        // Persist the attempt before dispatch; retrying a lost response must not send another SMS.
        await save(state);
        try {
          if (!scope.mock) await this.store.limit(scope, phone, "send");
          const verification = scope.mock
            ? "mock-verification"
            : await this.provider.start(credentials!, phone);
          state.sealed = this.store.seal(scope, fingerprint, {
            phone,
            verification,
            approved: false,
          } satisfies Proof);
          state.step = "code";
        } catch (error) {
          state.error =
            error instanceof ControlRejected && error.status === 429
              ? "limited"
              : "unavailable";
        }
      }
    } else if (!/^[0-9]{4,10}$(?![\s\S])/.test(input) || state.attempts >= 5) {
      state.error = state.attempts >= 5 ? "limited" : "invalid";
    } else {
      const proof = this.store.open<Proof>(scope, fingerprint, state.sealed!);
      if (!internationalPhone(proof.phone) || proof.approved)
        throw new ControlRejected(403, "PHONE_VERIFICATION_REQUIRED");
      state.attempts++;
      await save(state);
      try {
        if (!scope.mock) await this.store.limit(scope, proof.phone, "check");
        const approved = scope.mock
          ? input === "123456"
          : await this.provider.check(
              credentials!,
              proof.verification,
              proof.phone,
              input,
            );
        if (approved && state.expires_at > this.clock()) {
          state.step = "approved";
          state.sealed = this.store.seal(scope, fingerprint, {
            ...proof,
            approved: true,
          });
        } else
          state.error =
            state.expires_at <= this.clock() ? "expired" : "invalid";
      } catch (error) {
        state.error =
          error instanceof ControlRejected && error.status === 429
            ? "limited"
            : "unavailable";
      }
    }
    await save(state);
    return { allowed: state.step === "approved", invalid: !!state.error };
  }
}

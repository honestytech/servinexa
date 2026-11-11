import {
  internationalPhone,
  type ControlIdentity,
  type PhoneVerificationTest,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";
import {
  PhoneVerification,
  type PhoneVerificationScope,
  type PhoneVerificationState,
} from "./phone-verification.js";

export interface PhoneVerificationTestStore {
  test<T>(
    actor: ControlIdentity,
    application: string,
    id: string,
    work: (
      scope: PhoneVerificationScope,
      state: PhoneVerificationState | undefined,
      save: (state: PhoneVerificationState) => Promise<void>,
    ) => Promise<T>,
  ): Promise<T>;
}

export class PhoneVerificationTests {
  constructor(
    private readonly store: PhoneVerificationTestStore,
    private readonly verification: PhoneVerification,
  ) {}
  async run(
    actor: ControlIdentity,
    application: string,
    id: string,
    command:
      | { operation: "send"; phone: string; consent: true }
      | { operation: "check"; code: string }
      | { operation: "resend"; consent: true }
      | { operation: "cancel" },
  ): Promise<PhoneVerificationTest> {
    if (
      !/^[a-f0-9]{32}$(?![\s\S])/.test(id) ||
      (command.operation === "send" &&
        (!internationalPhone(command.phone) || command.consent !== true)) ||
      (command.operation === "resend" && command.consent !== true) ||
      (command.operation === "check" &&
        !/^[0-9]{4,10}$(?![\s\S])/.test(command.code))
    )
      throw new ControlRejected(422, "INVALID_PHONE_VERIFICATION_TEST");
    return this.store.test(
      actor,
      application,
      id,
      async (scope, stored, save) => {
        let state = stored;
        const checkpoint: typeof save = async (value) => {
          await save(value);
          state = structuredClone(value);
        };
        const request = { purpose: "connection_test" as const, id };
        if (command.operation === "send") {
          // A repeated send ID returns its durable state, never another billable SMS.
          if (!state) {
            await this.verification.require(
              scope,
              request,
              undefined,
              undefined,
              checkpoint,
            );
            await this.verification.require(
              scope,
              request,
              state,
              command.phone,
              checkpoint,
            );
          } else
            await this.verification.require(
              scope,
              request,
              state,
              undefined,
              checkpoint,
            );
        } else {
          if (!state) throw new ControlRejected(404, "NOT_FOUND");
          await this.verification.require(
            scope,
            request,
            state,
            command.operation === "check"
              ? command.code
              : command.operation === "cancel"
                ? "0"
                : "resend",
            checkpoint,
          );
        }
        return {
          id,
          status: state!.step,
          expires_at: state!.expires_at,
          ...(state!.error ? { error: state!.error } : {}),
        };
      },
    );
  }
}

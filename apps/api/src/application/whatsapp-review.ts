import type {
  ControlIdentity,
  WhatsAppReviewOutcome,
  WhatsAppReviewStatus,
  WhatsAppReviewConfirmation,
  WhatsAppReviewDiagnostic,
  WhatsAppReviewResult,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";

export interface WhatsAppReviewTarget {
  template: string;
  language: string;
  masked_recipient: string;
  fingerprint: string;
}
export interface ConfirmedReviewStore<Principal> {
  outcome(fingerprint: string): Promise<WhatsAppReviewOutcome | null>;
  prepare(
    actor: Principal,
    fingerprint: string,
  ): Promise<WhatsAppReviewConfirmation>;
  claim(
    actor: Principal,
    challenge: string,
    fingerprint: string,
  ): Promise<{ dispatch: boolean; outcome: WhatsAppReviewOutcome }>;
  finish(challenge: string, outcome: WhatsAppReviewOutcome): Promise<void>;
}
export type WhatsAppReviewStore = ConfirmedReviewStore<ControlIdentity>;
export interface WhatsAppReviewSender {
  send(): Promise<WhatsAppReviewResult>;
}
export function whatsAppReviewDiagnostic(
  code: unknown,
): WhatsAppReviewDiagnostic | undefined {
  switch (code) {
    case 10:
    case 190:
    case 200:
    case 131030:
    case 132000:
    case 132001:
      return { code };
    default:
      return undefined;
  }
}
export function requireReviewOperator(actor: ControlIdentity) {
  if (
    actor.role !== "operator" ||
    actor.tenant_id !== null ||
    actor.development
  )
    throw new ControlRejected(403, "OPERATOR_REQUIRED");
}
export class ConfirmedReview<Principal> {
  readonly #target: WhatsAppReviewTarget;
  constructor(
    target: WhatsAppReviewTarget,
    private readonly store: ConfirmedReviewStore<Principal>,
    private readonly sender: WhatsAppReviewSender,
    private readonly validateActor: (actor: Principal) => Promise<void>,
  ) {
    this.#target = structuredClone(target);
  }
  private async authorize(actor: Principal) {
    await this.validateActor(actor);
  }
  async status(actor: Principal): Promise<WhatsAppReviewStatus> {
    await this.authorize(actor);
    return {
      configured: true,
      template: this.#target.template,
      language: this.#target.language,
      masked_recipient: this.#target.masked_recipient,
      outcome: await this.store.outcome(this.#target.fingerprint),
    };
  }
  async prepare(actor: Principal) {
    await this.authorize(actor);
    return this.store.prepare(actor, this.#target.fingerprint);
  }
  async send(actor: Principal, input: unknown): Promise<WhatsAppReviewResult> {
    await this.authorize(actor);
    const body = input as Record<string, unknown> | null;
    if (
      !body ||
      Array.isArray(body) ||
      Object.keys(body).sort().join(",") !== "challenge,confirmed" ||
      body.confirmed !== true ||
      typeof body.challenge !== "string" ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
        body.challenge,
      )
    )
      throw new ControlRejected(422, "WHATSAPP_REVIEW_CONFIRMATION_REQUIRED");
    const claim = await this.store.claim(
      actor,
      body.challenge,
      this.#target.fingerprint,
    );
    if (!claim.dispatch) return { outcome: claim.outcome };
    // The durable unknown fence is committed before the only external attempt.
    let result: WhatsAppReviewResult = { outcome: "unknown" };
    try {
      const sent = await this.sender.send();
      result = { outcome: sent.outcome };
      if (sent.outcome === "rejected") {
        const diagnostic = whatsAppReviewDiagnostic(sent.diagnostic?.code);
        if (diagnostic) result = { outcome: "rejected", diagnostic };
      }
    } catch {
      /* Never expose provider errors. */
    }
    try {
      await this.store.finish(body.challenge, result.outcome);
    } catch {
      result = { outcome: "unknown" };
    }
    return result;
  }
}
export class WhatsAppReview extends ConfirmedReview<ControlIdentity> {
  constructor(
    target: WhatsAppReviewTarget,
    store: WhatsAppReviewStore,
    sender: WhatsAppReviewSender,
    validateActor: (actor: ControlIdentity) => Promise<void>,
  ) {
    super(target, store, sender, async (actor) => {
      requireReviewOperator(actor);
      await validateActor(actor);
    });
  }
}

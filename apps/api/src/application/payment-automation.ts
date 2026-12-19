import type {
  PaymentContext,
  PaymentRecord,
  RegisteredPaymentRoute,
} from "./payment-service.js";
import type { PaymentProviderDiagnostic, ProviderPayment } from "./payments.js";
import { ControlRejected } from "./control-policy.js";

export interface AutomaticPaymentClaim {
  scope: PaymentContext;
  record: PaymentRecord;
  request_id: string;
  provider_id: string | null;
  callback_generation: string;
}
export interface AutomaticCallbackClaim {
  route: RegisteredPaymentRoute;
  provider_id: string;
  id_hash: string;
  request_id: string;
  generation: string;
}
export interface PaymentAutomationJournal {
  claimCallbackLookup(
    route: RegisteredPaymentRoute,
  ): Promise<AutomaticCallbackClaim | null>;
  assertCallbackLookup(claim: AutomaticCallbackClaim): Promise<void>;
  finishCallbackLookup(
    claim: AutomaticCallbackClaim,
    reference: string | null,
    routes: readonly RegisteredPaymentRoute[],
  ): Promise<void>;
  claimAutomatic(
    route: RegisteredPaymentRoute,
  ): Promise<AutomaticPaymentClaim | null>;
  assertAutomaticDispatch(claim: AutomaticPaymentClaim): Promise<void>;
  finishAutomatic(
    claim: AutomaticPaymentClaim,
    result: ProviderPayment | null,
    diagnostics?: readonly PaymentProviderDiagnostic[],
  ): Promise<unknown>;
}
export class PaymentAutomation {
  private cursor = 0;
  constructor(
    private readonly journal: PaymentAutomationJournal,
    private readonly routes: readonly RegisteredPaymentRoute[],
    private readonly clock: () => number,
  ) {}
  async runOnce() {
    for (let visited = 0; visited < this.routes.length; visited++) {
      const route = this.routes[this.cursor++ % this.routes.length]!;
      this.cursor %= this.routes.length;
      const now = this.clock();
      if (
        !Number.isFinite(now) ||
        now < route.approved_at ||
        now >= route.view.expires_at
      )
        continue;
      const claim = await this.journal.claimAutomatic(route);
      if (
        !claim &&
        route.view.mode === "servinexa_makuta" &&
        route.provider.lookupReference
      ) {
        const callback = await this.journal.claimCallbackLookup(route);
        if (callback) {
          let reference: string | null = null;
          try {
            reference = await route.provider.lookupReference(
              callback.provider_id,
              () => this.journal.assertCallbackLookup(callback),
            );
          } catch {
            // Unassociated hints never establish payment or authorize a financial write.
          }
          await this.journal.finishCallbackLookup(
            callback,
            reference,
            this.routes,
          );
          return true;
        }
      }
      if (!claim) continue;
      let result: ProviderPayment | null = null;
      const diagnostics: PaymentProviderDiagnostic[] = [];
      try {
        const authorize = () => this.journal.assertAutomaticDispatch(claim);
        const observe = (diagnostic: PaymentProviderDiagnostic) => {
          if (diagnostics.length < 8) diagnostics.push(diagnostic);
        };
        result = claim.provider_id
          ? await route.provider.verify(
              claim.provider_id,
              claim.record.input,
              claim.record.view.provider_reference,
              authorize,
              observe,
            )
          : await route.provider.findByReference!(
              claim.record.input,
              claim.record.view.provider_reference,
              authorize,
              observe,
            );
      } catch {
        // Failed reads cannot establish or reverse a payment.
      }
      try {
        await this.journal.finishAutomatic(claim, result, diagnostics);
      } catch (error) {
        if (
          !(error instanceof ControlRejected) ||
          error.code !== "PAYMENT_VERIFICATION_UNAVAILABLE"
        )
          throw error;
      }
      return true;
    }
    return false;
  }
}

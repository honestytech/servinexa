import {
  isPaymentReceiptReference,
  type PaymentReceipt,
  type ControlIdentity,
  type CreatePayment,
  type PaymentConnectionView,
  type PaymentPage,
  type PaymentStatus,
  type PaymentView,
} from "@servinexa/contracts";
import { ControlRejected, requireRole } from "./control-policy.js";
import {
  paymentId,
  paymentInput,
  paymentOpaque,
  PaymentNotDispatched,
  type PaymentProviderDiagnostic,
  type PreparedPayment,
  type PaymentProvider,
  type ProviderPayment,
  type MakutaCallback,
  type PaymentResponse,
} from "./payments.js";

export interface RegisteredPaymentRoute {
  receiptBinding?: () => string;
  receipt?: Pick<PaymentReceipt, "provider" | "account_reference"> & {
    destination: string;
  };
  callback_driven?: boolean;
  tenant_id: string;
  application_id: string;
  approved_at: number;
  view: PaymentConnectionView;
  binding: string;
  provider: PaymentProvider;
}
export interface PaymentContext {
  application_id: string;
  route: RegisteredPaymentRoute;
}
export interface PaymentScope extends PaymentContext {
  actor: ControlIdentity;
}
export interface PaymentRecord {
  owner_receipt?: NonNullable<RegisteredPaymentRoute["receipt"]>;
  input: CreatePayment;
  view: PaymentView;
  automation?: {
    candidate_id?: string;
    poll_at?: number | null;
    callback_driven?: boolean;
  };
  creation_response?: PaymentResponse;
  callback_result?: MakutaCallback;
  callback_conflict?: boolean;
  completion_source?: "unsigned_callback" | "provider_verification";
  provider_diagnostics?: {
    creation?: PaymentProviderDiagnostic[];
    verification?: PaymentProviderDiagnostic[];
  };
}
export interface PaymentStore {
  authorize(actor: ControlIdentity, application: string): Promise<void>;
  assertDispatch(
    scope: PaymentScope,
    id: string,
    check?: string,
  ): Promise<void>;
  page(
    scope: PaymentScope,
    cursor?: string,
    request?: string,
  ): Promise<PaymentPage>;
  claim(
    scope: PaymentScope,
    input: CreatePayment,
    validate: (reference: string) => void,
  ): Promise<{ replay: boolean; record: PaymentRecord }>;
  finishCreate(
    scope: PaymentScope,
    id: string,
    result: ProviderPayment | "unknown" | "not_sent",
    diagnostics?: readonly PaymentProviderDiagnostic[],
    response?: PaymentResponse,
  ): Promise<PaymentView>;
  claimCheck(
    scope: PaymentScope,
    id: string,
    request: string,
    candidate?: string,
  ): Promise<{
    replay: boolean;
    record: PaymentRecord;
    provider_id: string;
    failed?: boolean;
  }>;
  finishCheck(
    scope: PaymentScope,
    id: string,
    request: string,
    result: ProviderPayment | null,
    diagnostics?: readonly PaymentProviderDiagnostic[],
  ): Promise<PaymentView>;
}
export class PaymentService {
  constructor(
    private readonly store: PaymentStore,
    private readonly routes: readonly RegisteredPaymentRoute[],
    private readonly clock: () => number,
  ) {}
  async status(actor: ControlIdentity, app: string): Promise<PaymentStatus> {
    await this.store.authorize(actor, app);
    const tenant = requireRole(actor);
    return {
      enabled: true,
      connections: this.routes
        .filter((r) => r.tenant_id === tenant && r.application_id === app)
        .map((r) => ({
          ...structuredClone(r.view),
          approved_at: r.approved_at,
        })),
    };
  }
  private scope(
    actor: ControlIdentity,
    app: string,
    connection: string,
    write = false,
  ): PaymentScope {
    const tenant = requireRole(actor, write, write);
    if (!paymentId(app) || !paymentId(connection))
      throw new ControlRejected(422, "PAYMENT_INPUT_INVALID");
    const route = this.routes.find(
      (r) =>
        r.tenant_id === tenant &&
        r.application_id === app &&
        r.view.id === connection,
    );
    if (!route) throw new ControlRejected(404, "NOT_FOUND");
    if (write && this.clock() < route.approved_at)
      throw new ControlRejected(403, "PAYMENT_ROUTE_NOT_ACTIVE");
    if (write && this.clock() >= route.view.expires_at)
      throw new ControlRejected(403, "PAYMENT_ROUTE_EXPIRED");
    return { actor, application_id: app, route };
  }
  page(
    actor: ControlIdentity,
    app: string,
    connection: string,
    cursor?: string,
    request?: string,
  ) {
    if (request !== undefined && (!paymentId(request) || cursor !== undefined))
      throw new ControlRejected(422, "INVALID_PAGINATION");
    return this.store.page(this.scope(actor, app, connection), cursor, request);
  }
  async create(
    actor: ControlIdentity,
    app: string,
    connection: string,
    source: unknown,
  ) {
    const scope = this.scope(actor, app, connection, true),
      input = paymentInput(source);
    let prepared!: PreparedPayment;
    const claimed = await this.store.claim(scope, input, (reference) => {
      if (
        scope.route.receipt &&
        (!isPaymentReceiptReference(input.business_reference) ||
          !/^[1-9][0-9]{0,17}$(?![\s\S])/.test(input.amount_minor))
      )
        throw new ControlRejected(422, "PAYMENT_INPUT_INVALID");
      if (
        (input.fee_mode ?? "DEDUCT") !== (scope.route.view.fee_mode ?? "DEDUCT")
      )
        throw new ControlRejected(422, "PAYMENT_FEE_POLICY_CHANGED");
      if (
        !scope.route.view.operators.includes(input.operator) ||
        !scope.route.view.currencies.some(
          (c) =>
            c.code === input.currency &&
            c.minor_unit_exponent === input.minor_unit_exponent,
        )
      )
        throw new ControlRejected(422, "PAYMENT_INPUT_INVALID");
      try {
        prepared = scope.route.provider.prepare(input, reference);
      } catch (error) {
        if (error instanceof ControlRejected) throw error;
        throw new ControlRejected(503, "PAYMENT_NOT_DISPATCHED");
      }
    });
    if (claimed.replay) return claimed.record.view;
    const record = claimed.record;
    const diagnostics: PaymentProviderDiagnostic[] = [];
    let response: PaymentResponse | undefined;
    let result: ProviderPayment | "unknown" | "not_sent";
    try {
      result = await scope.route.provider.create(
        prepared,
        record.input,
        record.view.provider_reference,
        () => this.store.assertDispatch(scope, record.view.id),
        (diagnostic) => {
          if (diagnostics.length < 8) diagnostics.push(diagnostic);
        },
        (value) => {
          response = value;
        },
      );
    } catch (error) {
      result = error instanceof PaymentNotDispatched ? "not_sent" : "unknown";
    }
    const view = await this.store.finishCreate(
      scope,
      record.view.id,
      result,
      diagnostics,
      response,
    );
    await this.store.authorize(actor, app);
    return view;
  }
  async verify(
    actor: ControlIdentity,
    app: string,
    connection: string,
    id: string,
    source: unknown,
  ) {
    const scope = this.scope(actor, app, connection, true);
    const input = source as Record<string, unknown> | null;
    if (
      !paymentId(id) ||
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some(
        (key) =>
          ![
            "request_id",
            "confirmProviderCalls",
            "provider_transaction_id",
          ].includes(key),
      ) ||
      input.confirmProviderCalls !== true ||
      !paymentId(input.request_id) ||
      (input.provider_transaction_id !== undefined &&
        !paymentOpaque(input.provider_transaction_id))
    )
      throw new ControlRejected(422, "PAYMENT_INPUT_INVALID");
    const claimed = await this.store.claimCheck(
      scope,
      id,
      input.request_id,
      input.provider_transaction_id as string | undefined,
    );
    if (claimed.replay) {
      if (claimed.failed)
        throw new ControlRejected(503, "PAYMENT_VERIFICATION_UNAVAILABLE");
      return claimed.record.view;
    }
    let result: ProviderPayment | null = null;
    const diagnostics: PaymentProviderDiagnostic[] = [];
    try {
      result = await scope.route.provider.verify(
        claimed.provider_id,
        claimed.record.input,
        claimed.record.view.provider_reference,
        () => this.store.assertDispatch(scope, id, input.request_id as string),
        (diagnostic) => {
          if (diagnostics.length < 8) diagnostics.push(diagnostic);
        },
      );
    } catch {
      /* An unsuccessful read cannot establish or reverse payment. */
    }
    const view = await this.store.finishCheck(
      scope,
      id,
      input.request_id,
      result,
      diagnostics,
    );
    await this.store.authorize(actor, app);
    if (!result)
      throw new ControlRejected(503, "PAYMENT_VERIFICATION_UNAVAILABLE");
    return view;
  }
}

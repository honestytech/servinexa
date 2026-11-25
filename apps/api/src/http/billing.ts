import type { FastifyInstance, FastifyRequest } from "fastify";
import type {
  BillingKind,
  BillingUsage,
  CommercialPlan,
  ControlIdentity,
  EntitlementChange,
  InvoiceAdjustment,
  InvoiceRequest,
  InvoiceBasis,
  InvoiceSnapshotRequest,
  InvoiceIssueRequest,
  ManualPayment,
  PaymentAllocation,
  AllocationReversal,
  InvoiceCreditNote,
  BillingReconciliationRequest,
  PaymentRefund,
  OperatorBillingKind,
  OperatorTariff,
  OperatorCostPeriod,
  OperatorCostUsage,
  OperatorStatement,
  OperatorReconciliationRequest,
  OperatorStatementPayment,
} from "@servinexa/contracts";
import type { BillingService } from "../application/billing.js";
import { ControlRejected } from "../application/control-plane.js";

export async function registerBilling(
  app: FastifyInstance,
  billing: BillingService,
  actor: (request: FastifyRequest) => ControlIdentity,
) {
  const root = "/control/api/billing/tenants/:tenant";
  const params = (request: FastifyRequest) =>
    request.params as { tenant: string; kind: BillingKind; id: string };
  app.get(root, (request) =>
    billing.status(actor(request), params(request).tenant),
  );
  app.get(root + "/records/:kind/:id", (request) => {
    const { tenant, kind, id } = params(request);
    return billing.get(actor(request), tenant, kind, id);
  });
  app.get(root + "/records/:kind", (request) => {
    const query = request.query as Record<string, string>;
    if (
      Object.keys(query).some((key) => !["offset", "limit"].includes(key)) ||
      Object.values(query).some((value) => !/^[0-9]{1,10}$/.test(value))
    )
      throw new ControlRejected(422, "INVALID_BILLING_INPUT");
    return billing.list(
      actor(request),
      params(request).tenant,
      params(request).kind,
      Number(query.offset ?? "0"),
      Number(query.limit ?? "50"),
    );
  });
  const options = { bodyLimit: 32768 };
  app.post(root + "/plans", options, (request) =>
    billing.plan(
      actor(request),
      params(request).tenant,
      request.body as CommercialPlan,
    ),
  );
  app.post(root + "/entitlements", options, (request) =>
    billing.entitlement(
      actor(request),
      params(request).tenant,
      request.body as EntitlementChange,
    ),
  );
  app.post(root + "/usage", options, (request) =>
    billing.usage(
      actor(request),
      params(request).tenant,
      request.body as BillingUsage,
    ),
  );
  app.post(root + "/invoices", options, (request) =>
    billing.invoice(
      actor(request),
      params(request).tenant,
      request.body as InvoiceRequest,
    ),
  );
  app.post(root + "/adjustments", options, (request) =>
    billing.adjustment(
      actor(request),
      params(request).tenant,
      request.body as InvoiceAdjustment,
    ),
  );
  app.post(root + "/invoice-bases", options, (request) =>
    billing.invoiceBasis(
      actor(request),
      params(request).tenant,
      request.body as InvoiceBasis,
    ),
  );
  app.post(root + "/invoice-snapshots", options, (request) =>
    billing.invoiceSnapshot(
      actor(request),
      params(request).tenant,
      request.body as InvoiceSnapshotRequest,
    ),
  );
  app.post(root + "/invoice-issues", options, (request) =>
    billing.issue(
      actor(request),
      params(request).tenant,
      request.body as InvoiceIssueRequest,
    ),
  );
  app.get(root + "/invoice-issues/:id/balance", (request) =>
    billing.balance(actor(request), params(request).tenant, params(request).id),
  );
  app.post(root + "/payments", options, (request) =>
    billing.payment(
      actor(request),
      params(request).tenant,
      request.body as ManualPayment,
    ),
  );
  app.post(root + "/payment-allocations", options, (request) =>
    billing.allocate(
      actor(request),
      params(request).tenant,
      request.body as PaymentAllocation,
    ),
  );
  app.post(root + "/allocation-reversals", options, (request) =>
    billing.reverseAllocation(
      actor(request),
      params(request).tenant,
      request.body as AllocationReversal,
    ),
  );
  app.post(root + "/credit-notes", options, (request) =>
    billing.creditNote(
      actor(request),
      params(request).tenant,
      request.body as InvoiceCreditNote,
    ),
  );
  app.post(root + "/reconciliations", options, (request) =>
    billing.reconcile(
      actor(request),
      params(request).tenant,
      request.body as BillingReconciliationRequest,
    ),
  );
  app.post(root + "/payment-refunds", options, (request) =>
    billing.refund(
      actor(request),
      params(request).tenant,
      request.body as PaymentRefund,
    ),
  );
  app.get(root + "/payments/:id/balance", (request) =>
    billing.paymentBalance(
      actor(request),
      params(request).tenant,
      params(request).id,
    ),
  );
  const costs = billing.operatorCosts;
  if (!costs) return;
  const operatorRoot = "/control/api/billing/operators/:operator";
  const operator = (request: FastifyRequest) =>
    (request.params as { operator: string }).operator;
  app.get(operatorRoot + "/records/:kind", (request) => {
    const query = request.query as Record<string, string>;
    if (
      Object.keys(query).some((key) => !["offset", "limit"].includes(key)) ||
      Object.values(query).some((value) => !/^[0-9]{1,10}$/.test(value))
    )
      throw new ControlRejected(422, "INVALID_BILLING_INPUT");
    return costs.list(
      actor(request),
      operator(request),
      (request.params as { kind: OperatorBillingKind }).kind,
      Number(query.offset ?? 0),
      Number(query.limit ?? 50),
    );
  });
  app.post(operatorRoot + "/tariffs", options, (request) =>
    costs.tariff(
      actor(request),
      operator(request),
      request.body as OperatorTariff,
    ),
  );
  app.post(operatorRoot + "/periods", options, (request) =>
    costs.period(
      actor(request),
      operator(request),
      request.body as OperatorCostPeriod,
    ),
  );
  app.post(operatorRoot + "/usage", options, (request) =>
    costs.usage(
      actor(request),
      operator(request),
      request.body as OperatorCostUsage,
    ),
  );
  app.post(operatorRoot + "/cost-snapshots", options, (request) =>
    costs.snapshot(
      actor(request),
      operator(request),
      request.body as { id: string; period_id: string },
    ),
  );
  app.post(operatorRoot + "/statements", options, (request) =>
    costs.statement(
      actor(request),
      operator(request),
      request.body as OperatorStatement,
    ),
  );
  app.post(operatorRoot + "/reconciliations", options, (request) =>
    costs.reconcile(
      actor(request),
      operator(request),
      request.body as OperatorReconciliationRequest,
    ),
  );
  app.post(operatorRoot + "/payments", options, (request) =>
    costs.payment(
      actor(request),
      operator(request),
      request.body as OperatorStatementPayment,
    ),
  );
  app.get(operatorRoot + "/statements/:id/balance", (request) =>
    costs.balance(actor(request), operator(request), params(request).id),
  );
}

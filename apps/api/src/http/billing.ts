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
}

import type { CommerceCheckoutSnapshot } from "@servinexa/contracts";
import type {
  CommerceGatewayConfiguration,
  CommerceGatewayRequest,
} from "../../apps/api/src/application/commerce-checkout.js";
export const commerceGatewayFixture: CommerceGatewayConfiguration = {
  merchant_id: "owned-shop",
  origin: "https://merchant.example",
  addresses: ["8.8.8.8"],
  path: "/servinexa/commerce",
  secret_revision: "owned-merchant",
  secret_reference: "merchant-api",
  checkout_origins: ["https://pay.example"],
};
export const checkoutSnapshotFixture = (): CommerceCheckoutSnapshot => ({
  checkout_id: "checkout.synthetic",
  order_id: "order.synthetic",
  reservation_id: "reserve.synthetic",
  amount_minor: "3998",
  currency: "USD",
  minor_unit_exponent: 2,
  checkout_url: "https://pay.example/checkout/synthetic",
  expires_at: 2000,
  payment: "pending",
  stock: "reserved",
  stock_revision: null,
  catalog: null,
});
export const commerceGatewayReply = (
  request: CommerceGatewayRequest,
  snapshot = checkoutSnapshotFixture(),
) => ({
  merchant_id: request.merchant_id,
  schema_version: 1,
  operation_id: request.operation_id,
  command: request.original_command,
  outcome: "succeeded",
  snapshot,
});

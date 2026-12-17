export type CommerceCommand =
  | "checkout.create"
  | "payment.verify"
  | "stock.commit"
  | "checkout.cancel"
  | "stock.sync";
export interface CommerceCheckoutSnapshot {
  checkout_id: string;
  order_id: string;
  reservation_id: string;
  amount_minor: string;
  currency: string;
  minor_unit_exponent: number;
  checkout_url: string;
  expires_at: number;
  payment: "pending" | "paid" | "failed";
  stock: "reserved" | "committed" | "released";
  stock_revision: string | null;
  catalog: "pending" | "updated" | null;
}
export interface CommerceCheckoutView {
  revision: number;
  snapshot: CommerceCheckoutSnapshot | null;
  operation: {
    id: string;
    command: CommerceCommand;
    state: "unknown" | "succeeded" | "rejected";
    code?:
      | "unavailable"
      | "conflict"
      | "not_authorized"
      | "expired"
      | "invalid_request"
      | "not_executed";
  };
}
export interface CommerceCommandInput {
  request_id: string;
  expected_revision: number;
  command: CommerceCommand;
  confirmProviderCalls: true;
}

export const MAKUTA_UAT_CALLBACK_PATH = "/api/v1/webhooks/payments/makuta/uat";
export const MAKUTA_UAT_RETURN_PATH = "/payments/makuta/uat/return";

export interface PaymentAmount {
  amount_minor: string;
  currency: string;
  minor_unit_exponent: number;
}
export interface CreatePayment extends PaymentAmount {
  request_id: string;
  business_reference: string;
  operator: string;
  account_number: string;
  reason: string;
  email?: string;
  confirmProviderCalls: true;
}
export type PaymentState =
  "unknown" | "not_sent" | "pending" | "paid" | "failed";
export interface PaymentView extends PaymentAmount {
  id: string;
  mode: "servinexa_makuta" | "merchant_api";
  connection_id: string;
  business_reference: string;
  provider_reference: string;
  provider_transaction_id: string | null;
  operator: string;
  state: PaymentState;
  checkout_url: string | null;
  created_at: number;
  checked_at: number | null;
  callback_received: boolean;
}
export interface PaymentConnectionView {
  id: string;
  name: string;
  environment: "uat";
  mode: "servinexa_makuta" | "merchant_api";
  operators: string[];
  currencies: { code: string; minor_unit_exponent: number }[];
  expires_at: number;
}
export interface PaymentStatus {
  enabled: boolean;
  connections: PaymentConnectionView[];
}
export interface PaymentPage {
  items: PaymentView[];
  total: number;
  next_cursor: string | null;
}
export interface VerifyPayment {
  confirmProviderCalls: true;
  request_id: string;
  provider_transaction_id?: string;
}

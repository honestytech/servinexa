import { isPaymentReceiptReference } from "@servinexa/contracts";
import type { PaymentProtection } from "./payment-protection.js";

export function paymentBusinessIdentity(
  protection: PaymentProtection,
  tenant: string,
  application: string,
  reference: string,
) {
  return isPaymentReceiptReference(reference)
    ? protection.hash([
        "payments.business.uuid.v1",
        tenant,
        application,
        reference.toLowerCase(),
      ])
    : null;
}

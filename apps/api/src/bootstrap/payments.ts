import type { Pool, PoolClient } from "pg";
import { digest, type ControlIdentity } from "@servinexa/contracts";
import {
  PaymentService,
  type RegisteredPaymentRoute,
} from "../application/payment-service.js";
import {
  DEFAULT_MAKUTA_CREATE_TIMEOUT_SECONDS,
  type MakutaConfiguration,
} from "../config/makuta.js";
import { MakutaProvider } from "../infrastructure/makuta-provider.js";
import { MerchantPaymentProvider } from "../infrastructure/merchant-payment-provider.js";
import { PostgresPayments } from "../infrastructure/payment-store.js";
import type { PaymentCallbacks } from "../http/payments.js";
import { PaymentAutomation } from "../application/payment-automation.js";
import {
  paymentReceiptBinding,
  PostgresPaymentReceipts,
} from "../infrastructure/payment-receipts.js";
import { verifyPaymentReceiptSchema } from "../infrastructure/payment-receipt-schema.js";

export function createPayments(
  pool: Pool,
  configuration: MakutaConfiguration,
  key: Uint8Array,
  clock: () => number,
  revalidate: (actor: ControlIdentity, client: PoolClient) => Promise<void>,
) {
  const routes: RegisteredPaymentRoute[] = configuration.connections.map(
    (connection) => {
      const provider =
        connection.mode === "servinexa_makuta"
          ? new MakutaProvider(configuration.makuta_account!, connection, clock)
          : new MerchantPaymentProvider(connection, clock);
      return {
        ...(connection.receipt
          ? {
              receiptBinding: () =>
                paymentReceiptBinding(key, connection.receipt!),
              receipt: {
                destination: paymentReceiptBinding(key, connection.receipt),
                provider: connection.receipt.provider,
                account_reference: connection.receipt.account_reference,
              },
            }
          : {}),
        callback_driven: connection.mode === "servinexa_makuta",
        tenant_id: connection.tenant_id,
        application_id: connection.application_id,
        approved_at: Math.max(
          connection.approved_at,
          connection.mode === "servinexa_makuta"
            ? configuration.makuta_account!.approved_at
            : connection.approved_at,
        ),
        binding: digest([
          provider.binding,
          connection.tenant_id,
          connection.application_id,
          connection.id,
          connection.mode,
          ...(connection.fee_mode === "ADD" ? ["fee_mode", "ADD"] : []),
        ]),
        provider,
        view: {
          ...(connection.receipt
            ? { receipt_reference_required: true as const }
            : {}),
          id: connection.id,
          name: connection.name,
          environment: "uat",
          mode: connection.mode,
          ...(connection.mode === "servinexa_makuta"
            ? {
                create_timeout_seconds:
                  configuration.makuta_account!.create_timeout_seconds ??
                  DEFAULT_MAKUTA_CREATE_TIMEOUT_SECONDS,
              }
            : {}),
          operators: [...connection.operators],
          currencies: structuredClone(connection.currencies),
          fee_mode: connection.fee_mode ?? "DEDUCT",
          expires_at: Math.min(
            connection.expires_at,
            connection.mode === "servinexa_makuta"
              ? configuration.makuta_account!.expires_at
              : connection.expires_at,
          ),
        },
      };
    },
  );
  const destinations = configuration.connections.flatMap((connection, index) =>
    connection.receipt
      ? [{ route: routes[index]!, destination: connection.receipt }]
      : [],
  );
  const receipts = new PostgresPaymentReceipts(pool, key, clock, destinations);
  const deliveryEnabled = destinations.length > 0;
  const store = new PostgresPayments(
    pool,
    key,
    clock,
    revalidate,
    (client, scope, record) => receipts.enqueue(client, scope, record),
  );
  const verification = new PaymentAutomation(store, routes, clock);
  let receiptTurn = false;
  const callbacks: PaymentCallbacks | undefined = configuration.makuta_account
    ? {
        complete: (result, source, reference) =>
          store.callback(result.txnId, routes, reference, source, result),
        proxy_addresses: [...(configuration.callback_proxy_addresses ?? [])],
        ...(configuration.callback_ip_filtering === true
          ? {
              ip_filter: {
                addresses: [...(configuration.callback_addresses ?? [])],
                proxy_addresses: [
                  ...(configuration.callback_proxy_addresses ?? []),
                ],
              },
            }
          : {}),
        record: (id, reference, source) =>
          store.callback(id, routes, reference, source),
      }
    : undefined;
  return {
    service: new PaymentService(store, routes, clock),
    callbacks,
    verifyReceipts: deliveryEnabled
      ? () => verifyPaymentReceiptSchema(pool, key)
      : undefined,
    worker: {
      async runOnce() {
        receiptTurn = !receiptTurn;
        if (deliveryEnabled && receiptTurn && (await receipts.runOnce()))
          return true;
        if (await verification.runOnce()) return true;
        return deliveryEnabled && !receiptTurn ? receipts.runOnce() : false;
      },
    },
  };
}

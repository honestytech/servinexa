import { createHash } from "node:crypto";
import {
  digest,
  type CreatePayment,
  type PaymentAmount,
} from "@servinexa/contracts";
import type { PaymentConnection } from "../config/makuta.js";
import { protectedPaymentFile } from "../config/makuta.js";
import {
  paymentOpaque,
  paymentFeesBalance,
  PaymentNotDispatched,
  type PaymentProvider,
  type PreparedPayment,
  type ProviderPayment,
} from "../application/payments.js";
import {
  assertPrivateTransport,
  EgressPolicy,
  PinnedTransport,
} from "./http-egress.js";
import { parsePaymentResponse, safePaymentUrl } from "./payment-wire.js";

type MerchantConnection = Extract<PaymentConnection, { mode: "merchant_api" }>;
export class MerchantPaymentProvider implements PaymentProvider {
  readonly realm: string;
  readonly binding: string;
  readonly #secret: string;
  readonly #policy: EgressPolicy;
  readonly #connection: MerchantConnection;
  constructor(
    connection: MerchantConnection,
    private readonly clock: () => number,
    private readonly transport: Pick<
      PinnedTransport,
      "request"
    > = new PinnedTransport(),
  ) {
    this.#connection = structuredClone(connection);
    this.#policy = new EgressPolicy({
      origin: new URL(connection.endpoint).origin,
      addresses: connection.addresses,
    });
    this.#secret = protectedPaymentFile(
      connection.bearer_secret_file,
      4096,
    ).trim();
    if (!/^[A-Za-z0-9._~+/-]{16,4000}=*$(?![\s\S])/.test(this.#secret))
      throw new Error("Invalid merchant API credential");
    this.realm = digest([
      "merchant.api.uat",
      connection.tenant_id,
      connection.endpoint,
    ]);
    this.binding = digest([
      this.realm,
      createHash("sha256").update(this.#secret).digest("hex"),
    ]);
  }
  private approved() {
    const now = this.clock(),
      connection = this.#connection;
    if (
      !Number.isFinite(now) ||
      now < connection.approved_at ||
      now >= connection.expires_at ||
      connection.uat_no_real_debit_confirmed !== true
    )
      throw new Error("Payment route approval required");
    assertPrivateTransport();
  }
  prepare(input: CreatePayment, reference: string): PreparedPayment {
    this.approved();
    const connection = this.#connection;
    if (
      (input.fee_mode ?? "DEDUCT") !== (connection.fee_mode ?? "DEDUCT") ||
      !paymentOpaque(reference) ||
      !connection.operators.includes(input.operator) ||
      !connection.currencies.some(
        (c) =>
          c.code === input.currency &&
          c.minor_unit_exponent === input.minor_unit_exponent,
      )
    )
      throw new Error("Payment request not approved");
    return {
      body: Buffer.from(
        JSON.stringify({
          schema_version: 1,
          reference,
          business_reference: input.business_reference,
          amount_minor: input.amount_minor,
          currency: input.currency,
          minor_unit_exponent: input.minor_unit_exponent,
          operator: input.operator,
          account_number: input.account_number,
          reason: input.reason,
          ...(input.email === undefined ? {} : { email: input.email }),
          fee_mode: connection.fee_mode ?? "DEDUCT",
        }),
      ),
    };
  }
  private async request(
    method: "POST" | "GET",
    id?: string,
    body: Uint8Array = Buffer.alloc(0),
    lookup: "transaction" | "reference" = "transaction",
  ) {
    const url =
      this.#connection.endpoint +
      (id === undefined
        ? ""
        : (lookup === "reference" ? "/by-reference/" : "/") +
          encodeURIComponent(id));
    try {
      this.approved();
      if (id !== undefined && !paymentOpaque(id))
        throw new Error("Invalid payment identifier");
      this.#policy.approve(url);
    } catch (error) {
      if (method === "POST") throw new PaymentNotDispatched();
      throw error;
    }
    const response = await this.transport.request(
      this.#policy,
      {
        url,
        method,
        headers: {
          authorization: "Bearer " + this.#secret,
          accept: "application/json",
          ...(method === "POST" ? { "content-type": "application/json" } : {}),
        },
        body,
      },
      32768,
      AbortSignal.timeout(15000),
      undefined,
      [200, 201],
    );
    if (
      ![200, 201].includes(response.status) ||
      response.payload.byteLength > 32768
    )
      throw new Error("Merchant payment response rejected");
    return parsePaymentResponse(
      new TextDecoder("utf-8", { fatal: true }).decode(response.payload),
    );
  }
  private result(
    source: Record<string, unknown>,
    amount: PaymentAmount,
    reference: string,
  ): ProviderPayment {
    if (
      source.schema_version !== "1" ||
      !paymentOpaque(source.id) ||
      source.reference !== reference ||
      source.currency !== amount.currency ||
      source.amount_minor !== amount.amount_minor ||
      source.minor_unit_exponent !== String(amount.minor_unit_exponent) ||
      (amount.fee_mode ?? "DEDUCT") !==
        (this.#connection.fee_mode ?? "DEDUCT") ||
      source.fee_mode !== (this.#connection.fee_mode ?? "DEDUCT") ||
      !["pending", "paid", "failed"].includes(source.state as string)
    )
      throw new Error("Merchant payment facts do not match");
    if (
      !paymentFeesBalance(
        this.#connection.fee_mode ?? "DEDUCT",
        amount.amount_minor,
        source.amount_debited_minor,
        source.fee_minor,
        source.amount_credited_minor,
      )
    )
      throw new Error("Merchant payment deductions do not balance");
    return {
      id: source.id,
      state: source.state as ProviderPayment["state"],
      checkout_url: safePaymentUrl(
        source.checkout_url,
        this.#connection.checkout_origins,
      ),
    };
  }
  async create(
    prepared: PreparedPayment,
    input: CreatePayment,
    reference: string,
    authorize: () => Promise<void>,
  ) {
    try {
      if (!prepared.body.equals(this.prepare(input, reference).body))
        throw new Error("Payment request changed");
      await authorize();
    } catch {
      throw new PaymentNotDispatched();
    }
    return {
      ...this.result(
        await this.request("POST", undefined, prepared.body),
        input,
        reference,
      ),
      state: "pending" as const,
    };
  }
  async verify(
    id: string,
    input: PaymentAmount,
    reference: string,
    authorize: () => Promise<void>,
  ) {
    await authorize();
    const result = this.result(await this.request("GET", id), input, reference);
    if (result.id !== id)
      throw new Error("Merchant transaction does not match");
    return result;
  }
  async findByReference(
    input: PaymentAmount,
    reference: string,
    authorize: () => Promise<void>,
  ) {
    await authorize();
    return this.result(
      await this.request("GET", reference, Buffer.alloc(0), "reference"),
      input,
      reference,
    );
  }
}

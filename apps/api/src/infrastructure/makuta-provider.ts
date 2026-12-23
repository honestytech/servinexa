import {
  constants,
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
  type KeyObject,
} from "node:crypto";
import {
  isMakutaPaymentReason,
  type CreatePayment,
  type PaymentAmount,
} from "@servinexa/contracts";
import {
  PaymentNotDispatched,
  paymentDecimal,
  paymentFeesBalance,
  paymentInput,
  paymentId,
  paymentMinor,
  paymentOpaque,
  paymentText,
  paymentProviderDiagnostics,
  type PaymentProvider,
  type PaymentProviderDiagnostic,
  type PaymentProviderObserver,
  type PreparedPayment,
  type ProviderPayment,
} from "../application/payments.js";
import { ControlRejected } from "../application/control-policy.js";
import {
  DEFAULT_MAKUTA_CREATE_TIMEOUT_SECONDS,
  makutaConfiguration,
  protectedPaymentFile,
  type MakutaAccount,
  type PaymentConnection,
} from "../config/makuta.js";
import {
  assertPrivateTransport,
  EgressPolicy,
  HttpResponseRejected,
  PinnedTransport,
  type HttpReply,
  type HttpResponseMetadata,
} from "./http-egress.js";
import type { PreparedRequest } from "../application/connectors.js";
import { parsePaymentResponse, safePaymentUrl } from "./payment-wire.js";
import {
  paymentResponse,
  type PaymentResponse,
} from "../application/payments.js";

const ENDPOINTS = {
  dedicated_uat: {
    auth: "https://auth-dev-pg.makuta.cash",
    gateway: "https://dev-pg.makuta.cash",
  },
  shared_gateway_dev_scope: {
    auth: "https://auth-pg.makuta.cash",
    gateway: "https://pg.makuta.cash",
  },
} as const;
const OPERATORS = new Set([
  "DRC_MPESA",
  "DRC_AIRTEL_MONEY",
  "DRC_ORANGE_MONEY",
  "DRC_AFRIMONEY",
  "DRC_RAKKACASH",
  "DRC_FIRSTBANK",
  "DRC_ECOBANKPAY",
  "DRC_VISA_CP",
  "DRC_VISA_CNP",
  "DRC_FINCA",
]);
const failure = () => new Error("Payment provider outcome unknown");
const digest = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
const oauthCredential = (value: string) =>
  new URLSearchParams({ value }).toString().slice("value=".length);

export class MakutaProvider implements PaymentProvider {
  readonly realm = "makuta.uat";
  readonly binding: string;
  readonly #account: MakutaAccount;
  readonly #connection: PaymentConnection;
  readonly #clock: () => number;
  readonly #transport: Pick<PinnedTransport, "request">;
  readonly #auth: EgressPolicy;
  readonly #gateway: EgressPolicy;
  readonly #key: KeyObject;
  readonly #secret: string;
  readonly #prepared = new WeakMap<
    PreparedPayment,
    {
      input: string;
      reference: string;
      body: Buffer;
    }
  >();

  constructor(
    account: MakutaAccount,
    nativeConnection: PaymentConnection,
    clock: () => number,
    transport: Pick<PinnedTransport, "request"> = new PinnedTransport(),
  ) {
    try {
      makutaConfiguration({
        schema_version: 1,
        environment: "uat",
        makuta_account: account,
        connections: [nativeConnection],
      });
      if (
        nativeConnection.mode !== "servinexa_makuta" ||
        nativeConnection.operators.some((operator) => !OPERATORS.has(operator))
      )
        throw failure();
      this.#account = structuredClone(account);
      this.#connection = structuredClone(nativeConnection);
      this.#clock = clock;
      this.#transport = transport;
      const profile = account.endpoint_profile ?? "dedicated_uat";
      const endpoints = ENDPOINTS[profile];
      this.#auth = new EgressPolicy({
        origin: endpoints.auth,
        addresses: account.auth_addresses,
      });
      this.#gateway = new EgressPolicy({
        origin: endpoints.gateway,
        addresses: account.gateway_addresses,
      });
      this.#secret = protectedPaymentFile(
        account.client_secret_file,
        4096,
      ).replace(/\r?\n$/, "");
      if (!paymentText(this.#secret, 2048)) throw failure();
      const pem = protectedPaymentFile(account.private_key_file).trim();
      if (
        !/^-----BEGIN PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END PRIVATE KEY-----$(?![\s\S])/.test(
          pem,
        )
      )
        throw failure();
      this.#key = createPrivateKey({ key: pem, format: "pem", type: "pkcs8" });
      if (
        this.#key.asymmetricKeyType !== "rsa" ||
        (this.#key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
      )
        throw failure();
      const publicKey = createPublicKey(pem).export({
        type: "spki",
        format: "der",
      });
      this.binding = digest(
        JSON.stringify([
          this.realm,
          profile,
          this.#auth.origin,
          this.#gateway.origin,
          account.servinexa_merchant_reference,
          account.extension,
          account.client_id,
          account.credential_revision,
          digest(this.#secret),
          digest(publicKey),
        ]),
      );
      Object.freeze(this);
    } catch {
      throw new Error("Invalid MAKUTA provider configuration");
    }
  }

  #current(): void {
    const now = this.#clock();
    if (
      !Number.isFinite(now) ||
      [this.#account, this.#connection].some(
        (approval) => now < approval.approved_at || now >= approval.expires_at,
      )
    )
      throw failure();
  }

  #amount(input: PaymentAmount): void {
    if (
      typeof input.amount_minor !== "string" ||
      !/^[1-9][0-9]{0,17}$(?![\s\S])/.test(input.amount_minor) ||
      typeof input.currency !== "string" ||
      !/^[A-Z]{3}$(?![\s\S])/.test(input.currency) ||
      !Number.isInteger(input.minor_unit_exponent) ||
      input.minor_unit_exponent < 0 ||
      input.minor_unit_exponent > 6 ||
      (input.fee_mode ?? "DEDUCT") !== (this.#connection.fee_mode ?? "DEDUCT")
    )
      throw failure();
  }

  prepare(input: CreatePayment, reference: string): PreparedPayment {
    if (!isMakutaPaymentReason(input?.reason))
      throw new ControlRejected(422, "PAYMENT_INPUT_INVALID");
    if (input?.operator === "DRC_VISA_CNP" && !input.email)
      throw new ControlRejected(422, "PAYMENT_INPUT_INVALID");
    try {
      this.#current();
      paymentInput(input);
      this.#amount(input);
      if (
        !paymentOpaque(reference) ||
        !OPERATORS.has(input.operator) ||
        !this.#connection.operators.includes(input.operator) ||
        !this.#connection.currencies.some(
          (currency) =>
            currency.code === input.currency &&
            currency.minor_unit_exponent === input.minor_unit_exponent,
        )
      )
        throw failure();
      const payload = {
        operator: input.operator,
        accountNumber: input.account_number,
        currency: input.currency,
        amount: (JSON as JSON & { rawJSON(value: string): unknown }).rawJSON(
          paymentDecimal(input).replace(/\.0+$/, ""),
        ),
        thirdPartyReference: reference,
        reason: input.reason,
        email: input.email ?? "",
      };
      const body = Buffer.from(JSON.stringify(payload));
      const prepared = { body: Buffer.from(body) };
      this.#prepared.set(prepared, {
        input: JSON.stringify(input),
        reference,
        body,
      });
      return prepared;
    } catch {
      throw new PaymentNotDispatched("Payment not dispatched");
    }
  }

  #diagnostic(
    observe: PaymentProviderObserver | undefined,
    stage: PaymentProviderDiagnostic["stage"],
    code: PaymentProviderDiagnostic["code"],
    response?: HttpResponseMetadata,
    bearer?: string,
  ) {
    if (!observe) return;
    const correlation = [
      response?.headers["x-request-id"],
      response?.headers["x-correlation-id"],
    ].find(
      (value) =>
        stage !== "oauth" &&
        bearer !== undefined &&
        value &&
        value !== bearer &&
        ![
          this.#secret,
          this.#account.client_id,
          this.#account.extension,
        ].includes(value) &&
        /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$(?![\s\S])/i.test(
          value,
        ),
    );
    const diagnostic = paymentProviderDiagnostics([
      {
        stage,
        code,
        observed_at: this.#clock(),
        http_status: response?.status ?? null,
        ...(correlation ? { correlation_id: correlation } : {}),
      },
    ])[0];
    if (!diagnostic) return;
    try {
      observe(diagnostic);
    } catch {
      // Observability must not change a financial outcome or trigger a resend.
    }
  }

  async #request(
    policy: EgressPolicy,
    request: PreparedRequest,
    signal: AbortSignal,
    statuses: readonly number[],
    limit = 65536,
    onDispatch?: () => void,
    observe?: PaymentProviderObserver,
    stage: PaymentProviderDiagnostic["stage"] = "oauth",
    authorizeDispatch?: () => Promise<void>,
  ): Promise<Record<string, unknown>> {
    assertPrivateTransport();
    this.#current();
    signal.throwIfAborted();
    policy.approve(request.url);
    let abort = () => {};
    let response: HttpReply;
    let received: HttpResponseMetadata | undefined;
    const bearer = request.headers.authorization?.startsWith("Bearer ")
      ? request.headers.authorization.slice(7)
      : undefined;
    try {
      const deadline = new Promise<never>((_resolve, reject) => {
        abort = () => reject(failure());
        signal.addEventListener("abort", abort, { once: true });
      });
      this.#diagnostic(observe, stage, "REQUEST_ATTEMPTED");
      onDispatch?.();
      response = await Promise.race([
        deadline,
        this.#transport.request(
          policy,
          request,
          limit,
          signal,
          undefined,
          statuses,
          (metadata) => {
            received = metadata;
          },
          undefined,
          authorizeDispatch
            ? async () => {
                this.#current();
                signal.throwIfAborted();
                await authorizeDispatch();
              }
            : undefined,
        ),
      ]);
    } catch (error) {
      const metadata =
        received ??
        (error instanceof HttpResponseRejected ? error.response : undefined);
      if (metadata) {
        this.#diagnostic(
          observe,
          stage,
          "HTTP_RESPONSE_RECEIVED",
          metadata,
          bearer,
        );
        this.#diagnostic(
          observe,
          stage,
          signal.aborted ? "TIMEOUT" : "RESPONSE_FORMAT_REJECTED",
          metadata,
          bearer,
        );
      } else {
        this.#diagnostic(
          observe,
          stage,
          signal.aborted ? "TIMEOUT" : "TRANSPORT_FAILED",
        );
      }
      throw failure();
    } finally {
      signal.removeEventListener("abort", abort);
    }
    this.#diagnostic(
      observe,
      stage,
      "HTTP_RESPONSE_RECEIVED",
      response,
      bearer,
    );
    signal.throwIfAborted();
    if (!statuses.includes(response.status)) {
      this.#diagnostic(
        observe,
        stage,
        "HTTP_STATUS_REJECTED",
        response,
        bearer,
      );
      throw failure();
    }
    if (
      response.payload.byteLength > limit ||
      (response.headers["content-encoding"] ?? "identity") !== "identity" ||
      !/^application\/json(?:\s*;|$)/i.test(
        response.headers["content-type"] ?? "",
      )
    ) {
      this.#diagnostic(
        observe,
        stage,
        "RESPONSE_FORMAT_REJECTED",
        response,
        bearer,
      );
      throw failure();
    }
    try {
      return parsePaymentResponse(
        new TextDecoder("utf-8", { fatal: true }).decode(response.payload),
      );
    } catch {
      this.#diagnostic(
        observe,
        stage,
        "RESPONSE_FORMAT_REJECTED",
        response,
        bearer,
      );
      throw failure();
    }
  }

  async #token(
    scope: "ctob" | "txn",
    signal: AbortSignal,
    observe?: PaymentProviderObserver,
  ): Promise<string> {
    const response = await this.#request(
      this.#auth,
      {
        url: this.#auth.origin + "/oauth2/token",
        method: "POST",
        headers: {
          authorization:
            "Basic " +
            Buffer.from(
              oauthCredential(this.#account.client_id) +
                ":" +
                oauthCredential(this.#secret),
            ).toString("base64"),
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
          "cache-control": "no-store",
        },
        body: Buffer.from(
          new URLSearchParams({
            grant_type: "client_credentials",
            scope: "dev/" + scope,
          }).toString(),
        ),
      },
      signal,
      [200],
      16384,
      undefined,
      observe,
    );
    if (
      typeof response.token_type !== "string" ||
      response.token_type.toLowerCase() !== "bearer" ||
      typeof response.access_token !== "string" ||
      response.access_token.length > 4096 ||
      !/^[A-Za-z0-9._~+/-]{1,4096}=*$(?![\s\S])/.test(response.access_token) ||
      (response.scope !== undefined && response.scope !== "dev/" + scope)
    ) {
      this.#diagnostic(observe, "oauth", "OAUTH_RESPONSE_REJECTED");
      throw failure();
    }
    return response.access_token;
  }

  #headers(token: string, bytes: Buffer): Record<string, string> {
    return {
      authorization: "Bearer " + token,
      "content-type": "application/json",
      accept: "application/json",
      "cache-control": "no-store",
      "x-extension": this.#account.extension,
      "x-signature": sign("sha256", bytes, {
        key: this.#key,
        padding: constants.RSA_PKCS1_PADDING,
      }).toString("base64"),
    };
  }

  #response(
    response: Record<string, unknown>,
    input: PaymentAmount,
    reference: string,
    creation: boolean,
    id?: string,
  ): ProviderPayment {
    const minor = (value: unknown) =>
      paymentMinor(value, input.minor_unit_exponent);
    if (
      !paymentOpaque(response.id) ||
      (id !== undefined && response.id !== id) ||
      response.thirdPartyReference !== reference ||
      response.currency !== input.currency ||
      (input.fee_mode ?? "DEDUCT") !==
        (this.#connection.fee_mode ?? "DEDUCT") ||
      response.feeMode !== (this.#connection.fee_mode ?? "DEDUCT") ||
      minor(response.amount) !== input.amount_minor ||
      !paymentFeesBalance(
        this.#connection.fee_mode ?? "DEDUCT",
        input.amount_minor,
        paymentMinor(
          response.amountDebited,
          input.minor_unit_exponent,
          this.#connection.fee_mode === "ADD" ? 19 : 18,
        ),
        minor(response.totalFee),
        minor(response.amountCredited),
      ) ||
      (response.status !== undefined &&
        !["TS", "TF", "TP"].includes(String(response.status))) ||
      (!creation && response.status === undefined)
    )
      throw failure();
    return {
      id: response.id,
      checkout_url: safePaymentUrl(
        response.url,
        this.#connection.checkout_origins,
      ),
      state: creation
        ? "pending"
        : response.status === "TS"
          ? "paid"
          : response.status === "TF"
            ? "failed"
            : "pending",
    };
  }

  async create(
    prepared: PreparedPayment,
    input: CreatePayment,
    reference: string,
    authorize?: () => Promise<void>,
    observe?: PaymentProviderObserver,
    retainResponse?: (response: PaymentResponse) => void,
  ): Promise<ProviderPayment> {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      (this.#account.create_timeout_seconds ??
        DEFAULT_MAKUTA_CREATE_TIMEOUT_SECONDS) * 1000,
    );
    let dispatched = false;
    try {
      const saved = this.#prepared.get(prepared);
      if (
        !saved ||
        saved.reference !== reference ||
        saved.input !== JSON.stringify(input) ||
        !Buffer.isBuffer(prepared.body) ||
        !prepared.body.equals(saved.body)
      )
        throw failure();
      const token = await this.#token("ctob", controller.signal, observe);
      this.#current();
      controller.signal.throwIfAborted();
      const body = Buffer.from(saved.body);
      const headers = this.#headers(token, body);
      assertPrivateTransport();
      await authorize?.();
      this.#current();
      controller.signal.throwIfAborted();
      const response = await this.#request(
        this.#gateway,
        {
          url: this.#gateway.origin + "/api/transactions/ctob",
          method: "POST",
          headers,
          body,
        },
        controller.signal,
        [200, 201],
        65536,
        () => {
          dispatched = true;
        },
        observe,
        "create",
      );
      try {
        retainResponse?.(paymentResponse(response));
      } catch {
        // Retention failure cannot authorize another financial dispatch.
      }
      try {
        return this.#response(response, input, reference, true);
      } catch {
        this.#diagnostic(observe, "create", "PAYMENT_RESPONSE_REJECTED");
        throw failure();
      }
    } catch {
      if (!dispatched) throw new PaymentNotDispatched("Payment not dispatched");
      throw failure();
    } finally {
      clearTimeout(timeout);
    }
  }

  async verify(
    id: string,
    input: PaymentAmount,
    reference: string,
    authorize?: () => Promise<void>,
    observe?: PaymentProviderObserver,
  ): Promise<ProviderPayment> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      this.#amount(input);
      if (!paymentOpaque(reference)) throw failure();
      const response = await this.#transaction(
        id,
        authorize,
        controller.signal,
        observe,
      );
      try {
        return this.#response(response, input, reference, false, id);
      } catch {
        this.#diagnostic(observe, "verify", "PAYMENT_RESPONSE_REJECTED");
        throw failure();
      }
    } catch {
      throw failure();
    } finally {
      clearTimeout(timeout);
    }
  }

  async lookupReference(
    id: string,
    authorize: () => Promise<void>,
  ): Promise<string> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      if (typeof authorize !== "function") throw failure();
      const response = await this.#transaction(
        id,
        authorize,
        controller.signal,
      );
      if (response.id !== id || !paymentId(response.thirdPartyReference))
        throw failure();
      return response.thirdPartyReference;
    } catch {
      throw failure();
    } finally {
      clearTimeout(timeout);
    }
  }

  async #transaction(
    id: string,
    authorize: (() => Promise<void>) | undefined,
    signal: AbortSignal,
    observe?: PaymentProviderObserver,
  ): Promise<Record<string, unknown>> {
    this.#current();
    if (!paymentOpaque(id)) throw failure();
    const token = await this.#token("txn", signal, observe);
    const path = "/api/transactions/" + encodeURIComponent(id);
    const headers = this.#headers(token, Buffer.from(path));
    await authorize?.();
    return this.#request(
      this.#gateway,
      {
        url: this.#gateway.origin + path,
        method: "GET",
        headers,
        body: Buffer.alloc(0),
      },
      signal,
      [200],
      65536,
      undefined,
      observe,
      "verify",
      authorize,
    );
  }
}

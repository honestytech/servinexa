import {
  canonicalJson,
  parseJson,
  PythonFloat,
  validatePayload,
  type FlowValue,
  type Json,
  type JsonObject,
} from "@servinexa/contracts";
import type { SecretProvider } from "../../infrastructure/http-capabilities.js";
import {
  EgressPolicy,
  PinnedTransport,
  type EgressConfiguration,
} from "../../infrastructure/http-egress.js";
import { rentTenantCapabilities } from "./contracts.js";

export interface RentTenantConnection {
  tenant_id: string;
  application_id: string;
  revision: string;
  egress: EgressConfiguration;
  credential_reference: string;
  approval_ref: string;
  approved_at: number;
  expires_at: number;
  timeout_ms?: number;
  access_mode?: "read_only" | "enrollment" | "fixture_enrollment";
}

export type RentTenantAdapterErrorCode =
  | "invalid_configuration"
  | "invalid_inputs"
  | "read_only"
  | "access_denied"
  | "not_found"
  | "secret_unavailable"
  | "failed"
  | "unknown"
  | "already_executed";

export class RentTenantAdapterError extends Error {
  constructor(readonly code: RentTenantAdapterErrorCode) {
    super(
      code === "read_only"
        ? "READ_ONLY_OPERATION_INTEGRATION"
        : code === "unknown"
          ? "OUTCOME_UNKNOWN"
          : code === "failed"
            ? "PROVIDER_FAILED"
            : code === "invalid_inputs"
              ? "VALIDATION_FAILED"
              : "FORBIDDEN",
    );
    this.name = "RentTenantAdapterError";
  }
}

function fail(code: RentTenantAdapterErrorCode): never {
  throw new RentTenantAdapterError(code);
}
const identifier = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$(?![\s\S])/;
const resource = /^[A-Za-z0-9_-]{1,64}$(?![\s\S])/;
const subjectPattern = /^[A-Za-z0-9_-]{1,128}$(?![\s\S])/;
const contracts = new Map(
  rentTenantCapabilities().map((capability) => [capability.id, capability]),
);

function record(value: Json | undefined): JsonObject {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value instanceof PythonFloat
  )
    return fail("failed");
  return value;
}
function text(value: JsonObject, key: string, maximum = 4096): string {
  const result = value[key];
  if (typeof result !== "string" || [...result].length > maximum)
    return fail("failed");
  return result;
}
function rows(value: JsonObject, key: string): JsonObject[] {
  const result = value[key];
  if (!Array.isArray(result) || result.length > 10) return fail("failed");
  return result.map(record);
}
function cursor(value: JsonObject): string {
  const result =
    value.next_cursor === null ? "" : text(value, "next_cursor", 36);
  if (result && !/^[A-Za-z0-9_-]{1,36}$(?![\s\S])/.test(result))
    return fail("failed");
  return result;
}
function label(value: string): string {
  return [...value].slice(0, 40).join("");
}
function money(amount: string, currency: string): string {
  if (
    !/^(0|[1-9][0-9]{0,21})$(?![\s\S])/.test(amount) ||
    !/^[A-Z]{3}$(?![\s\S])/.test(currency)
  )
    return fail("failed");
  if (currency !== "CDF" && currency !== "USD")
    return `${amount} ${currency} minor units`;
  const padded = amount.padStart(3, "0");
  return `${padded.slice(0, -2)}.${padded.slice(-2)} ${currency}`;
}
function paymentStatus(row: JsonObject): string {
  if (typeof row.reversal_id === "string")
    return "Corrected - no longer counted";
  return text(row, "status") === "applied"
    ? "Confirmed"
    : "Not applied - contact your landlord";
}
function bounded(
  value: Json,
  privateValues: readonly string[],
  depth = 0,
): void {
  if (depth > 16 || value instanceof PythonFloat) fail("failed");
  if (typeof value === "string") {
    if (
      !value.isWellFormed() ||
      [...value].length > 4096 ||
      privateValues.some((secret) => value.includes(secret))
    )
      fail("failed");
  } else if (Array.isArray(value)) {
    if (value.length > 32) fail("failed");
    value.forEach((item) => bounded(item, privateValues, depth + 1));
  } else if (value && typeof value === "object") {
    if (Object.keys(value).length > 64) fail("failed");
    for (const [key, item] of Object.entries(value)) {
      if (
        !key.isWellFormed() ||
        key.length > 128 ||
        privateValues.some((secret) => key.includes(secret))
      )
        fail("failed");
      bounded(item, privateValues, depth + 1);
    }
  }
}
function project(
  operation: string,
  inputs: Record<string, string>,
  data: JsonObject,
): JsonObject {
  switch (operation) {
    case "rent.tenant.leases": {
      const items = rows(data, "leases").map((row) => ({
        label: label(`${text(row, "unit_label")} - ${text(row, "currency")}`),
        value: text(row, "lease_id", 64),
      }));
      const next = cursor(data);
      if (items.length || inputs.cursor) {
        if (inputs.cursor)
          items.push({ label: "First rentals", value: "first" });
        items.push({ label: "Add another rental", value: "enroll" });
        if (next) items.push({ label: "More rentals", value: "next" });
        items.push({ label: "Main menu", value: "home" });
        items.push({ label: "Exit", value: "exit" });
      }
      return { items, next_cursor: next, cleared_code: "" };
    }
    case "rent.tenant.enroll":
      text(data, "id", 64);
      text(data, "lease_id", 64);
      return { result: "ok", cleared_code: "" };
    case "rent.tenant.lease": {
      const deposit = data.deposit === null ? null : record(data.deposit);
      const currency = text(data, "currency");
      const required = deposit ? text(deposit, "required_minor") : "0";
      const paid = deposit ? text(deposit, "paid_minor") : "0";
      const balance = deposit ? text(deposit, "balance_minor") : "0";
      money(required, currency);
      money(paid, currency);
      return {
        unit_label: text(data, "unit_label"),
        activation_status: text(data, "activation_status"),
        deposit_currency: currency,
        deposit_required_minor: required,
        deposit_paid_minor: paid,
        deposit_balance_minor: balance,
        deposit_balance_display: money(balance, currency),
      };
    }
    case "rent.tenant.charges": {
      const items = rows(data, "charges").map((row) => ({
        label: label(
          `${text(row, "period")} | ${money(text(row, "balance_minor"), text(row, "currency"))}`,
        ),
        value: text(row, "id", 64),
      }));
      const next = cursor(data);
      if (items.length || inputs.cursor) {
        if (inputs.cursor)
          items.push({ label: "First periods", value: "first" });
        items.push({ label: "Back to rental", value: "back" });
        if (next) items.push({ label: "More periods", value: "next" });
      }
      return { items, next_cursor: next };
    }
    case "rent.tenant.charge": {
      const currency = text(data, "currency");
      money(text(data, "amount_minor"), currency);
      return {
        ...Object.fromEntries(
          [
            "period",
            "currency",
            "amount_minor",
            "paid_minor",
            "balance_minor",
            "status",
          ].map((key) => [key, text(data, key)]),
        ),
        balance_display: money(text(data, "balance_minor"), currency),
        paid_display: money(text(data, "paid_minor"), currency),
      };
    }
    case "rent.tenant.payments":
    case "rent.tenant.receipts": {
      const payments = operation === "rent.tenant.payments";
      const lines = rows(data, payments ? "payments" : "receipts").map(
        (row) => {
          const currency = text(row, "currency");
          const applied =
            payments && typeof row.effective_applied_amount_minor !== "string"
              ? text(row, "applied_amount_minor")
              : text(row, "effective_applied_amount_minor");
          const cash =
            (payments ? row.payment_method : text(row, "payment_method")) ===
            "cash";
          return `Receipt: ${text(row, "id")}\n${payments ? `${text(row, "recorded_at").slice(0, 10)} | ` : ""}${money(text(row, "amount_minor"), currency)}\n${paymentStatus(row)}\nApplied: ${money(applied, currency)}${cash ? "\nCash recorded by landlord" : ""}`;
        },
      );
      const paymentText =
        lines.join("\n\n") ||
        (payments
          ? inputs.cursor
            ? "No more receipts on this page. Choose the charge again to refresh history."
            : "No recorded receipts for this charge."
          : "No deposit or allocated-rent receipts on this page.");
      if (paymentText.length > 3500) fail("failed");
      const next = cursor(data);
      return {
        payment_text: paymentText,
        next_cursor: next,
        has_more: Boolean(next),
      };
    }
    default:
      return fail("invalid_inputs");
  }
}

export class RentTenantAdapter {
  readonly #connection: RentTenantConnection;
  readonly #secrets: SecretProvider;
  readonly #clock: () => number;
  readonly #policy: EgressPolicy;
  readonly #fixtureCertificate: string | undefined;
  readonly #transport = new PinnedTransport();
  readonly #allowLocalFixture: boolean;
  readonly #expectedEnrollmentLeaseId: string | undefined;

  constructor(options: {
    connection: RentTenantConnection;
    secrets: SecretProvider;
    clock: () => number;
    allowLocalFixture?: boolean;
    fixtureCertificate?: string;
    expectedEnrollmentLeaseId?: string;
  }) {
    try {
      this.#connection = structuredClone(options.connection);
      this.#secrets = options.secrets;
      this.#clock = options.clock;
      this.#allowLocalFixture = options.allowLocalFixture === true;
      this.#fixtureCertificate = options.fixtureCertificate;
      this.#expectedEnrollmentLeaseId = options.expectedEnrollmentLeaseId;
      if (
        this.#expectedEnrollmentLeaseId !== undefined &&
        !resource.test(this.#expectedEnrollmentLeaseId)
      )
        fail("invalid_configuration");
      this.#assertCurrent(false);
      this.#policy = new EgressPolicy(this.#connection.egress);
      if (
        options.fixtureCertificate !== undefined &&
        (typeof options.fixtureCertificate !== "string" ||
          !options.fixtureCertificate ||
          Buffer.byteLength(options.fixtureCertificate) > 65536 ||
          !this.#policy.local_fixture)
      )
        fail("invalid_configuration");
    } catch {
      fail("invalid_configuration");
    }
  }

  #assertCurrent(active = true): void {
    const connection = this.#connection;
    const now = this.#clock();
    if (
      ![
        connection.tenant_id,
        connection.application_id,
        connection.revision,
        connection.approval_ref,
        connection.credential_reference,
      ].every((value) => typeof value === "string" && identifier.test(value)) ||
      !Number.isFinite(now) ||
      !Number.isFinite(connection.approved_at) ||
      connection.approved_at < 0 ||
      !Number.isFinite(connection.expires_at) ||
      connection.expires_at <= connection.approved_at ||
      (active &&
        (now < connection.approved_at || now >= connection.expires_at)) ||
      !Number.isInteger(connection.timeout_ms ?? 5000) ||
      (connection.timeout_ms ?? 5000) < 1 ||
      (connection.timeout_ms ?? 5000) > 5000 ||
      (connection.access_mode !== undefined &&
        !["read_only", "enrollment", "fixture_enrollment"].includes(
          connection.access_mode,
        )) ||
      (connection.access_mode === "fixture_enrollment" &&
        !(
          connection.egress.local_fixture &&
          this.#allowLocalFixture &&
          process.env.NODE_ENV === "test"
        )) ||
      (connection.egress.local_fixture &&
        !(this.#allowLocalFixture && process.env.NODE_ENV === "test"))
    )
      fail("invalid_configuration");
  }

  async prepare(
    operation: string,
    inputs: JsonObject,
    subject: string,
    signal: AbortSignal,
  ): Promise<{ execute(): Promise<JsonObject> }> {
    this.#assertCurrent();
    if (
      operation === "rent.tenant.enroll" &&
      !["enrollment", "fixture_enrollment"].includes(
        this.#connection.access_mode ?? "read_only",
      )
    )
      return fail("read_only");
    const contract = contracts.get(operation);
    let values: Record<string, string>;
    try {
      if (
        !contract ||
        typeof subject !== "string" ||
        !subjectPattern.test(subject)
      )
        fail("invalid_inputs");
      if (canonicalJson(inputs).length > 1024) fail("invalid_inputs");
      validatePayload(contract.inputs, inputs as Record<string, FlowValue>);
      values = { ...inputs } as Record<string, string>;
      for (const [key, value] of Object.entries(values)) {
        if (
          (["lease_id", "charge_id"].includes(key) && !resource.test(value)) ||
          (key === "cursor" &&
            value !== "" &&
            !/^[A-Za-z0-9_-]{1,36}$(?![\s\S])/.test(value)) ||
          (key === "page_size" && !/^[1-3]$(?![\s\S])/.test(value))
        )
          fail("invalid_inputs");
      }
      signal.throwIfAborted();
    } catch {
      return fail("invalid_inputs");
    }
    const timeout = this.#connection.timeout_ms ?? 5000;
    const preparationSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(timeout),
    ]);
    let credential: string;
    let abortResolution: (() => void) | undefined;
    try {
      preparationSignal.throwIfAborted();
      const resolution = this.#secrets.resolve(
        this.#connection.tenant_id,
        this.#connection.revision,
        this.#connection.credential_reference,
        preparationSignal,
      );
      credential = await Promise.race([
        resolution,
        new Promise<never>((_resolve, reject) => {
          abortResolution = () =>
            reject(new RentTenantAdapterError("secret_unavailable"));
          preparationSignal.addEventListener("abort", abortResolution, {
            once: true,
          });
          if (preparationSignal.aborted) abortResolution();
        }),
      ]);
      preparationSignal.throwIfAborted();
      if (
        typeof credential !== "string" ||
        !/^[A-Za-z0-9_-]{43,128}$(?![\s\S])/.test(credential)
      )
        fail("secret_unavailable");
    } catch {
      return fail("secret_unavailable");
    } finally {
      if (abortResolution)
        preparationSignal.removeEventListener("abort", abortResolution);
    }
    const lease = `/api/v1/tenant/leases/${encodeURIComponent(values.lease_id ?? "")}`;
    const charge = `${lease}/charges/${encodeURIComponent(values.charge_id ?? "")}`;
    const query = `?limit=${values.page_size}${values.cursor ? `&cursor=${encodeURIComponent(values.cursor)}` : ""}`;
    const paths: Record<string, string> = {
      "rent.tenant.leases": `/api/v1/tenant/leases${query}`,
      "rent.tenant.enroll": "/api/v1/tenant/enrollments",
      "rent.tenant.lease": `${lease}/activation`,
      "rent.tenant.charges": `${lease}/charges${query}`,
      "rent.tenant.charge": charge,
      "rent.tenant.payments": `${charge}/payments${query}`,
      "rent.tenant.receipts": `${lease}/receipts${query}`,
    };
    const enrollment = operation === "rent.tenant.enroll";
    const url = new URL(paths[operation]!, this.#policy.origin).href;
    this.#policy.approve(url);
    let executed = false;
    return {
      execute: async () => {
        if (executed) return fail("already_executed");
        executed = true;
        this.#assertCurrent();
        if (signal.aborted) return fail("failed");
        let definitiveFailure = false;
        try {
          const reply = await this.#transport.request(
            this.#policy,
            {
              method: enrollment ? "POST" : "GET",
              url,
              headers: {
                authorization: `Bearer ${credential}`,
                "x-rent-tenant-subject": subject,
                accept: "application/json",
                ...(enrollment ? { "content-type": "application/json" } : {}),
              },
              body: enrollment
                ? new TextEncoder().encode(
                    JSON.stringify({
                      invitation_token: values.invitation_code,
                    }),
                  )
                : new Uint8Array(),
            },
            65536,
            AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
            this.#fixtureCertificate,
            [200],
          );
          if (enrollment && reply.status !== 200) return fail("unknown");
          if (reply.status >= 400 && reply.status < 500) {
            definitiveFailure = true;
            return fail(
              reply.status === 403
                ? "access_denied"
                : reply.status === 404
                  ? "not_found"
                  : "failed",
            );
          }
          if (reply.status !== 200)
            return fail(enrollment ? "unknown" : "failed");
          if (
            !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(
              reply.headers["content-type"] ?? "",
            )
          )
            fail(enrollment ? "unknown" : "failed");
          const data = parseJson(
            new TextDecoder("utf-8", { fatal: true }).decode(reply.payload),
          );
          bounded(data, [
            credential,
            subject,
            ...(enrollment ? [values.invitation_code!] : []),
          ]);
          if (
            enrollment &&
            this.#expectedEnrollmentLeaseId &&
            text(record(data), "lease_id", 64) !==
              this.#expectedEnrollmentLeaseId
          )
            fail("unknown");
          const result = project(operation, values, record(data));
          validatePayload(
            contract!.outputs,
            result as Record<string, FlowValue>,
          );
          return result;
        } catch (error) {
          if (error instanceof RentTenantAdapterError && definitiveFailure)
            throw error;
          return fail(enrollment ? "unknown" : "failed");
        }
      },
    };
  }
}

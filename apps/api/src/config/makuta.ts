import {
  constants,
  openSync,
  fstatSync,
  readSync,
  closeSync,
  realpathSync,
  statSync,
} from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { isIP } from "node:net";
import { parseJson, type PaymentFeeMode } from "@servinexa/contracts";
import {
  paymentId,
  paymentOpaque,
  paymentText,
} from "../application/payments.js";
import { EgressPolicy } from "../infrastructure/http-egress.js";

export const DEFAULT_MAKUTA_CREATE_TIMEOUT_SECONDS = 60;

export interface PaymentReceiptDestination {
  endpoint: string;
  addresses: string[];
  bearer_secret_file: string;
  credential_revision: string;
  provider: string;
  account_reference: string;
}
export interface PaymentConnectionBase {
  receipt?: PaymentReceiptDestination;
  id: string;
  name: string;
  tenant_id: string;
  application_id: string;
  operators: string[];
  currencies: { code: string; minor_unit_exponent: number }[];
  fee_mode?: PaymentFeeMode;
  checkout_origins: string[];
  approval_reference: string;
  approved_at: number;
  expires_at: number;
  uat_no_real_debit_confirmed: true;
}
export type PaymentConnection = PaymentConnectionBase &
  (
    | { mode: "servinexa_makuta" }
    | {
        mode: "merchant_api";
        endpoint: string;
        addresses: string[];
        bearer_secret_file: string;
      }
  );
export interface MakutaAccount {
  endpoint_profile?: "dedicated_uat" | "shared_gateway_dev_scope";
  create_timeout_seconds?: number;
  servinexa_merchant_reference: string;
  extension: string;
  client_id: string;
  client_secret_file: string;
  private_key_file: string;
  credential_revision: string;
  auth_addresses: string[];
  gateway_addresses: string[];
  approval_reference: string;
  approved_at: number;
  expires_at: number;
  servinexa_merchant_model_confirmed: true;
}
export interface MakutaConfiguration {
  schema_version: 1;
  environment: "uat";
  makuta_account: MakutaAccount | null;
  connections: PaymentConnection[];
  callback_ip_filtering?: boolean;
  callback_addresses?: string[];
  callback_proxy_addresses?: string[];
}
export function protectedPaymentFile(path: string, maximum = 65536): string {
  if (
    typeof path !== "string" ||
    !isAbsolute(path) ||
    realpathSync(path) !== path
  )
    throw new Error("Protected MAKUTA file required");
  const directory = statSync(dirname(path));
  if (
    !directory.isDirectory() ||
    directory.uid !== process.getuid?.() ||
    (directory.mode & 0o077) !== 0 ||
    !(directory.mode & 0o100)
  )
    throw new Error("Private MAKUTA directory required");
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.uid !== process.getuid?.() ||
      stat.nlink !== 1 ||
      (stat.mode & 0o177) !== 0 ||
      !(stat.mode & 0o400) ||
      stat.size < 1 ||
      stat.size > maximum
    )
      throw new Error("Protected MAKUTA file required");
    const bytes = Buffer.alloc(stat.size + 1);
    const length = readSync(fd, bytes, 0, bytes.length, 0);
    const after = fstatSync(fd);
    if (
      length !== stat.size ||
      after.size !== stat.size ||
      after.mtimeMs !== stat.mtimeMs ||
      after.ctimeMs !== stat.ctimeMs
    )
      throw new Error("MAKUTA file changed while reading");
    return new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(0, length),
    );
  } finally {
    closeSync(fd);
  }
}
export function makutaConfiguration(source: unknown): MakutaConfiguration {
  const fail = (): never => {
    throw new Error("Invalid MAKUTA UAT configuration");
  };
  if (!source || typeof source !== "object" || Array.isArray(source))
    return fail();
  const config = source as MakutaConfiguration;
  if (
    Object.keys(config).sort().join(",") !==
      [
        "connections",
        "environment",
        "makuta_account",
        "schema_version",
        ...[
          "callback_ip_filtering",
          "callback_addresses",
          "callback_proxy_addresses",
        ].filter((key) => Object.hasOwn(config, key)),
      ]
        .sort()
        .join(",") ||
    config.schema_version !== 1 ||
    config.environment !== "uat" ||
    !Array.isArray(config.connections) ||
    config.connections.length > 20 ||
    (config.callback_ip_filtering !== undefined &&
      typeof config.callback_ip_filtering !== "boolean") ||
    (config.callback_addresses !== undefined &&
      (!Array.isArray(config.callback_addresses) ||
        config.callback_addresses.length > 16)) ||
    (config.callback_proxy_addresses !== undefined &&
      (!Array.isArray(config.callback_proxy_addresses) ||
        config.callback_proxy_addresses.length > 4)) ||
    (config.callback_ip_filtering === true &&
      !config.callback_addresses?.length) ||
    (config.callback_ip_filtering === undefined &&
      (!!config.callback_addresses?.length ||
        !!config.callback_proxy_addresses?.length))
  )
    return fail();
  if (config.callback_addresses?.length)
    new EgressPolicy({
      origin: "https://dev-pg.makuta.cash",
      addresses: config.callback_addresses,
    });
  if (
    !(config.callback_proxy_addresses ?? []).every((ip) => {
      if (ip === "127.0.0.1" || ip === "::1") return true;
      if (typeof ip !== "string" || isIP(ip) !== 4) return false;
      const [first, second] = ip.split(".").map(Number);
      return (
        first === 10 ||
        (first === 172 && second! >= 16 && second! <= 31) ||
        (first === 192 && second === 168)
      );
    })
  )
    return fail();
  const approval = (entry: {
    approval_reference: string;
    approved_at: number;
    expires_at: number;
  }) =>
    paymentOpaque(entry.approval_reference) &&
    Number.isFinite(entry.approved_at) &&
    entry.approved_at >= 0 &&
    Number.isFinite(entry.expires_at) &&
    entry.expires_at > entry.approved_at &&
    entry.expires_at - entry.approved_at <= 30 * 86400;
  const account = config.makuta_account;
  if (account !== null) {
    if (
      !account ||
      Object.keys(account).sort().join(",") !==
        [
          "servinexa_merchant_reference",
          "extension",
          "client_id",
          "client_secret_file",
          "private_key_file",
          "credential_revision",
          "auth_addresses",
          "gateway_addresses",
          "approval_reference",
          "approved_at",
          "expires_at",
          "servinexa_merchant_model_confirmed",
          ...(Object.hasOwn(account, "endpoint_profile")
            ? ["endpoint_profile"]
            : []),
          ...(Object.hasOwn(account, "create_timeout_seconds")
            ? ["create_timeout_seconds"]
            : []),
        ]
          .sort()
          .join(",") ||
      !approval(account) ||
      ![
        account.servinexa_merchant_reference,
        account.extension,
        account.credential_revision,
      ].every(paymentOpaque) ||
      !paymentText(account.client_id, 256) ||
      account.client_id.includes(":") ||
      ![account.client_secret_file, account.private_key_file].every(
        (v) => typeof v === "string" && isAbsolute(v),
      ) ||
      account.servinexa_merchant_model_confirmed !== true ||
      !["dedicated_uat", "shared_gateway_dev_scope"].includes(
        account.endpoint_profile ?? "dedicated_uat",
      ) ||
      (Object.hasOwn(account, "create_timeout_seconds") &&
        (!Number.isInteger(account.create_timeout_seconds) ||
          account.create_timeout_seconds! < 15 ||
          account.create_timeout_seconds! > 120))
    )
      return fail();
    const shared = account.endpoint_profile === "shared_gateway_dev_scope";
    new EgressPolicy({
      origin: shared
        ? "https://auth-pg.makuta.cash"
        : "https://auth-dev-pg.makuta.cash",
      addresses: account.auth_addresses,
    });
    new EgressPolicy({
      origin: shared ? "https://pg.makuta.cash" : "https://dev-pg.makuta.cash",
      addresses: account.gateway_addresses,
    });
  }
  const ids = new Set<string>();
  const providerCredentials = new Set(
    account ? [account.client_secret_file, account.private_key_file] : [],
  );
  for (const connection of config.connections)
    if (
      connection?.mode === "merchant_api" &&
      typeof connection.bearer_secret_file === "string"
    )
      providerCredentials.add(connection.bearer_secret_file);
  const keys = [
    "id",
    "name",
    "tenant_id",
    "application_id",
    "mode",
    "checkout_origins",
    "operators",
    "currencies",
    "approval_reference",
    "approved_at",
    "expires_at",
    "uat_no_real_debit_confirmed",
  ];
  for (const entry of config.connections) {
    if (
      !entry ||
      Object.keys(entry).sort().join(",") !==
        [
          ...keys,
          ...(Object.hasOwn(entry, "fee_mode") ? ["fee_mode"] : []),
          ...(Object.hasOwn(entry, "receipt") ? ["receipt"] : []),
          ...(entry.mode === "merchant_api"
            ? ["endpoint", "addresses", "bearer_secret_file"]
            : []),
        ]
          .sort()
          .join(",") ||
      !paymentId(entry.id) ||
      !paymentId(entry.application_id) ||
      !paymentOpaque(entry.tenant_id) ||
      entry.tenant_id.length > 64 ||
      !paymentText(entry.name, 100) ||
      !approval(entry) ||
      entry.uat_no_real_debit_confirmed !== true ||
      !["servinexa_makuta", "merchant_api"].includes(entry.mode) ||
      (entry.fee_mode !== undefined &&
        !["DEDUCT", "ADD"].includes(entry.fee_mode)) ||
      !Array.isArray(entry.operators) ||
      !entry.operators.length ||
      entry.operators.length > 20 ||
      entry.operators.some((op) => !paymentOpaque(op)) ||
      new Set(entry.operators).size !== entry.operators.length ||
      !Array.isArray(entry.currencies) ||
      !entry.currencies.length ||
      entry.currencies.length > 10 ||
      entry.currencies.some(
        (c) =>
          !c ||
          Object.keys(c).sort().join(",") !== "code,minor_unit_exponent" ||
          typeof c.code !== "string" ||
          !/^[A-Z]{3}$(?![\s\S])/.test(c.code) ||
          !Number.isInteger(c.minor_unit_exponent) ||
          c.minor_unit_exponent < 0 ||
          c.minor_unit_exponent > 6,
      ) ||
      new Set(entry.currencies.map((c) => c.code)).size !==
        entry.currencies.length ||
      !Array.isArray(entry.checkout_origins) ||
      !entry.checkout_origins.length ||
      entry.checkout_origins.length > 8 ||
      ids.has(entry.id)
    )
      return fail();
    ids.add(entry.id);
    if (entry.receipt !== undefined) {
      const receipt = entry.receipt;
      if (
        !receipt ||
        Object.keys(receipt).sort().join(",") !==
          "account_reference,addresses,bearer_secret_file,credential_revision,endpoint,provider" ||
        typeof receipt.provider !== "string" ||
        !/^[a-z0-9_-]{1,64}$(?![\s\S])/.test(receipt.provider) ||
        typeof receipt.account_reference !== "string" ||
        !/^[A-Za-z0-9_-]{1,128}$(?![\s\S])/.test(receipt.account_reference) ||
        !paymentOpaque(receipt.credential_revision) ||
        typeof receipt.bearer_secret_file !== "string" ||
        !isAbsolute(receipt.bearer_secret_file) ||
        providerCredentials.has(receipt.bearer_secret_file) ||
        typeof receipt.endpoint !== "string" ||
        receipt.endpoint.length > 2048
      )
        return fail();
      const url = new URL(receipt.endpoint);
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.hash ||
        url.search ||
        url.href !== receipt.endpoint ||
        url.pathname.endsWith("/")
      )
        return fail();
      new EgressPolicy({ origin: url.origin, addresses: receipt.addresses });
    }
    if (entry.mode === "servinexa_makuta") {
      if (!account) return fail();
    } else {
      const url = new URL(entry.endpoint);
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        url.href !== entry.endpoint ||
        url.pathname.endsWith("/") ||
        typeof entry.bearer_secret_file !== "string" ||
        !isAbsolute(entry.bearer_secret_file)
      )
        return fail();
      new EgressPolicy({ origin: url.origin, addresses: entry.addresses });
    }
    for (const origin of entry.checkout_origins) {
      const url = new URL(origin);
      if (
        url.protocol !== "https:" ||
        url.origin !== origin ||
        url.username ||
        url.password
      )
        return fail();
    }
  }
  return structuredClone(config);
}
export function makuta(
  env: NodeJS.ProcessEnv,
): MakutaConfiguration | undefined {
  if ((env.SERVINEXA_MAKUTA ?? "disabled") === "disabled") return undefined;
  if (
    env.SERVINEXA_MAKUTA !== "uat" ||
    !env.DEPLOY_ID ||
    env.SERVINEXA_MAKUTA_APPROVED !== env.DEPLOY_ID ||
    !env.SERVINEXA_MAKUTA_CONFIG_FILE
  )
    throw new Error("Explicit MAKUTA UAT approval required");
  const text = protectedPaymentFile(env.SERVINEXA_MAKUTA_CONFIG_FILE, 131072);
  parseJson(text);
  return makutaConfiguration(JSON.parse(text));
}

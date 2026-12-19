import { constants, openSync, fstatSync, readSync, closeSync } from "node:fs";
import { parseJson } from "@servinexa/contracts";
import type { MetaWebhookAccount } from "../application/meta-webhook-ingress.js";

export interface MetaWebhookVerificationConfiguration {
  purpose: "meta-webhook-verification";
  appSlot: string;
  verifyToken: string;
}
export interface MetaWebhookIngressConfiguration extends Omit<
  MetaWebhookVerificationConfiguration,
  "purpose"
> {
  purpose: "meta-webhook-ingress";
  appId: string;
  appSecret: string;
  accounts: MetaWebhookAccount[];
}
export type MetaWebhookConfiguration =
  MetaWebhookVerificationConfiguration | MetaWebhookIngressConfiguration;

const id = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{32}$(?![\s\S])/.test(value);
const asset = (value: unknown): value is string =>
  typeof value === "string" && /^[1-9][0-9]{0,31}$(?![\s\S])/.test(value);

function ingressAccounts(value: unknown, allowManagedAccounts = false): MetaWebhookAccount[] {
  if (!Array.isArray(value) || (!value.length && !allowManagedAccounts) || value.length > 100)
    throw new Error();
  const routes = new Set<string>();
  const connections = new Set<string>();
  const owners = new Map<string, string>();
  const phones = new Set<string>();
  for (const raw of value) {
    const item = raw as MetaWebhookAccount;
    if (
      !item ||
      typeof item !== "object" ||
      Object.keys(item).sort().join(",") !==
        "applicationId,connectionId,phoneNumberId,revision,tenantId,wabaId" ||
      typeof item.tenantId !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$(?![\s\S])/.test(item.tenantId) ||
      !id(item.applicationId) ||
      !id(item.connectionId) ||
      !Number.isSafeInteger(item.revision) ||
      item.revision < 1 ||
      item.revision >= 2147483647 ||
      !asset(item.wabaId) ||
      !asset(item.phoneNumberId)
    )
      throw new Error();
    const route = item.wabaId + ":" + item.phoneNumberId;
    const connection =
      item.tenantId + ":" + item.applicationId + ":" + item.connectionId;
    if (
      routes.has(route) ||
      phones.has(item.phoneNumberId) ||
      connections.has(connection) ||
      (owners.has(item.wabaId) && owners.get(item.wabaId) !== item.tenantId)
    )
      throw new Error();
    routes.add(route);
    phones.add(item.phoneNumberId);
    connections.add(connection);
    owners.set(item.wabaId, item.tenantId);
  }
  return structuredClone(value) as MetaWebhookAccount[];
}

function webhookHeader(value: unknown): value is Record<string, unknown> & Pick<
  MetaWebhookVerificationConfiguration, "appSlot" | "verifyToken"
> {
  const config = value as Record<string, unknown> | null;
  return !!config &&
    typeof config.appSlot === "string" && /^[a-z][a-z0-9-]{0,63}$(?![\s\S])/.test(config.appSlot) &&
    typeof config.verifyToken === "string" && /^[a-f0-9]{64}$(?![\s\S])/.test(config.verifyToken);
}

export function parseMetaWebhookIngressConfiguration(
  value: unknown,
  allowManagedAccounts = false,
): MetaWebhookIngressConfiguration {
  if (!webhookHeader(value) ||
    Object.keys(value).sort().join(",") !== "accounts,appId,appSecret,appSlot,purpose,verifyToken" ||
    value.purpose !== "meta-webhook-ingress" || !asset(value.appId) || !id(value.appSecret))
    throw new Error("Invalid Meta webhook ingress configuration");
  return {
    purpose: value.purpose, appSlot: value.appSlot, verifyToken: value.verifyToken,
    appId: value.appId, appSecret: value.appSecret,
    accounts: ingressAccounts(value.accounts, allowManagedAccounts),
  };
}

export function metaWebhookConfiguration(
  env: NodeJS.ProcessEnv,
  allowManagedAccounts = false,
): MetaWebhookConfiguration | undefined {
  const mode = env.SERVINEXA_META_WEBHOOK ?? "disabled";
  if (mode === "disabled") {
    if (
      env.SERVINEXA_META_WEBHOOK_CONFIG_FILE ||
      env.SERVINEXA_META_WEBHOOK_APPROVED
    )
      throw new Error("Meta webhook configuration supplied while disabled");
    return undefined;
  }
  let fd: number | undefined;
  try {
    const path = env.SERVINEXA_META_WEBHOOK_CONFIG_FILE;
    if (
      !["verification_only", "durable_ingress"].includes(mode) ||
      !env.DEPLOY_ID ||
      env.SERVINEXA_META_WEBHOOK_APPROVED !== env.DEPLOY_ID ||
      !path?.startsWith("/")
    )
      throw new Error();
    fd = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const info = fstatSync(fd);
    if (
      !info.isFile() ||
      info.uid !== process.getuid?.() ||
      info.nlink !== 1 ||
      (info.mode & 0o177) !== 0 ||
      info.size < 2 ||
      info.size > (mode === "verification_only" ? 4096 : 65536)
    )
      throw new Error();
    const bytes = Buffer.alloc(info.size + 1);
    const length = readSync(fd, bytes, 0, bytes.length, 0);
    const after = fstatSync(fd);
    if (
      length !== info.size ||
      after.size !== info.size ||
      after.mtimeMs !== info.mtimeMs ||
      after.ctimeMs !== info.ctimeMs
    )
      throw new Error();
    const source = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(0, length),
    );
    parseJson(source);
    const value: unknown = JSON.parse(source);
    if (mode === "durable_ingress")
      return parseMetaWebhookIngressConfiguration(value, allowManagedAccounts);
    if (!webhookHeader(value)) throw new Error();
    if (
      Object.keys(value).sort().join(",") !== "appSlot,purpose,verifyToken" ||
      value.purpose !== "meta-webhook-verification"
    )
      throw new Error();
    return {
      purpose: value.purpose,
      appSlot: value.appSlot,
      verifyToken: value.verifyToken,
    };
  } catch {
    throw new Error(
      "Explicit approval and owner-only Meta webhook configuration required",
    );
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool, PoolClient } from "pg";
import {
  applicationEnvironment, canonicalJson, digest,
  type ChannelBinding, type ProviderConnection, type StudioApplication, type StudioVersion,
} from "@servinexa/contracts";
import { ControlRejected } from "../application/control-policy.js";
import type { MetaWebhookAccount } from "../application/meta-webhook-ingress.js";
import { grantFor, productionPublication } from "../application/production.js";
import { availabilityOf } from "../application/application-lifecycle.js";
import type { MetaWebhookIngressConfiguration } from "../config/meta-webhook.js";
import { ProviderCredentialCipher } from "./provider-credential-cipher.js";
import { advisoryLockId } from "./postgres-journal.js";
import { verifyMetaWebhookSchema } from "./meta-webhook-ingress.js";
import {
  verifyCommerceCheckoutSchema, verifyMetaCommerceSchema, verifyMetaStockSchema, verifyMetaWorkflowSchema,
  verifyMetaSettingsSchema, verifyMetaSettingsCommandsSchema,
} from "./meta-workflow-schema.js";

export interface MetaNumberTransferManifest {
  schema_version: 1;
  purpose: "meta-number-transfer";
  deployment: string;
  appSlot: string;
  appId: string;
  source: MetaWebhookAccount;
  destination: MetaWebhookAccount;
  sourceProviderDigest: string;
  destinationProviderDigest: string;
  destinationBinding: { bindingId: string; versionId: string; fingerprint: string };
  approval: { reference: string; approvedAt: number; expiresAt: number };
  minimumHeadroom: { events: number; bytes: number };
}
export interface MetaNumberTransferOwner {
  tenant_id: string;
  application_id: string;
  connection_id: string;
}
export async function effectiveMetaWebhookOwner(
  client: PoolClient,
  asset: {appSlot: string; appId: string; wabaId: string; phoneNumberId: string},
  transfers?: Pick<PostgresMetaNumberTransfers, "route">,
): Promise<MetaNumberTransferOwner | undefined> {
  const immutable = (await client.query<MetaNumberTransferOwner>(
    `SELECT tenant_id,application_id,connection_id FROM servinexa_meta_webhook_routes
     WHERE app_id=$1 AND waba_id=$2 AND phone_number_id=$3 FOR SHARE`,
    [asset.appId, asset.wabaId, asset.phoneNumberId],
  )).rows[0];
  if (!immutable) return undefined;
  return transfers ? (await transfers.route(client, asset, immutable)).owner : immutable;
}
export interface MetaNumberTransferResult {
  manifestDigest: string;
  transferredAt: number;
  idempotent: boolean;
  headroom: { events: number; bytes: number };
}
export type MetaNumberTransferIngressApproval = Pick<
  MetaWebhookIngressConfiguration, "appSlot" | "appId" | "appSecret" | "accounts"
>;
export interface MetaNumberTransferAdmission {
  destinationIngress: MetaNumberTransferIngressApproval | undefined;
  sourceIngress?: MetaNumberTransferIngressApproval | undefined;
}
type StoredTransfer = {
  manifest: MetaNumberTransferManifest;
  manifest_digest: string;
  fenced_provider_digest: string;
  transferred_at: number;
  carried_events: number;
  carried_bytes: string;
};
const fail = (code = "META_NUMBER_TRANSFER_DENIED"): never => {
  throw new ControlRejected(409, code);
};
export function metaNumberTransferRejectionReason(error: unknown): string {
  return error instanceof ControlRejected &&
    /^META_NUMBER_TRANSFER_[A-Z0-9_]{1,80}$(?![\s\S])/.test(error.code)
    ? error.code : "META_NUMBER_TRANSFER_REJECTED";
}
const exact = (value: unknown, keys: string): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).sort().join(",") === keys.split(",").sort().join(",");
const matches = (value: unknown, pattern: RegExp): value is string =>
  typeof value === "string" && pattern.test(value);
const id = (v: unknown) => matches(v, /^[a-f0-9]{32}$(?![\s\S])/);
const hash = (v: unknown) => matches(v, /^[a-f0-9]{64}$(?![\s\S])/);
const asset = (v: unknown) => matches(v, /^[1-9][0-9]{0,31}$(?![\s\S])/);
const identifier = (v: unknown) => matches(v, /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$(?![\s\S])/);
const validAccount = (v: unknown): v is MetaWebhookAccount =>
  exact(v, "tenantId,applicationId,connectionId,revision,wabaId,phoneNumberId") &&
  identifier(v.tenantId) && id(v.applicationId) && id(v.connectionId) &&
  Number.isSafeInteger(v.revision) && (v.revision as number) >= 1 &&
  (v.revision as number) < 2147483647 && asset(v.wabaId) && asset(v.phoneNumberId);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const owner = (v: MetaWebhookAccount): MetaNumberTransferOwner => ({
  tenant_id: v.tenantId, application_id: v.applicationId, connection_id: v.connectionId,
});
const scope = (v: MetaWebhookAccount) => [v.tenantId, v.applicationId, v.connectionId];
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
const sql = () => readFileSync(new URL("../../migrations/meta-number-transfer/0001_transfer.sql", import.meta.url), "utf8");
const guardSql = () => readFileSync(new URL("../../migrations/meta-number-transfer/0002_truncate_guards.sql", import.meta.url), "utf8");
const guardDigest = () => createHash("sha256").update(guardSql()).digest("hex");
const metadata = (key: Uint8Array) => ({
  schema: createHash("sha256").update(sql()).digest("hex"),
  key: createHash("sha256").update("meta.number-transfer.v1\0").update(key).digest("hex"),
});

export function metaNumberTransferManifest(value: unknown): MetaNumberTransferManifest {
  if (!exact(value, "schema_version,purpose,deployment,appSlot,appId,source,destination,sourceProviderDigest,destinationProviderDigest,destinationBinding,approval,minimumHeadroom") ||
    value.schema_version !== 1 || value.purpose !== "meta-number-transfer" ||
    !matches(value.deployment, /^servinexa-demo-[a-z0-9-]{1,32}$(?![\s\S])/) ||
    !matches(value.appSlot, /^[a-z][a-z0-9-]{0,63}$(?![\s\S])/) || !asset(value.appId) ||
    !validAccount(value.source) || !validAccount(value.destination) ||
    value.source.tenantId !== value.destination.tenantId ||
    value.source.phoneNumberId !== value.destination.phoneNumberId ||
    value.source.wabaId !== value.destination.wabaId ||
    value.source.applicationId === value.destination.applicationId ||
    value.source.connectionId === value.destination.connectionId ||
    !hash(value.sourceProviderDigest) || !hash(value.destinationProviderDigest) ||
    !exact(value.destinationBinding, "bindingId,versionId,fingerprint") ||
    !id(value.destinationBinding.bindingId) || !id(value.destinationBinding.versionId) ||
    !hash(value.destinationBinding.fingerprint) ||
    !exact(value.approval, "reference,approvedAt,expiresAt") ||
    !matches(value.approval.reference, /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$(?![\s\S])/) ||
    !finite(value.approval.approvedAt) || !finite(value.approval.expiresAt) ||
    value.approval.expiresAt <= value.approval.approvedAt ||
    value.approval.expiresAt - value.approval.approvedAt > 86400 ||
    !exact(value.minimumHeadroom, "events,bytes") ||
    !Number.isSafeInteger(value.minimumHeadroom.events) || !Number.isSafeInteger(value.minimumHeadroom.bytes) ||
    (value.minimumHeadroom.events as number) < 1 || (value.minimumHeadroom.events as number) > 10000 ||
    (value.minimumHeadroom.bytes as number) < 1 || (value.minimumHeadroom.bytes as number) > 67108864)
    return fail("META_NUMBER_TRANSFER_MANIFEST_INVALID");
  return structuredClone(value) as unknown as MetaNumberTransferManifest;
}

async function verifyBaseSchema(pool: Pick<Pool, "query">, key: Uint8Array) {
  if (key.length !== 32) return fail("META_NUMBER_TRANSFER_SCHEMA_NOT_APPROVED");
  const expected = metadata(key);
  const rows = (await pool.query(
    "SELECT digest,key_digest FROM servinexa_meta_number_transfer_metadata WHERE singleton=true",
  )).rows;
  if (rows.length !== 1 || rows[0].digest !== expected.schema || rows[0].key_digest !== expected.key)
    return fail("META_NUMBER_TRANSFER_SCHEMA_NOT_APPROVED");
  await pool.query(`SELECT manifest,manifest_digest,fenced_provider_digest,transferred_at,carried_events,carried_bytes
    FROM servinexa_meta_number_transfers LIMIT 0`);
}

export async function verifyMetaNumberTransferSchema(pool: Pick<Pool, "query">, key: Uint8Array) {
  await verifyBaseSchema(pool, key);
  const marker = (await pool.query("SELECT to_regclass('servinexa_meta_number_transfer_guard_metadata') marker")).rows[0].marker;
  if (!marker) return fail("META_NUMBER_TRANSFER_SCHEMA_NOT_APPROVED");
  const rows = (await pool.query("SELECT digest FROM servinexa_meta_number_transfer_guard_metadata WHERE singleton=true")).rows;
  const guards = (await pool.query(`SELECT t.tgrelid::regclass::text relation FROM pg_trigger t
    WHERE (t.tgrelid,t.tgname) IN (
      ('servinexa_meta_number_transfers'::regclass,'servinexa_meta_number_transfers_no_truncate'),
      ('servinexa_meta_number_transfer_metadata'::regclass,'servinexa_meta_number_transfer_metadata_no_truncate'),
      ('servinexa_meta_number_transfer_guard_metadata'::regclass,'servinexa_meta_number_transfer_guard_metadata_no_truncate'))
    AND t.tgfoid=to_regprocedure('servinexa_meta_number_transfer_forbid_truncate()')
    AND t.tgtype=34 AND t.tgenabled='A' AND NOT t.tgisinternal`)).rows;
  if (rows.length !== 1 || rows[0].digest !== guardDigest() || guards.length !== 3)
    fail("META_NUMBER_TRANSFER_SCHEMA_NOT_APPROVED");
}

export async function provisionMetaNumberTransferSchema(pool: Pool, key: Uint8Array, approval: string) {
  if (key.length !== 32 || approval !== "meta-number-transfer-additive-v1")
    throw new Error("Explicit additive Meta number transfer approval and original key required");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='8s'; SET LOCAL statement_timeout='30s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('meta.number-transfer.deployment',770621))");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('meta.number-transfer.schema',770621))");
    const target = (await client.query("SELECT current_database() database,current_user role")).rows[0];
    if (target.database !== "servinexa_demo" || target.role !== "servinexa_demo")
      throw new Error("Existing dedicated Servinexa database and role required");
    await verifyMetaWebhookSchema(client, key);
    await verifyMetaWorkflowSchema(client, key);
    const exists = (await client.query("SELECT to_regclass('servinexa_meta_number_transfer_metadata') marker")).rows[0].marker;
    if (exists) await verifyBaseSchema(client, key);
    else {
      await client.query(sql());
      const expected = metadata(key);
      await client.query("INSERT INTO servinexa_meta_number_transfer_metadata VALUES(true,$1,$2)", [expected.schema, expected.key]);
    }
    if (!(await client.query("SELECT to_regclass('servinexa_meta_number_transfer_guard_metadata') marker")).rows[0].marker) {
      await client.query(guardSql());
      await client.query("INSERT INTO servinexa_meta_number_transfer_guard_metadata VALUES(true,$1)", [guardDigest()]);
    }
    await verifyMetaNumberTransferSchema(client, key);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export async function assertMetaNumberTransfersDisabled(pool: Pick<Pool, "query">) {
  const tables = (await pool.query(`SELECT to_regclass('servinexa_meta_number_transfers') transfers,
    to_regclass('servinexa_meta_number_transfer_metadata') metadata`)).rows[0];
  if (!tables.transfers && !tables.metadata) return;
  if (!tables.transfers || !tables.metadata ||
    (await pool.query("SELECT 1 FROM servinexa_meta_number_transfers LIMIT 1")).rows.length)
    fail("META_NUMBER_TRANSFERS_REQUIRED");
}

export class PostgresMetaNumberTransfers {
  private readonly credentials: ProviderCredentialCipher;
  constructor(private readonly pool: Pool, private readonly key: Uint8Array, private readonly clock: () => number) {
    this.key = Buffer.from(key);
    this.credentials = new ProviderCredentialCipher(this.key);
  }
  async route(
    client: PoolClient,
    asset: { appSlot: string; appId: string; wabaId: string; phoneNumberId: string },
    immutableOwner: MetaNumberTransferOwner,
  ): Promise<{ owner: MetaNumberTransferOwner; previous?: MetaWebhookAccount }> {
    const row = (await client.query<StoredTransfer>(
      "SELECT manifest FROM servinexa_meta_number_transfers WHERE phone_number_id=$1",
      [asset.phoneNumberId],
    )).rows[0];
    if (!row) return { owner: immutableOwner };
    const m = metaNumberTransferManifest(row.manifest);
    if (m.appSlot !== asset.appSlot || m.appId !== asset.appId || m.source.wabaId !== asset.wabaId ||
      !same(owner(m.source), immutableOwner)) return fail("META_NUMBER_TRANSFER_ROUTE_CONFLICT");
    return { owner: owner(m.destination), previous: m.source };
  }
  private assertConfiguration(config: MetaNumberTransferIngressApproval, transfers: Pick<StoredTransfer, "manifest">[]) {
    if (config.accounts.length > 100 || transfers.length > config.accounts.length)
      fail("META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT");
    const configured = new Map(config.accounts.map(account => [account.phoneNumberId, account]));
    for (const row of transfers) {
      const m = metaNumberTransferManifest(row.manifest);
      const account = configured.get(m.destination.phoneNumberId);
      if (!account || m.appSlot !== config.appSlot || m.appId !== config.appId ||
        !Number.isSafeInteger(account.revision) || account.revision < m.destination.revision ||
        !same(m.destination, {...account, revision: m.destination.revision}))
        fail("META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT");
    }
  }
  async verifyConfiguration(config: MetaWebhookIngressConfiguration) {
    const transfers = (await this.pool.query<StoredTransfer>(
      "SELECT manifest FROM servinexa_meta_number_transfers ORDER BY phone_number_id LIMIT $1",
      [Math.min(config.accounts.length, 100) + 1],
    )).rows;
    this.assertConfiguration(config, transfers);
  }
  private prospectiveConfiguration(
    m: MetaNumberTransferManifest,
    approved: MetaNumberTransferIngressApproval | undefined,
    source: MetaNumberTransferIngressApproval | undefined,
    transfers: StoredTransfer[],
    previous: StoredTransfer | undefined,
  ) {
    if (transfers.length + (previous ? 0 : 1) > 100) fail("META_NUMBER_TRANSFER_ACCOUNT_LIMIT");
    if (!approved || approved.appSlot !== m.appSlot || approved.appId !== m.appId ||
      !Array.isArray(approved.accounts) || approved.accounts.length > 100 ||
      !approved.accounts.every(validAccount) ||
      new Set(approved.accounts.map(account => account.phoneNumberId)).size !== approved.accounts.length)
      return fail("META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT");
    const destination = approved.accounts.find(account => account.phoneNumberId === m.destination.phoneNumberId);
    if (!destination || !same(destination, m.destination)) fail("META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT");
    this.assertConfiguration(approved, previous ? transfers : [...transfers, {manifest: m}]);
    if (!source || source.appSlot !== m.appSlot || source.appId !== m.appId ||
      !Array.isArray(source.accounts) || source.accounts.length > 100 || !source.accounts.every(validAccount) ||
      new Set(source.accounts.map(account => account.phoneNumberId)).size !== source.accounts.length ||
      !source.accounts.some(account => same(account, m.source)))
      return fail("META_NUMBER_TRANSFER_SOURCE_NOT_CONFIGURED");
    if (!id(source.appSecret) || !id(approved.appSecret) ||
      !timingSafeEqual(Buffer.from(source.appSecret, "hex"), Buffer.from(approved.appSecret, "hex")))
      fail("META_NUMBER_TRANSFER_INGRESS_SECRET_CHANGED");
    const destinations = new Map(approved.accounts.map(account => [account.phoneNumberId, account]));
    const replacements = new Map([...transfers.map(row => row.manifest), m]
      .map(transfer => [transfer.destination.phoneNumberId, transfer.destination]));
    for (const original of source.accounts) {
      const current = destinations.get(original.phoneNumberId), replacement = replacements.get(original.phoneNumberId);
      if (!current || (!replacement && !same(current, original)) ||
        (replacement && same({...original, revision: replacement.revision}, replacement) && current.revision < original.revision))
        fail("META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT");
    }
  }
  private async publication(client: PoolClient, m: MetaNumberTransferManifest, application: StudioApplication, recorded = false) {
    const d = m.destination, b = m.destinationBinding;
    const row = (await client.query<{ binding: string; version: string }>(
      `SELECT b.document binding,v.document version FROM connect_bindings b
       JOIN studio_versions v ON v.application_id=b.application_id AND v.id=b.version_id
       WHERE b.tenant_id=$1 AND b.application_id=$2 AND b.id=$3 AND v.id=$4 FOR SHARE OF b,v`,
      [d.tenantId, d.applicationId, b.bindingId, b.versionId],
    )).rows[0];
    if (!row) return fail("META_NUMBER_TRANSFER_PUBLICATION_CHANGED");
    const binding = JSON.parse(row.binding) as ChannelBinding;
    const version = JSON.parse(row.version) as StudioVersion;
    if (binding.id !== b.bindingId || binding.version_id !== b.versionId ||
      binding.channel !== "whatsapp" || binding.account_id !== d.connectionId ||
      binding.account_mode !== "business_owned" || binding.enabled !== true ||
      binding.execution_mode !== "production" || Object.hasOwn(binding, "sandbox_test_routing") ||
      version.id !== b.versionId ||
      grantFor({ tenant_id: d.tenantId, application_id: d.applicationId, binding, version }).fingerprint !== b.fingerprint)
      fail("META_NUMBER_TRANSFER_PUBLICATION_CHANGED");
    if ([availabilityOf(application), availabilityOf(application, version.id)].some(record =>
      !["active", "paused"].includes(record.state))) fail("META_NUMBER_TRANSFER_APPLICATION_UNAVAILABLE");
    try {
      productionPublication({tenant_id: d.tenantId, application_id: d.applicationId, binding, version});
    } catch { fail("META_NUMBER_TRANSFER_PUBLICATION_UNSUPPORTED"); }
    if (!recorded && (await client.query(
      `SELECT 1 FROM connect_bindings WHERE application_id=$1 AND document::jsonb->>'account_id'=$2 AND id<>$3 LIMIT 1`,
      [d.applicationId, d.connectionId, b.bindingId],
    )).rows.length) fail("META_NUMBER_TRANSFER_DESTINATION_IN_USE");
  }
  private async continuity(client: PoolClient, m: MetaNumberTransferManifest, providers: ProviderConnection[]) {
    const secrets: Buffer[][] = [];
    try {
      for (const [index, account] of [m.source, m.destination].entries()) {
        const provider = providers[index]!;
        if (!Array.isArray(provider.credential_slots) || !provider.credential_slots.includes("access_token") ||
          new Set(provider.credential_slots).size !== provider.credential_slots.length)
          return fail("META_NUMBER_TRANSFER_CREDENTIAL_CHANGED");
        const rows = (await client.query<{ slot: string; ciphertext: Buffer }>(
          `SELECT slot,ciphertext FROM servinexa_provider_credentials
           WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 ORDER BY slot FOR SHARE`, scope(account),
        )).rows;
        if (!same(rows.map(r => r.slot), [...provider.credential_slots].sort()))
          return fail("META_NUMBER_TRANSFER_CREDENTIAL_CHANGED");
        secrets.push(rows.map(row => Buffer.from(this.credentials.open({
          tenant: account.tenantId, application: account.applicationId, connection: account.connectionId,
          environment: "production", slot: row.slot,
        }, row.ciphertext))));
      }
      if (!same([...providers[0]!.credential_slots].sort(), [...providers[1]!.credential_slots].sort()) ||
        secrets[0]!.some((secret, i) => !secret.length || secret.length !== secrets[1]![i]!.length ||
          !timingSafeEqual(secret, secrets[1]![i]!))) fail("META_NUMBER_TRANSFER_CREDENTIAL_CHANGED");
    } finally { for (const group of secrets) for (const secret of group) secret.fill(0); }
  }
  private async quiescent(client: PoolClient, m: MetaNumberTransferManifest, now: number) {
    const connections = [m.source.connectionId, m.destination.connectionId];
    const unsafe = (await client.query(
      `SELECT EXISTS(SELECT 1 FROM servinexa_meta_workflow_outbox
         WHERE connection_id=ANY($1::text[]) AND (state='unknown' OR (state='queued' AND (attempts<>0 OR provider_id IS NOT NULL)))) OR
       EXISTS(SELECT 1 FROM servinexa_meta_workflow_queue WHERE connection_id=ANY($1::text[]) AND state='blocked') OR
       EXISTS(SELECT 1 FROM servinexa_meta_workflow_peers WHERE connection_id=ANY($1::text[]) AND pending_message IS NOT NULL) OR
       EXISTS(SELECT 1 FROM servinexa_meta_workflow_events
         WHERE connection_id=ANY($1::text[]) AND (lease_until>$2 OR (response IS NULL AND abandoned=false))) OR
       EXISTS(SELECT 1 FROM connect_channel_sessions s JOIN connect_bindings b ON b.id=s.binding_id
         WHERE s.tenant_id=$3 AND s.application_id=ANY($4::text[])
         AND b.document::jsonb->>'account_id'=ANY($1::text[]) AND
         ((s.document::jsonb->'prepared' IS NOT NULL AND s.document::jsonb->'prepared'<>'null'::jsonb) OR
           s.document::jsonb#>>'{last,interaction,type}'='pending')) OR
       EXISTS(SELECT 1 FROM runtime_invocations i JOIN connect_channel_sessions s
         ON i.conversation_id='native.whatsapp.'||(s.document::jsonb#>>'{simulation,id}')
         AND i.tenant_id=s.tenant_id JOIN connect_bindings b ON b.id=s.binding_id
         WHERE s.tenant_id=$3 AND s.application_id=ANY($4::text[])
         AND b.document::jsonb->>'account_id'=ANY($1::text[])
         AND i.status IN ('awaiting_authorization','awaiting_confirmation','ready','claimed','unknown')) unsafe`,
      [connections, now, m.source.tenantId, [m.source.applicationId, m.destination.applicationId]],
    )).rows[0].unsafe;
    if (unsafe) fail("META_NUMBER_TRANSFER_UNRESOLVED_WORK");
    const optional = (await client.query(`SELECT
      to_regclass('servinexa_meta_commerce_requests') commerce,
      to_regclass('servinexa_commerce_checkouts') checkouts,
      to_regclass('servinexa_commerce_operations') operations,
      to_regclass('servinexa_meta_stock_heads') stock,
      to_regclass('servinexa_meta_stock_operations') stock_operations,
      to_regclass('servinexa_meta_settings_metadata') settings_metadata,
      to_regclass('servinexa_meta_settings_heads') settings_heads,
      to_regclass('servinexa_meta_settings_operations') settings_operations,
      to_regclass('servinexa_meta_settings_commands_metadata') settings_commands_metadata,
      to_regclass('servinexa_meta_settings_commands') settings_commands`)).rows[0];
    try {
      if (optional.commerce) await verifyMetaCommerceSchema(client);
      if (optional.checkouts || optional.operations) {
        if (!optional.commerce || !optional.checkouts || !optional.operations)
          return fail("META_NUMBER_TRANSFER_OPTIONAL_STATE_UNSUPPORTED");
        await verifyCommerceCheckoutSchema(client);
      }
      if (optional.stock || optional.stock_operations) {
        if (!optional.stock || !optional.stock_operations)
          return fail("META_NUMBER_TRANSFER_OPTIONAL_STATE_UNSUPPORTED");
        await verifyMetaStockSchema(client);
      }
      if (optional.settings_metadata || optional.settings_heads || optional.settings_operations ||
        optional.settings_commands_metadata || optional.settings_commands) {
        if (!optional.settings_metadata || !optional.settings_heads || !optional.settings_operations ||
          !optional.settings_commands_metadata || !optional.settings_commands)
          return fail("META_NUMBER_TRANSFER_OPTIONAL_STATE_UNSUPPORTED");
        await verifyMetaSettingsSchema(client);
        await verifyMetaSettingsCommandsSchema(client);
      }
    } catch { return fail("META_NUMBER_TRANSFER_OPTIONAL_STATE_UNSUPPORTED"); }
    const values = [m.source.tenantId, m.source.applicationId, m.source.connectionId,
      m.destination.applicationId, m.destination.connectionId];
    const scoped = "tenant_id=$1 AND ((application_id=$2 AND connection_id=$3) OR (application_id=$4 AND connection_id=$5))";
    for (const table of [
      ...(optional.operations ? ["servinexa_commerce_operations"] : []),
      ...(optional.stock_operations ? ["servinexa_meta_stock_operations"] : []),
      ...(optional.settings_operations ? ["servinexa_meta_settings_operations"] : []),
    ]) {
      if ((await client.query(`SELECT 1 FROM ${table} WHERE ${scoped} AND state='unknown' LIMIT 1`, values)).rows.length)
        fail("META_NUMBER_TRANSFER_UNRESOLVED_WORK");
    }
    // v1 cannot migrate retained commerce/settings authority; retain that history in place and refuse.
    for (const table of [
      ...(optional.commerce ? ["servinexa_meta_commerce_requests"] : []),
      ...(optional.checkouts ? ["servinexa_commerce_checkouts"] : []),
      ...(optional.stock ? ["servinexa_meta_stock_heads"] : []),
      ...(optional.stock_operations ? ["servinexa_meta_stock_operations"] : []),
      ...(optional.settings_heads ? ["servinexa_meta_settings_heads"] : []),
      ...(optional.settings_operations ? ["servinexa_meta_settings_operations"] : []),
      ...(optional.settings_commands ? ["servinexa_meta_settings_commands"] : []),
    ]) {
      if ((await client.query(`SELECT 1 FROM ${table} WHERE ${scoped} LIMIT 1`, values)).rows.length)
        fail("META_NUMBER_TRANSFER_OPTIONAL_STATE_UNSUPPORTED");
    }
  }
  private async sourceHasHistory(client: PoolClient, m: MetaNumberTransferManifest) {
    return (await client.query(`SELECT
      EXISTS(SELECT 1 FROM servinexa_meta_webhook_inbox
        WHERE app_slot=$4 AND tenant_id=$1 AND application_id=$2 AND connection_id=$3) OR
      EXISTS(SELECT 1 FROM servinexa_meta_workflow_peers WHERE connection_id=$3) OR
      EXISTS(SELECT 1 FROM servinexa_meta_workflow_events WHERE connection_id=$3) OR
      EXISTS(SELECT 1 FROM connect_channel_sessions s JOIN connect_bindings b ON b.id=s.binding_id
        WHERE s.tenant_id=$1 AND s.application_id=$2 AND b.document::jsonb->>'account_id'=$3) OR
      EXISTS(SELECT 1 FROM servinexa_meta_webhook_budgets
        WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3
          AND (app_slot<>$4 OR events<>0 OR bytes<>0)) present`,
    [...scope(m.source), m.appSlot])).rows[0].present === true;
  }
  async transfer(
    input: MetaNumberTransferManifest,
    admission: MetaNumberTransferAdmission,
  ): Promise<MetaNumberTransferResult> {
    const m = metaNumberTransferManifest(input), manifestDigest = digest(m);
    const ingress = admission?.destinationIngress ? {
      appSlot: admission.destinationIngress.appSlot, appId: admission.destinationIngress.appId,
      appSecret: admission.destinationIngress.appSecret,
      accounts: structuredClone(admission.destinationIngress.accounts),
    } : undefined;
    const sourceIngress = admission?.sourceIngress ? {
      appSlot: admission.sourceIngress.appSlot, appId: admission.sourceIngress.appId,
      appSecret: admission.sourceIngress.appSecret,
      accounts: structuredClone(admission.sourceIngress.accounts),
    } : undefined;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='15s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('meta.number-transfer.deployment',770621))");
      await verifyMetaNumberTransferSchema(client, this.key);
      if ((await client.query(
        "SELECT deployment FROM servinexa_demo_metadata WHERE singleton=true",
      )).rows[0]?.deployment !== m.deployment) fail("META_NUMBER_TRANSFER_DEPLOYMENT_CHANGED");
      const now = this.clock();
      if (!finite(now) || now < m.approval.approvedAt || now >= m.approval.expiresAt)
        fail("META_NUMBER_TRANSFER_APPROVAL_EXPIRED");
      const transfers = (await client.query<StoredTransfer>(
        "SELECT * FROM servinexa_meta_number_transfers ORDER BY phone_number_id LIMIT 101",
      )).rows;
      const previous = transfers.find(row => row.manifest.source.phoneNumberId === m.source.phoneNumberId);
      if (previous && (previous.manifest_digest !== manifestDigest || !same(previous.manifest, m)))
        fail("META_NUMBER_TRANSFER_ALREADY_TRANSFERRED");
      this.prospectiveConfiguration(m, ingress, sourceIngress, transfers, previous);
      // Take the worker's connection locks before provider/app locks, as the worker does.
      for (const connection of [m.source.connectionId, m.destination.connectionId].sort()) {
        if (!(await client.query("SELECT pg_try_advisory_xact_lock($1::bigint) held", [
          advisoryLockId("meta.workflow.connection:" + connection).toString(),
        ])).rows[0].held) fail("META_NUMBER_TRANSFER_WORKER_BUSY");
      }
      // Real effect admission holds this shared tenant lock and provider/app SHARE locks through dispatch.
      // Reservations precede that guard, so serialize stock and settings reservation locks too.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,770622))",
        [`scoped.production:${m.source.tenantId}`]);
      for (const account of [m.source, m.destination].sort((a, b) =>
        a.applicationId.localeCompare(b.applicationId) || a.connectionId.localeCompare(b.connectionId))) {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,770630))",
          [canonicalJson(scope(account))]);
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,770631))",
          [canonicalJson(scope(account))]);
      }
      const rows = (await client.query<{ provider: ProviderConnection; application: string }>(
        `SELECT p.document provider,a.document application FROM servinexa_provider_connections p
         JOIN studio_applications a ON a.id=p.application_id AND a.tenant_id=p.tenant_id
         WHERE p.tenant_id=$1 AND ((p.application_id=$2 AND p.id=$3) OR (p.application_id=$4 AND p.id=$5))
         ORDER BY p.application_id,p.id FOR UPDATE OF p,a`,
        [m.source.tenantId, m.source.applicationId, m.source.connectionId, m.destination.applicationId, m.destination.connectionId],
      )).rows;
      if (rows.length !== 2) return fail();
      if ((await client.query(
        "SELECT id FROM servinexa_provider_connections WHERE id=ANY($1::text[])",
        [[m.source.connectionId, m.destination.connectionId]],
      )).rows.length !== 2) fail("META_NUMBER_TRANSFER_PROVIDER_SCOPE_CONFLICT");
      const providers: ProviderConnection[] = [];
      const applications: StudioApplication[] = [];
      for (const [index, account] of [m.source, m.destination].entries()) {
        const row = rows.find(row => row.provider.id === account.connectionId && row.provider.application_id === account.applicationId);
        if (!row) return fail();
        const p = row.provider, app = JSON.parse(row.application) as StudioApplication;
        const isFenced = index === 0 && !!previous;
        if (app.id !== account.applicationId || app.tenant_id !== account.tenantId || app.status !== "active" ||
          app.offboarding || applicationEnvironment(app) !== "production" ||
          p.provider !== "meta_cloud" || p.environment !== "production" || p.execution_enabled !== false ||
          p.assets.app_id !== m.appId || p.assets.waba_id !== account.wabaId ||
          p.assets.phone_number_id !== account.phoneNumberId ||
          p.revision !== account.revision + (isFenced ? 1 : 0) ||
          (!isFenced && (p.provider_approved !== true || !finite(p.expires_at) || p.expires_at <= now)) ||
          (isFenced && (p.provider_approved !== false || p.execution_enabled !== false || p.expires_at !== previous.transferred_at)) ||
          digest(p) !== (isFenced ? previous.fenced_provider_digest : index === 0 ? m.sourceProviderDigest : m.destinationProviderDigest))
          fail("META_NUMBER_TRANSFER_PROVIDER_CHANGED");
        providers.push(p);
        applications.push(app);
      }
      if (!same(providers[0]!.assets, providers[1]!.assets)) fail("META_NUMBER_TRANSFER_PROVIDER_CHANGED");
      let business = (await client.query(
        "SELECT tenant_id FROM servinexa_meta_webhook_accounts WHERE app_id=$1 AND waba_id=$2 FOR SHARE",
        [m.appId, m.source.wabaId],
      )).rows[0];
      let base = (await client.query<MetaNumberTransferOwner>(
        `SELECT tenant_id,application_id,connection_id FROM servinexa_meta_webhook_routes
         WHERE app_id=$1 AND waba_id=$2 AND phone_number_id=$3 FOR UPDATE`,
        [m.appId, m.source.wabaId, m.source.phoneNumberId],
      )).rows[0];
      if ((!business || !base) && !previous) {
        if (await this.sourceHasHistory(client, m)) fail("META_NUMBER_TRANSFER_ROUTE_CONFLICT");
        await client.query(`INSERT INTO servinexa_meta_webhook_accounts(app_id,waba_id,tenant_id)
          VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, [m.appId, m.source.wabaId, m.source.tenantId]);
        business = (await client.query(
          "SELECT tenant_id FROM servinexa_meta_webhook_accounts WHERE app_id=$1 AND waba_id=$2 FOR SHARE",
          [m.appId, m.source.wabaId],
        )).rows[0];
        if (business?.tenant_id !== m.source.tenantId) fail("META_NUMBER_TRANSFER_ROUTE_CONFLICT");
        await client.query(`INSERT INTO servinexa_meta_webhook_routes
          (app_id,waba_id,phone_number_id,tenant_id,application_id,connection_id)
          VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [m.appId, m.source.wabaId, m.source.phoneNumberId, ...scope(m.source)]);
        base = (await client.query<MetaNumberTransferOwner>(`SELECT tenant_id,application_id,connection_id
          FROM servinexa_meta_webhook_routes WHERE app_id=$1 AND waba_id=$2 AND phone_number_id=$3 FOR UPDATE`,
        [m.appId, m.source.wabaId, m.source.phoneNumberId])).rows[0];
      }
      if (business?.tenant_id !== m.source.tenantId || !base || !same(base, owner(m.source)))
        fail("META_NUMBER_TRANSFER_ROUTE_CONFLICT");
      await this.publication(client, m, applications[1]!, !!previous);
      await this.continuity(client, m, providers);
      await this.quiescent(client, m, now);
      const managed = (await client.query("SELECT to_regclass('servinexa_managed_meta_routes') marker")).rows[0].marker;
      if (managed) {
        const routes = (await client.query(
          `SELECT app_slot,app_id,waba_id,tenant_id,application_id,connection_id
           FROM servinexa_managed_meta_routes WHERE phone_number_id=$1 FOR SHARE`, [m.source.phoneNumberId],
        )).rows;
        if (routes.some(route => !previous || route.app_slot !== m.appSlot || route.app_id !== m.appId ||
          route.waba_id !== m.destination.wabaId || route.tenant_id !== m.destination.tenantId ||
          route.application_id !== m.destination.applicationId || route.connection_id !== m.destination.connectionId))
          fail("META_NUMBER_TRANSFER_STATIC_ONLY");
      }
      if ((await client.query(
        `SELECT 1 FROM servinexa_meta_webhook_routes WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 LIMIT 1`,
        scope(m.destination),
      )).rows.length) fail("META_NUMBER_TRANSFER_DESTINATION_IN_USE");
      const budgets = (await client.query<{ app_slot: string; connection_id: string; events: number; bytes: string }>(
        `SELECT app_slot,connection_id,events,bytes FROM servinexa_meta_webhook_budgets
         WHERE tenant_id=$1 AND ((application_id=$2 AND connection_id=$3) OR (application_id=$4 AND connection_id=$5))
         ORDER BY app_slot,application_id,connection_id FOR UPDATE`,
        [m.source.tenantId, m.source.applicationId, m.source.connectionId, m.destination.applicationId, m.destination.connectionId],
      )).rows;
      const sourceBudgets = budgets.filter(b => b.connection_id === m.source.connectionId);
      const destinationBudgets = budgets.filter(b => b.connection_id === m.destination.connectionId);
      if (!previous && sourceBudgets.length === 0) {
        if (await this.sourceHasHistory(client, m)) fail("META_NUMBER_TRANSFER_BUDGET_CONFLICT");
        const zero = (await client.query<{app_slot: string; connection_id: string; events: number; bytes: string}>(
          `INSERT INTO servinexa_meta_webhook_budgets(app_slot,tenant_id,application_id,connection_id)
           VALUES($1,$2,$3,$4) RETURNING app_slot,connection_id,events,bytes`, [m.appSlot, ...scope(m.source)],
        )).rows[0]!;
        sourceBudgets.push(zero);
      }
      if (sourceBudgets.length !== 1 || sourceBudgets[0]!.app_slot !== m.appSlot ||
        (!previous && destinationBudgets.length !== 0) ||
        (previous && (destinationBudgets.length !== 1 || destinationBudgets[0]!.app_slot !== m.appSlot)))
        fail("META_NUMBER_TRANSFER_BUDGET_CONFLICT");
      const budget = previous ? destinationBudgets[0]! : sourceBudgets[0]!;
      if (previous && (budget.events < previous.carried_events || Number(budget.bytes) < Number(previous.carried_bytes) ||
        sourceBudgets[0]!.events !== previous.carried_events || Number(sourceBudgets[0]!.bytes) !== Number(previous.carried_bytes)))
        fail("META_NUMBER_TRANSFER_BUDGET_CONFLICT");
      const headroom = { events: 10000 - budget.events, bytes: 67108864 - Number(budget.bytes) };
      if (headroom.events < m.minimumHeadroom.events || headroom.bytes < m.minimumHeadroom.bytes)
        fail("META_NUMBER_TRANSFER_BUDGET_HEADROOM");
      const cutoverAt = this.clock();
      if (!finite(cutoverAt) || cutoverAt < m.approval.approvedAt || cutoverAt >= m.approval.expiresAt)
        fail("META_NUMBER_TRANSFER_APPROVAL_EXPIRED");
      if (providers.some((provider, index) => (index !== 0 || !previous) &&
        (!finite(provider.expires_at) || provider.expires_at <= cutoverAt)))
        fail("META_NUMBER_TRANSFER_PROVIDER_CHANGED");
      if (!previous) {
        const fenced: ProviderConnection = {
          ...providers[0]!, revision: m.source.revision + 1, provider_approved: false, execution_enabled: false,
          expires_at: cutoverAt, changed_at: cutoverAt, changed_by: "operator.deployment",
        };
        await client.query(
          "UPDATE servinexa_provider_connections SET document=$4 WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
          [...scope(m.source), fenced],
        );
        await client.query(
          `INSERT INTO servinexa_provider_events(tenant_id,application_id,connection_id,revision,actor_id,changed_at,action)
           VALUES($1,$2,$3,$4,'operator.deployment',$5,'meta_number_transferred')`,
          [...scope(m.source), fenced.revision, cutoverAt],
        );
        await client.query(
          `UPDATE servinexa_meta_workflow_queue SET state='quarantined',code='META_NUMBER_TRANSFERRED'
           WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND state='pending'`,
          [m.appSlot, ...scope(m.source)],
        );
        await client.query(
          `UPDATE servinexa_meta_workflow_outbox SET state='failed',code='META_NUMBER_TRANSFERRED'
           WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4
             AND state='queued' AND attempts=0 AND provider_id IS NULL`, [m.appSlot, ...scope(m.source)],
        );
        await client.query(
          `INSERT INTO servinexa_meta_webhook_budgets(app_slot,tenant_id,application_id,connection_id,events,bytes)
           VALUES($1,$2,$3,$4,$5,$6)`, [m.appSlot, ...scope(m.destination), budget.events, budget.bytes],
        );
        await client.query(
          `INSERT INTO servinexa_meta_number_transfers
           (phone_number_id,app_id,waba_id,app_slot,tenant_id,source_application_id,source_connection_id,
            destination_application_id,destination_connection_id,manifest,manifest_digest,fenced_provider_digest,
            transferred_at,carried_events,carried_bytes)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [m.source.phoneNumberId, m.appId, m.source.wabaId, m.appSlot, m.source.tenantId,
            m.source.applicationId, m.source.connectionId, m.destination.applicationId, m.destination.connectionId,
            m, manifestDigest, digest(fenced), cutoverAt, budget.events, budget.bytes],
        );
        for (const application of new Set([m.source.applicationId, m.destination.applicationId])) {
          const auditId = randomBytes(16).toString("hex");
          await client.query("INSERT INTO studio_audit VALUES($1,$2,$3)", [auditId, application, canonicalJson({
            id: auditId, action: "meta_number_transferred", actor_id: "operator.deployment",
            resource_id: manifestDigest, created_at: cutoverAt,
          })]);
        }
      }
      await client.query("COMMIT");
      return { manifestDigest, transferredAt: previous?.transferred_at ?? cutoverAt, idempotent: !!previous, headroom };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
}

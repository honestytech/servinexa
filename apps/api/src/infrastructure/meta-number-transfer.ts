import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool, PoolClient } from "pg";
import {
  applicationEnvironment, canonicalJson, digest,
  type ChannelBinding, type ProviderConnection, type StudioApplication, type StudioVersion,
} from "@servinexa/contracts";
import { ControlRejected } from "../application/control-policy.js";
import type { MetaWebhookAccount } from "../application/meta-webhook-ingress.js";
import { grantFor } from "../application/production.js";
import type { MetaWebhookIngressConfiguration } from "../config/meta-webhook.js";
import { ProviderCredentialCipher } from "./provider-credential-cipher.js";
import { advisoryLockId } from "./postgres-journal.js";
import { verifyMetaWebhookSchema } from "./meta-webhook-ingress.js";
import { verifyMetaWorkflowSchema } from "./meta-workflow-schema.js";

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
export interface MetaNumberTransferResult {
  manifestDigest: string;
  transferredAt: number;
  idempotent: boolean;
  headroom: { events: number; bytes: number };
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

export async function verifyMetaNumberTransferSchema(pool: Pick<Pool, "query">, key: Uint8Array) {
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

export async function provisionMetaNumberTransferSchema(pool: Pool, key: Uint8Array, approval: string) {
  if (key.length !== 32 || approval !== "meta-number-transfer-additive-v1")
    throw new Error("Explicit additive Meta number transfer approval and original key required");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='8s'; SET LOCAL statement_timeout='30s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('meta.number-transfer.schema',770621))");
    const target = (await client.query("SELECT current_database() database,current_user role")).rows[0];
    if (target.database !== "servinexa_demo" || target.role !== "servinexa_demo")
      throw new Error("Existing dedicated Servinexa database and role required");
    await verifyMetaWebhookSchema(client, key);
    await verifyMetaWorkflowSchema(client, key);
    const exists = (await client.query("SELECT to_regclass('servinexa_meta_number_transfer_metadata') marker")).rows[0].marker;
    if (exists) await verifyMetaNumberTransferSchema(client, key);
    else {
      await client.query(sql());
      const expected = metadata(key);
      await client.query("INSERT INTO servinexa_meta_number_transfer_metadata VALUES(true,$1,$2)", [expected.schema, expected.key]);
    }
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
  async verifyConfiguration(config: MetaWebhookIngressConfiguration) {
    const transfers = (await this.pool.query<StoredTransfer>(
      "SELECT manifest FROM servinexa_meta_number_transfers ORDER BY phone_number_id LIMIT $1",
      [config.accounts.length + 1],
    )).rows;
    if (transfers.length > config.accounts.length) fail("META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT");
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
  private async publication(client: PoolClient, m: MetaNumberTransferManifest) {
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
      binding.execution_mode !== "production" || version.id !== b.versionId ||
      grantFor({ tenant_id: d.tenantId, application_id: d.applicationId, binding, version }).fingerprint !== b.fingerprint)
      fail("META_NUMBER_TRANSFER_PUBLICATION_CHANGED");
    if ((await client.query(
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
         WHERE b.document::jsonb->>'account_id'=ANY($1::text[]) AND
         ((s.document::jsonb->'prepared' IS NOT NULL AND s.document::jsonb->'prepared'<>'null'::jsonb) OR
           s.document::jsonb#>>'{last,interaction,type}'='pending')) OR
       EXISTS(SELECT 1 FROM runtime_invocations i JOIN connect_channel_sessions s
         ON i.conversation_id='native.whatsapp.'||(s.document::jsonb#>>'{simulation,id}')
         AND i.tenant_id=s.tenant_id JOIN connect_bindings b ON b.id=s.binding_id
         WHERE b.document::jsonb->>'account_id'=ANY($1::text[])
         AND i.status IN ('awaiting_authorization','awaiting_confirmation','ready','claimed','unknown')) unsafe`,
      [connections, now],
    )).rows[0].unsafe;
    if (unsafe) fail("META_NUMBER_TRANSFER_UNRESOLVED_WORK");
  }
  async transfer(input: MetaNumberTransferManifest): Promise<MetaNumberTransferResult> {
    const m = metaNumberTransferManifest(input), manifestDigest = digest(m);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='15s'");
      await verifyMetaNumberTransferSchema(client, this.key);
      if ((await client.query(
        "SELECT deployment FROM servinexa_demo_metadata WHERE singleton=true",
      )).rows[0]?.deployment !== m.deployment) fail("META_NUMBER_TRANSFER_DEPLOYMENT_CHANGED");
      const now = this.clock();
      if (!finite(now) || now < m.approval.approvedAt || now >= m.approval.expiresAt)
        fail("META_NUMBER_TRANSFER_APPROVAL_EXPIRED");
      // Take the worker's connection locks before provider/app locks, as the worker does.
      for (const connection of [m.source.connectionId, m.destination.connectionId].sort()) {
        if (!(await client.query("SELECT pg_try_advisory_xact_lock($1::bigint) held", [
          advisoryLockId("meta.workflow.connection:" + connection).toString(),
        ])).rows[0].held) fail("META_NUMBER_TRANSFER_WORKER_BUSY");
      }
      const previous = (await client.query<StoredTransfer>(
        "SELECT * FROM servinexa_meta_number_transfers WHERE phone_number_id=$1", [m.source.phoneNumberId],
      )).rows[0];
      if (previous && (previous.manifest_digest !== manifestDigest || !same(previous.manifest, m)))
        fail("META_NUMBER_TRANSFER_ALREADY_TRANSFERRED");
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
      }
      if (!same(providers[0]!.assets, providers[1]!.assets)) fail("META_NUMBER_TRANSFER_PROVIDER_CHANGED");
      const business = (await client.query(
        "SELECT tenant_id FROM servinexa_meta_webhook_accounts WHERE app_id=$1 AND waba_id=$2 FOR SHARE",
        [m.appId, m.source.wabaId],
      )).rows[0];
      const base = (await client.query<MetaNumberTransferOwner>(
        `SELECT tenant_id,application_id,connection_id FROM servinexa_meta_webhook_routes
         WHERE app_id=$1 AND waba_id=$2 AND phone_number_id=$3 FOR UPDATE`,
        [m.appId, m.source.wabaId, m.source.phoneNumberId],
      )).rows[0];
      if (business?.tenant_id !== m.source.tenantId || !base || !same(base, owner(m.source)))
        fail("META_NUMBER_TRANSFER_ROUTE_CONFLICT");
      await this.publication(client, m);
      await this.continuity(client, m, providers);
      await this.quiescent(client, m, now);
      const managed = (await client.query("SELECT to_regclass('servinexa_managed_meta_routes') marker")).rows[0].marker;
      if (managed && (await client.query(
        "SELECT 1 FROM servinexa_managed_meta_routes WHERE phone_number_id=$1 LIMIT 1", [m.source.phoneNumberId],
      )).rows.length) fail("META_NUMBER_TRANSFER_STATIC_ONLY");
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
      if (!previous && (await client.query(
        "SELECT 1 FROM servinexa_meta_webhook_inbox WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 LIMIT 1",
        scope(m.destination),
      )).rows.length) fail("META_NUMBER_TRANSFER_DESTINATION_IN_USE");
      if (!previous) {
        const fenced: ProviderConnection = {
          ...providers[0]!, revision: m.source.revision + 1, provider_approved: false, execution_enabled: false,
          expires_at: now, changed_at: now, changed_by: "operator.deployment",
        };
        await client.query(
          "UPDATE servinexa_provider_connections SET document=$4 WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
          [...scope(m.source), fenced],
        );
        await client.query(
          `INSERT INTO servinexa_provider_events(tenant_id,application_id,connection_id,revision,actor_id,changed_at,action)
           VALUES($1,$2,$3,$4,'operator.deployment',$5,'meta_number_transferred')`,
          [...scope(m.source), fenced.revision, now],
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
            m, manifestDigest, digest(fenced), now, budget.events, budget.bytes],
        );
        for (const application of new Set([m.source.applicationId, m.destination.applicationId])) {
          const auditId = randomBytes(16).toString("hex");
          await client.query("INSERT INTO studio_audit VALUES($1,$2,$3)", [auditId, application, canonicalJson({
            id: auditId, action: "meta_number_transferred", actor_id: "operator.deployment",
            resource_id: manifestDigest, created_at: now,
          })]);
        }
      }
      await client.query("COMMIT");
      return { manifestDigest, transferredAt: previous?.transferred_at ?? now, idempotent: !!previous, headroom };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
}

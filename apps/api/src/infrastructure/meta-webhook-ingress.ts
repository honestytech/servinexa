import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool, PoolClient } from "pg";
import {
  applicationEnvironment,
  canonicalJson,
  parseJson,
  isNumeric,
  type JsonObject,
  type ProviderConnection,
  type StudioApplication,
} from "@servinexa/contracts";
import { ControlRejected } from "../application/control-policy.js";
import {
  routeMetaWebhook,
  parseMetaWebhook,
  metaWebhookRouteKeys,
  type MetaWebhookAccount,
  type RoutedMetaWebhookEvent,
  type MetaWebhookRoutePolicy,
} from "../application/meta-webhook-ingress.js";
import type { MetaWebhookIngressConfiguration } from "../config/meta-webhook.js";
import { MetaProtection } from "./meta-graph.js";
import type { ManagedMetaRegistry } from "../application/managed-meta.js";

const migration = () =>
  readFileSync(
    new URL(
      "../../migrations/meta-webhook/0001_shared_ingress.sql",
      import.meta.url,
    ),
    "utf8",
  );
const digests = (key: Uint8Array) => ({
  schema: createHash("sha256").update(migration()).digest("hex"),
  key: createHash("sha256")
    .update("meta.webhook.ingress.v1\0")
    .update(key)
    .digest("hex"),
});
const fail = (status: number, code: string): never => {
  throw new ControlRejected(status, code);
};
export async function verifyMetaWebhookSchema(
  pool: Pick<Pool, "query">,
  key: Uint8Array,
) {
  const expected = digests(key);
  const result = await pool.query(
    "SELECT digest,key_digest FROM servinexa_meta_webhook_metadata WHERE singleton=true",
  );
  if (
    result.rows.length !== 1 ||
    result.rows[0].digest !== expected.schema ||
    result.rows[0].key_digest !== expected.key
  )
    fail(503, "META_WEBHOOK_SCHEMA_NOT_APPROVED");
  await pool.query(
    `SELECT i.event_key,i.content_digest,i.route_digest,i.kind,i.state,i.payload,b.events,b.bytes
     FROM servinexa_meta_webhook_inbox i JOIN servinexa_meta_webhook_budgets b
     USING(app_slot,tenant_id,application_id,connection_id) LIMIT 0`,
  );
  await pool.query(
    "SELECT app_id,waba_id,phone_number_id,tenant_id,application_id,connection_id FROM servinexa_meta_webhook_routes LIMIT 0",
  );
  await pool.query(
    "SELECT app_id,waba_id,tenant_id FROM servinexa_meta_webhook_accounts LIMIT 0",
  );
}
export async function provisionMetaWebhookSchema(
  pool: Pool,
  key: Uint8Array,
  approval: string,
) {
  if (key.length !== 32 || approval !== "meta-webhook-ingress-additive-v1")
    throw new Error("Explicit additive Meta webhook schema approval required");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('meta.webhook.schema',770621))",
    );
    const marker = (
      await client.query(
        "SELECT to_regclass('servinexa_meta_webhook_metadata') marker",
      )
    ).rows[0].marker;
    if (marker) await verifyMetaWebhookSchema(client, key);
    else {
      await client.query(migration());
      const expected = digests(key);
      await client.query(
        "INSERT INTO servinexa_meta_webhook_metadata VALUES(true,$1,$2)",
        [expected.schema, expected.key],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export interface AcceptedMetaWebhookEvent {
  event: RoutedMetaWebhookEvent;
  eventKey: string;
  receivedAt: number;
}
/** Transform before any durable write; retire is also called on an uncertain COMMIT. */
export type MetaWebhookPreSeal = (
  client: PoolClient,
  source: AcceptedMetaWebhookEvent,
  payload: string,
) => Promise<string | { payload: string; retire?: () => void; quarantine?: boolean }>;
export class PostgresMetaWebhookIngress {
  private readonly protection: MetaProtection;
  private readonly config: MetaWebhookIngressConfiguration;
  constructor(
    private readonly pool: Pool,
    configuration: MetaWebhookIngressConfiguration,
    key: Uint8Array,
    private readonly clock: () => number,
    private readonly accepted?: (
      client: PoolClient,
      source: AcceptedMetaWebhookEvent,
    ) => Promise<void>,
    private readonly managed?: ManagedMetaRegistry<PoolClient>,
    private readonly preSeal?: MetaWebhookPreSeal,
    private readonly routePolicy?: MetaWebhookRoutePolicy<PoolClient>,
  ) {
    if (key.length !== 32) throw new Error("Durable Meta webhook key required");
    this.config = structuredClone(configuration);
    this.protection = new MetaProtection(key);
  }
  get appSlot() {
    return this.config.appSlot;
  }
  get verifyToken() {
    return this.config.verifyToken;
  }
  private async account(
    client: PoolClient,
    account: MetaWebhookAccount,
    now: number,
  ) {
    const row = (
      await client.query<{ provider: ProviderConnection; application: string }>(
        `SELECT p.document provider,a.document application
         FROM servinexa_provider_connections p JOIN studio_applications a
         ON a.tenant_id=p.tenant_id AND a.id=p.application_id
         WHERE p.tenant_id=$1 AND p.application_id=$2 AND p.id=$3 FOR SHARE OF p,a`,
        [account.tenantId, account.applicationId, account.connectionId],
      )
    ).rows[0];
    if (!row) return fail(403, "META_ACCOUNT_DENIED");
    const provider = row.provider;
    const app = JSON.parse(row.application) as StudioApplication;
    const configured = this.config.accounts.find(source =>
      source.wabaId === account.wabaId && source.phoneNumberId === account.phoneNumberId);
    const receiveOnly = !configured && !!this.managed &&
      provider.provider_approved === false && provider.execution_enabled === false;
    if (
      app.id !== account.applicationId ||
      app.tenant_id !== account.tenantId ||
      app.status !== "active" ||
      app.offboarding ||
      applicationEnvironment(app) !== "production" ||
      provider.id !== account.connectionId ||
      provider.application_id !== account.applicationId ||
      provider.provider !== "meta_cloud" ||
      provider.environment !== "production" ||
      provider.revision !== account.revision ||
      (provider.provider_approved !== true && !receiveOnly) ||
      (configured !== undefined && canonicalJson(configured) !== canonicalJson(account)) ||
      !Number.isFinite(provider.expires_at) ||
      provider.expires_at <= now ||
      provider.assets.app_id !== this.config.appId ||
      provider.assets.waba_id !== account.wabaId ||
      provider.assets.phone_number_id !== account.phoneNumberId
    )
      fail(403, "META_ACCOUNT_DENIED");
    if (!configured) {
      if (!this.managed) return fail(403, "META_ACCOUNT_DENIED");
      await this.managed.assertRoute(client, account);
    }
    return { receiveOnly };
  }
  private assertReplay(
    previous: { content_digest: string; payload: string },
    digest: string,
    scope: string[],
    eventKey: string,
    event: RoutedMetaWebhookEvent,
  ) {
    if (previous.content_digest !== digest)
      fail(409, "META_REPLAY_CONFLICT");
    const stored = parseJson(this.protection.open<string>(
      "webhook-ingress.payload.v1:" + canonicalJson([...scope, eventKey]),
      previous.payload,
    )) as JsonObject;
    if (stored.submitted_prices !== undefined &&
      canonicalJson(stored.submitted_prices) !== canonicalJson(event.submittedPrices ?? null))
      fail(409, "META_REPLAY_CONFLICT");
    if (stored.submitted_prices_digest !== undefined &&
      stored.submitted_prices_digest !== this.protection.identify(
        "webhook-ingress.submitted-prices.v1", canonicalJson(event.submittedPrices ?? null)))
      fail(409, "META_REPLAY_CONFLICT");
  }
  async receive(signature: unknown, bytes: Buffer): Promise<void> {
    if (
      !Buffer.isBuffer(bytes) ||
      !bytes.length ||
      bytes.length > 256 * 1024 ||
      typeof signature !== "string" ||
      !/^sha256=[a-f0-9]{64}$(?![\s\S])/.test(signature)
    )
      return fail(401, "META_SIGNATURE_DENIED");
    const expected = createHmac("sha256", this.config.appSecret)
      .update(bytes)
      .digest();
    if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex")))
      return fail(401, "META_SIGNATURE_DENIED");
    let items: RoutedMetaWebhookEvent[];
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      const source = parseJson(text);
      const accounts = [...this.config.accounts];
      if (this.managed) {
        const fixed = new Map(accounts.map((account) => [account.wabaId + ":" + account.phoneNumberId, account]));
        for (const account of await this.managed.routes(metaWebhookRouteKeys(source))) {
          const current = fixed.get(account.wabaId + ":" + account.phoneNumberId);
          if (current && (
            current.tenantId !== account.tenantId || current.applicationId !== account.applicationId ||
            current.connectionId !== account.connectionId
          )) fail(409, "META_ROUTE_OWNERSHIP_CONFLICT");
          fixed.set(account.wabaId + ":" + account.phoneNumberId, account);
        }
        accounts.splice(0, accounts.length, ...fixed.values());
      }
      items = routeMetaWebhook(source, accounts);
      const exact = routeMetaWebhook(parseMetaWebhook(text), accounts);
      for (const [index, item] of items.entries()) {
        const event = (parseJson(exact[index]!.record) as JsonObject).event as JsonObject;
        if (event.type === "order" && event.order && typeof event.order === "object" && !isNumeric(event.order) &&
          !Array.isArray(event.order) && Array.isArray(event.order.product_items)) {
          item.submittedPrices = event.order.product_items.map((product) =>
            product && typeof product === "object" && !isNumeric(product) && !Array.isArray(product)
              ? product.item_price ?? null : null);
        }
      }
    } catch (error) {
      if (error instanceof ControlRejected) throw error;
      return fail(422, "META_INVALID_PAYLOAD");
    }
    const groups = new Map<string, RoutedMetaWebhookEvent[]>();
    for (const item of items) {
      const group = canonicalJson(item.account);
      const entries = groups.get(group) ?? [];
      entries.push(item);
      groups.set(group, entries);
    }
    const client = await this.pool.connect();
    const retire: (() => void)[] = [];
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout='5s'");
      await client.query("SET LOCAL lock_timeout='2s'");
      const now = this.clock();
      // Consistent asset order also covers batches selecting different phones of one WABA.
      const ordered = [...groups].sort(
        ([, a], [, b]) =>
          a[0]!.account.wabaId.localeCompare(b[0]!.account.wabaId) ||
          a[0]!.account.phoneNumberId.localeCompare(
            b[0]!.account.phoneNumberId,
          ),
      );
      for (const [route, events] of ordered) {
        const account = events[0]!.account;
        const scope = [
          this.appSlot,
          account.tenantId,
          account.applicationId,
          account.connectionId,
        ];
        const { receiveOnly } = await this.account(client, account, now);
        await client.query(
          `INSERT INTO servinexa_meta_webhook_accounts(app_id,waba_id,tenant_id)
           VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,
          [this.config.appId, account.wabaId, account.tenantId],
        );
        const business = (
          await client.query<{ tenant_id: string }>(
            "SELECT tenant_id FROM servinexa_meta_webhook_accounts WHERE app_id=$1 AND waba_id=$2 FOR SHARE",
            [this.config.appId, account.wabaId],
          )
        ).rows[0];
        if (business?.tenant_id !== account.tenantId)
          fail(409, "META_ACCOUNT_OWNERSHIP_CONFLICT");
        const asset = [
          this.config.appId,
          account.wabaId,
          account.phoneNumberId,
        ];
        await client.query(
          `INSERT INTO servinexa_meta_webhook_routes(app_id,waba_id,phone_number_id,tenant_id,application_id,connection_id)
           VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
          [
            ...asset,
            account.tenantId,
            account.applicationId,
            account.connectionId,
          ],
        );
        const owner = (
          await client.query<{
            tenant_id: string;
            application_id: string;
            connection_id: string;
          }>(
            `SELECT tenant_id,application_id,connection_id FROM servinexa_meta_webhook_routes
             WHERE app_id=$1 AND waba_id=$2 AND phone_number_id=$3 FOR SHARE`,
            asset,
          )
        ).rows[0];
        const resolved = owner && this.routePolicy
          ? await this.routePolicy.route(client, {
              appSlot: this.appSlot,
              appId: this.config.appId,
              wabaId: account.wabaId,
              phoneNumberId: account.phoneNumberId,
            }, owner)
          : { owner, previous: undefined };
        if (
          resolved.owner?.tenant_id !== account.tenantId ||
          resolved.owner.application_id !== account.applicationId ||
          resolved.owner.connection_id !== account.connectionId ||
          (resolved.previous && resolved.previous.tenantId !== account.tenantId)
        )
          fail(409, "META_ACCOUNT_OWNERSHIP_CONFLICT");
        await client.query(
          `INSERT INTO servinexa_meta_webhook_budgets(app_slot,tenant_id,application_id,connection_id)
           VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
          scope,
        );
        await client.query(
          `SELECT events FROM servinexa_meta_webhook_budgets
           WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 FOR UPDATE`,
          scope,
        );
        const routeDigest = this.protection.identify(
          "webhook-ingress.route.v1",
          this.config.appId + ":" + route,
        );
        for (const event of events) {
          const eventKey = this.protection.identify(
            "webhook-ingress.event.v1",
            canonicalJson([
              ...scope,
              this.config.appId,
              account.wabaId,
              account.phoneNumberId,
              event.identity,
            ]),
          );
          const digest = this.protection.identify(
            "webhook-ingress.content.v1",
            event.record,
          );
          if (resolved.previous) {
            const old = resolved.previous;
            const oldScope = [
              this.appSlot, old.tenantId, old.applicationId, old.connectionId,
            ];
            const oldKey = this.protection.identify(
              "webhook-ingress.event.v1",
              canonicalJson([
                ...oldScope, this.config.appId, old.wabaId, old.phoneNumberId,
                event.identity,
              ]),
            );
            const previousSource = (await client.query<{
              content_digest: string; payload: string;
            }>(
              `SELECT content_digest,payload FROM servinexa_meta_webhook_inbox
               WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND event_key=$5`,
              [...oldScope, oldKey],
            )).rows[0];
            if (previousSource) {
              this.assertReplay(previousSource, digest, oldScope, oldKey, event);
              continue;
            }
          }
          const previous = (
            await client.query<{
              content_digest: string;
              route_digest: string;
              payload: string;
            }>(
              `SELECT content_digest,route_digest,payload FROM servinexa_meta_webhook_inbox
               WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND event_key=$5`,
              [...scope, eventKey],
            )
          ).rows[0];
          if (previous) {
            this.assertReplay(previous, digest, scope, eventKey, event);
            continue;
          }
          const source = { event, eventKey, receivedAt: now };
          const plaintext = canonicalJson({
            app_id: this.config.appId,
            account,
            record: parseJson(event.record),
            ...(event.submittedPrices ? { submitted_prices: event.submittedPrices } : {}),
          });
          let transformed: Awaited<ReturnType<MetaWebhookPreSeal>>;
          try {
            transformed = this.preSeal ? await this.preSeal(client, source, plaintext) : plaintext;
          } catch (error) {
            if (!(error instanceof ControlRejected) || error.code !== "TRANSIENT_INPUT_CAPACITY") throw error;
            transformed = {
              payload: canonicalJson({
                protected_input_dropped: "TRANSIENT_INPUT_CAPACITY",
                submitted_prices_digest: this.protection.identify(
                  "webhook-ingress.submitted-prices.v1", canonicalJson(event.submittedPrices ?? null)),
              }),
              quarantine: true,
            };
          }
          if (typeof transformed !== "string" && transformed.retire) retire.push(transformed.retire);
          const dropped = typeof transformed !== "string" && transformed.quarantine === true;
          const quarantine = event.kind === "unsupported" || dropped;
          const payload = this.protection.seal(
            "webhook-ingress.payload.v1:" + canonicalJson([...scope, eventKey]),
            typeof transformed === "string" ? transformed : transformed.payload,
          );
          const reservation = await client.query(
            `UPDATE servinexa_meta_webhook_budgets SET events=events+1,bytes=bytes+$5
             WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4
             AND events<10000 AND bytes+$5<=67108864 RETURNING events`,
            [...scope, Buffer.byteLength(payload)],
          );
          if (reservation.rowCount !== 1) fail(503, "META_WEBHOOK_INBOX_LIMIT");
          await client.query(
            `INSERT INTO servinexa_meta_webhook_inbox
             (app_slot,tenant_id,application_id,connection_id,event_key,content_digest,route_digest,kind,state,received_at,payload)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
            [
              ...scope,
              eventKey,
              digest,
              routeDigest,
              event.kind,
              quarantine ? "quarantined" : "pending",
              now,
              payload,
            ],
          );
          if (!receiveOnly && !dropped)
            await this.accepted?.(client, { event, eventKey, receivedAt: now });
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      for (const cleanup of retire) cleanup();
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

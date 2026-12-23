import type { Pool, PoolClient } from "pg";
import {
  canonicalJson,
  digest,
  type MetaCommerceSettingsView,
} from "@servinexa/contracts";
import { ControlRejected } from "../application/control-policy.js";
import {
  settingsConfirmation,
  settingsValues,
  type MetaCommerceSettingsPort,
} from "../application/meta-commerce-settings.js";
import type { ProductionAuthorityRecord } from "../application/production.js";
import type { CommerceScope } from "./commerce-checkouts.js";
import { MetaProtection } from "./meta-graph.js";
import { verifyMetaSettingsSchema } from "./meta-workflow-schema.js";

export interface MetaCommerceSettingsAuthority {
  run<T>(
    scope: CommerceScope,
    work: (phone: string, port: MetaCommerceSettingsPort) => Promise<T>,
    validate: (authority: ProductionAuthorityRecord) => Promise<void>,
  ): Promise<T>;
}
type SettingsScope = readonly [string, string, string, string];
type Head = { revision: number; payload: string };
export class MetaCommerceSettingsStore {
  private readonly protection: MetaProtection;
  constructor(
    private readonly pool: Pool,
    key: Uint8Array,
    private readonly clock: () => number,
  ) {
    this.protection = new MetaProtection(key);
  }
  private purpose(scope: SettingsScope) {
    return "meta.commerce.settings.v1:" + canonicalJson(scope);
  }
  private open(scope: SettingsScope, row: Head): MetaCommerceSettingsView {
    const view = this.protection.open<MetaCommerceSettingsView>(
      this.purpose(scope),
      row.payload,
    );
    if (view.revision !== row.revision)
      throw new ControlRejected(409, "META_SETTINGS_REVISION_CONFLICT");
    return view;
  }
  async local(
    client: PoolClient,
    scope: SettingsScope,
  ): Promise<MetaCommerceSettingsView | undefined> {
    if (
      !(
        await client.query(
          "SELECT to_regclass('servinexa_meta_settings_metadata') marker",
        )
      ).rows[0].marker
    )
      return undefined;
    await verifyMetaSettingsSchema(client);
    const row = (
      await client.query<Head>(
        `SELECT revision,payload FROM servinexa_meta_settings_heads
      WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND phone_number_id=$4`,
        [...scope],
      )
    ).rows[0];
    return row ? this.open(scope, row) : undefined;
  }
  private async transaction<T>(
    scope: SettingsScope,
    work: (client: PoolClient) => Promise<T>,
  ) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'",
      );
      await verifyMetaSettingsSchema(client);
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,770631))",
        [canonicalJson(scope.slice(0, 3))],
      );
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  private async save(
    client: PoolClient,
    scope: SettingsScope,
    view: MetaCommerceSettingsView,
  ) {
    await client.query(
      `INSERT INTO servinexa_meta_settings_heads
      (tenant_id,application_id,connection_id,phone_number_id,revision,payload) VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(tenant_id,application_id,connection_id,phone_number_id)
      DO UPDATE SET revision=EXCLUDED.revision,payload=EXCLUDED.payload`,
      [
        ...scope,
        view.revision,
        this.protection.seal(this.purpose(scope), view),
      ],
    );
  }
  async read(
    scope: SettingsScope,
    port: MetaCommerceSettingsPort,
    authorize: (client: PoolClient) => Promise<void>,
  ) {
    const revision = await this.transaction(scope, async (client) => {
      await authorize(client);
      return (await this.local(client, scope))?.revision ?? 0;
    });
    const observed = await port.read();
    if (!settingsValues(observed))
      throw new ControlRejected(502, "META_SETTINGS_PROVIDER_REJECTED");
    return this.transaction(scope, async (client) => {
      await authorize(client);
      const current = await this.local(client, scope);
      if ((current?.revision ?? 0) !== revision)
        throw new ControlRejected(409, "META_SETTINGS_REVISION_CONFLICT");
      // Observations never resolve an uncertain write, even if its values match.
      const view: MetaCommerceSettingsView = {
        ...current,
        revision: (current?.revision ?? 0) + 1,
        observed: {
          is_cart_enabled: observed.is_cart_enabled,
          is_catalog_visible: observed.is_catalog_visible,
        },
        observed_at: this.clock(),
        read_required: current?.update?.state === "unknown",
      };
      await this.save(client, scope, view);
      return view;
    });
  }
  async update(
    scope: SettingsScope,
    actor: string,
    input: unknown,
    port: MetaCommerceSettingsPort,
    authorize: (client: PoolClient) => Promise<void>,
  ) {
    const command = settingsConfirmation(input, true);
    const identity = digest({ phone: scope[3], input: command });
    const pending = await this.transaction(scope, async (client) => {
      await authorize(client);
      const prior = (
        await client.query<{ request_digest: string; phone_number_id: string }>(
          `SELECT request_digest,phone_number_id FROM servinexa_meta_settings_operations
        WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND operation_id=$4`,
          [...scope.slice(0, 3), command.request_id],
        )
      ).rows[0];
      if (
        prior &&
        (prior.request_digest !== identity ||
          prior.phone_number_id !== scope[3])
      )
        throw new ControlRejected(409, "META_SETTINGS_OPERATION_CONFLICT");
      const current = await this.local(client, scope);
      if (prior) {
        if (current?.update?.operation_id !== command.request_id)
          throw new ControlRejected(409, "META_SETTINGS_OPERATION_SUPERSEDED");
        return { view: current, send: false };
      }
      if (current?.update?.state === "unknown")
        throw new ControlRejected(409, "META_SETTINGS_OUTCOME_UNKNOWN");
      if (!current?.observed || current.read_required)
        throw new ControlRejected(409, "META_SETTINGS_READ_REQUIRED");
      if (current.revision !== command.expected_revision)
        throw new ControlRejected(409, "META_SETTINGS_REVISION_CONFLICT");
      const count =
        (
          await client.query(
            `SELECT 1 FROM servinexa_meta_settings_operations
        WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND created_at>=$4 LIMIT 32`,
            [...scope.slice(0, 3), this.clock() - 60],
          )
        ).rowCount ?? 0;
      if (count >= 32)
        throw new ControlRejected(429, "META_SETTINGS_RATE_LIMIT");
      const view: MetaCommerceSettingsView = {
        ...current,
        revision: current.revision + 1,
        read_required: true,
        update: {
          operation_id: command.request_id,
          state: "unknown",
          is_cart_enabled: command.is_cart_enabled,
          is_catalog_visible: command.is_catalog_visible,
        },
      };
      await this.save(client, scope, view);
      await client.query(
        `INSERT INTO servinexa_meta_settings_operations
        (tenant_id,application_id,connection_id,phone_number_id,operation_id,request_digest,state,actor_id,created_at)
        VALUES($1,$2,$3,$4,$5,$6,'unknown',$7,$8)`,
        [...scope, command.request_id, identity, actor, this.clock()],
      );
      return { view, send: true };
    });
    if (!pending.send) return pending.view;
    let state: Awaited<ReturnType<MetaCommerceSettingsPort["update"]>>;
    try {
      state = await port.update({
        is_cart_enabled: command.is_cart_enabled,
        is_catalog_visible: command.is_catalog_visible,
      });
    } catch {
      return pending.view;
    }
    if (state !== "accepted" && state !== "not_sent") return pending.view;
    return this.transaction(scope, async (client) => {
      const current = await this.local(client, scope);
      if (
        current?.update?.operation_id !== command.request_id ||
        current.update.state !== "unknown"
      )
        throw new ControlRejected(409, "META_SETTINGS_REVISION_CONFLICT");
      const view: MetaCommerceSettingsView = {
        ...current,
        revision: current.revision + 1,
        read_required: true,
        update: { ...current.update, state },
      };
      await client.query(
        `UPDATE servinexa_meta_settings_operations SET state=$5 WHERE tenant_id=$1
        AND application_id=$2 AND connection_id=$3 AND operation_id=$4 AND state='unknown'`,
        [...scope.slice(0, 3), command.request_id, state],
      );
      await this.save(client, scope, view);
      return view;
    });
  }
}

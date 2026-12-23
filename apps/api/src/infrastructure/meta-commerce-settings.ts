import type { Pool, PoolClient } from "pg";
import {
  canonicalJson,
  digest,
  type MetaCommerceSettingsView,
  type MetaCommerceSettingsContext,
  type MetaCommerceSettingsInput,
  type MetaCommerceSettingsPatch,
  type MetaCommerceSettingsHistoryPage,
  type MetaCommerceSettingsHistoryEntry,
  type MetaCommerceSettingsObservationHistoryEntry,
  type MetaCommerceSettingsObservationHistoryPage,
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
import {
  verifyMetaSettingsSchema,
  verifyMetaSettingsCommandsSchema,
} from "./meta-workflow-schema.js";

export interface MetaCommerceSettingsAuthority {
  run<T>(
    scope: CommerceScope,
    work: (phone: string, port: MetaCommerceSettingsPort) => Promise<T>,
    validate: (authority: ProductionAuthorityRecord) => Promise<void>,
  ): Promise<T>;
}
type SettingsScope = readonly [string, string, string, string];
type Head = { revision: number; payload: string };
type StoredView = Omit<MetaCommerceSettingsView, "context"> & {
  context?: MetaCommerceSettingsContext;
};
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
  private open(scope: SettingsScope, row: Head): StoredView {
    const view = this.protection.open<StoredView>(
      this.purpose(scope),
      row.payload,
    );
    if (view.revision !== row.revision)
      throw new ControlRejected(409, "META_SETTINGS_REVISION_CONFLICT");
    return view;
  }
  present(
    view: StoredView | undefined,
    context: MetaCommerceSettingsContext,
  ): MetaCommerceSettingsView | undefined {
    if (!view) return undefined;
    if (canonicalJson(view.context ?? null) === canonicalJson(context))
      return view as MetaCommerceSettingsView;
    const result = {
      ...view,
      context: view.context ?? context,
      read_required: true,
    };
    delete result.observed;
    delete result.observed_at;
    delete result.observed_revision;
    return result;
  }
  async local(
    client: PoolClient,
    scope: SettingsScope,
  ): Promise<StoredView | undefined> {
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
      await verifyMetaSettingsCommandsSchema(client);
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
    context: MetaCommerceSettingsContext,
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
        context,
        revision: (current?.revision ?? 0) + 1,
        observed: {
          is_cart_enabled: observed.is_cart_enabled,
          is_catalog_visible: observed.is_catalog_visible,
        },
        observed_at: this.clock(),
        observed_revision: (current?.revision ?? 0) + 1,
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
    context: MetaCommerceSettingsContext,
  ) {
    const command = structuredClone(settingsConfirmation(input, true));
    if (
      command.context.phone_number_id !== scope[3] ||
      canonicalJson(command.context) !== canonicalJson(context)
    )
      throw new ControlRejected(409, "META_SETTINGS_CONTEXT_CONFLICT");
    const patch = Object.fromEntries(
      Object.entries(command).filter(([key]) =>
        ["is_cart_enabled", "is_catalog_visible"].includes(key),
      ),
    ) as MetaCommerceSettingsPatch;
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
        return { view: this.present(current, context)!, send: false };
      }
      if (current?.update?.state === "unknown")
        throw new ControlRejected(409, "META_SETTINGS_OUTCOME_UNKNOWN");
      if (
        !current?.observed ||
        current.read_required ||
        canonicalJson(current.context ?? null) !== canonicalJson(context)
      )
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
        context,
        revision: current.revision + 1,
        read_required: true,
        update: {
          operation_id: command.request_id,
          state: "unknown",
          ...patch,
        },
      };
      await this.save(client, scope, view);
      await client.query(
        `INSERT INTO servinexa_meta_settings_operations
        (tenant_id,application_id,connection_id,phone_number_id,operation_id,request_digest,state,actor_id,created_at)
        VALUES($1,$2,$3,$4,$5,$6,'unknown',$7,$8)`,
        [...scope, command.request_id, identity, actor, this.clock()],
      );
      await client.query(
        `INSERT INTO servinexa_meta_settings_commands
        (tenant_id,application_id,connection_id,operation_id,payload) VALUES($1,$2,$3,$4,$5)`,
        [
          ...scope.slice(0, 3),
          command.request_id,
          this.protection.seal(
            "meta.commerce.settings.command.v1:" +
              canonicalJson([...scope.slice(0, 3), command.request_id]),
            command,
          ),
        ],
      );
      return { view, send: true };
    });
    if (!pending.send) return pending.view;
    let state: Awaited<ReturnType<MetaCommerceSettingsPort["update"]>>;
    try {
      state = await port.update(patch);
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
        context,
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
  private pagination(
    query: Record<string, unknown> = {},
    allowedSort = "created_at",
    defaultOrder = "desc",
  ) {
    const limit = query.limit === undefined ? 25 : Number(query.limit);
    const offset = query.offset === undefined ? 0 : Number(query.offset);
    const sort = query.sort ?? allowedSort,
      order = query.order ?? defaultOrder;
    if (
      Object.keys(query).some(
        (key) => !["limit", "offset", "sort", "order"].includes(key),
      ) ||
      (query.limit !== undefined &&
        (typeof query.limit !== "string" ||
          !/^(?:10|25|50|100)$/.test(query.limit))) ||
      (query.offset !== undefined &&
        (typeof query.offset !== "string" ||
          !/^(?:0|[1-9][0-9]{0,6})$/.test(query.offset))) ||
      ![10, 25, 50, 100].includes(limit) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 1000000 ||
      sort !== allowedSort ||
      !["asc", "desc"].includes(order as string)
    )
      throw new ControlRejected(422, "INVALID_PAGINATION");
    return { limit, offset, order };
  }
  async history(
    client: PoolClient,
    scope: CommerceScope,
    query: Record<string, unknown> = {},
  ): Promise<MetaCommerceSettingsHistoryPage> {
    const { limit, offset, order } = this.pagination(query);
    if (
      !(
        await client.query(
          "SELECT to_regclass('servinexa_meta_settings_metadata') marker",
        )
      ).rows[0].marker
    )
      return { items: [], total: 0 };
    await verifyMetaSettingsSchema(client);
    const commands = !!(
      await client.query(
        "SELECT to_regclass('servinexa_meta_settings_commands_metadata') marker",
      )
    ).rows[0].marker;
    if (commands) await verifyMetaSettingsCommandsSchema(client);
    type HistoryRow = {
      operation_id: string;
      phone_number_id: string;
      actor_id: string;
      created_at: number;
      state: MetaCommerceSettingsHistoryEntry["state"];
      request_digest: string;
      payload: string | null;
    };
    const result = (
      await client.query<{ total: string; items: HistoryRow[] }>(
        `WITH page AS (
      SELECT o.operation_id,o.phone_number_id,o.actor_id,o.created_at,o.state,o.request_digest,
      ${commands ? "c.payload" : "NULL::text payload"} FROM servinexa_meta_settings_operations o
      ${commands ? `LEFT JOIN servinexa_meta_settings_commands c USING(tenant_id,application_id,connection_id,operation_id)` : ""}
      WHERE o.tenant_id=$1 AND o.application_id=$2 AND o.connection_id=$3
      ORDER BY o.created_at ${order === "asc" ? "ASC" : "DESC"},o.operation_id ${order === "asc" ? "ASC" : "DESC"}
      LIMIT $4 OFFSET $5)
      SELECT (SELECT count(*)::text FROM servinexa_meta_settings_operations
        WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3) total,
        COALESCE((SELECT jsonb_agg(to_jsonb(page) ORDER BY created_at ${order === "asc" ? "ASC" : "DESC"},
          operation_id ${order === "asc" ? "ASC" : "DESC"}) FROM page),'[]'::jsonb) items`,
        [...scope, limit, offset],
      )
    ).rows[0]!;
    const items = result.items.map((row): MetaCommerceSettingsHistoryEntry => {
      const command = row.payload
        ? this.protection.open<MetaCommerceSettingsInput>(
            "meta.commerce.settings.command.v1:" +
              canonicalJson([...scope, row.operation_id]),
            row.payload,
          )
        : null;
      if (
        command &&
        (command.request_id !== row.operation_id ||
          command.context.phone_number_id !== row.phone_number_id ||
          digest({ phone: row.phone_number_id, input: command }) !==
            row.request_digest)
      )
        throw new ControlRejected(503, "META_SETTINGS_HISTORY_INVALID");
      return {
        operation_id: row.operation_id,
        phone_number_id: row.phone_number_id,
        provider_revision: command?.context.provider_revision ?? null,
        command,
        actor_id: row.actor_id,
        created_at: Number(row.created_at),
        state: row.state,
      };
    });
    return { items, total: Number(result.total) };
  }
  async observations(
    client: PoolClient,
    scope: CommerceScope,
    query: Record<string, unknown> = {},
  ): Promise<MetaCommerceSettingsObservationHistoryPage> {
    const { limit, offset, order } = this.pagination(
      query,
      "phone_number_id",
      "asc",
    );
    if (
      !(
        await client.query(
          "SELECT to_regclass('servinexa_meta_settings_metadata') marker",
        )
      ).rows[0].marker
    )
      return { items: [], total: 0 };
    await verifyMetaSettingsSchema(client);
    type ObservationRow = Head & { phone_number_id: string };
    const direction = order === "asc" ? "ASC" : "DESC";
    const result = (
      await client.query<{ total: string; items: ObservationRow[] }>(
        `WITH page AS (
      SELECT phone_number_id,revision,payload FROM servinexa_meta_settings_heads
      WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3
      ORDER BY phone_number_id ${direction} LIMIT $4 OFFSET $5)
      SELECT (SELECT count(*)::text FROM servinexa_meta_settings_heads
        WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3) total,
        COALESCE((SELECT jsonb_agg(to_jsonb(page) ORDER BY phone_number_id ${direction}) FROM page),'[]'::jsonb) items`,
        [...scope, limit, offset],
      )
    ).rows[0]!;
    const items = result.items.map(
      (row): MetaCommerceSettingsObservationHistoryEntry => {
        const view = this.open([...scope, row.phone_number_id], row);
        if (
          view.context &&
          view.context.phone_number_id !== row.phone_number_id
        )
          throw new ControlRejected(503, "META_SETTINGS_HISTORY_INVALID");
        return {
          phone_number_id: row.phone_number_id,
          provider_revision: view.context?.provider_revision ?? null,
          revision: view.revision,
          observed_revision: view.observed_revision ?? null,
          observed: view.observed ?? null,
          observed_at: view.observed_at ?? null,
          read_required: view.read_required ?? true,
          update: view.update ?? null,
        };
      },
    );
    return { items, total: Number(result.total) };
  }
}

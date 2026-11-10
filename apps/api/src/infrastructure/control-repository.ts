import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import type {
  StudioApplication,
  StudioAudit,
  StudioVersion,
  ChannelBinding,
} from "@servinexa/contracts";
import {
  ControlRejected,
  type ControlRepository,
  type Workspace,
} from "../application/control-plane.js";
import * as schema from "./control-schema.js";

const tables = {
  drafts: schema.studioDrafts,
  versions: schema.studioVersions,
  integrations: schema.connectIntegrations,
  bindings: schema.connectBindings,
  simulations: schema.studioSimulations,
  audit: schema.studioAudit,
};
const decode = <T>(document: string): T => JSON.parse(document) as T;
export class PostgresControlRepository implements ControlRepository {
  readonly #db;
  constructor(pool: Pool) {
    this.#db = drizzle(pool, { schema, logger: false });
  }
  async application(tenant: string, id: string) {
    const rows = await this.#db
      .select({ document: schema.studioApplications.document })
      .from(schema.studioApplications)
      .where(
        and(
          eq(schema.studioApplications.tenant_id, tenant),
          eq(schema.studioApplications.id, id),
        ),
      );
    return rows[0] ? decode<StudioApplication>(rows[0].document) : undefined;
  }
  async tenants() {
    const result = await this.#db.execute<{ id: string; name: string }>(
      sql`SELECT id, name FROM customers ORDER BY name, id`,
    );
    return result.rows;
  }
  async createTenant(id: string, name: string) {
    await this.#db.transaction(async (tx) => {
      await tx.execute(
        sql`INSERT INTO customers(id, name) VALUES (${id}, ${name})`,
      );
      // New tenants must not inherit Python's deployment-managed legacy approval exception.
      await tx.execute(sql`INSERT INTO customer_onboarding(customer_id, profile, status, revision, updated_at)
        VALUES (${id}, ${JSON.stringify({ name, country: "" })}, 'draft', 1, ${Date.now() / 1000})`);
    });
  }
  async applications(tenant: string) {
    const rows = await this.#db
      .select()
      .from(schema.studioApplications)
      .where(eq(schema.studioApplications.tenant_id, tenant));
    return rows
      .map((row) => decode<StudioApplication>(row.document))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }
  async createApplication(app: StudioApplication, audit: StudioAudit) {
    await this.#db.transaction(async (tx) => {
      await tx.insert(schema.studioApplications).values({
        id: app.id,
        tenant_id: app.tenant_id,
        document: JSON.stringify(app),
      });
      await tx.insert(schema.studioAudit).values({
        id: audit.id,
        application_id: app.id,
        document: JSON.stringify(audit),
      });
    });
  }
  async workspace<T>(
    tenant: string,
    id: string,
    work: (workspace: Workspace) => T | Promise<T>,
  ): Promise<T> {
    return this.#db
      .transaction(
        async (tx) => {
          const row = (
            await tx
              .select()
              .from(schema.studioApplications)
              .where(
                and(
                  eq(schema.studioApplications.id, id),
                  eq(schema.studioApplications.tenant_id, tenant),
                ),
              )
              .for("update")
          )[0];
          if (!row) throw new ControlRejected(404, "NOT_FOUND");
          const workspace: Workspace = {
            app: decode(row.document),
            drafts: [],
            versions: [],
            integrations: [],
            bindings: [],
            simulations: [],
            audit: [],
          };
          const before = new Map<string, string>();
          for (const [kind, table] of Object.entries(tables)) {
            const rows = await tx
              .select({ id: table.id, document: table.document })
              .from(table)
              .where(eq(table.application_id, id));
            for (const record of rows)
              before.set(kind + ":" + record.id, record.document);
            Object.assign(workspace, {
              [kind]: rows.map((record) => decode(record.document)).reverse(),
            });
          }
          workspace.versions.sort((a, b) => b.version - a.version);
          workspace.drafts.sort(
            (a, b) => b.created_at - a.created_at || b.id.localeCompare(a.id),
          );
          workspace.audit.sort(
            (a, b) => b.created_at - a.created_at || b.id.localeCompare(a.id),
          );
          workspace.integrations.sort((a, b) => b.revision - a.revision);
          const result = await work(workspace);
          if (JSON.stringify(workspace.app) !== row.document)
            await tx
              .update(schema.studioApplications)
              .set({ document: JSON.stringify(workspace.app) })
              .where(eq(schema.studioApplications.id, id));
          for (const kind of Object.keys(tables) as (keyof typeof tables)[]) {
            const table = tables[kind],
              records = workspace[kind],
              retained = new Set(records.map((record) => record.id));
            for (const record of records) {
              const document = JSON.stringify(record),
                previous = before.get(kind + ":" + record.id);
              if (previous === document) continue;
              if (previous !== undefined) {
                if (
                  kind === "versions" ||
                  kind === "audit" ||
                  kind === "simulations"
                )
                  throw new ControlRejected(409, "IMMUTABLE_RECORD");
                await tx
                  .update(table)
                  .set({ document })
                  .where(
                    and(eq(table.id, record.id), eq(table.application_id, id)),
                  );
              } else if (kind === "versions") {
                const version = record as StudioVersion;
                await tx.insert(schema.studioVersions).values({
                  id: record.id,
                  application_id: id,
                  document,
                  version: version.version,
                  draft_id: version.draft_id,
                });
              } else if (
                kind === "bindings" &&
                (record as ChannelBinding).version_id
              ) {
                const binding = record as ChannelBinding;
                await tx.insert(schema.connectBindings).values({
                  id: record.id,
                  application_id: id,
                  document,
                  tenant_id: workspace.app.tenant_id,
                  service_key: binding.service_key ?? null,
                  version_id: binding.version_id!,
                });
              } else
                await tx
                  .insert(table)
                  .values({ id: record.id, application_id: id, document });
            }
            for (const key of before.keys())
              if (
                key.startsWith(kind + ":") &&
                !retained.has(key.slice(kind.length + 1))
              ) {
                if (kind !== "drafts")
                  throw new ControlRejected(409, "IMMUTABLE_RECORD");
                await tx
                  .delete(table)
                  .where(
                    and(
                      eq(table.id, key.slice(kind.length + 1)),
                      eq(table.application_id, id),
                    ),
                  );
              }
          }
          return result;
        },
        { isolationLevel: "read committed" },
      )
      .catch((error: unknown) => {
        const source = error as { cause?: unknown };
        const failure = (source.cause ?? source) as {
          code?: string;
          constraint?: string;
        };
        if (
          failure.code === "23505" &&
          failure.constraint === "connect_binding_code"
        )
          throw new ControlRejected(409, "USSD_CODE_IN_USE");
        if (failure.code === "23505" && failure.constraint === "connect_binding_account")
          throw new ControlRejected(409, "ACCOUNT_ALREADY_BOUND");
        throw error;
      });
  }
}

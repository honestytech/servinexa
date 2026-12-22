import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import {
  applicationEnvironment,
  parseCapability,
  parseJson,
  type StudioApplication,
  type ConnectIntegration,
  type StudioAudit,
  type StudioVersion,
  type ChannelBinding,
  type StudioDraft,
  type SandboxLimits,
  type SandboxUsage,
} from "@servinexa/contracts";
import {
  ControlRejected,
  type ControlRepository,
  type Workspace,
  type ControlCollection,
} from "../application/control-plane.js";
import * as schema from "./control-schema.js";
import {
  assertSandboxUsage,
  validateSandboxLimits,
  workspaceBytes,
} from "../application/sandbox-limits.js";
import { lockSandboxCounter, saveSandboxCounter } from "./sandbox-usage.js";
import { capabilityContractMetadata, verifyManagedConnectionReads } from "./managed-connection-read-schema.js";
import { mockContractMetadata } from "./mock-response-read-schema.js";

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
  readonly #sandbox;
  readonly #pool;
  constructor(
    pool: Pool,
    sandbox?: { limits: SandboxLimits; clock: () => number },
  ) {
    this.#pool = pool;
    this.#db = drizzle(pool, { schema, logger: false });
    this.#sandbox = sandbox
      ? { ...sandbox, limits: validateSandboxLimits(sandbox.limits) }
      : undefined;
  }
  verifySchema() {
    return verifyManagedConnectionReads(this.#pool);
  }
  async sandboxUsage(tenant: string): Promise<SandboxUsage | null> {
    const policy = this.#sandbox;
    if (!policy) return null;
    return this.#db.transaction(async (tx) => {
      const counter = await lockSandboxCounter(tx, tenant, policy.clock);
      return {
        limits: { ...policy.limits },
        applications: counter.applications,
        preview_starts: counter.preview_starts,
        preview_requests: counter.preview_requests,
        storage_bytes: counter.storage_bytes,
        day_resets_at: counter.day_started_at + 86400,
        minute_resets_at: counter.minute_started_at + 60,
      };
    });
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
  async managedRevision(tenant: string, appId: string, id: string) {
    const table = schema.connectIntegrations;
    const rows = await this.#db.select({document: table.document}).from(table)
      .innerJoin(schema.studioApplications, eq(table.application_id, schema.studioApplications.id))
      .where(and(
        eq(schema.studioApplications.tenant_id, tenant),
        eq(table.application_id, appId), eq(table.id, id),
        sql`${table.document}::json->>'mode'='managed'`,
      )).limit(1);
    return rows[0] ? decode<ConnectIntegration>(rows[0].document) : undefined;
  }
  latestMockResponse(tenant: string, appId: string, capabilityDigest: string) {
    return this.#db.transaction(async (tx) => {
      const apps = schema.studioApplications;
      const app = await tx.select({id: apps.id}).from(apps)
        .where(and(eq(apps.tenant_id, tenant), eq(apps.id, appId))).limit(1);
      if (!app[0]) throw new ControlRejected(404, "NOT_FOUND");
      const metadata = schema.mockContracts, integrations = schema.connectIntegrations;
      const rows = await tx.select({document: integrations.document}).from(metadata)
        .innerJoin(integrations, and(
          eq(integrations.id, metadata.integration_id),
          eq(integrations.application_id, metadata.application_id),
        )).where(and(eq(metadata.application_id, appId), eq(metadata.capability_digest, capabilityDigest)))
        .orderBy(desc(metadata.revision), desc(metadata.integration_id)).limit(1);
      return rows[0] ? decode<ConnectIntegration>(rows[0].document) : null;
    }, {isolationLevel: "repeatable read", accessMode: "read only"});
  }
  managedConnection(
    tenant: string, appId: string, capability: string, version: string, expectedDigest: string,
  ) {
    return this.#db.transaction(async (tx) => {
      const apps = schema.studioApplications;
      const rows = await tx.select({document: apps.document}).from(apps)
        .where(and(eq(apps.tenant_id, tenant), eq(apps.id, appId))).limit(1);
      if (!rows[0]) throw new ControlRejected(404, "NOT_FOUND");
      const workspace: import("../application/managed-connections.js").ManagedConnectionWorkspace = {
        app: decode(rows[0].document), drafts: [], versions: [], integrations: [],
      };
      const metadata = schema.capabilityContracts;
      const identity = and(
        eq(metadata.application_id, appId),
        eq(metadata.capability_id, capability),
        eq(metadata.contract_version, version),
      );
      const saved = await tx.select({capability: metadata.capability}).from(metadata).where(and(
        identity, eq(metadata.capability_digest, expectedDigest),
        inArray(metadata.source_kind, ["draft", "version"]),
      )).limit(1);
      if (saved[0]) workspace.saved_capability = parseCapability(parseJson(saved[0].capability));
      const table = schema.connectIntegrations;
      const where = and(identity, eq(metadata.source_kind, "managed"));
      const records = await tx.select({document: table.document}).from(metadata)
        .innerJoin(table, and(eq(table.id, metadata.source_id), eq(table.application_id, metadata.application_id)))
        .where(where).orderBy(desc(metadata.revision), desc(metadata.source_id)).limit(10);
      workspace.integrations = records.map((row) => decode<ConnectIntegration>(row.document));
      const conflicts = await tx.select({id: metadata.source_id}).from(metadata).where(and(
        where, ne(metadata.capability_digest, expectedDigest),
      )).limit(1);
      workspace.conflicting_contract = conflicts.length > 0;
      return workspace;
    }, {isolationLevel: "repeatable read", accessMode: "read only"});
  }
  collection<K extends ControlCollection>(
    tenant: string, appId: string, kind: K, offset: number, limit: number,
    options: {cursor?: string; summary?: boolean; mode?: "http" | "mock"} = {},
  ) {
    return this.#db.transaction(async tx => {
      const application = (await tx.select({id: schema.studioApplications.id})
        .from(schema.studioApplications).where(and(
          eq(schema.studioApplications.tenant_id, tenant),
          eq(schema.studioApplications.id, appId),
        )))[0];
      if (!application) throw new ControlRejected(404, "NOT_FOUND");
      const table = tables[kind as ControlCollection];
      const where = and(eq(table.application_id, appId),
        kind === "integrations"
          ? options.mode
            ? sql`${table.document}::json->>'mode'=${options.mode}`
            : sql`${table.document}::json->>'mode' IN ('http','mock')`
          : undefined);
      const total = (await tx.select({total: sql<number>`count(*)::int`})
        .from(table).where(where))[0]!.total;
      if (kind === "bindings") {
        let cursor: {version: number; id: string} | undefined;
        if (options.cursor) {
          try {
            cursor = JSON.parse(Buffer.from(options.cursor, "base64url").toString("utf8"));
            if (!cursor || !Number.isSafeInteger(cursor.version) || cursor.version < 0 ||
              typeof cursor.id !== "string" || !/^[a-f0-9]{32}$/.test(cursor.id))
              throw new Error("Invalid cursor");
          } catch { throw new ControlRejected(422, "INVALID_PAGINATION"); }
        }
        const bindings = schema.connectBindings, versions = schema.studioVersions;
        const publicationVersion = sql<number>`COALESCE(${versions.version},0)`;
        const rows = await tx.select({document: bindings.document, version: publicationVersion, id: bindings.id})
          .from(bindings).leftJoin(versions, and(
            eq(bindings.application_id, versions.application_id),
            sql`${versions.id}=COALESCE(${bindings.document}::jsonb->>'version_id',${bindings.version_id})`,
          )).where(and(eq(bindings.application_id, appId), cursor
            ? sql`(${publicationVersion},${bindings.id})<(${cursor.version},${cursor.id})` : undefined))
          .orderBy(desc(publicationVersion), desc(bindings.id)).offset(cursor ? 0 : offset).limit(limit);
        const last = rows.at(-1);
        return {items: rows.map(row => decode<Workspace[K][number]>(row.document)), total, offset, limit,
          ...(last && rows.length === limit && offset + rows.length < total ? {
            next_cursor: Buffer.from(JSON.stringify({version: last.version, id: last.id})).toString("base64url"),
          } : {}),
        };
      }
      const order = kind === "versions" ? desc(schema.studioVersions.version)
        : kind === "drafts" || kind === "audit" ? sql`(${table.document}::jsonb->>'created_at')::double precision DESC`
        : kind === "integrations" ? sql`(${table.document}::json->>'revision')::integer DESC`
        : desc(table.id);
      const rows = await tx.select({document: kind === "versions" && options.summary
        ? sql<string>`json_build_object('id',${table.id},'version',${schema.studioVersions.version})::text` : table.document}).from(table).where(where)
        .orderBy(...(kind === "versions" ? [order] : [order, desc(table.id)])).offset(offset).limit(limit);
      return {items: rows.map(row => decode<Workspace[K][number]>(row.document)), total, offset, limit};
    }, {isolationLevel: "repeatable read", accessMode: "read only"});
  }
  async integrationReferences(tenant: string, appId: string, ids: string[]) {
    if (!ids.length) return [];
    if (ids.length > 64 || ids.some((id) => !/^[a-f0-9]{32}$/.test(id)))
      throw new ControlRejected(422, "INVALID_CONNECTION_IDS");
    const integrations = schema.connectIntegrations;
    return this.#db
      .select({
        id: integrations.id,
        mode: sql<
          ConnectIntegration["mode"]
        >`${integrations.document}::jsonb->>'mode'`,
        capability: sql<string>`${integrations.document}::jsonb->>'capability'`,
      })
      .from(integrations)
      .innerJoin(
        schema.studioApplications,
        eq(integrations.application_id, schema.studioApplications.id),
      )
      .where(
        and(
          eq(schema.studioApplications.tenant_id, tenant),
          eq(integrations.application_id, appId),
          inArray(integrations.id, ids),
        ),
      );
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
  async createApplication(
    app: StudioApplication,
    audit: StudioAudit,
    draft?: StudioDraft,
  ) {
    await this.#db.transaction(async (tx) => {
      const policy =
        applicationEnvironment(app) === "sandbox" ? this.#sandbox : undefined;
      const counter = policy
        ? await lockSandboxCounter(tx, app.tenant_id, policy.clock)
        : undefined;
      const bytes = [app, audit, ...(draft ? [draft] : [])].reduce(
        (total, record) => total + Buffer.byteLength(JSON.stringify(record)),
        0,
      );
      if (counter && policy) {
        if (counter.applications >= policy.limits.applications)
          throw new ControlRejected(429, "SANDBOX_APPLICATION_LIMIT");
        if (counter.storage_bytes + bytes > policy.limits.storage_bytes)
          throw new ControlRejected(429, "SANDBOX_STORAGE_LIMIT");
      }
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
      if (draft)
        await tx.insert(schema.studioDrafts).values({
          id: draft.id,
          application_id: app.id,
          document: JSON.stringify(draft),
        });
      if (draft) {
        const metadata = capabilityContractMetadata(app.id, "drafts", draft);
        if (metadata.length) await tx.insert(schema.capabilityContracts).values(metadata);
      }
      if (counter) {
        counter.applications++;
        counter.storage_bytes += bytes;
        await saveSandboxCounter(tx, app.tenant_id, counter);
      }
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
          const policy = this.#sandbox;
          const candidate = policy
            ? (
                await tx
                  .select({ document: schema.studioApplications.document })
                  .from(schema.studioApplications)
                  .where(
                    and(
                      eq(schema.studioApplications.id, id),
                      eq(schema.studioApplications.tenant_id, tenant),
                    ),
                  )
              )[0]
            : undefined;
          const counter =
            candidate &&
            applicationEnvironment(
              decode<StudioApplication>(candidate.document),
            ) === "sandbox"
              ? await lockSandboxCounter(tx, tenant, policy!.clock)
              : undefined;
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
          workspace.integrations.sort(
            (a, b) => b.revision - a.revision || b.id.localeCompare(a.id),
          );
          const usageBefore = {
            bytes: counter ? workspaceBytes(workspace) : 0,
            drafts: workspace.drafts.filter((draft) => draft.status === "draft")
              .length,
            simulations: workspace.simulations.length,
            audit: workspace.audit.length,
          };
          const result = await work(workspace);
          if (counter && policy) {
            if (applicationEnvironment(workspace.app) !== "sandbox")
              throw new ControlRejected(409, "ENVIRONMENT_MISMATCH");
            const change = assertSandboxUsage(
              policy.limits,
              workspace,
              usageBefore,
              {
                ...counter,
                storage_bytes: counter.storage_bytes - usageBefore.bytes,
              },
            );
            counter.storage_bytes += change.bytes - usageBefore.bytes;
            counter.preview_starts += change.starts;
            counter.preview_requests += change.requests;
            await saveSandboxCounter(tx, tenant, counter);
          }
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
              if (kind === "drafts" || kind === "versions" || kind === "integrations") {
                const metadata = schema.capabilityContracts;
                await tx.delete(metadata).where(and(
                  eq(metadata.application_id, id), eq(metadata.source_id, record.id),
                  eq(metadata.source_kind, kind === "drafts" ? "draft" : kind === "versions" ? "version" : "managed"),
                ));
                const entries = capabilityContractMetadata(id, kind, record as StudioDraft | StudioVersion | ConnectIntegration);
                if (entries.length) await tx.insert(metadata).values(entries);
              }
              if (kind === "integrations") {
                await tx.delete(schema.mockContracts).where(and(
                  eq(schema.mockContracts.application_id, id), eq(schema.mockContracts.integration_id, record.id),
                ));
                const metadata = mockContractMetadata(id, record as ConnectIntegration);
                if (metadata) await tx.insert(schema.mockContracts).values(metadata);
              }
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
                await tx.delete(schema.capabilityContracts).where(and(
                  eq(schema.capabilityContracts.application_id, id),
                  eq(schema.capabilityContracts.source_kind, "draft"),
                  eq(schema.capabilityContracts.source_id, key.slice(kind.length + 1)),
                ));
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
          (failure.constraint === "connect_binding_code" ||
            failure.constraint === "connect_binding_local_code")
        )
          throw new ControlRejected(409, "USSD_CODE_IN_USE");
        if (
          failure.code === "23505" &&
          (failure.constraint === "connect_binding_account" ||
            failure.constraint === "connect_binding_account_version")
        )
          throw new ControlRejected(409, "ACCOUNT_ALREADY_BOUND");
        throw error;
      });
  }
}

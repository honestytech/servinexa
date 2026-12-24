import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PoolClient } from "pg";
import { provisionMockResponseReads, verifyMockResponseReads } from "./mock-response-read-schema.ts";
import {
  canonicalJson,
  digest,
  parseCapability,
  parseJson,
  type ConnectIntegration,
  type StudioDraft,
  type StudioVersion,
} from "@servinexa/contracts";

export function capabilityContractMetadata(
  application: string,
  kind: "drafts" | "versions" | "integrations",
  record: StudioDraft | StudioVersion | ConnectIntegration,
) {
  const capabilities =
    kind === "integrations"
      ? (record as ConnectIntegration).mode === "managed"
        ? [
            parseCapability(
              parseJson((record as ConnectIntegration).capability),
            ),
          ]
        : []
      : (record as StudioDraft | StudioVersion).capabilities === undefined
        ? []
        : (
            parseJson(
              (record as StudioDraft | StudioVersion).capabilities,
            ) as unknown[]
          ).map(parseCapability);
  return capabilities.map((capability) => ({
    application_id: application,
    source_kind:
      kind === "drafts" ? "draft" : kind === "versions" ? "version" : "managed",
    source_id: record.id,
    capability_id: capability.id,
    contract_version: capability.contract_version,
    capability_digest: digest(capability),
    capability: canonicalJson(capability, false),
    revision:
      kind === "integrations" ? (record as ConnectIntegration).revision : 0,
  }));
}

export async function verifyManagedConnectionReads(
  client: Pick<PoolClient, "query">,
) {
  const source = readFileSync(
    new URL(
      "../../migrations/scoped-production/0012_managed_connection_reads.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const expected = createHash("sha256").update(source).digest("hex");
  const metadata = await client.query(
    "SELECT digest FROM servinexa_managed_connection_reads_metadata",
  );
  if (metadata.rows.length !== 1 || metadata.rows[0].digest !== expected)
    throw new Error("Managed connection read schema mismatch");
  await client.query(
    "SELECT application_id,source_kind,source_id,capability_id,contract_version,capability_digest,capability,revision FROM studio_capability_contracts LIMIT 0",
  );
  await verifyMockResponseReads(client);
}

/** Explicit provisioning only. The caller owns the transaction and rollback. */
export async function provisionManagedConnectionReads(
  client: Pick<PoolClient, "query">,
) {
  const source = readFileSync(
    new URL(
      "../../migrations/scoped-production/0012_managed_connection_reads.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const expected = createHash("sha256").update(source).digest("hex");
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('managed.connection.reads.schema',770621))",
  );
  const marker = await client.query(
    "SELECT to_regclass('servinexa_managed_connection_reads_metadata') AS name",
  );
  if (marker.rows[0].name) {
    const metadata = await client.query(
      "SELECT digest FROM servinexa_managed_connection_reads_metadata",
    );
    if (metadata.rows.length !== 1 || metadata.rows[0].digest !== expected)
      throw new Error("Managed connection read schema mismatch");
    await provisionMockResponseReads(client);
    return;
  }
  // Freeze legacy sources until the lossless backfill and readiness marker commit together.
  await client.query(
    "LOCK TABLE studio_drafts,studio_versions,connect_integrations IN SHARE ROW EXCLUSIVE MODE",
  );
  await client.query(source);
  for (const [kind, table] of [
    ["drafts", "studio_drafts"],
    ["versions", "studio_versions"],
    ["integrations", "connect_integrations"],
  ] as const) {
    let cursor = "";
    while (true) {
      const batch = await client.query<{
        id: string;
        application_id: string;
        document: string;
      }>(
        `SELECT id,application_id,document FROM ${table} WHERE id>$1 ORDER BY id LIMIT 64`,
        [cursor],
      );
      for (const item of batch.rows) {
        const rows = capabilityContractMetadata(
          item.application_id,
          kind,
          JSON.parse(item.document),
        );
        if (rows.length)
          await client.query(
            `INSERT INTO studio_capability_contracts
             SELECT * FROM json_populate_recordset(NULL::studio_capability_contracts,$1::json)`,
            [JSON.stringify(rows)],
          );
      }
      if (batch.rows.length < 64) break;
      cursor = batch.rows.at(-1)!.id;
    }
  }
  await client.query(
    "INSERT INTO servinexa_managed_connection_reads_metadata VALUES(true,$1)",
    [expected],
  );
  await provisionMockResponseReads(client);
}

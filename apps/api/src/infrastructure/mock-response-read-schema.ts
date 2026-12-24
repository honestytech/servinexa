import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PoolClient } from "pg";
import { digest, parseCapability, parseJson, type ConnectIntegration } from "@servinexa/contracts";

const migration = () => readFileSync(new URL(
  "../../migrations/scoped-production/0013_mock_response_reads.sql", import.meta.url,
), "utf8");
const migrationDigest = (source = migration()) => createHash("sha256").update(source).digest("hex");

export function mockContractMetadata(application: string, record: ConnectIntegration) {
  if (record.mode !== "mock") return undefined;
  if (!Number.isSafeInteger(record.revision) || record.revision < 1 || record.revision > 2147483647)
    throw new Error("Invalid mock integration revision");
  return {
    application_id: application, integration_id: record.id,
    capability_digest: digest(parseCapability(parseJson(record.capability))),
    revision: record.revision,
  };
}

export async function verifyMockResponseReads(client: Pick<PoolClient, "query">) {
  const marker = await client.query("SELECT digest FROM servinexa_mock_response_reads_metadata");
  if (marker.rows.length !== 1 || marker.rows[0].digest !== migrationDigest())
    throw new Error("Mock response read schema mismatch");
  await client.query("SELECT application_id,integration_id,capability_digest,revision FROM connect_mock_contracts LIMIT 0");
  const index = await client.query(
    "SELECT indisvalid AND indisready AS ready FROM pg_index WHERE indexrelid=to_regclass('connect_mock_contract_latest')",
  );
  if (index.rows.length !== 1 || index.rows[0].ready !== true)
    throw new Error("Mock response read index unavailable");
}

/** Explicit provisioning only; the caller owns the transaction and rollback. */
export async function provisionMockResponseReads(client: Pick<PoolClient, "query">) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('mock.response.reads.schema',770621))");
  const marker = await client.query("SELECT to_regclass('servinexa_mock_response_reads_metadata') AS name");
  if (marker.rows[0].name) {
    await verifyMockResponseReads(client);
    return;
  }
  await client.query("LOCK TABLE connect_integrations IN SHARE ROW EXCLUSIVE MODE");
  const source = migration();
  await client.query(source);
  let cursor = "";
  while (true) {
    const batch = await client.query<{id: string; application_id: string; document: string}>(
      "SELECT id,application_id,document FROM connect_integrations WHERE id>$1 ORDER BY id LIMIT 64", [cursor],
    );
    const rows = batch.rows.flatMap((item) => {
      const metadata = mockContractMetadata(item.application_id, JSON.parse(item.document));
      if (metadata && metadata.integration_id !== item.id)
        throw new Error("Mock integration identity mismatch");
      return metadata ? [metadata] : [];
    });
    if (rows.length)
      await client.query(
        "INSERT INTO connect_mock_contracts SELECT * FROM json_populate_recordset(NULL::connect_mock_contracts,$1::json)",
        [JSON.stringify(rows)],
      );
    if (batch.rows.length < 64) break;
    cursor = batch.rows.at(-1)!.id;
  }
  await client.query("INSERT INTO servinexa_mock_response_reads_metadata VALUES(true,$1)", [migrationDigest(source)]);
  await verifyMockResponseReads(client);
}

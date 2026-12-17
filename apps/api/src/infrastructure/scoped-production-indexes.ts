import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import { ControlRejected } from "../application/control-policy.js";

const indexes: {
  table: string; name: string; columns: readonly string[]; predicate: string | null;
}[] = [
  {table: "servinexa_meta_workflow_queue", name: "servinexa_meta_workflow_queue_workspace_pending",
    columns: ["tenant_id"], predicate: "(state = 'pending'::text)"},
  {table: "servinexa_meta_workflow_outbox", name: "servinexa_meta_workflow_outbox_workspace_queued",
    columns: ["tenant_id"], predicate: "(state = 'queued'::text)"},
  {table: "servinexa_managed_meta_bindings", name: "servinexa_managed_meta_bindings_workspace",
    columns: ["tenant_id", "app_slot", "application_id", "connection_id"], predicate: null},
  {table: "servinexa_managed_meta_work", name: "servinexa_managed_meta_work_workspace",
    columns: ["tenant_id"], predicate: null},
  {table: "servinexa_meta_workflow_queue", name: "servinexa_meta_workflow_queue_peer_recovery",
    columns: ["app_slot", "tenant_id", "application_id", "connection_id", "peer_hash", "event_key"],
    predicate: "((state = 'blocked'::text) AND (code = 'NATIVE_WHATSAPP_RECOVERY_REQUIRED'::text))"},
  {table: "servinexa_meta_workflow_outbox", name: "servinexa_meta_workflow_outbox_peer_unresolved",
    columns: ["app_slot", "tenant_id", "application_id", "connection_id", "peer_hash"],
    predicate: "(state = ANY (ARRAY['queued'::text, 'unknown'::text]))"},
];

export async function verifyProductionWorkspaceIndexes(pool: Pick<Pool, "query">) {
  for (const index of indexes) {
    const row = (await pool.query(
      `SELECT t.target::text target,i.indisvalid,i.indisready,i.indisunique,i.indnkeyatts,i.indnatts,
         am.amname,pg_get_expr(i.indpred,i.indrelid) predicate,
         ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum,ordinal)
           JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum ORDER BY k.ordinal) columns
       FROM (SELECT to_regclass($1) target,to_regclass($2) candidate) t
       LEFT JOIN pg_index i ON i.indrelid=t.target AND i.indexrelid=t.candidate
       LEFT JOIN pg_class c ON c.oid=i.indexrelid LEFT JOIN pg_am am ON am.oid=c.relam`,
      [index.table, index.name],
    )).rows[0];
    if (!row.target) continue;
    if (!row.indisvalid || !row.indisready || row.indisunique || row.amname !== "btree" ||
      row.indnkeyatts !== index.columns.length || row.indnatts !== index.columns.length ||
      JSON.stringify(row.columns) !== JSON.stringify(index.columns) || row.predicate !== index.predicate)
      throw new ControlRejected(503, "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED");
  }
}

// Called only inside an explicitly approved schema-provisioning transaction.
export async function lockProductionWorkspaceSchema(client: Pick<Pool, "query">) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('production.workspace.indexes',770621))");
}
export async function provisionProductionWorkspaceIndexes(client: Pick<Pool, "query">) {
  await lockProductionWorkspaceSchema(client);
  await client.query(readFileSync(
    new URL("../../migrations/scoped-production/0004_workspace_transport_indexes.sql", import.meta.url), "utf8",
  ));
  await verifyProductionWorkspaceIndexes(client);
}

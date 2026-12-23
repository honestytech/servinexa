import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import { ControlRejected } from "../application/control-policy.js";
import { advisoryLockId } from "./postgres-journal.js";
import { lockProductionWorkspaceSchema, provisionProductionWorkspaceIndexes } from "./scoped-production-indexes.js";
import type { MetaWorkflowConnection } from "../config/meta-workflow.js";

const migration = () =>
  readFileSync(
    new URL(
      "../../migrations/meta-workflow/0001_studio_execution.sql",
      import.meta.url,
    ),
    "utf8",
  );
const digests = (key: Uint8Array) => ({
  schema: createHash("sha256").update(migration()).digest("hex"),
  key: createHash("sha256")
    .update("meta.workflow.v1\0")
    .update(key)
    .digest("hex"),
});
const inputAuthorityMigration = () => readFileSync(
  new URL("../../migrations/meta-workflow/0002_input_authority.sql", import.meta.url), "utf8",
);
const commerceMigration = () => readFileSync(
  new URL("../../migrations/meta-workflow/0003_commerce_requests.sql", import.meta.url), "utf8",
);
const checkoutMigration = () => readFileSync(
  new URL("../../migrations/meta-workflow/0004_checkout.sql", import.meta.url), "utf8",
);
const stockMigration = () => readFileSync(
  new URL("../../migrations/meta-workflow/0005_meta_stock.sql", import.meta.url), "utf8",
);
const settingsMigration = () => readFileSync(
  new URL("../../migrations/meta-workflow/0006_commerce_settings.sql", import.meta.url), "utf8",
);
const settingsCommandsMigration = () => readFileSync(
  new URL("../../migrations/meta-workflow/0007_commerce_settings_commands.sql", import.meta.url), "utf8",
);
export async function verifyMetaSettingsCommandsSchema(pool: Pick<Pool, "query">) {
  const rows = (await pool.query("SELECT digest FROM servinexa_meta_settings_commands_metadata WHERE singleton=true")).rows;
  if (rows.length !== 1 || rows[0].digest !== createHash("sha256").update(settingsCommandsMigration()).digest("hex"))
    throw new ControlRejected(503, "META_SETTINGS_SCHEMA_NOT_APPROVED");
  await pool.query("SELECT operation_id,payload FROM servinexa_meta_settings_commands LIMIT 0");
}
export async function verifyMetaSettingsSchema(pool: Pick<Pool, "query">) {
  const rows = (await pool.query("SELECT digest FROM servinexa_meta_settings_metadata WHERE singleton=true")).rows;
  if (rows.length !== 1 || rows[0].digest !== createHash("sha256").update(settingsMigration()).digest("hex"))
    throw new ControlRejected(503, "META_SETTINGS_SCHEMA_NOT_APPROVED");
  await pool.query("SELECT payload,revision FROM servinexa_meta_settings_heads LIMIT 0");
  await pool.query("SELECT request_digest,state FROM servinexa_meta_settings_operations LIMIT 0");
}
export async function verifyMetaStockSchema(pool: Pick<Pool,"query">) {
  const rows=(await pool.query("SELECT digest FROM servinexa_meta_stock_metadata WHERE singleton=true")).rows;
  if(rows.length!==1 || rows[0].digest!==createHash("sha256").update(stockMigration()).digest("hex"))
    throw new ControlRejected(503,"META_STOCK_SCHEMA_NOT_APPROVED");
  await pool.query("SELECT payload,revision FROM servinexa_meta_stock_heads LIMIT 0");
  await pool.query("SELECT request_digest,request_payload,state FROM servinexa_meta_stock_operations LIMIT 0");
  await pool.query("SELECT reference,check_id,checked_at FROM servinexa_meta_seller_stock_checks LIMIT 0");
}
export async function verifyCommerceCheckoutSchema(pool: Pick<Pool, "query">) {
  const rows = (await pool.query("SELECT digest FROM servinexa_commerce_checkout_metadata WHERE singleton=true")).rows;
  if(rows.length!==1 || rows[0].digest!==createHash("sha256").update(checkoutMigration()).digest("hex"))
    throw new ControlRejected(503,"COMMERCE_CHECKOUT_SCHEMA_NOT_APPROVED");
  await pool.query("SELECT revision,payload,gateway_digest,operation_count,operation_window FROM servinexa_commerce_checkouts LIMIT 0");
  await pool.query("SELECT operation_id,state,result_digest,request_payload FROM servinexa_commerce_operations LIMIT 0");
}
export async function verifyMetaCommerceSchema(pool: Pick<Pool, "query">) {
  const rows = (await pool.query(
    "SELECT digest FROM servinexa_meta_commerce_metadata WHERE singleton=true",
  )).rows;
  if (rows.length !== 1 || rows[0].digest !== createHash("sha256").update(commerceMigration()).digest("hex"))
    throw new ControlRejected(503, "META_COMMERCE_SCHEMA_NOT_APPROVED");
  await pool.query("SELECT reference,payload,received_at FROM servinexa_meta_commerce_requests LIMIT 0");
}
export async function verifyConfiguredMetaWorkflowSchemas(
  pool: Pick<Pool, "query">,
  key: Uint8Array,
  connections: readonly Pick<MetaWorkflowConnection, "commerce">[],
) {
  await verifyMetaWorkflowSchema(pool, key);
  if (connections.some((item) => item.commerce)) await verifyMetaCommerceSchema(pool);
  if (connections.some((item) => item.commerce?.checkout)) await verifyCommerceCheckoutSchema(pool);
  if (connections.some((item) => item.commerce?.manage_availability)) await verifyMetaStockSchema(pool);
  if (connections.some((item) => item.commerce?.manage_settings)) {
    await verifyMetaSettingsSchema(pool);
    await verifyMetaSettingsCommandsSchema(pool);
  }
}
export async function verifyMetaWorkflowInputAuthority(pool: Pick<Pool, "query">) {
  const tables = (await pool.query(
    `SELECT to_regclass('servinexa_meta_workflow_queue') queue,
       to_regclass('servinexa_meta_workflow_input_authority_metadata') marker`,
  )).rows[0];
  if (!tables.queue) return;
  if (!tables.marker) throw new ControlRejected(503, "META_WORKFLOW_SCHEMA_NOT_APPROVED");
  const rows = (await pool.query(
    "SELECT digest FROM servinexa_meta_workflow_input_authority_metadata WHERE singleton=true",
  )).rows;
  if (rows.length !== 1 || rows[0].digest !== createHash("sha256").update(inputAuthorityMigration()).digest("hex"))
    throw new ControlRejected(503, "META_WORKFLOW_SCHEMA_NOT_APPROVED");
  await pool.query("SELECT input_configuration_digest FROM servinexa_meta_workflow_queue LIMIT 0");
}
export async function provisionMetaWorkflowInputAuthority(client: Pick<Pool, "query">) {
  await lockProductionWorkspaceSchema(client);
  const tables = (await client.query(
    `SELECT to_regclass('servinexa_meta_workflow_queue') queue,
       to_regclass('servinexa_meta_workflow_input_authority_metadata') marker`,
  )).rows[0];
  if (!tables.queue) return;
  if (!tables.marker) {
    const sql = inputAuthorityMigration();
    await client.query(sql);
    await client.query("INSERT INTO servinexa_meta_workflow_input_authority_metadata VALUES(true,$1)", [
      createHash("sha256").update(sql).digest("hex"),
    ]);
  }
  await verifyMetaWorkflowInputAuthority(client);
}
export async function verifyMetaWorkflowSchema(
  pool: Pick<Pool, "query">,
  key: Uint8Array,
) {
  const expected = digests(key);
  const rows = (
    await pool.query(
      "SELECT digest,key_digest FROM servinexa_meta_workflow_metadata WHERE singleton=true",
    )
  ).rows;
  if (
    rows.length !== 1 ||
    rows[0].digest !== expected.schema ||
    rows[0].key_digest !== expected.key
  )
    throw new ControlRejected(503, "META_WORKFLOW_SCHEMA_NOT_APPROVED");
  await pool.query(`SELECT e.payload,e.response,e.claim,e.lease_until,e.abandoned,p.pending_message
    FROM servinexa_meta_workflow_events e JOIN servinexa_meta_workflow_peers p USING(connection_id,peer_hash) LIMIT 0`);
  await pool.query(
    "SELECT app_slot,tenant_id,application_id,connection_id,event_key,scope_digest,state,payload,received_at,provider_id FROM servinexa_meta_workflow_outbox LIMIT 0",
  );
  await pool.query(
    "SELECT app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,state,due_at,code,ordinal FROM servinexa_meta_workflow_queue LIMIT 0",
  );
}
export async function provisionMetaWorkflowSchema(
  pool: Pool,
  key: Uint8Array,
  approval: string,
) {
  if (approval !== "meta-studio-workflow-additive-v1" || key.length !== 32)
    throw new Error(
      "Explicit Meta workflow schema approval and original key required",
    );
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='8s'; SET LOCAL statement_timeout='30s'");
    await lockProductionWorkspaceSchema(client);
    await client.query("SELECT pg_advisory_xact_lock($1)", [
      advisoryLockId("meta.workflow.schema").toString(),
    ]);
    const exists = (
      await client.query(
        "SELECT to_regclass('servinexa_meta_workflow_metadata') marker",
      )
    ).rows[0].marker;
    if (exists) await verifyMetaWorkflowSchema(client, key);
    else {
      await client.query(migration());
      const expected = digests(key);
      await client.query(
        "INSERT INTO servinexa_meta_workflow_metadata VALUES(true,$1,$2)",
        [expected.schema, expected.key],
      );
    }
    await provisionProductionWorkspaceIndexes(client);
    await provisionMetaWorkflowInputAuthority(client);
    if (!(await client.query("SELECT to_regclass('servinexa_meta_commerce_metadata') marker")).rows[0].marker) {
      const sql = commerceMigration();
      await client.query(sql);
      await client.query("INSERT INTO servinexa_meta_commerce_metadata VALUES(true,$1)", [
        createHash("sha256").update(sql).digest("hex"),
      ]);
    }
    await verifyMetaCommerceSchema(client);
    if (!(await client.query("SELECT to_regclass('servinexa_commerce_checkout_metadata') marker")).rows[0].marker) {
      const sql=checkoutMigration();
      await client.query(sql);
      await client.query("INSERT INTO servinexa_commerce_checkout_metadata VALUES(true,$1)",[
        createHash("sha256").update(sql).digest("hex"),
      ]);
    }
    await verifyCommerceCheckoutSchema(client);
    if (!(await client.query("SELECT to_regclass('servinexa_meta_stock_metadata') marker")).rows[0].marker) {
      const sql=stockMigration();
      await client.query(sql);
      await client.query("INSERT INTO servinexa_meta_stock_metadata VALUES(true,$1)",[
        createHash("sha256").update(sql).digest("hex"),
      ]);
    }
    await verifyMetaStockSchema(client);
    if (!(await client.query("SELECT to_regclass('servinexa_meta_settings_metadata') marker")).rows[0].marker) {
      const sql = settingsMigration();
      await client.query(sql);
      await client.query("INSERT INTO servinexa_meta_settings_metadata VALUES(true,$1)", [
        createHash("sha256").update(sql).digest("hex"),
      ]);
    }
    await verifyMetaSettingsSchema(client);
    if (!(await client.query("SELECT to_regclass('servinexa_meta_settings_commands_metadata') marker")).rows[0].marker) {
      const sql = settingsCommandsMigration();
      await client.query(sql);
      await client.query("INSERT INTO servinexa_meta_settings_commands_metadata VALUES(true,$1)", [
        createHash("sha256").update(sql).digest("hex"),
      ]);
    }
    await verifyMetaSettingsCommandsSchema(client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

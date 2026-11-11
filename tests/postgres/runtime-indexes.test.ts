import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  provisionRuntimeIndexSchema,
  verifyRuntimeIndexSchema,
} from "../../apps/api/src/bootstrap/runtime-index-schema.js";
import { poolFor, prepare } from "./support.js";

describe("bounded Runtime access paths on owned PostgreSQL", () => {
  let pool: ReturnType<typeof poolFor>;
  beforeAll(async () => {
    pool = poolFor(await prepare());
    for (const migration of [
      "0001_control_plane",
      "0002_canonical_ussd",
      "0003_omnichannel",
      "runtime/0001_hot_path_indexes",
    ])
      await pool.query(
        readFileSync(`apps/api/migrations/${migration}.sql`, "utf8"),
      );
  });
  afterAll(async () => {
    await pool?.end();
  });
  it("uses conversation/session indexes instead of scanning unrelated Runtime history", async () => {
    await pool.query(`INSERT INTO runtime_conversations
      (id,tenant_id,actor_id,execution_id,definition,definition_digest,capabilities,state,revision,created_at,updated_at)
      SELECT 'index-conv-'||n,'default','synthetic','index-exec-'||n,'{}',repeat('a',64),'[]','{}',0,1,1
      FROM generate_series(1,2000) n`);
    await pool.query(`INSERT INTO runtime_invocations
      (id,tenant_id,conversation_id,idempotency_key,request,request_digest,status,attempts,receipts,created_at,updated_at,lease_until)
      SELECT 'index-inv-'||n,'default','index-conv-'||n,'index-key-'||n,'{}',repeat('a',64),'claimed',1,'[]',1,1,1
      FROM generate_series(1,2000) n`);
    await pool.query(`INSERT INTO connect_channel_receipts(scope,message_id,session_id,digest)
      SELECT 'synthetic',n::text,lpad(to_hex(n),32,'0'),repeat('a',64) FROM generate_series(1,2000) n`);
    await pool.query(
      "ANALYZE runtime_invocations; ANALYZE connect_channel_receipts",
    );
    const recovery = await pool.query(
      "EXPLAIN(ANALYZE,FORMAT JSON) SELECT * FROM runtime_invocations WHERE conversation_id=$1 AND status=$2 AND lease_until<=$3 FOR UPDATE",
      ["index-conv-1", "claimed", 2],
    );
    const receipts = await pool.query(
      "EXPLAIN(ANALYZE,FORMAT JSON) SELECT count(*) FROM connect_channel_receipts WHERE session_id=$1",
      ["1".padStart(32, "0")],
    );
    expect(JSON.stringify(recovery.rows)).toContain(
      "servinexa_runtime_invocation_conversation",
    );
    expect(JSON.stringify(receipts.rows)).toContain(
      "servinexa_channel_receipt_session",
    );
    expect(
      (
        await pool.query(
          "SELECT count(*)::text AS count FROM connect_channel_receipts WHERE session_id=$1",
          ["1".padStart(32, "0")],
        )
      ).rows,
    ).toEqual([{ count: "1" }]);
  });
  it("requires explicit identity-guarded provisioning and immutable matching metadata", async () => {
    await expect(provisionRuntimeIndexSchema(pool)).rejects.toThrow(
      "Existing dedicated Servinexa",
    );
    await pool.query(
      "CREATE TABLE servinexa_runtime_index_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
    );
    await expect(verifyRuntimeIndexSchema(pool)).rejects.toThrow(
      "Explicit Runtime index",
    );
    const digest = createHash("sha256")
      .update(
        readFileSync(
          "apps/api/migrations/runtime/0001_hot_path_indexes.sql",
          "utf8",
        ),
      )
      .digest("hex");
    await pool.query(
      "INSERT INTO servinexa_runtime_index_metadata VALUES(true,$1)",
      [digest],
    );
    await pool.query(`CREATE TRIGGER fixture_runtime_metadata_immutable
      BEFORE UPDATE OR DELETE ON servinexa_runtime_index_metadata
      FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()`);
    await expect(verifyRuntimeIndexSchema(pool)).resolves.toBeUndefined();
    await expect(
      pool.query(
        "UPDATE servinexa_runtime_index_metadata SET digest='changed'",
      ),
    ).rejects.toThrow("immutable");
  });
});

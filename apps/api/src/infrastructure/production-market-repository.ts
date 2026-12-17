import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import type { ProductionMarketQualification } from "@servinexa/contracts";
import type { ProductionMarketRepository } from "../application/production-market.js";
import { ControlRejected } from "../application/control-policy.js";
import { productionTransactionError } from "./production-transaction.js";

const migration = () =>
  readFileSync(
    new URL(
      "../../migrations/production-market/0001_qualifications.sql",
      import.meta.url,
    ),
    "utf8",
  );
const digests = (key: Uint8Array) => ({
  schema: createHash("sha256").update(migration()).digest("hex"),
  key: createHash("sha256")
    .update("production.market.qualifications.v1\0")
    .update(key)
    .digest("hex"),
});
export async function verifyProductionMarketSchema(
  pool: Pick<Pool, "query">,
  key: Uint8Array,
) {
  const expected = digests(key);
  const { rows } = await pool.query(
    "SELECT digest,key_digest FROM servinexa_production_market_metadata WHERE singleton=true",
  );
  if (
    rows.length !== 1 ||
    rows[0].digest !== expected.schema ||
    rows[0].key_digest !== expected.key
  )
    throw new ControlRejected(503, "PRODUCTION_MARKET_SCHEMA_NOT_APPROVED");
  await pool.query(
    "SELECT tenant_id,revision,document FROM servinexa_production_market_qualifications LIMIT 0",
  );
}
export async function provisionProductionMarketSchema(
  pool: Pool,
  key: Uint8Array,
  approval: string,
) {
  if (
    key.length !== 32 ||
    approval !== "production-market-qualifications-additive-v1"
  )
    throw new Error(
      "Explicit additive market qualification schema approval required",
    );
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SET LOCAL lock_timeout='8s'; SET LOCAL statement_timeout='10s'",
    );
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('production.market.schema',770622))",
    );
    if (
      (
        await client.query(
          "SELECT to_regclass('servinexa_production_market_metadata') marker",
        )
      ).rows[0].marker
    )
      await verifyProductionMarketSchema(client, key);
    else {
      await client.query(migration());
      const expected = digests(key);
      await client.query(
        "INSERT INTO servinexa_production_market_metadata VALUES(true,$1,$2)",
        [expected.schema, expected.key],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw productionTransactionError(error);
  } finally {
    client.release();
  }
}
export class PostgresProductionMarketRepository implements ProductionMarketRepository {
  constructor(private readonly pool: Pool) {}
  async transaction<T>(
    tenant: string,
    write: boolean,
    work: Parameters<ProductionMarketRepository["transaction"]>[2],
  ): Promise<T> {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$(?![\s\S])/.test(tenant))
      throw new ControlRejected(422, "INVALID_MARKET_WORKSPACE");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        write
          ? "SET LOCAL lock_timeout='8s'; SET LOCAL statement_timeout='10s'"
          : "SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s'",
      );
      await client.query(
        write
          ? "SELECT pg_advisory_xact_lock(hashtextextended($1,770622))"
          : "SELECT pg_advisory_xact_lock_shared(hashtextextended($1,770622))",
        [`scoped.production:${tenant}`],
      );
      const result = await work({
        authority: client,
        current: async () =>
          (
            await client.query<{ document: ProductionMarketQualification }>(
              "SELECT document FROM servinexa_production_market_qualifications WHERE tenant_id=$1 FOR SHARE",
              [tenant],
            )
          ).rows[0]?.document ?? null,
        save: async (value, revision) => {
          if (!write || value.tenant_id !== tenant)
            throw new ControlRejected(403, "FORBIDDEN");
          const saved =
            revision === 0
              ? await client.query(
                  "INSERT INTO servinexa_production_market_qualifications VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
                  [tenant, value.revision, value],
                )
              : await client.query(
                  "UPDATE servinexa_production_market_qualifications SET revision=$2,document=$3 WHERE tenant_id=$1 AND revision=$4",
                  [tenant, value.revision, value, revision],
                );
          if (saved.rowCount !== 1)
            throw new ControlRejected(409, "MARKET_QUALIFICATION_CONFLICT");
          await client.query(
            "INSERT INTO servinexa_production_market_events VALUES($1,$2,$3)",
            [tenant, value.revision, value],
          );
        },
      });
      await client.query("COMMIT");
      return result as T;
    } catch (error) {
      await client.query("ROLLBACK");
      throw productionTransactionError(error);
    } finally {
      client.release();
    }
  }
}

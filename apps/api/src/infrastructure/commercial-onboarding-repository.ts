import type { Pool, PoolClient } from "pg";
import {
  initialCommercialHead,
  type CommercialHead,
  type CommercialReader,
  type CommercialRecord,
  type CommercialRecordKind,
  type CommercialRepository,
  type CommercialTransaction,
} from "../application/commercial-repository.js";
import { ControlRejected } from "../application/control-policy.js";

function reader(client: PoolClient, tenant: string): CommercialReader {
  return {
    head: async () => {
      const row = (
        await client.query(
          "SELECT document FROM servinexa_commercial_heads WHERE customer_id=$1",
          [tenant],
        )
      ).rows[0];
      return row
        ? (JSON.parse(row.document as string) as CommercialHead)
        : initialCommercialHead();
    },
    get: async <T>(kind: CommercialRecordKind, id: string) => {
      const row = (
        await client.query(
          "SELECT document FROM servinexa_commercial_records WHERE customer_id=$1 AND kind=$2 AND id=$3",
          [tenant, kind, id],
        )
      ).rows[0];
      return row
        ? (JSON.parse(row.document as string) as CommercialRecord<T>)
        : null;
    },
    list: async <T>(
      kind: CommercialRecordKind,
      offset: number,
      limit: number,
    ) =>
      (
        await client.query(
          "SELECT document FROM servinexa_commercial_records WHERE customer_id=$1 AND kind=$2 ORDER BY sequence DESC OFFSET $3 LIMIT $4",
          [tenant, kind, offset, limit],
        )
      ).rows.map(
        (row) => JSON.parse(row.document as string) as CommercialRecord<T>,
      ),
  };
}

export class PostgresCommercialOnboardingRepository implements CommercialRepository {
  constructor(private readonly pool: Pool) {}
  read<T>(tenant: string, work: (reader: CommercialReader) => Promise<T>) {
    return this.#run(tenant, false, work);
  }
  transaction<T>(
    tenant: string,
    work: (tx: CommercialTransaction) => Promise<T>,
  ) {
    return this.#run(tenant, true, work);
  }
  async #run<T>(
    tenant: string,
    write: boolean,
    work: (tx: CommercialTransaction) => Promise<T>,
  ) {
    const client = await this.pool.connect();
    try {
      await client.query(
        write ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      await client.query("SET LOCAL statement_timeout='5s'");
      await client.query("SET LOCAL lock_timeout='3s'");
      if (write)
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,770619))",
          [tenant],
        );
      if (
        !(await client.query("SELECT id FROM customers WHERE id=$1", [tenant]))
          .rowCount
      )
        throw new ControlRejected(404, "CUSTOMER_NOT_FOUND");
      const result = await work({
        ...reader(client, tenant),
        append: async (kind, record) => {
          if (!write) throw new Error("Read-only commercial transaction");
          await client.query(
            "INSERT INTO servinexa_commercial_records(customer_id,kind,id,document) VALUES($1,$2,$3,$4)",
            [tenant, kind, record.id, JSON.stringify(record)],
          );
        },
        setHead: async (head) => {
          if (!write) throw new Error("Read-only commercial transaction");
          await client.query(
            `INSERT INTO servinexa_commercial_heads(customer_id,document) VALUES($1,$2)
             ON CONFLICT(customer_id) DO UPDATE SET document=EXCLUDED.document`,
            [tenant, JSON.stringify(head)],
          );
        },
      });
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

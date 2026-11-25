import type { Pool, PoolClient } from "pg";
import type {
  ControlIdentity,
  OperatorBillingRecord,
  OperatorCostUsage,
} from "@servinexa/contracts";
import type {
  OperatorBillingReader,
  OperatorBillingRepository,
  OperatorBillingTransaction,
} from "../application/operator-billing.js";
import { ControlRejected } from "../application/control-policy.js";

function reader(client: PoolClient, operator: string): OperatorBillingReader {
  return {
    get: async <T>(kind: string, id: string) => {
      const row = (
        await client.query(
          "SELECT document FROM servinexa_operator_billing_records WHERE operator_id=$1 AND kind=$2 AND id=$3",
          [operator, kind, id],
        )
      ).rows[0];
      return row
        ? (JSON.parse(row.document as string) as OperatorBillingRecord<T>)
        : undefined;
    },
    list: async (kind, offset, limit) =>
      (
        await client.query(
          "SELECT document FROM servinexa_operator_billing_records WHERE operator_id=$1 AND kind=$2 ORDER BY sequence DESC OFFSET $3 LIMIT $4",
          [operator, kind, offset, limit],
        )
      ).rows.map(
        (row) => JSON.parse(row.document as string) as OperatorBillingRecord,
      ),
    overlaps: async (agreement, starts, ends) =>
      Boolean(
        (
          await client.query(
            `SELECT 1 FROM servinexa_operator_billing_records WHERE operator_id=$1 AND kind='period'
       AND document::jsonb->'data'->>'agreement_ref'=$2
       AND (document::jsonb->'data'->>'starts_at')::numeric<$4
       AND (document::jsonb->'data'->>'ends_at')::numeric>$3 LIMIT 1`,
            [operator, agreement, starts, ends],
          )
        ).rowCount,
      ),
    closed: async (period) =>
      Boolean(
        (
          await client.query(
            "SELECT 1 FROM servinexa_operator_billing_records WHERE operator_id=$1 AND kind='cost_snapshot' AND document::jsonb->'data'->'period'->>'id'=$2 LIMIT 1",
            [operator, period],
          )
        ).rowCount,
      ),
    usageTotals: async (period) =>
      (
        await client.query<{ quantity: string; trial_quantity: string }>(
          `SELECT coalesce(sum((document::jsonb->'data'->>'quantity')::numeric),0)::text AS quantity,
       coalesce(sum(CASE WHEN document::jsonb->'data'->>'service_tier'='trial'
         THEN (document::jsonb->'data'->>'quantity')::numeric ELSE 0 END),0)::text AS trial_quantity
       FROM servinexa_operator_billing_records WHERE operator_id=$1 AND kind='usage'
       AND document::jsonb->'data'->>'period_id'=$2`,
          [operator, period],
        )
      ).rows[0]!,
    sourceExists: async (source: OperatorCostUsage) => {
      const app = await client.query(
        "SELECT 1 FROM studio_applications WHERE tenant_id=$1 AND id=$2",
        [source.tenant_id, source.application_id],
      );
      if (!app.rowCount) return false;
      if (!source.customer_usage_id) return true;
      return Boolean(
        (
          await client.query(
            `SELECT 1 FROM servinexa_billing_records WHERE customer_id=$1 AND kind='usage' AND id=$2
         AND document::jsonb->'data'->'source'->>'application_id'=$3
         AND document::jsonb->'data'->>'quantity'=$4
         AND (document::jsonb->'data'->>'occurred_at')::numeric=$5`,
            [
              source.tenant_id,
              source.customer_usage_id,
              source.application_id,
              source.quantity,
              source.occurred_at,
            ],
          )
        ).rowCount,
      );
    },
    paid: async (statement) =>
      (
        await client.query<{ total: string }>(
          `SELECT coalesce(sum((document::jsonb->'data'->>'amount_minor')::numeric),0)::text AS total
       FROM servinexa_operator_billing_records WHERE operator_id=$1 AND kind='payment'
       AND document::jsonb->'data'->>'statement_id'=$2`,
          [operator, statement],
        )
      ).rows[0]!.total,
  };
}
export class PostgresOperatorBillingRepository implements OperatorBillingRepository {
  constructor(
    private readonly pool: Pool,
    private readonly validateActor?: (
      actor: ControlIdentity,
      client: PoolClient,
    ) => Promise<void>,
  ) {}
  async #run<T>(
    operator: string,
    write: boolean,
    work: (client: PoolClient) => Promise<T>,
  ) {
    const client = await this.pool.connect();
    try {
      await client.query(write ? "BEGIN" : "BEGIN READ ONLY");
      await client.query("SET LOCAL statement_timeout='3s'");
      if (write) {
        await client.query("SET LOCAL lock_timeout='3s'");
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,770619))",
          [operator],
        );
      }
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      if ((error as { code?: string }).code === "23505")
        throw new ControlRejected(
          409,
          "OPERATOR_BILLING_REFERENCE_ALREADY_RECORDED",
        );
      throw error;
    } finally {
      client.release();
    }
  }
  read<T>(operator: string, work: (tx: OperatorBillingReader) => Promise<T>) {
    return this.#run(operator, false, (client) =>
      work(reader(client, operator)),
    );
  }
  transaction<T>(
    operator: string,
    work: (tx: OperatorBillingTransaction) => Promise<T>,
  ) {
    return this.#run(operator, true, (client) =>
      work({
        ...reader(client, operator),
        ...(this.validateActor
          ? {
              revalidateActor: (actor: ControlIdentity) =>
                this.validateActor!(actor, client),
            }
          : {}),
        append: async (record) => {
          if (record.operator_id !== operator)
            throw new ControlRejected(403, "FORBIDDEN");
          await client.query(
            "INSERT INTO servinexa_operator_billing_records(operator_id,kind,id,document) VALUES($1,$2,$3,$4)",
            [operator, record.kind, record.id, JSON.stringify(record)],
          );
        },
      }),
    );
  }
}

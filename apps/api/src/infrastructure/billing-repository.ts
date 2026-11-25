import type { Pool, PoolClient } from "pg";
import type {
  BillingRecord,
  BillingUsageTotals,
  ControlIdentity,
  WorkspaceEntitlement,
} from "@servinexa/contracts";
import type {
  BillingEntitlementReader,
  BillingReader,
  BillingRepository,
  BillingTransaction,
} from "../application/billing.js";
import { ControlRejected } from "../application/control-plane.js";

export function scopedBillingEntitlementReader(
  client: PoolClient,
  tenant: string,
): BillingEntitlementReader {
  return {
    tenant_id: tenant,
    latestEntitlement: async () => {
      const row = (
        await client.query(
          "SELECT document FROM servinexa_billing_records WHERE customer_id=$1 AND kind='entitlement' ORDER BY sequence DESC LIMIT 1",
          [tenant],
        )
      ).rows[0];
      return row
        ? (
            JSON.parse(
              row.document as string,
            ) as BillingRecord<WorkspaceEntitlement>
          ).data
        : null;
    },
  };
}
function billingReader(client: PoolClient, tenant: string): BillingReader {
  return {
    invoiceIssued: async (invoice) =>
      Boolean(
        (
          await client.query(
            "SELECT 1 FROM servinexa_billing_records WHERE customer_id=$1 AND kind='invoice_issue' AND document::jsonb->'data'->>'invoice_id'=$2 LIMIT 1",
            [tenant, invoice],
          )
        ).rowCount,
      ),
    settlementTotals: async (issue) =>
      (
        await client.query<{ credits_minor: string; allocated_minor: string }>(
          `SELECT
       (SELECT coalesce(sum((document::jsonb->'data'->>'amount_minor')::numeric),0)::text
        FROM servinexa_billing_records WHERE customer_id=$1 AND kind='credit_note'
        AND document::jsonb->'data'->>'issue_id'=$2) AS credits_minor,
       (SELECT coalesce(sum((a.document::jsonb->'data'->>'amount_minor')::numeric),0)::text
        FROM servinexa_billing_records a WHERE a.customer_id=$1 AND a.kind='payment_allocation'
        AND a.document::jsonb->'data'->>'issue_id'=$2
        AND NOT EXISTS(SELECT 1 FROM servinexa_billing_records r WHERE r.customer_id=a.customer_id
          AND r.kind='allocation_reversal' AND r.document::jsonb->'data'->>'allocation_id'=a.id)) AS allocated_minor`,
          [tenant, issue],
        )
      ).rows[0]!,
    paymentAllocated: async (payment) =>
      (
        await client.query<{ total: string }>(
          `SELECT coalesce(sum((a.document::jsonb->'data'->>'amount_minor')::numeric),0)::text AS total
       FROM servinexa_billing_records a WHERE a.customer_id=$1 AND a.kind='payment_allocation'
       AND a.document::jsonb->'data'->>'payment_id'=$2
       AND NOT EXISTS(SELECT 1 FROM servinexa_billing_records r WHERE r.customer_id=a.customer_id
         AND r.kind='allocation_reversal' AND r.document::jsonb->'data'->>'allocation_id'=a.id)`,
          [tenant, payment],
        )
      ).rows[0]!.total,
    paymentRefunded: async (payment) =>
      (
        await client.query<{ total: string }>(
          `SELECT coalesce(sum((document::jsonb->'data'->>'amount_minor')::numeric),0)::text AS total
       FROM servinexa_billing_records WHERE customer_id=$1 AND kind='payment_refund'
       AND document::jsonb->'data'->>'payment_id'=$2`,
          [tenant, payment],
        )
      ).rows[0]!.total,
    get: async <D>(kind: string, id: string) => {
      const row = (
        await client.query(
          "SELECT document FROM servinexa_billing_records WHERE customer_id=$1 AND kind=$2 AND id=$3",
          [tenant, kind, id],
        )
      ).rows[0];
      return row
        ? (JSON.parse(row.document as string) as BillingRecord<D>)
        : undefined;
    },
    latestEntitlement: scopedBillingEntitlementReader(client, tenant)
      .latestEntitlement,
    usageTotals: async (period) => {
      const row = (
        await client.query<BillingUsageTotals>(
          `SELECT quantity::text,managed_quantity::text,positive_adjustments_minor::text,
           to_jsonb(t)->>'reserved_quantity' AS reserved_quantity
         FROM servinexa_billing_usage_totals t WHERE customer_id=$1 AND period_id=$2`,
          [tenant, period],
        )
      ).rows[0];
      if (row && row.reserved_quantity === null) delete row.reserved_quantity;
      return (
        row ?? {
          quantity: "0",
          managed_quantity: "0",
          positive_adjustments_minor: "0",
        }
      );
    },
    list: async (kind, offset, limit) =>
      (
        await client.query(
          "SELECT document FROM servinexa_billing_records WHERE customer_id=$1 AND kind=$2 ORDER BY sequence DESC OFFSET $3 LIMIT $4",
          [tenant, kind, offset, limit],
        )
      ).rows.map((row) => JSON.parse(row.document as string) as BillingRecord),
  };
}
export class PostgresBillingRepository implements BillingRepository {
  constructor(
    private readonly pool: Pool,
    private readonly validateActor?: (
      actor: ControlIdentity,
      client: PoolClient,
    ) => Promise<void>,
  ) {}
  async read<T>(
    tenant: string,
    work: (reader: BillingReader) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await client.query("SET LOCAL statement_timeout='3s'");
      if (
        !(await client.query("SELECT id FROM customers WHERE id=$1", [tenant]))
          .rowCount
      )
        throw new ControlRejected(404, "CUSTOMER_NOT_FOUND");
      const result = await work(billingReader(client, tenant));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async transaction<T>(
    tenant: string,
    work: (tx: BillingTransaction) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='3s'");
      const result = await this.withClient(client, tenant, work);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      if ((error as { code?: string }).code === "23505")
        throw new ControlRejected(409, "BILLING_REFERENCE_ALREADY_RECORDED");
      throw error;
    } finally {
      client.release();
    }
  }
  // The caller owns the transaction; session admission shares its atomic commit.
  async withClient<T>(
    client: PoolClient,
    tenant: string,
    work: (tx: BillingTransaction) => Promise<T>,
  ): Promise<T> {
    // Separate from onboarding row locks: production admission may already hold those.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1,770618))",
      [tenant],
    );
    if (
      !(await client.query("SELECT id FROM customers WHERE id=$1", [tenant]))
        .rowCount
    )
      throw new ControlRejected(404, "CUSTOMER_NOT_FOUND");
    const tx: BillingTransaction = {
      ...billingReader(client, tenant),
      ...(this.validateActor
        ? {
            revalidateActor: (actor: ControlIdentity) =>
              this.validateActor!(actor, client),
          }
        : {}),
      append: async (record) => {
        if (record.tenant_id !== tenant)
          throw new ControlRejected(403, "FORBIDDEN");
        await client.query(
          "INSERT INTO servinexa_billing_records(customer_id,kind,id,document) VALUES($1,$2,$3,$4)",
          [tenant, record.kind, record.id, JSON.stringify(record)],
        );
      },
      claim: async (source, invoice) => {
        const result = await client.query(
          `INSERT INTO servinexa_billing_charges(customer_id,source,invoice_id) VALUES($1,$2,$3)
             ON CONFLICT(customer_id,source) DO NOTHING RETURNING source`,
          [tenant, source, invoice],
        );
        if (!result.rowCount)
          throw new ControlRejected(409, "BILLING_ALREADY_INVOICED");
      },
      adjustmentTotal: async (invoice) =>
        (
          await client.query(
            `SELECT coalesce(sum((document::jsonb->'data'->>'amount_minor')::numeric),0)::text AS total
           FROM servinexa_billing_records WHERE customer_id=$1 AND kind='adjustment'
           AND document::jsonb->'data'->>'invoice_id'=$2`,
            [tenant, invoice],
          )
        ).rows[0].total as string,
      periodConsumption: async (period) => {
        const row = (
          await client.query(
            `WITH invoices AS MATERIALIZED (
               SELECT id,document::jsonb->'data' AS data FROM servinexa_billing_records
               WHERE customer_id=$1 AND kind='invoice' AND document::jsonb->'data'->'period'->>'id'=$2
             )
             SELECT coalesce(sum((i.data->'usage'->>'included_quantity')::numeric),0)::text AS included_quantity,
               coalesce(sum((i.data->'usage'->>'overage_quantity')::numeric),0)::text AS overage_quantity,
               (coalesce(sum((i.data->'usage'->>'overage_minor')::numeric),0) +
                 coalesce(sum(a.positive_minor),0))::text AS overage_minor
             FROM invoices i LEFT JOIN LATERAL (
               SELECT sum((document::jsonb->'data'->>'amount_minor')::numeric) AS positive_minor
               FROM servinexa_billing_records WHERE customer_id=$1 AND kind='adjustment'
                 AND document::jsonb->'data'->>'invoice_id'=i.id
                 AND (document::jsonb->'data'->>'amount_minor')::numeric>0
             ) a ON true`,
            [tenant, period],
          )
        ).rows[0];
        return {
          included_quantity: row.included_quantity as string,
          overage_quantity: row.overage_quantity as string,
          overage_minor: row.overage_minor as string,
        };
      },
    };
    return work(tx);
  }
}

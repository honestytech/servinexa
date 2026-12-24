import type { Pool, PoolClient } from "pg";
import {
  canonicalJson,
  digest,
  type MetaStockUpdate,
} from "@servinexa/contracts";
import { ControlRejected } from "../application/control-policy.js";
import {
  metaAsset,
  metaAvailability,
  stockInput,
  stockReference,
  type MetaStockPort,
  type MetaStockResult,
} from "../application/meta-stock.js";
import type { CommerceScope } from "./commerce-checkouts.js";
import { MetaProtection } from "./meta-graph.js";
import { verifyMetaStockSchema } from "./meta-workflow-schema.js";
import type { ProductionAuthorityRecord } from "../application/production.js";

export interface MetaStockAuthority {
  run<T>(
    scope: CommerceScope,
    work: (catalog: string, port: MetaStockPort) => Promise<T>,
    validate: (authority: ProductionAuthorityRecord) => Promise<void>,
  ): Promise<T>;
}
type Head = { revision: number; payload: string };
export class MetaStock {
  private readonly protection: MetaProtection;
  constructor(
    private readonly pool: Pool,
    key: Uint8Array,
    private readonly clock: () => number,
  ) {
    this.protection = new MetaProtection(key);
  }
  private purpose(scope: CommerceScope, catalog: string, product: string) {
    return "meta.stock.v1:" + canonicalJson([...scope, catalog, product]);
  }
  private async transaction<T>(work: (client: PoolClient) => Promise<T>) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'",
      );
      await verifyMetaStockSchema(client);
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  private async row(
    client: PoolClient,
    scope: CommerceScope,
    catalog: string,
    product: string,
    lock = false,
  ) {
    return (
      await client.query<Head>(
        `SELECT revision,payload FROM servinexa_meta_stock_heads
      WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND catalog_id=$4 AND product_id=$5${lock ? " FOR UPDATE" : ""}`,
        [...scope, catalog, product],
      )
    ).rows[0];
  }
  private open(
    scope: CommerceScope,
    catalog: string,
    product: string,
    row: Head,
  ) {
    const value = this.protection.open<
      MetaStockUpdate & { retailer_id: string }
    >(this.purpose(scope, catalog, product), row.payload);
    if (value.revision !== row.revision)
      throw new ControlRejected(409, "META_STOCK_REVISION_CONFLICT");
    return value;
  }
  async histories(
    client: PoolClient,
    scope: CommerceScope,
    catalog: string,
    products: string[],
  ) {
    if (
      !products.length ||
      !(
        await client.query(
          "SELECT to_regclass('servinexa_meta_stock_metadata') marker",
        )
      ).rows[0].marker
    )
      return new Map<string, MetaStockUpdate>();
    await verifyMetaStockSchema(client);
    const rows = (
      await client.query<Head & { product_id: string }>(
        `SELECT product_id,payload,revision FROM servinexa_meta_stock_heads
      WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND catalog_id=$4 AND product_id=ANY($5::text[]) LIMIT 25`,
        [...scope, catalog, products],
      )
    ).rows;
    return new Map(
      rows.map((row) => [
        row.product_id,
        this.open(scope, catalog, row.product_id, row),
      ]),
    );
  }
  async execute(
    scope: CommerceScope,
    catalog: string,
    product: string,
    actor: string,
    input: unknown,
    port: MetaStockPort,
    authorizeReservation: (client: PoolClient) => Promise<void>,
  ) {
    const command = stockInput(input);
    if (!metaAsset(product) || !metaAsset(catalog))
      throw new ControlRejected(422, "INVALID_REQUEST");
    const identity = digest({ catalog, product, input });
    const pending = await this.transaction(async (client) => {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,770630))",
        [canonicalJson(scope)],
      );
      await authorizeReservation(client);
      const prior = (
        await client.query<{
          request_digest: string;
          catalog_id: string;
          product_id: string;
        }>(
          `SELECT request_digest,catalog_id,product_id FROM servinexa_meta_stock_operations
          WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND operation_id=$4`,
          [...scope, command.request_id],
        )
      ).rows[0];
      if (prior && prior.request_digest !== identity)
        throw new ControlRejected(409, "META_STOCK_OPERATION_CONFLICT");
      const row = await this.row(client, scope, catalog, product, true);
      const current = row ? this.open(scope, catalog, product, row) : null;
      if (prior) return { view: current!, send: false };
      if (current?.state === "unknown")
        throw new ControlRejected(409, "META_STOCK_OUTCOME_UNKNOWN");
      if ((current?.revision ?? 0) !== command.expected_revision)
        throw new ControlRejected(409, "META_STOCK_REVISION_CONFLICT");
      const count =
        (
          await client.query(
            `SELECT 1 FROM servinexa_meta_stock_operations
        WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND created_at>=$4 LIMIT 128`,
            [...scope, this.clock() - 60],
          )
        ).rowCount ?? 0;
      if (count >= 128) throw new ControlRejected(429, "META_STOCK_RATE_LIMIT");
      const view: MetaStockUpdate & { retailer_id: string } = {
        revision: (current?.revision ?? 0) + 1,
        operation_id: command.request_id,
        retailer_id: command.retailer_id,
        availability: command.availability,
        state: "unknown",
      };
      await client.query(
        `INSERT INTO servinexa_meta_stock_heads
        (tenant_id,application_id,connection_id,catalog_id,product_id,revision,payload) VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT(tenant_id,application_id,connection_id,catalog_id,product_id)
        DO UPDATE SET revision=EXCLUDED.revision,payload=EXCLUDED.payload`,
        [
          ...scope,
          catalog,
          product,
          view.revision,
          this.protection.seal(this.purpose(scope, catalog, product), view),
        ],
      );
      await client.query(
        `INSERT INTO servinexa_meta_stock_operations
        (tenant_id,application_id,connection_id,catalog_id,product_id,operation_id,request_digest,request_payload,state,actor_id,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,'unknown',$9,$10)`,
        [
          ...scope,
          catalog,
          product,
          command.request_id,
          identity,
          this.protection.seal(
            "meta.stock.operation.v1:" +
              canonicalJson([...scope, command.request_id]),
            command,
          ),
          actor,
          this.clock(),
        ],
      );
      return { view, send: true };
    });
    if (!pending.send) return pending.view;
    let result: MetaStockResult;
    try {
      result = await port.update(product, command);
    } catch {
      return pending.view;
    }
    if (
      !["accepted", "not_sent", "unknown"].includes(result.state) ||
      (result.observed_availability !== undefined &&
        !metaAvailability(result.observed_availability))
    )
      return pending.view;
    if (result.state === "unknown") return pending.view;
    return this.transaction(async (client) => {
      const row = await this.row(client, scope, catalog, product, true);
      if (!row) throw new ControlRejected(404, "NOT_FOUND");
      const current = this.open(scope, catalog, product, row);
      if (
        current.operation_id !== command.request_id ||
        current.state !== "unknown"
      )
        throw new ControlRejected(409, "META_STOCK_REVISION_CONFLICT");
      const view = {
        ...current,
        ...result,
        revision: current.revision + 1,
        ...(result.observed_availability !== undefined
          ? { observed_at: this.clock() }
          : {}),
      };
      await client.query(
        `UPDATE servinexa_meta_stock_operations SET state=$5 WHERE tenant_id=$1
        AND application_id=$2 AND connection_id=$3 AND operation_id=$4 AND state='unknown'`,
        [...scope, command.request_id, result.state],
      );
      await client.query(
        `UPDATE servinexa_meta_stock_heads SET revision=$6,payload=$7
        WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND catalog_id=$4 AND product_id=$5`,
        [
          ...scope,
          catalog,
          product,
          view.revision,
          this.protection.seal(this.purpose(scope, catalog, product), view),
        ],
      );
      return view;
    });
  }
  async observe(
    scope: CommerceScope,
    catalog: string,
    product: string,
    input: unknown,
    port: MetaStockPort,
  ) {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).join(",") !== "confirmProviderCalls" ||
      (input as { confirmProviderCalls?: unknown }).confirmProviderCalls !==
        true ||
      !metaAsset(product)
    )
      throw new ControlRejected(422, "META_STOCK_CONFIRMATION_REQUIRED");
    const view = await this.transaction(async (client) => {
      const row = await this.row(client, scope, catalog, product);
      if (!row) throw new ControlRejected(404, "NOT_FOUND");
      return this.open(scope, catalog, product, row);
    });
    const observed = await port.observe(product, view.retailer_id);
    if (!metaAvailability(observed))
      throw new ControlRejected(502, "META_CATALOG_PROVIDER_REJECTED");
    // A read cannot prove that a timed-out write cannot still execute later.
    return {
      ...view,
      observed_availability: observed,
      observed_at: this.clock(),
    };
  }
  async sellerCheck(
    client: PoolClient,
    scope: CommerceScope,
    reference: string,
    actor: string,
    input: unknown,
  ) {
    const value = input as {
      request_id: string;
      confirmPhysicalAvailability: true;
    };
    if (
      !stockReference(reference) ||
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).sort().join(",") !==
        "confirmPhysicalAvailability,request_id" ||
      !stockReference(value.request_id) ||
      value.confirmPhysicalAvailability !== true
    )
      throw new ControlRejected(422, "META_STOCK_CONFIRMATION_REQUIRED");
    await verifyMetaStockSchema(client);
    const receipt = (
      await client.query(
        `SELECT reference FROM servinexa_meta_commerce_requests
      WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND reference=$4 FOR SHARE`,
        [...scope, reference],
      )
    ).rows[0];
    if (!receipt) throw new ControlRejected(404, "NOT_FOUND");
    await client.query(
      `INSERT INTO servinexa_meta_seller_stock_checks
      (tenant_id,application_id,connection_id,reference,check_id,actor_id,checked_at) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(tenant_id,application_id,connection_id,check_id) DO NOTHING`,
      [...scope, reference, value.request_id, actor, this.clock()],
    );
    const row = (
      await client.query<{ reference: string; checked_at: number }>(
        `SELECT reference,checked_at FROM servinexa_meta_seller_stock_checks
      WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND check_id=$4`,
        [...scope, value.request_id],
      )
    ).rows[0]!;
    if (row.reference !== reference)
      throw new ControlRejected(409, "META_STOCK_OPERATION_CONFLICT");
    return { checked_at: row.checked_at };
  }
  async sellerHistories(
    client: PoolClient,
    scope: CommerceScope,
    references: string[],
  ) {
    if (
      !references.length ||
      !(
        await client.query(
          "SELECT to_regclass('servinexa_meta_stock_metadata') marker",
        )
      ).rows[0].marker
    )
      return new Map<string, { checked_at: number }>();
    await verifyMetaStockSchema(client);
    const rows = (
      await client.query<{ reference: string; checked_at: number }>(
        `SELECT r.reference,c.checked_at
      FROM unnest($4::text[]) AS r(reference) JOIN LATERAL
      (SELECT checked_at FROM servinexa_meta_seller_stock_checks WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3
        AND reference=r.reference ORDER BY checked_at DESC,check_id DESC LIMIT 1) c ON true`,
        [...scope, references],
      )
    ).rows;
    return new Map(
      rows.map((row) => [row.reference, { checked_at: row.checked_at }]),
    );
  }
}

import type { Pool, PoolClient } from "pg";
import {
  canonicalJson,
  digest,
  type CommerceCheckoutView,
  type CommerceCommandInput,
} from "@servinexa/contracts";
import {
  assertCommerceCommand,
  CommerceDispatchNotStarted,
  commerceCommands,
  commerceGatewayResult,
  type CommerceGatewayConfiguration,
  type CommerceGatewayRequest,
  type CommerceGatewayResult,
} from "../application/commerce-checkout.js";
import { ControlRejected } from "../application/control-policy.js";
import type { MetaCartRequest } from "../application/meta-commerce.js";
import { MetaProtection } from "./meta-graph.js";
import { verifyCommerceCheckoutSchema } from "./meta-workflow-schema.js";
import type { ProductionAuthorityRecord } from "../application/production.js";

export type CommerceScope = readonly [
  tenant: string,
  application: string,
  connection: string,
];
type Scope = CommerceScope;
export interface CommerceCheckoutAuthority {
  run<T>(
    scope: Scope,
    work: (
      config: CommerceGatewayConfiguration,
      catalog: string,
      send: (request: CommerceGatewayRequest) => Promise<unknown>,
    ) => Promise<T>,
    validate: (authority: ProductionAuthorityRecord) => Promise<void>,
  ): Promise<T>;
}
type CheckoutRow = {
  payload: string;
  revision: number;
  gateway_digest: string;
  operation_count: number;
  operation_window: number;
};
type OperationRow = {
  reference: string;
  request_digest: string;
  request_payload: string;
  state: string;
  result_digest: string | null;
};
type StoredOperation = {
  request: CommerceGatewayRequest;
  checkout_origins: string[];
};
const gatewayIdentity = (
  config: CommerceGatewayConfiguration,
  catalog: string,
) => digest({ origin: config.origin, merchant: config.merchant_id, catalog });
export class CommerceCheckouts {
  private readonly protection: MetaProtection;
  constructor(
    private readonly pool: Pool,
    key: Uint8Array,
    private readonly clock: () => number,
  ) {
    this.protection = new MetaProtection(key);
  }
  private purpose(scope: Scope, reference: string) {
    return "commerce.checkout.v1:" + canonicalJson([...scope, reference]);
  }
  private operationPurpose(scope: Scope, id: string) {
    return "commerce.operation.v1:" + canonicalJson([...scope, id]);
  }
  private view(
    scope: Scope,
    reference: string,
    row: CheckoutRow,
  ): CommerceCheckoutView {
    const view = this.protection.open<CommerceCheckoutView>(
      this.purpose(scope, reference),
      row.payload,
    );
    if (view.revision !== row.revision)
      throw new ControlRejected(409, "COMMERCE_STATE_CONFLICT");
    return view;
  }
  private async transaction<T>(work: (client: PoolClient) => Promise<T>) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'",
      );
      const value = await work(client);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  private async row(
    client: PoolClient,
    scope: Scope,
    reference: string,
    lock = false,
  ) {
    return (
      await client.query<CheckoutRow>(
        `SELECT payload,revision,gateway_digest,operation_count,operation_window FROM servinexa_commerce_checkouts
       WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND reference=$4${lock ? " FOR UPDATE" : ""}`,
        [...scope, reference],
      )
    ).rows[0];
  }
  async histories(client: PoolClient, scope: Scope, references: string[]) {
    const installed = (
      await client.query(
        "SELECT to_regclass('servinexa_commerce_checkouts') installed",
      )
    ).rows[0].installed;
    if (!installed || !references.length)
      return new Map<string, CommerceCheckoutView>();
    await verifyCommerceCheckoutSchema(client);
    const rows = (
      await client.query<CheckoutRow & { reference: string }>(
        `SELECT reference,payload,revision,gateway_digest,operation_count,operation_window FROM servinexa_commerce_checkouts
       WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND reference=ANY($4::text[]) LIMIT 20`,
        [...scope, references],
      )
    ).rows;
    return new Map(
      rows.map((row) => [row.reference, this.view(scope, row.reference, row)]),
    );
  }
  private validateReference(reference: string) {
    if (!/^[a-f0-9]{32}$(?![\s\S])/.test(reference))
      throw new ControlRejected(422, "INVALID_REQUEST");
  }
  private async current(client: PoolClient, scope: Scope, reference: string) {
    const row = await this.row(client, scope, reference);
    if (!row) throw new ControlRejected(404, "NOT_FOUND");
    return this.view(scope, reference, row);
  }
  async execute(
    scope: Scope,
    reference: string,
    actor: string,
    input: unknown,
    config: CommerceGatewayConfiguration,
    catalog: string,
    send: (request: CommerceGatewayRequest) => Promise<unknown>,
  ): Promise<CommerceCheckoutView> {
    this.validateReference(reference);
    const command = input as CommerceCommandInput;
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).sort().join(",") !==
        "command,confirmProviderCalls,expected_revision,request_id" ||
      command.confirmProviderCalls !== true ||
      !commerceCommands.includes(command.command) ||
      typeof command.request_id !== "string" ||
      !/^[a-f0-9]{32}$(?![\s\S])/.test(command.request_id) ||
      !Number.isSafeInteger(command.expected_revision) ||
      command.expected_revision < 0 ||
      command.expected_revision > 2_147_483_645
    )
      throw new ControlRejected(422, "COMMERCE_CONFIRMATION_REQUIRED");
    const gatewayDigest = gatewayIdentity(config, catalog);
    const requestDigest = digest({ reference, input });
    const reservation = await this.transaction(async (client) => {
      await verifyCommerceCheckoutSchema(client);
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,770629))",
        [canonicalJson([...scope, reference])],
      );
      const row = await this.row(client, scope, reference, true);
      const current = row ? this.view(scope, reference, row) : null;
      const previous = (
        await client.query<OperationRow>(
          `SELECT reference,request_digest,request_payload,state,result_digest FROM servinexa_commerce_operations
         WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND operation_id=$4`,
          [...scope, command.request_id],
        )
      ).rows[0];
      if (previous) {
        if (
          previous.reference !== reference ||
          previous.request_digest !== requestDigest ||
          !current
        )
          throw new ControlRejected(409, "COMMERCE_IDEMPOTENCY_CONFLICT");
        return {
          current,
          request: null,
          checkout_origins: config.checkout_origins,
        };
      }
      if ((current?.revision ?? 0) !== command.expected_revision)
        throw new ControlRejected(409, "COMMERCE_REVISION_CONFLICT");
      if (row && row.gateway_digest !== gatewayDigest)
        throw new ControlRejected(409, "COMMERCE_GATEWAY_CHANGED");
      const window = Math.floor(this.clock() / 60) * 60;
      const count = row?.operation_window === window ? row.operation_count : 0;
      if (count >= 128) throw new ControlRejected(429, "COMMERCE_RATE_LIMIT");
      assertCommerceCommand(command.command, current);
      const receipt = (
        await client.query<{ app_slot: string; payload: string }>(
          `SELECT app_slot,payload FROM servinexa_meta_commerce_requests
         WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND reference=$4 FOR SHARE`,
          [...scope, reference],
        )
      ).rows[0];
      if (!receipt) throw new ControlRejected(404, "NOT_FOUND");
      const cart = this.protection.open<MetaCartRequest>(
        "meta.commerce.request.v1:" +
          canonicalJson([receipt.app_slot, ...scope, reference]),
        receipt.payload,
      );
      if (cart.catalog_id !== catalog)
        throw new ControlRejected(409, "COMMERCE_GATEWAY_CHANGED");
      const request: CommerceGatewayRequest = {
        merchant_id: config.merchant_id,
        schema_version: 1,
        operation_id: command.request_id,
        command: command.command,
        original_command: command.command,
        request_reference: reference,
        catalog_id: catalog,
        expected: current?.snapshot ?? null,
        ...(command.command === "checkout.create"
          ? {
              items: cart.items.map(({ retailer_id, quantity }) => ({
                retailer_id,
                quantity,
              })),
            }
          : {}),
      };
      const next: CommerceCheckoutView = {
        revision: (current?.revision ?? 0) + 1,
        snapshot: current?.snapshot ?? null,
        operation: {
          id: command.request_id,
          command: command.command,
          state: "unknown",
        },
      };
      await client.query(
        `INSERT INTO servinexa_commerce_checkouts
         (tenant_id,application_id,connection_id,reference,revision,gateway_digest,payload,operation_count,operation_window)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(tenant_id,application_id,connection_id,reference)
         DO UPDATE SET revision=EXCLUDED.revision,payload=EXCLUDED.payload,
           operation_count=EXCLUDED.operation_count,operation_window=EXCLUDED.operation_window`,
        [
          ...scope,
          reference,
          next.revision,
          gatewayDigest,
          this.protection.seal(this.purpose(scope, reference), next),
          count + 1,
          window,
        ],
      );
      await client.query(
        `INSERT INTO servinexa_commerce_operations
         (tenant_id,application_id,connection_id,operation_id,reference,request_digest,request_payload,state,actor_id,created_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,'unknown',$8,$9)`,
        [
          ...scope,
          command.request_id,
          reference,
          requestDigest,
          this.protection.seal(
            this.operationPurpose(scope, command.request_id),
            {
              request,
              checkout_origins: config.checkout_origins,
            } satisfies StoredOperation,
          ),
          actor,
          this.clock(),
        ],
      );
      return {
        current: next,
        request,
        checkout_origins: config.checkout_origins,
      };
    });
    if (!reservation.request) return reservation.current;
    let result: CommerceGatewayResult;
    try {
      result = commerceGatewayResult(
        await send(reservation.request),
        reservation.request,
        { ...config, checkout_origins: reservation.checkout_origins },
        this.clock(),
      );
    } catch (error) {
      if (error instanceof CommerceDispatchNotStarted)
        return this.settle(scope, reference, command.request_id, {
          outcome: "rejected",
          code: "not_executed",
        });
      return reservation.current;
    }
    return this.settle(scope, reference, command.request_id, result);
  }
  async reconcile(
    scope: Scope,
    reference: string,
    input: unknown,
    config: CommerceGatewayConfiguration,
    catalog: string,
    send: (request: CommerceGatewayRequest) => Promise<unknown>,
  ): Promise<CommerceCheckoutView> {
    this.validateReference(reference);
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).join(",") !== "confirmProviderCalls" ||
      (input as { confirmProviderCalls: unknown }).confirmProviderCalls !== true
    )
      throw new ControlRejected(422, "COMMERCE_CONFIRMATION_REQUIRED");
    const request = await this.transaction(async (client) => {
      await verifyCommerceCheckoutSchema(client);
      const row = await this.row(client, scope, reference);
      if (!row) throw new ControlRejected(404, "NOT_FOUND");
      if (row.gateway_digest !== gatewayIdentity(config, catalog))
        throw new ControlRejected(409, "COMMERCE_GATEWAY_CHANGED");
      const view = this.view(scope, reference, row);
      if (view.operation.state !== "unknown")
        throw new ControlRejected(409, "COMMERCE_STATE_CONFLICT");
      const operation = (
        await client.query<OperationRow>(
          `SELECT request_payload FROM servinexa_commerce_operations
         WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND operation_id=$4`,
          [...scope, view.operation.id],
        )
      ).rows[0];
      if (!operation) throw new ControlRejected(409, "COMMERCE_STATE_CONFLICT");
      const original = this.protection.open<StoredOperation>(
        this.operationPurpose(scope, view.operation.id),
        operation.request_payload,
      );
      return {
        ...original,
        request: { ...original.request, command: "operation.lookup" as const },
      };
    });
    let result: CommerceGatewayResult;
    try {
      result = commerceGatewayResult(
        await send(request.request),
        request.request,
        { ...config, checkout_origins: request.checkout_origins },
        this.clock(),
      );
    } catch {
      return this.transaction((client) =>
        this.current(client, scope, reference),
      );
    }
    return this.settle(scope, reference, request.request.operation_id, result);
  }
  private settle(
    scope: Scope,
    reference: string,
    operationId: string,
    result: CommerceGatewayResult,
  ) {
    return this.transaction(async (client) => {
      const row = await this.row(client, scope, reference, true);
      if (!row) throw new ControlRejected(409, "COMMERCE_STATE_CONFLICT");
      const view = this.view(scope, reference, row);
      const operation = (
        await client.query<OperationRow>(
          `SELECT state,result_digest FROM servinexa_commerce_operations
         WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND operation_id=$4 FOR UPDATE`,
          [...scope, operationId],
        )
      ).rows[0];
      if (!operation) throw new ControlRejected(409, "COMMERCE_STATE_CONFLICT");
      if (result.outcome === "pending") return view;
      if (operation.state !== "unknown") {
        if (operation.result_digest !== digest(result))
          throw new ControlRejected(409, "COMMERCE_RESULT_CONFLICT");
        return view;
      }
      if (
        view.operation.id !== operationId ||
        view.operation.state !== "unknown"
      )
        throw new ControlRejected(409, "COMMERCE_STATE_CONFLICT");
      const next: CommerceCheckoutView = {
        revision: view.revision + 1,
        snapshot:
          result.outcome === "succeeded" ? result.snapshot : view.snapshot,
        operation: {
          ...view.operation,
          state: result.outcome,
          ...(result.outcome === "rejected" ? { code: result.code } : {}),
        },
      };
      await client.query(
        `UPDATE servinexa_commerce_checkouts SET revision=$5,payload=$6
         WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND reference=$4`,
        [
          ...scope,
          reference,
          next.revision,
          this.protection.seal(this.purpose(scope, reference), next),
        ],
      );
      await client.query(
        `UPDATE servinexa_commerce_operations SET state=$5,result_digest=$6
         WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND operation_id=$4 AND state='unknown'`,
        [...scope, operationId, result.outcome, digest(result)],
      );
      return next;
    });
  }
}

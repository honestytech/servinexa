import { sql } from "drizzle-orm";
import {
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  unique,
  varchar,
} from "drizzle-orm/pg-core";
import type { InvocationStatus } from "../application/journal.js";

// Reference-only projection of the existing customer key; never generate schema from it.
export const customers = pgTable("customers", {
  id: varchar({ length: 64 }).primaryKey(),
});
export const conversations = pgTable(
  "runtime_conversations",
  {
    id: varchar({ length: 64 }).primaryKey(),
    tenant_id: varchar({ length: 64 }).notNull(),
    actor_id: varchar({ length: 64 }).notNull(),
    execution_id: varchar({ length: 64 }).notNull(),
    definition: text().notNull(),
    definition_digest: varchar({ length: 64 }).notNull(),
    capabilities: text().notNull(),
    state: text().notNull(),
    revision: integer().notNull(),
    created_at: doublePrecision().notNull(),
    updated_at: doublePrecision().notNull(),
  },
  (table) => [
    unique("runtime_conversations_execution_id_key").on(table.execution_id),
    unique("runtime_conversations_id_tenant_id_key").on(
      table.id,
      table.tenant_id,
    ),
    foreignKey({
      name: "runtime_conversations_tenant_id_fkey",
      columns: [table.tenant_id],
      foreignColumns: [customers.id],
    }),
    check("runtime_conversations_revision_check", sql`${table.revision} >= 0`),
    index("runtime_conversation_tenant").on(table.tenant_id),
  ],
);
export const invocations = pgTable(
  "runtime_invocations",
  {
    id: varchar({ length: 64 }).primaryKey(),
    tenant_id: varchar({ length: 64 }).notNull(),
    conversation_id: varchar({ length: 64 }).notNull(),
    idempotency_key: varchar({ length: 64 }).notNull(),
    request: text().notNull(),
    request_digest: varchar({ length: 64 }).notNull(),
    status: varchar({ length: 32 }).notNull().$type<InvocationStatus>(),
    attempts: integer().notNull(),
    claim_digest: varchar({ length: 64 }),
    claimed_by: varchar({ length: 64 }),
    lease_until: doublePrecision(),
    confirmation_id: varchar({ length: 32 }),
    authorized_by: varchar({ length: 64 }),
    authorized_at: doublePrecision(),
    result: text(),
    result_digest: varchar({ length: 64 }),
    receipts: text().notNull(),
    last_error: varchar({ length: 32 }),
    created_at: doublePrecision().notNull(),
    updated_at: doublePrecision().notNull(),
    dispatch_started_at: doublePrecision(),
    integration_digest: varchar({ length: 64 }),
  },
  (table) => [
    foreignKey({
      name: "runtime_invocations_conversation_id_tenant_id_fkey",
      columns: [table.conversation_id, table.tenant_id],
      foreignColumns: [conversations.id, conversations.tenant_id],
    }),
    foreignKey({
      name: "runtime_invocations_tenant_id_fkey",
      columns: [table.tenant_id],
      foreignColumns: [customers.id],
    }),
    unique("runtime_invocations_id_tenant_id_key").on(
      table.id,
      table.tenant_id,
    ),
    unique("runtime_invocations_idempotency_key_key").on(table.idempotency_key),
    check(
      "runtime_invocations_attempts_check",
      sql`${table.attempts} >= 0 AND ${table.attempts} <= 1`,
    ),
    check(
      "runtime_invocations_status_check",
      sql`${table.status} IN ('awaiting_authorization','awaiting_confirmation','ready','claimed','succeeded','failed','unknown')`,
    ),
    index("runtime_invocation_dispatch").on(table.status, table.lease_until),
  ],
);
export const confirmations = pgTable(
  "runtime_confirmations",
  {
    id: varchar({ length: 32 }).primaryKey(),
    invocation_id: varchar({ length: 64 }).notNull(),
    tenant_id: varchar({ length: 64 }).notNull(),
    actor_id: varchar({ length: 64 }).notNull(),
    request_digest: varchar({ length: 64 }).notNull(),
    created_at: doublePrecision().notNull(),
    expires_at: doublePrecision().notNull(),
    consumed_at: doublePrecision(),
  },
  (table) => [
    foreignKey({
      name: "runtime_confirmations_invocation_id_tenant_id_fkey",
      columns: [table.invocation_id, table.tenant_id],
      foreignColumns: [invocations.id, invocations.tenant_id],
    }),
    foreignKey({
      name: "runtime_confirmations_tenant_id_fkey",
      columns: [table.tenant_id],
      foreignColumns: [customers.id],
    }),
  ],
);
export const turns = pgTable(
  "runtime_turns",
  {
    conversation_id: varchar({ length: 64 }).notNull(),
    id: varchar({ length: 64 }).notNull(),
    actor_id: varchar({ length: 64 }).notNull(),
    input_digest: varchar({ length: 64 }).notNull(),
    outcome: text().notNull(),
    revision: integer().notNull(),
    created_at: doublePrecision().notNull(),
  },
  (table) => [
    primaryKey({
      name: "runtime_turns_pkey",
      columns: [table.conversation_id, table.id],
    }),
    foreignKey({
      name: "runtime_turns_conversation_id_fkey",
      columns: [table.conversation_id],
      foreignColumns: [conversations.id],
    }),
  ],
);

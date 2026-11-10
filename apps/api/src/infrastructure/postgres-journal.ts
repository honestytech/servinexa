import { createHash } from "node:crypto";
import { and, eq, lte, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import type {
  ConfirmationRow,
  ConversationRow,
  InvocationInsert,
  InvocationJournal,
  InvocationPatch,
  JournalTransaction,
  TurnRow,
} from "../application/journal.js";
import * as schema from "./schema.js";

export function advisoryLockId(key: string): bigint {
  return createHash("sha256").update(key, "utf8").digest().readBigInt64BE(0);
}
type Database = NodePgDatabase<typeof schema>;

class PostgresTransaction implements JournalTransaction {
  constructor(
    private readonly db: Pick<Database, "select" | "insert" | "update">,
  ) {}
  async conversationExists(id: string) {
    return (
      (
        await this.db
          .select({ id: schema.conversations.id })
          .from(schema.conversations)
          .where(eq(schema.conversations.id, id))
          .for("update")
      ).length !== 0
    );
  }
  async loadConversation(id: string, tenant: string) {
    return (
      await this.db
        .select()
        .from(schema.conversations)
        .where(
          and(
            eq(schema.conversations.id, id),
            eq(schema.conversations.tenant_id, tenant),
          ),
        )
        .for("update")
    )[0];
  }
  async insertConversation(row: ConversationRow) {
    await this.db.insert(schema.conversations).values(row);
  }
  async saveConversation(
    id: string,
    revision: number,
    state: string,
    now: number,
  ) {
    return (
      (
        await this.db
          .update(schema.conversations)
          .set({ state, revision: revision + 1, updated_at: now })
          .where(
            and(
              eq(schema.conversations.id, id),
              eq(schema.conversations.revision, revision),
            ),
          )
          .returning({ id: schema.conversations.id })
      ).length === 1
    );
  }
  async findInvocation(id: string) {
    return (
      await this.db
        .select()
        .from(schema.invocations)
        .where(eq(schema.invocations.id, id))
    )[0];
  }
  async loadInvocation(id: string, conversation: string, tenant: string) {
    return (
      await this.db
        .select()
        .from(schema.invocations)
        .where(
          and(
            eq(schema.invocations.id, id),
            eq(schema.invocations.conversation_id, conversation),
            eq(schema.invocations.tenant_id, tenant),
          ),
        )
        .for("update")
    )[0];
  }
  async insertInvocation(row: InvocationInsert) {
    await this.db.insert(schema.invocations).values(row);
  }
  async updateInvocation(id: string, patch: InvocationPatch) {
    await this.db
      .update(schema.invocations)
      .set(patch)
      .where(eq(schema.invocations.id, id));
  }
  async insertConfirmation(row: Omit<ConfirmationRow, "consumed_at">) {
    await this.db.insert(schema.confirmations).values(row);
  }
  async loadConfirmation(
    id: string,
    invocation: string,
    tenant: string,
    actor: string,
  ) {
    return (
      await this.db
        .select()
        .from(schema.confirmations)
        .where(
          and(
            eq(schema.confirmations.id, id),
            eq(schema.confirmations.invocation_id, invocation),
            eq(schema.confirmations.tenant_id, tenant),
            eq(schema.confirmations.actor_id, actor),
          ),
        )
        .for("update")
    )[0];
  }
  async consumeConfirmation(id: string, now: number) {
    await this.db
      .update(schema.confirmations)
      .set({ consumed_at: now })
      .where(eq(schema.confirmations.id, id));
  }
  async loadTurn(conversation: string, id: string) {
    return (
      await this.db
        .select()
        .from(schema.turns)
        .where(
          and(
            eq(schema.turns.conversation_id, conversation),
            eq(schema.turns.id, id),
          ),
        )
    )[0];
  }
  async insertTurn(row: TurnRow) {
    await this.db.insert(schema.turns).values(row);
  }
  async expiredInvocations(conversation: string, now: number) {
    return this.db
      .select()
      .from(schema.invocations)
      .where(
        and(
          eq(schema.invocations.conversation_id, conversation),
          eq(schema.invocations.status, "claimed"),
          lte(schema.invocations.lease_until, now),
        ),
      )
      .for("update");
  }
}
export class PostgresInvocationJournal implements InvocationJournal {
  readonly #db: Database;
  constructor(pool: Pool) {
    this.#db = drizzle(pool, { schema, logger: false });
  }
  async transaction<T>(
    lockKey: string,
    work: (tx: JournalTransaction) => Promise<T>,
  ): Promise<T> {
    return this.#db.transaction(
      async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(${advisoryLockId(lockKey).toString()}::bigint)`,
        );
        return work(new PostgresTransaction(tx));
      },
      { isolationLevel: "read committed" },
    );
  }
}

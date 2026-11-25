import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type {
  ControlIdentity,
  WhatsAppReviewOutcome,
} from "@servinexa/contracts";
import type { ConfirmedReviewStore } from "../application/whatsapp-review.js";
import { requireReviewOperator } from "../application/whatsapp-review.js";
import { ControlRejected } from "../application/control-policy.js";

interface Row {
  challenge: string | null;
  actor: string | null;
  fingerprint: string | null;
  expires_at: number;
  prepared_at: number;
  consumed: boolean;
  outcome: WhatsAppReviewOutcome | null;
  last_attempt_at: number;
  attempt_day: string;
  attempts: number;
}
export class GuardedWhatsAppReviewStore<
  Principal,
> implements ConfirmedReviewStore<Principal> {
  constructor(
    private readonly pool: Pool,
    private readonly guard: (
      actor: Principal,
      client: PoolClient,
    ) => Promise<string>,
    private readonly recheck?: (
      actor: Principal,
      client: PoolClient,
    ) => Promise<void>,
  ) {}
  private async locked<T>(
    actor: Principal | null,
    work: (
      client: PoolClient,
      row: Row,
      now: number,
      actorKey: string | null,
    ) => Promise<T>,
  ) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='2s'");
      await client.query("SET LOCAL statement_timeout='5s'");
      const actorKey = actor === null ? null : await this.guard(actor, client);
      const result = await client.query<Row>(
        "SELECT * FROM servinexa_whatsapp_review WHERE singleton=true FOR UPDATE",
      );
      if (result.rows.length !== 1)
        throw new ControlRejected(503, "WHATSAPP_REVIEW_UNAVAILABLE");
      if (actor !== null && this.recheck) await this.recheck(actor, client);
      const now = Number(
        (
          await client.query(
            "SELECT extract(epoch FROM clock_timestamp())::double precision AS now",
          )
        ).rows[0].now,
      );
      const value = await work(client, result.rows[0]!, now, actorKey);
      if (actor !== null && this.recheck) await this.recheck(actor, client);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async outcome(fingerprint: string) {
    const result = await this.pool.query<Pick<Row, "outcome" | "fingerprint">>(
      "SELECT outcome,fingerprint FROM servinexa_whatsapp_review WHERE singleton=true",
    );
    if (result.rows.length !== 1)
      throw new ControlRejected(503, "WHATSAPP_REVIEW_UNAVAILABLE");
    const row = result.rows[0]!;
    return row.outcome === "unknown" || row.fingerprint === fingerprint
      ? row.outcome
      : null;
  }
  prepare(actor: Principal, fingerprint: string) {
    return this.locked(actor, async (client, row, now, actorKey) => {
      if (row.outcome === "unknown")
        throw new ControlRejected(409, "WHATSAPP_REVIEW_UNKNOWN");
      if (
        now - row.prepared_at < 5 ||
        now - row.last_attempt_at < 60 ||
        (Number(row.attempt_day) === Math.floor(now / 86400) &&
          row.attempts >= 10)
      )
        throw new ControlRejected(429, "WHATSAPP_REVIEW_LIMIT");
      const challenge = randomUUID(),
        expires_at = now + 120;
      await client.query(
        `UPDATE servinexa_whatsapp_review SET challenge=$1,actor=$2,fingerprint=$3,
        expires_at=$4,prepared_at=$5,consumed=false,
        outcome=CASE WHEN fingerprint=$3 THEN outcome ELSE NULL END WHERE singleton=true`,
        [challenge, actorKey, fingerprint, expires_at, now],
      );
      return { challenge, expires_at };
    });
  }
  claim(actor: Principal, challenge: string, fingerprint: string) {
    return this.locked(actor, async (client, row, now, actorKey) => {
      if (
        row.challenge !== challenge ||
        row.actor !== actorKey ||
        row.fingerprint !== fingerprint
      )
        throw new ControlRejected(409, "WHATSAPP_REVIEW_CONFIRMATION_EXPIRED");
      if (row.consumed)
        return { dispatch: false, outcome: row.outcome ?? "unknown" };
      if (row.expires_at <= now)
        throw new ControlRejected(409, "WHATSAPP_REVIEW_CONFIRMATION_EXPIRED");
      if (row.outcome === "unknown")
        throw new ControlRejected(409, "WHATSAPP_REVIEW_UNKNOWN");
      const day = Math.floor(now / 86400);
      const attempts = Number(row.attempt_day) === day ? row.attempts : 0;
      if (now - row.last_attempt_at < 60 || attempts >= 10)
        throw new ControlRejected(429, "WHATSAPP_REVIEW_LIMIT");
      await client.query(
        `UPDATE servinexa_whatsapp_review SET consumed=true,outcome='unknown',
        last_attempt_at=$1,attempt_day=$2,attempts=$3 WHERE singleton=true`,
        [now, day, attempts + 1],
      );
      return { dispatch: true, outcome: "unknown" as const };
    });
  }
  async finish(challenge: string, outcome: WhatsAppReviewOutcome) {
    await this.locked(null, async (client, row) => {
      if (
        row.challenge !== challenge ||
        !row.consumed ||
        row.outcome !== "unknown"
      )
        throw new ControlRejected(409, "WHATSAPP_REVIEW_UNKNOWN");
      await client.query(
        "UPDATE servinexa_whatsapp_review SET outcome=$2 WHERE singleton=true AND challenge=$1",
        [challenge, outcome],
      );
    });
  }
}
export class PostgresWhatsAppReviewStore extends GuardedWhatsAppReviewStore<ControlIdentity> {
  constructor(
    pool: Pool,
    revalidate: (actor: ControlIdentity, client: PoolClient) => Promise<void>,
  ) {
    super(
      pool,
      async (actor, client) => {
        requireReviewOperator(actor);
        await revalidate(actor, client);
        return actor.actor_id;
      },
      revalidate,
    );
  }
}

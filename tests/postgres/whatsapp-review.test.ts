import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { PostgresWhatsAppReviewStore } from "../../apps/api/src/infrastructure/whatsapp-review-store.js";
import { WhatsAppReview } from "../../apps/api/src/application/whatsapp-review.js";
import { whatsAppReviewTarget } from "../../apps/api/src/config/whatsapp-review.js";
import {
  provisionWhatsAppReviewSchema,
  verifyWhatsAppReviewSchema,
} from "../../apps/api/src/bootstrap/whatsapp-review-schema.js";
import { reviewConfig, reviewOperator } from "../fixtures/whatsapp-review.js";

describe("owned PostgreSQL WhatsApp review durable one-use fencing", () => {
  let pool: Pool, administration: Pool;
  const schema = "test_whatsapp_review_" + randomUUID().replaceAll("-", "");
  const revalidate = vi.fn(async () => {});
  const fingerprint = whatsAppReviewTarget(reviewConfig).fingerprint;
  let store: PostgresWhatsAppReviewStore;
  beforeAll(async () => {
    const source = process.env.SERVINEXA_DEMO_TEST_DATABASE_URL;
    if (!source)
      throw new Error("Run owned PostgreSQL runner --whatsapp-review");
    const url = new URL(source);
    if (
      url.protocol !== "postgresql:" ||
      url.hostname !== "127.0.0.1" ||
      url.username !== "servinexa_demo" ||
      url.password ||
      url.pathname !== "/servinexa_demo" ||
      url.search
    )
      throw new Error("Non-fixture database refused");
    administration = new Pool({ connectionString: source });
    await administration.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({
      connectionString: source,
      options: "-csearch_path=" + schema,
      max: 8,
    });
    // The existing immutable-record function is supplied only inside this owned schema.
    await pool.query(`CREATE FUNCTION studio_immutable_record() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'immutable'; END $$`);
    await expect(verifyWhatsAppReviewSchema(pool)).rejects.toThrow();
    await provisionWhatsAppReviewSchema(pool);
    await provisionWhatsAppReviewSchema(pool);
    await verifyWhatsAppReviewSchema(pool);
    store = new PostgresWhatsAppReviewStore(pool, revalidate);
  });
  beforeEach(async () => {
    revalidate.mockClear();
    await pool.query("TRUNCATE servinexa_whatsapp_review");
    await pool.query(
      "INSERT INTO servinexa_whatsapp_review(singleton) VALUES(true)",
    );
  });
  afterAll(async () => {
    await pool?.end();
    if (administration) {
      await administration.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await administration.end();
    }
  });
  it("allows exactly one concurrent dispatch, survives new store instances, and replays safe terminal outcomes", async () => {
    const confirmation = await store.prepare(reviewOperator, fingerprint);
    const claims = await Promise.all(
      Array.from({ length: 8 }, () =>
        store.claim(reviewOperator, confirmation.challenge, fingerprint),
      ),
    );
    expect(claims.filter((claim) => claim.dispatch)).toHaveLength(1);
    expect(await store.outcome("changed-config")).toBe("unknown");
    await expect(
      store.prepare(reviewOperator, "changed-config"),
    ).rejects.toMatchObject({ code: "WHATSAPP_REVIEW_UNKNOWN" });
    const restarted = new PostgresWhatsAppReviewStore(pool, revalidate);
    expect(
      await restarted.claim(
        reviewOperator,
        confirmation.challenge,
        fingerprint,
      ),
    ).toEqual({ dispatch: false, outcome: "unknown" });
    await restarted.finish(confirmation.challenge, "accepted");
    expect(
      await restarted.claim(
        reviewOperator,
        confirmation.challenge,
        fingerprint,
      ),
    ).toEqual({ dispatch: false, outcome: "accepted" });
    expect(await restarted.outcome(fingerprint)).toBe("accepted");
    expect(await restarted.outcome("changed-config")).toBeNull();
    const row = (await pool.query("SELECT * FROM servinexa_whatsapp_review"))
      .rows[0];
    expect(row.attempts).toBe(1);
    expect(row.actor).toBe(reviewOperator.actor_id);
    expect(row.fingerprint).toBe(fingerprint);
    expect(row.consumed).toBe(true);
    for (const secret of [
      reviewConfig.accessToken,
      reviewConfig.recipient,
      reviewConfig.phoneNumberId,
      reviewConfig.template,
    ])
      expect(JSON.stringify(row)).not.toContain(secret);
  });
  it("binds actor, configuration, expiry and replaced challenges without dispatching", async () => {
    const first = await store.prepare(reviewOperator, fingerprint);
    await expect(
      store.claim(
        { ...reviewOperator, actor_id: "operator.other" },
        first.challenge,
        fingerprint,
      ),
    ).rejects.toMatchObject({ code: "WHATSAPP_REVIEW_CONFIRMATION_EXPIRED" });
    await expect(
      store.claim(reviewOperator, first.challenge, "changed"),
    ).rejects.toMatchObject({ code: "WHATSAPP_REVIEW_CONFIRMATION_EXPIRED" });
    await pool.query(
      "UPDATE servinexa_whatsapp_review SET expires_at=0,prepared_at=0",
    );
    await expect(
      store.claim(reviewOperator, first.challenge, fingerprint),
    ).rejects.toMatchObject({ code: "WHATSAPP_REVIEW_CONFIRMATION_EXPIRED" });
    const second = await store.prepare(reviewOperator, fingerprint);
    expect(second.challenge).not.toBe(first.challenge);
    await expect(
      store.claim(reviewOperator, first.challenge, fingerprint),
    ).rejects.toMatchObject({ code: "WHATSAPP_REVIEW_CONFIRMATION_EXPIRED" });
    expect(
      (await pool.query("SELECT attempts FROM servinexa_whatsapp_review"))
        .rows[0].attempts,
    ).toBe(0);
    await expect(
      store.prepare(reviewOperator, fingerprint),
    ).rejects.toMatchObject({ code: "WHATSAPP_REVIEW_LIMIT" });
  });
  it("binds optional text parameters and exact Graph version without persisting their cleartext", async () => {
    const config = {
      ...reviewConfig,
      graphVersion: "v25.0" as const,
      templateBodyParameters: [
        "Synthetic Customer",
        "ORDER-SYNTHETIC-001",
        "December 1, 2026",
      ],
    };
    const original = whatsAppReviewTarget(config).fingerprint;
    const confirmation = await store.prepare(reviewOperator, original);
    for (const changed of [
      {
        ...config,
        templateBodyParameters: [
          "Changed Customer",
          "ORDER-SYNTHETIC-001",
          "December 1, 2026",
        ],
      },
      { ...config, graphVersion: "v27.0" as const },
    ])
      await expect(
        store.claim(
          reviewOperator,
          confirmation.challenge,
          whatsAppReviewTarget(changed).fingerprint,
        ),
      ).rejects.toMatchObject({ code: "WHATSAPP_REVIEW_CONFIRMATION_EXPIRED" });
    expect(
      await store.claim(reviewOperator, confirmation.challenge, original),
    ).toEqual({ dispatch: true, outcome: "unknown" });
    await expect(
      store.prepare(
        reviewOperator,
        whatsAppReviewTarget({ ...config, graphVersion: "v27.0" }).fingerprint,
      ),
    ).rejects.toMatchObject({ code: "WHATSAPP_REVIEW_UNKNOWN" });
    const row = (await pool.query("SELECT * FROM servinexa_whatsapp_review"))
      .rows[0];
    expect(row.fingerprint).toBe(original);
    for (const parameter of config.templateBodyParameters)
      expect(JSON.stringify(row)).not.toContain(parameter);
  });
  it("enforces durable global minute and UTC-day quotas and rechecks them before dispatch", async () => {
    const first = await store.prepare(reviewOperator, fingerprint);
    await store.claim(reviewOperator, first.challenge, fingerprint);
    await store.finish(first.challenge, "rejected");
    await expect(
      store.prepare(reviewOperator, fingerprint),
    ).rejects.toMatchObject({ code: "WHATSAPP_REVIEW_LIMIT" });
    await pool.query(
      "UPDATE servinexa_whatsapp_review SET last_attempt_at=0,prepared_at=0,attempts=10",
    );
    await expect(
      store.prepare(reviewOperator, fingerprint),
    ).rejects.toMatchObject({ code: "WHATSAPP_REVIEW_LIMIT" });
    await pool.query(
      "UPDATE servinexa_whatsapp_review SET attempt_day=attempt_day-1",
    );
    const second = await store.prepare(reviewOperator, fingerprint);
    await pool.query(
      "UPDATE servinexa_whatsapp_review SET attempt_day=floor(extract(epoch FROM clock_timestamp())/86400),attempts=10",
    );
    await expect(
      store.claim(reviewOperator, second.challenge, fingerprint),
    ).rejects.toMatchObject({ code: "WHATSAPP_REVIEW_LIMIT" });
    await pool.query(
      "UPDATE servinexa_whatsapp_review SET attempt_day=attempt_day-1",
    );
    expect(
      (await store.claim(reviewOperator, second.challenge, fingerprint))
        .dispatch,
    ).toBe(true);
    expect(
      (await pool.query("SELECT attempts FROM servinexa_whatsapp_review"))
        .rows[0].attempts,
    ).toBe(1);
  });
  it("never redispatches after a lost response/restart, even on configuration rotation", async () => {
    const sender = {
      send: vi.fn(async () => {
        throw new Error(reviewConfig.accessToken);
      }),
    };
    const service = new WhatsAppReview(
      whatsAppReviewTarget(reviewConfig),
      store,
      sender,
      async () => {},
    );
    const confirmation = await service.prepare(reviewOperator);
    expect(
      await service.send(reviewOperator, {
        challenge: confirmation.challenge,
        confirmed: true,
      }),
    ).toEqual({ outcome: "unknown" });
    const restarted = new WhatsAppReview(
      whatsAppReviewTarget(reviewConfig),
      new PostgresWhatsAppReviewStore(pool, revalidate),
      sender,
      async () => {},
    );
    expect(
      await restarted.send(reviewOperator, {
        challenge: confirmation.challenge,
        confirmed: true,
      }),
    ).toEqual({ outcome: "unknown" });
    await expect(restarted.prepare(reviewOperator)).rejects.toMatchObject({
      code: "WHATSAPP_REVIEW_UNKNOWN",
    });
    await expect(
      store.prepare(reviewOperator, "rotated"),
    ).rejects.toMatchObject({ code: "WHATSAPP_REVIEW_UNKNOWN" });
    expect(sender.send).toHaveBeenCalledTimes(1);
  });
  it("does not associate an old acceptance with a rotated target or revive its challenge", async () => {
    const confirmation = await store.prepare(reviewOperator, fingerprint);
    await store.claim(reviewOperator, confirmation.challenge, fingerprint);
    await store.finish(confirmation.challenge, "accepted");
    await pool.query(
      "UPDATE servinexa_whatsapp_review SET prepared_at=0,last_attempt_at=0",
    );
    await store.prepare(reviewOperator, "rotated");
    expect(await store.outcome("rotated")).toBeNull();
    await expect(
      store.claim(reviewOperator, confirmation.challenge, fingerprint),
    ).rejects.toMatchObject({ code: "WHATSAPP_REVIEW_CONFIRMATION_EXPIRED" });
  });
  it("revalidates revocation inside the locked transaction and refuses lost fence rows without provisioning", async () => {
    const confirmation = await store.prepare(reviewOperator, fingerprint);
    revalidate.mockRejectedValueOnce(new Error("revoked"));
    await expect(
      store.claim(reviewOperator, confirmation.challenge, fingerprint),
    ).rejects.toThrow("revoked");
    expect(
      (await pool.query("SELECT consumed FROM servinexa_whatsapp_review"))
        .rows[0].consumed,
    ).toBe(false);
    await pool.query("DELETE FROM servinexa_whatsapp_review");
    await expect(
      store.prepare(reviewOperator, fingerprint),
    ).rejects.toMatchObject({ code: "WHATSAPP_REVIEW_UNAVAILABLE" });
    await expect(verifyWhatsAppReviewSchema(pool)).rejects.toThrow(
      "provisioning",
    );
  });
  it("denies an Operator whose authority expires while waiting for the shared sender lock", async () => {
    const confirmation = await store.prepare(reviewOperator, fingerprint);
    const blocker = await pool.connect();
    let authorized = true,
      checked!: () => void;
    const validated = new Promise<void>((resolve) => {
      checked = resolve;
    });
    const guarded = new PostgresWhatsAppReviewStore(pool, async () => {
      checked();
      if (!authorized) throw new Error("expired operator session");
    });
    const sender = {
      send: vi.fn(async () => ({ outcome: "accepted" as const })),
    };
    const service = new WhatsAppReview(
      whatsAppReviewTarget(reviewConfig),
      guarded,
      sender,
      async () => {},
    );
    try {
      await blocker.query("BEGIN");
      await blocker.query(
        "SELECT 1 FROM servinexa_whatsapp_review WHERE singleton=true FOR UPDATE",
      );
      const result = expect(
        service.send(reviewOperator, {
          challenge: confirmation.challenge,
          confirmed: true,
        }),
      ).rejects.toThrow("expired operator session");
      await validated;
      authorized = false;
      await blocker.query("COMMIT");
      await result;
      expect(sender.send).not.toHaveBeenCalled();
      expect(
        (
          await pool.query(
            "SELECT consumed,attempts,outcome FROM servinexa_whatsapp_review",
          )
        ).rows[0],
      ).toMatchObject({ consumed: false, attempts: 0, outcome: null });
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
  });
  it("rolls back an Operator claim when authority expires immediately before commit", async () => {
    const confirmation = await store.prepare(reviewOperator, fingerprint);
    let checks = 0;
    const guarded = new PostgresWhatsAppReviewStore(pool, async () => {
      if (++checks === 3) throw new Error("expired operator session");
    });
    const sender = {
      send: vi.fn(async () => ({ outcome: "accepted" as const })),
    };
    const service = new WhatsAppReview(
      whatsAppReviewTarget(reviewConfig),
      guarded,
      sender,
      async () => {},
    );
    await expect(
      service.send(reviewOperator, {
        challenge: confirmation.challenge,
        confirmed: true,
      }),
    ).rejects.toThrow("expired operator session");
    expect(sender.send).not.toHaveBeenCalled();
    expect(
      (
        await pool.query(
          "SELECT consumed,attempts,outcome FROM servinexa_whatsapp_review",
        )
      ).rows[0],
    ).toMatchObject({ consumed: false, attempts: 0, outcome: null });
  });
});

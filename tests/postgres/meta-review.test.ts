import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool, type PoolClient } from "pg";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  MetaReviewAuth,
  metaReviewHash,
  type ReviewPrincipal,
} from "../../apps/api/src/infrastructure/meta-review-auth.js";
import {
  provisionMetaReviewSchema,
  verifyMetaReviewSchema,
} from "../../apps/api/src/bootstrap/meta-review-schema.js";
import {
  provisionMetaReviewGrant,
  revokeMetaReviewGrant,
  type ReviewCredential,
} from "../../apps/api/src/bootstrap/meta-review-grants.js";
import { provisionWhatsAppReviewSchema } from "../../apps/api/src/bootstrap/whatsapp-review-schema.js";
import { MetaReviewCredentialFile } from "../../apps/api/src/bootstrap/meta-review-credential-file.js";
import {
  GuardedWhatsAppReviewStore,
  PostgresWhatsAppReviewStore,
} from "../../apps/api/src/infrastructure/whatsapp-review-store.js";
import {
  ConfirmedReview,
  WhatsAppReview,
} from "../../apps/api/src/application/whatsapp-review.js";
import { whatsAppReviewTarget } from "../../apps/api/src/config/whatsapp-review.js";
import { createApp } from "../../apps/api/src/app.js";
import { reviewConfig, reviewOperator } from "../fixtures/whatsapp-review.js";

describe("owned PostgreSQL isolated Meta reviewer grant and shared send fencing", () => {
  let pool: Pool,
    administration: Pool,
    auth: MetaReviewAuth,
    credential: ReviewCredential,
    principal: ReviewPrincipal;
  let store: GuardedWhatsAppReviewStore<ReviewPrincipal>,
    operatorStore: PostgresWhatsAppReviewStore;
  const schema = "test_meta_review_" + randomUUID().replaceAll("-", "");
  const target = whatsAppReviewTarget(reviewConfig);
  async function clearThrottle() {
    await pool.query(
      "DELETE FROM servinexa_meta_review_throttle WHERE key<>'!schema'",
    );
  }
  async function elapsed() {
    await pool.query(
      "UPDATE servinexa_whatsapp_review SET prepared_at=0,last_attempt_at=0",
    );
  }
  beforeAll(async () => {
    const source = process.env.SERVINEXA_DEMO_TEST_DATABASE_URL;
    if (
      !source ||
      !/^postgresql:\/\/servinexa_demo@127\.0\.0\.1:\d+\/servinexa_demo$/.test(
        source,
      )
    )
      throw new Error("Only owned loopback PostgreSQL fixture allowed");
    administration = new Pool({ connectionString: source });
    await administration.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({
      connectionString: source,
      options: "-csearch_path=" + schema,
      max: 10,
    });
    await pool.query(`CREATE FUNCTION studio_immutable_record() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'immutable'; END $$`);
    await expect(verifyMetaReviewSchema(pool)).rejects.toThrow();
    await provisionWhatsAppReviewSchema(pool);
    await provisionMetaReviewSchema(pool);
    await provisionMetaReviewSchema(pool);
    auth = new MetaReviewAuth(pool);
    store = new GuardedWhatsAppReviewStore(
      pool,
      (actor, client) => auth.guard(actor, client),
      async (actor, client) => {
        await auth.guard(actor, client);
      },
    );
    operatorStore = new PostgresWhatsAppReviewStore(pool, async () => {});
    const issued = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
    await provisionMetaReviewGrant(pool, issued, async (value) => {
      credential = value;
    });
    expect(
      Date.parse(credential.valid_until) - Date.parse(issued),
    ).toBeGreaterThanOrEqual(365 * 86400000);
    expect(
      Date.parse(credential.valid_until) - Date.parse(issued),
    ).toBeLessThan(365 * 86400000 + 300000);
  });
  beforeEach(async () => {
    await pool.query(
      "UPDATE servinexa_meta_review_account SET disabled=false,valid_until=$1",
      [Date.parse(credential.valid_until) / 1000],
    );
    await clearThrottle();
    await pool.query("DELETE FROM servinexa_meta_review_session");
    await pool.query("TRUNCATE servinexa_whatsapp_review");
    await pool.query(
      "INSERT INTO servinexa_whatsapp_review(singleton) VALUES(true)",
    );
    principal = await auth.principal(
      await auth.login({
        username: credential.username,
        password: credential.password,
      }),
    );
  });
  afterAll(async () => {
    await pool?.end();
    if (administration) {
      await administration.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await administration.end();
    }
  });
  it("keeps only scrypt salt/hash and hashed one-hour sessions, rejects unknown and wrong passwords, refuses overwrite", async () => {
    const row = (
      await pool.query("SELECT * FROM servinexa_meta_review_account")
    ).rows[0];
    expect(row.password_hash).not.toBe(credential.password);
    expect(row.salt).toHaveLength(64);
    expect(row.workspace_scope).not.toBe(row.id);
    expect(row.descriptor).toEqual({
      synthetic: true,
      read_only: true,
      record: "review-sample-001",
    });
    const session = (
      await pool.query("SELECT * FROM servinexa_meta_review_session")
    ).rows[0];
    expect(session.token_hash).toBe(principal.sessionHash);
    expect(Number(session.expires_at) - Number(session.created_at)).toBe(3600);
    await clearThrottle();
    await expect(
      auth.login({
        username: credential.username,
        password: randomBytes(32).toString("hex"),
      }),
    ).rejects.toMatchObject({ status: 401 });
    await clearThrottle();
    await expect(
      auth.login({
        username: "review_" + randomBytes(16).toString("hex"),
        password: "synthetic",
      }),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      provisionMetaReviewGrant(
        pool,
        new Date(Math.floor(Date.now() / 1000) * 1000).toISOString(),
        async () => {
          throw new Error("must not persist");
        },
      ),
    ).rejects.toThrow("cannot be overwritten");
    await expect(
      pool.query(
        "UPDATE servinexa_meta_review_throttle SET digest=$1 WHERE key='!schema'",
        ["a".repeat(64)],
      ),
    ).rejects.toThrow("immutable");
  });
  it("checks DB session/grant expiry, revoked binding and independently validates reviewer principals", async () => {
    await pool.query(
      "UPDATE servinexa_meta_review_session SET expires_at=created_at+0.001",
    );
    await expect(auth.validate(principal)).rejects.toMatchObject({
      status: 401,
    });
    await pool.query(
      "UPDATE servinexa_meta_review_session SET expires_at=created_at+3600",
    );
    await pool.query("UPDATE servinexa_meta_review_account SET valid_until=1");
    await expect(auth.validate(principal)).rejects.toMatchObject({
      status: 401,
    });
    await pool.query(
      "UPDATE servinexa_meta_review_account SET valid_until=$1",
      [Date.parse(credential.valid_until) / 1000],
    );
    await expect(
      auth.validate({ ...principal, accountId: randomUUID() }),
    ).rejects.toMatchObject({ status: 401 });
    await revokeMetaReviewGrant(pool, credential.account_id);
    await expect(auth.validate(principal)).rejects.toMatchObject({
      status: 401,
    });
    expect(
      Number(
        (await pool.query("SELECT count(*) FROM servinexa_meta_review_session"))
          .rows[0].count,
      ),
    ).toBe(0);
  });
  it("caps active sessions at five, bounds persistent abuse and uses temporary rather than permanent delays", async () => {
    for (let i = 0; i < 6; i++) {
      await clearThrottle();
      await auth.login({
        username: credential.username,
        password: credential.password,
      });
    }
    expect(
      Number(
        (await pool.query("SELECT count(*) FROM servinexa_meta_review_session"))
          .rows[0].count,
      ),
    ).toBe(5);
    await expect(auth.validate(principal)).rejects.toMatchObject({
      status: 401,
    });
    await clearThrottle();
    await expect(
      auth.login({ username: credential.username, password: "wrong" }),
    ).rejects.toMatchObject({ status: 401 });
    await pool.query(
      "UPDATE servinexa_meta_review_throttle SET next_allowed=extract(epoch FROM clock_timestamp())+60 WHERE key=$1",
      [metaReviewHash(credential.username)],
    );
    await expect(
      auth.login({
        username: credential.username,
        password: credential.password,
      }),
    ).rejects.toMatchObject({ status: 429 });
    await pool.query(
      "UPDATE servinexa_meta_review_throttle SET next_allowed=0,failures=16 WHERE key=$1",
      [metaReviewHash(credential.username)],
    );
    await pool.query(
      "UPDATE servinexa_meta_review_throttle SET next_allowed=0 WHERE key='!global'",
    );
    await expect(
      auth.login({
        username: credential.username,
        password: credential.password,
      }),
    ).resolves.toMatch(/^mr1_/);
    await clearThrottle();
    await pool.query(`INSERT INTO servinexa_meta_review_throttle(key,touched_at)
      SELECT md5(n::text)||md5(n::text),extract(epoch FROM clock_timestamp()) FROM generate_series(1,1025) n`);
    await expect(
      auth.login({
        username: credential.username,
        password: credential.password,
      }),
    ).rejects.toMatchObject({ status: 429 });
    await expect(
      auth.login({
        username: "review_" + randomBytes(16).toString("hex"),
        password: "synthetic",
      }),
    ).rejects.toMatchObject({ status: 401 });
    expect(
      Number(
        (
          await pool.query(
            "SELECT count(*) FROM servinexa_meta_review_throttle",
          )
        ).rows[0].count,
      ),
    ).toBe(1026);
  });
  it("unknown-user floods create no persistent buckets and cannot delay a valid account login", async () => {
    await clearThrottle();
    const before = (
      await pool.query(
        "SELECT * FROM servinexa_meta_review_throttle ORDER BY key",
      )
    ).rows;
    for (let n = 0; n < 8; n++)
      await expect(
        auth.login({
          username: "review_" + randomBytes(16).toString("hex"),
          password: "synthetic",
        }),
      ).rejects.toMatchObject({
        status: 401,
        code: "META_REVIEW_LOGIN_REQUIRED",
      });
    expect(
      (
        await pool.query(
          "SELECT * FROM servinexa_meta_review_throttle ORDER BY key",
        )
      ).rows,
    ).toEqual(before);
    await expect(
      auth.login({
        username: credential.username,
        password: credential.password,
      }),
    ).resolves.toMatch(/^mr1_/);
  });
  it("unknown HTTP logins bypass an existing global delay without modifying real-account backoff", async () => {
    await pool.query(
      "UPDATE servinexa_meta_review_throttle SET next_allowed=extract(epoch FROM clock_timestamp())+60 WHERE key<>'!schema'",
    );
    const before = (
      await pool.query(
        "SELECT * FROM servinexa_meta_review_throttle ORDER BY key",
      )
    ).rows;
    const app = createApp(undefined, {
      metaReview: {
        origin: "https://servinexa.com",
        auth,
        review: new ConfirmedReview(target, store, { send: vi.fn() }, (p) =>
          auth.validate(p),
        ),
      },
    });
    const headers = {
      origin: "https://servinexa.com",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
    };
    try {
      for (let n = 0; n < 3; n++)
        expect(
          (
            await app.inject({
              method: "POST",
              url: "/control/api/meta-review/login",
              headers,
              payload: {
                username: "review_" + randomBytes(16).toString("hex"),
                password: "synthetic",
              },
            })
          ).statusCode,
        ).toBe(401);
      expect(
        (
          await pool.query(
            "SELECT * FROM servinexa_meta_review_throttle ORDER BY key",
          )
        ).rows,
      ).toEqual(before);
      await expect(
        auth.login({
          username: credential.username,
          password: credential.password,
        }),
      ).rejects.toMatchObject({ status: 429 });
    } finally {
      await app.close();
    }
  });
  it("shares principal-bound challenges, replay fencing, cooldown, unknown blocking and ten-per-UTC-day quota with unchanged Operator wrapper", async () => {
    const sender = {
      send: vi.fn(async () => ({ outcome: "accepted" as const })),
    };
    const reviewer = new ConfirmedReview(target, store, sender, (p) =>
      auth.validate(p),
    );
    const operator = new WhatsAppReview(
      target,
      operatorStore,
      sender,
      async () => {},
    );
    const confirmation = await reviewer.prepare(principal);
    const actorKey = (
      await pool.query("SELECT actor FROM servinexa_whatsapp_review")
    ).rows[0].actor;
    expect(actorKey).toBe("meta-review:" + principal.accountId);
    expect(actorKey).not.toMatch(/^operator\.[a-f0-9]{32}$/);
    await expect(
      operator.send(reviewOperator, {
        challenge: confirmation.challenge,
        confirmed: true,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(sender.send).not.toHaveBeenCalled();
    await expect(
      reviewer.send(principal, {
        challenge: confirmation.challenge,
        confirmed: true,
      }),
    ).resolves.toEqual({ outcome: "accepted" });
    await expect(
      reviewer.send(principal, {
        challenge: confirmation.challenge,
        confirmed: true,
      }),
    ).resolves.toEqual({ outcome: "accepted" });
    expect(sender.send).toHaveBeenCalledTimes(1);
    await expect(operator.prepare(reviewOperator)).rejects.toMatchObject({
      status: 429,
    });
    await elapsed();
    const op = await operator.prepare(reviewOperator);
    await expect(
      reviewer.send(principal, { challenge: op.challenge, confirmed: true }),
    ).rejects.toMatchObject({ status: 409 });
    sender.send.mockRejectedValueOnce(new Error("synthetic unknown"));
    expect(
      await operator.send(reviewOperator, {
        challenge: op.challenge,
        confirmed: true,
      }),
    ).toEqual({ outcome: "unknown" });
    await expect(reviewer.prepare(principal)).rejects.toMatchObject({
      code: "WHATSAPP_REVIEW_UNKNOWN",
    });
    await expect(operator.prepare(reviewOperator)).rejects.toMatchObject({
      code: "WHATSAPP_REVIEW_UNKNOWN",
    });
    await revokeMetaReviewGrant(pool, credential.account_id);
    expect(await operator.status(reviewOperator)).toMatchObject({
      configured: true,
      outcome: "unknown",
    });
    expect(
      Number(
        (await pool.query("SELECT attempts FROM servinexa_whatsapp_review"))
          .rows[0].attempts,
      ),
    ).toBe(2);
  });
  it("counts both principals toward exactly one shared ten-send quota", async () => {
    for (let n = 0; n < 10; n++) {
      await elapsed();
      const c =
        n % 2
          ? await operatorStore.prepare(reviewOperator, target.fingerprint)
          : await store.prepare(principal, target.fingerprint);
      if (n % 2)
        await operatorStore.claim(
          reviewOperator,
          c.challenge,
          target.fingerprint,
        );
      else await store.claim(principal, c.challenge, target.fingerprint);
      await store.finish(c.challenge, "accepted");
    }
    await elapsed();
    await expect(
      store.prepare(principal, target.fingerprint),
    ).rejects.toMatchObject({ status: 429 });
    await expect(
      operatorStore.prepare(reviewOperator, target.fingerprint),
    ).rejects.toMatchObject({ status: 429 });
  });
  it("checks DB grant expiry again after waiting for the shared singleton lock", async () => {
    const confirmation = await store.prepare(principal, target.fingerprint);
    const blocker = await pool.connect();
    try {
      await pool.query(
        "UPDATE servinexa_meta_review_session SET expires_at=extract(epoch FROM clock_timestamp())+0.4 WHERE token_hash=$1",
        [principal.sessionHash],
      );
      await blocker.query("BEGIN");
      await blocker.query(
        "SELECT 1 FROM servinexa_whatsapp_review WHERE singleton=true FOR UPDATE",
      );
      const claim = store.claim(
        principal,
        confirmation.challenge,
        target.fingerprint,
      );
      const expected = expect(claim).rejects.toMatchObject({ status: 401 });
      await new Promise((r) => setTimeout(r, 650));
      await blocker.query("COMMIT");
      await expected;
      expect(
        (
          await pool.query(
            "SELECT consumed,attempts FROM servinexa_whatsapp_review",
          )
        ).rows[0],
      ).toMatchObject({ consumed: false, attempts: 0 });
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
  });
  it("uses the supplied issuance timestamp only as a DB sanity check and rolls back a failed credential persistence", async () => {
    await revokeMetaReviewGrant(pool, credential.account_id);
    const future = new Date(
      Math.floor(Date.now() / 1000) * 1000 + 240000,
    ).toISOString();
    let attempted = false;
    const before = Date.now();
    await expect(
      provisionMetaReviewGrant(pool, future, async (value) => {
        attempted = true;
        expect(Date.parse(value.valid_until) - before).toBeLessThan(
          365 * 86400000 + 5000,
        );
        throw new Error("synthetic persistence failure");
      }),
    ).rejects.toThrow("synthetic persistence failure");
    expect(attempted).toBe(true);
    expect(
      Number(
        (await pool.query("SELECT count(*) FROM servinexa_meta_review_account"))
          .rows[0].count,
      ),
    ).toBe(1);
    await expect(
      provisionMetaReviewGrant(
        pool,
        new Date(Math.floor(Date.now() / 1000) * 1000 + 3600000).toISOString(),
        async () => {},
      ),
    ).rejects.toThrow("within five minutes");
  });
  it.each([
    "persistence-failed",
    "commit-response-lost",
    "rollback-response-lost",
  ])(
    "keeps recoverable credentials only when grant commit is uncertain (%s)",
    async (failure) => {
      await revokeMetaReviewGrant(pool, credential.account_id);
      const directory = await realpath(
        await mkdtemp(join(tmpdir(), "servinexa-review-grant-")),
      );
      const source = join(directory, "source");
      const owner = join(directory, "owner");
      await mkdir(source);
      await mkdir(owner, { mode: 0o700 });
      const path = join(owner, "reviewer.json");
      const output = await MetaReviewCredentialFile.destination(path, source);
      const client = await pool.connect();
      let issued: ReviewCredential | undefined;
      const query = (async (sql: string, values?: unknown[]) => {
        const result = await client.query(sql, values);
        if (
          sql === "COMMIT" ||
          (sql === "ROLLBACK" && failure === "rollback-response-lost")
        )
          throw new Error("synthetic transaction response lost");
        return result;
      }) as PoolClient["query"];
      const connection = new Proxy(client, {
        get(target, key) {
          if (key === "query") return query;
          const value = Reflect.get(target, key);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      const uncertain = {
        query: pool.query.bind(pool),
        connect: async () => connection,
      } as unknown as Pool;
      try {
        await expect(
          provisionMetaReviewGrant(
            uncertain,
            new Date(Math.floor(Date.now() / 1000) * 1000).toISOString(),
            async (value) => {
              issued = value;
              await output.persist(value);
              if (failure === "persistence-failed")
                throw new Error("synthetic persistence failure");
            },
            () => output.discard(),
          ),
        ).rejects.toThrow("synthetic");
        expect(issued).toBeDefined();
        const row = (
          await pool.query(
            "SELECT id,username FROM servinexa_meta_review_account WHERE id=$1",
            [issued!.account_id],
          )
        ).rows[0];
        if (failure === "persistence-failed") {
          await expect(stat(path)).rejects.toMatchObject({ code: "ENOENT" });
          expect(row).toBeUndefined();
        } else {
          expect(JSON.parse(await readFile(path, "utf8"))).toEqual(issued);
          expect((await stat(path)).mode & 0o777).toBe(0o600);
          expect(row).toMatchObject({
            id: issued!.account_id,
            username: issued!.username,
          });
          await clearThrottle();
          await expect(
            auth.login({
              username: issued!.username,
              password: issued!.password,
            }),
          ).resolves.toMatch(/^mr1_/);
        }
      } finally {
        if (issued) {
          await pool.query(
            "DELETE FROM servinexa_meta_review_session WHERE account_id=$1",
            [issued.account_id],
          );
          await pool.query(
            "DELETE FROM servinexa_meta_review_account WHERE id=$1",
            [issued.account_id],
          );
        }
        await rm(directory, { recursive: true, force: true });
      }
    },
  );
  it("rolls the claim back when the session expires immediately before commit, without consuming quota", async () => {
    const confirmation = await store.prepare(principal, target.fingerprint);
    await pool.query(
      "UPDATE servinexa_meta_review_session SET expires_at=extract(epoch FROM clock_timestamp())+0.75 WHERE token_hash=$1",
      [principal.sessionHash],
    );
    let checks = 0;
    const slowCommit = new GuardedWhatsAppReviewStore<ReviewPrincipal>(
      pool,
      (p, client) => auth.guard(p, client),
      async (p, client) => {
        if (++checks === 2) await new Promise((r) => setTimeout(r, 900));
        await auth.guard(p, client);
      },
    );
    await expect(
      slowCommit.claim(principal, confirmation.challenge, target.fingerprint),
    ).rejects.toMatchObject({ status: 401 });
    expect(
      (
        await pool.query(
          "SELECT consumed,attempts,outcome FROM servinexa_whatsapp_review",
        )
      ).rows[0],
    ).toMatchObject({
      consumed: false,
      attempts: 0,
      outcome: null,
    });
  });
  it("revocation waits for the claim guard account lock; after commit it cannot cancel the already fenced write", async () => {
    const confirmation = await store.prepare(principal, target.fingerprint);
    let release!: () => void, guarded!: () => void;
    const acquired = new Promise<void>((r) => {
      guarded = r;
    });
    const wait = new Promise<void>((r) => {
      release = r;
    });
    const paused = new GuardedWhatsAppReviewStore<ReviewPrincipal>(
      pool,
      async (p, client) => {
        const key = await auth.guard(p, client);
        guarded();
        await wait;
        return key;
      },
    );
    const claim = paused.claim(
      principal,
      confirmation.challenge,
      target.fingerprint,
    );
    await acquired;
    let revoked = false;
    const revocation = revokeMetaReviewGrant(pool, credential.account_id).then(
      () => {
        revoked = true;
      },
    );
    await new Promise((r) => setTimeout(r, 100));
    expect(revoked).toBe(false);
    release();
    expect((await claim).dispatch).toBe(true);
    await revocation;
    await store.finish(confirmation.challenge, "accepted");
    expect(await store.outcome(target.fingerprint)).toBe("accepted");
    await expect(auth.validate(principal)).rejects.toMatchObject({
      status: 401,
    });
  });
  it("real HTTP login, session, confirmation and logout work without normal auth or provider calls", async () => {
    await clearThrottle();
    const sender = {
      send: vi.fn(async () => ({
        outcome: "rejected" as const,
        diagnostic: { code: 190 as const },
      })),
    };
    const review = new ConfirmedReview(target, store, sender, (p) =>
      auth.validate(p),
    );
    const app = createApp(undefined, {
      metaReview: { origin: "https://servinexa.com", auth, review },
    });
    const headers = {
      origin: "https://servinexa.com",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
    };
    try {
      const login = await app.inject({
        method: "POST",
        url: "/control/api/meta-review/login",
        headers,
        payload: {
          username: credential.username,
          password: credential.password,
        },
      });
      expect(login.statusCode).toBe(200);
      const cookie = String(login.headers["set-cookie"]).split(";")[0]!;
      const h = { ...headers, cookie };
      expect(
        (
          await app.inject({
            url: "/control/api/meta-review/session",
            headers: h,
          })
        ).statusCode,
      ).toBe(200);
      const c = (
        await app.inject({
          method: "POST",
          url: "/control/api/meta-review/confirmations",
          headers: h,
          payload: {},
        })
      ).json();
      expect(sender.send).not.toHaveBeenCalled();
      const send = await app.inject({
        method: "POST",
        url: "/control/api/meta-review/send",
        headers: h,
        payload: { challenge: c.challenge, confirmed: true },
      });
      expect(send.json()).toEqual({
        outcome: "rejected",
        diagnostic: { code: 190 },
      });
      await app.inject({
        method: "POST",
        url: "/control/api/meta-review/logout",
        headers: h,
        payload: {},
      });
      expect(
        (
          await app.inject({
            url: "/control/api/meta-review/session",
            headers: h,
          })
        ).statusCode,
      ).toBe(401);
    } finally {
      await app.close();
    }
  });
});

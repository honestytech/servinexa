import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BoundedPostgresPool } from "../../apps/api/src/infrastructure/database-pool.js";
import { fixtureUrl, prepare } from "./support.js";

describe("PostgreSQL connection backpressure on owned persistence", () => {
  let pool: BoundedPostgresPool;
  beforeAll(async () => {
    const schema = await prepare();
    pool = new BoundedPostgresPool(
      {
        connectionString: fixtureUrl(),
        ssl: false,
        options: "-csearch_path=" + schema,
        max: 1,
        connectionTimeoutMillis: 1000,
      },
      1,
    );
  });
  afterAll(async () => {
    await pool?.end();
  });
  it("bounds both promise and callback query admission and recovers after the queue drains", async () => {
    const held = await pool.connect();
    const waiting = pool.connect();
    expect(pool.waitingCount).toBe(1);
    try {
      await expect(pool.connect()).rejects.toMatchObject({
        code: "DATABASE_BUSY",
      });
      await expect(pool.query("SELECT 1")).rejects.toMatchObject({
        code: "DATABASE_BUSY",
      });
      await new Promise<void>((resolve, reject) => {
        pool.connect((error, client) => {
          try {
            expect(error).toMatchObject({ code: "DATABASE_BUSY" });
            expect(client).toBeUndefined();
            resolve();
          } catch (failure) {
            reject(failure);
          }
        });
      });
      expect(pool.waitingCount).toBe(1);
      expect(pool.totalCount).toBe(1);
    } finally {
      held.release();
    }
    const admitted = await waiting;
    admitted.release();
    expect((await pool.query("SELECT 1 AS recovered")).rows).toEqual([
      { recovered: 1 },
    ]);
    expect(pool.waitingCount).toBe(0);
  });
});

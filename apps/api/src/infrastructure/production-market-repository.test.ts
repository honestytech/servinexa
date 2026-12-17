import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { PostgresProductionMarketRepository } from "./production-market-repository.js";

describe("market qualification transaction contention", () => {
  it.each([false, true])(
    "uses bounded read/write deadlines and retryable 409 for write=%s",
    async (write) => {
      for (const code of ["55P03", "40P01", "40001", "57014"]) {
        const statements: string[] = [];
        const client = {
          query: vi.fn(async (sql: string) => {
            statements.push(sql);
            if (sql.includes("pg_advisory_xact_lock")) {
              expect(statements.at(-2)).toContain(
                `lock_timeout='${write ? 8 : 3}s'`,
              );
              expect(statements.at(-2)).toContain("statement_timeout='10s'");
              throw Object.assign(
                new Error("Synthetic qualification contention"),
                { code },
              );
            }
            return { rows: [], rowCount: 0 };
          }),
          release: vi.fn(),
        };
        const repository = new PostgresProductionMarketRepository({
          connect: async () => client,
        } as unknown as Pool);
        const work = vi.fn(async () => "not completed");
        await expect(
          repository.transaction("tenant", write, work),
        ).rejects.toMatchObject({
          status: 409,
          code: "SCOPED_PRODUCTION_RETRY_REQUIRED",
          retryable: true,
        });
        expect(work).not.toHaveBeenCalled();
        expect(client.query).toHaveBeenCalledWith("ROLLBACK");
        expect(client.release).toHaveBeenCalledOnce();
      }
    },
  );
  it("does not turn schema/storage failures into a retryable qualification success", async () => {
    const error = Object.assign(
      new Error("Synthetic missing qualification schema"),
      { code: "42P01" },
    );
    const client = {
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      release: vi.fn(),
    };
    const repository = new PostgresProductionMarketRepository({
      connect: async () => client,
    } as unknown as Pool);
    await expect(
      repository.transaction("tenant", true, async () => {
        throw error;
      }),
    ).rejects.toBe(error);
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
  });
});

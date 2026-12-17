import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import type { ProductionMarketScope } from "@servinexa/contracts";
import { PostgresScopedProductionGrantRepository } from "./scoped-production-grants.js";

const market: ProductionMarketScope = {
  country: "CD",
  sector: "generic",
  channel: "web_chat",
  provider: "none",
  runtime_placement: "managed_gcp",
  processing_region: "europe-west1",
};
describe("scoped Production retryable transaction failures", () => {
  it.each(["55P03", "40P01", "40001", "57014"])(
    "returns retryable 409 for %s without claiming the operation completed",
    async (code) => {
      for (const mode of ["transaction", "guard", "global"] as const) {
        const client = {
          query: vi.fn(async (sql: string) => {
            if (sql.includes("pg_advisory_xact_lock"))
              throw Object.assign(new Error("Synthetic contention"), { code });
            return { rows: [], rowCount: 0 };
          }),
          release: vi.fn(),
        };
        const pool = { connect: async () => client } as unknown as Pool;
        const repository = new PostgresScopedProductionGrantRepository(pool);
        const work = vi.fn(async () => "not completed");
        const result =
          mode === "global"
            ? repository.globalTransaction("approved-profile", market, work)
            : repository[mode]("tenant", work);
        await expect(result).rejects.toMatchObject({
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
  it("preserves unexpected database failures instead of misclassifying them as eligibility or contention", async () => {
    const error = Object.assign(new Error("Synthetic missing schema"), {
      code: "42P01",
    });
    const client = {
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      release: vi.fn(),
    };
    const repository = new PostgresScopedProductionGrantRepository({
      connect: async () => client,
    } as unknown as Pool);
    await expect(
      repository.transaction("tenant", async () => {
        throw error;
      }),
    ).rejects.toBe(error);
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
  });
});

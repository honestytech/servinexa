import { describe, expect, it } from "vitest";
import { createApp } from "../../apps/api/src/app.js";
import { databaseCapacity } from "../../apps/api/src/config/database-capacity.js";
import { DatabaseBusy } from "../../apps/api/src/infrastructure/database-pool.js";

describe("bounded persistence admission", () => {
  it("bounds per-process connections and waiting requests rather than promising infinite scale", () => {
    expect(databaseCapacity({})).toEqual({ connections: 8, waiting: 32 });
    expect(
      databaseCapacity({
        SERVINEXA_DATABASE_POOL_MAX: "16",
        SERVINEXA_DATABASE_POOL_WAITING: "64",
      }),
    ).toEqual({ connections: 16, waiting: 64 });
    for (const [key, values] of [
      ["SERVINEXA_DATABASE_POOL_MAX", ["0", "1", "65", "1.5", "invalid"]],
      ["SERVINEXA_DATABASE_POOL_WAITING", ["0", "-1", "257", "1.5", "invalid"]],
    ] as const)
      for (const value of values)
        expect(() => databaseCapacity({ [key]: value })).toThrow(
          "Bounded database",
        );
  });
  it("returns retryable overload without presenting rejected work as business success", async () => {
    const app = createApp();
    app.get("/synthetic-busy", () => {
      throw new DatabaseBusy();
    });
    try {
      const response = await app.inject("/synthetic-busy");
      expect(response.statusCode).toBe(503);
      expect(response.headers["retry-after"]).toBe("1");
      expect(response.json()).toEqual({ error: "DATABASE_BUSY" });
    } finally {
      await app.close();
    }
  });
});

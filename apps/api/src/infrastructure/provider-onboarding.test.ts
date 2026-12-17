import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import type { ControlIdentity } from "@servinexa/contracts";
import { ProviderOnboarding } from "./provider-onboarding.js";

const actor: ControlIdentity = {
  actor_id: "fixture-developer",
  tenant_id: "tenant",
  role: "admin",
  development: false,
  production_allowed: false,
  session_expires_at: 2000,
};
describe("provider onboarding transaction contention", () => {
  it.each([false, true])(
    "returns an unconfirmed retryable provider conflict with correct deadlines for write=%s",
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
              throw Object.assign(new Error("Synthetic provider contention"), {
                code,
              });
            }
            return { rows: [], rowCount: 0 };
          }),
          release: vi.fn(),
        };
        const revalidate = vi.fn(async () => {});
        const service = new ProviderOnboarding(
          { connect: async () => client } as unknown as Pool,
          new Uint8Array(32).fill(7),
          () => 1000,
          revalidate,
          () => false,
        );
        const operation = write
          ? service.credential(
              actor,
              "app",
              "c".repeat(32),
              1,
              "access_token",
              "synthetic-provider-credential",
            )
          : service.list(actor, "app");
        await expect(operation).rejects.toMatchObject({
          status: 409,
          code: "PROVIDER_RETRY_REQUIRED",
          retryable: true,
        });
        expect(revalidate).not.toHaveBeenCalled();
        expect(client.query).toHaveBeenCalledWith("ROLLBACK");
        expect(client.release).toHaveBeenCalledOnce();
      }
    },
  );
  it("preserves unexpected provider schema failures without claiming a credential was saved", async () => {
    const error = Object.assign(
      new Error("Synthetic provider schema failure"),
      { code: "42P01" },
    );
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("pg_advisory_xact_lock")) throw error;
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn(),
    };
    const service = new ProviderOnboarding(
      { connect: async () => client } as unknown as Pool,
      new Uint8Array(32).fill(7),
      () => 1000,
      async () => {},
      () => false,
    );
    await expect(service.list(actor, "app")).rejects.toBe(error);
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
  });
});

import { describe, expect, it, vi } from "vitest";
import { DevelopmentControlIdentity } from "./infrastructure/control-identity.js";

describe("control-plane development identity exclusion", () => {
  const credentials = new Map([
    [
      "synthetic-credential-" + "x".repeat(40),
      { actor_id: "author", tenant_id: "tenant", role: "admin" as const },
    ],
  ]);
  it("requires an explicit non-production environment", () => {
    expect(
      () => new DevelopmentControlIdentity(credentials, "production"),
    ).toThrow("forbidden");
    expect(() => new DevelopmentControlIdentity(credentials, "")).toThrow(
      "forbidden",
    );
  });
  it("cannot override ambient production with a development argument", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect(
        () => new DevelopmentControlIdentity(credentials, "development"),
      ).toThrow("forbidden");
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("rechecks the production exclusion at authentication time", async () => {
    const identity = new DevelopmentControlIdentity(credentials, "test");
    vi.stubEnv("NODE_ENV", "production");
    try {
      await expect(identity.verify([...credentials.keys()][0])).rejects.toThrow(
        "AUTH_REQUIRED",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

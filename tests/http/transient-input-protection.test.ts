import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TransientInputProtection } from "../../apps/api/src/infrastructure/transient-input-protection.js";

const created: { protection: TransientInputProtection; purpose: string }[] = [];
afterEach(() => {
  for (const { protection, purpose } of created.splice(0)) protection.retire(purpose);
  vi.useRealTimers();
});
function fixture(limits: ConstructorParameters<typeof TransientInputProtection>[0] = {}) {
  const protection = new TransientInputProtection(limits), purpose = randomUUID();
  created.push({ protection, purpose });
  return { protection, purpose, tenant: randomUUID() };
}
describe("bounded process-only transport inputs", () => {
  it("makes every old ciphertext generation unrecoverable on retirement or reconstruction", () => {
    const { protection, purpose, tenant } = fixture();
    const old = protection.seal(tenant, purpose, "synthetic invitation");
    const snapshot = JSON.parse(JSON.stringify(old));
    expect(JSON.stringify(snapshot)).not.toContain("synthetic invitation");
    expect(protection.open(purpose, snapshot)).toBe("synthetic invitation");
    protection.retire(purpose);
    const next = protection.seal(tenant, purpose, "replacement invitation");
    expect(() => protection.open(purpose, snapshot)).toThrow("TRANSIENT_INPUT_UNAVAILABLE");
    expect(next.generation).not.toBe(snapshot.generation);
    expect(() => new TransientInputProtection().open(purpose, next)).toThrow("TRANSIENT_INPUT_UNAVAILABLE");
  });
  it("expires without another request or a transport clock tick", async () => {
    vi.useFakeTimers();
    const { protection, purpose, tenant } = fixture();
    const snapshot = protection.seal(tenant, purpose, "synthetic invitation");
    await vi.advanceTimersByTimeAsync(300000);
    expect(() => protection.open(purpose, snapshot)).toThrow("TRANSIENT_INPUT_UNAVAILABLE");
    expect(() => new TransientInputProtection({ ttlSeconds: 301 })).toThrow();
  });
  it("bounds per-tenant and process capacity across independent protectors without evicting live work", () => {
    const first = fixture({ tenantEntries: 1 }), second = fixture({ tenantEntries: 1 });
    const snapshot = first.protection.seal(first.tenant, first.purpose, "one");
    expect(() => second.protection.seal(first.tenant, second.purpose, "two"))
      .toThrow("TRANSIENT_INPUT_CAPACITY");
    expect(first.protection.open(first.purpose, snapshot)).toBe("one");
    first.protection.retire(first.purpose);
    expect(second.protection.seal(first.tenant, second.purpose, "two")).toBeDefined();
    const bytes = fixture({ processBytes: 2 });
    expect(() => bytes.protection.seal(bytes.tenant, bytes.purpose, "three"))
      .toThrow("TRANSIENT_INPUT_CAPACITY");
  });
  it("binds ciphertext to its message and fences stale owners from retiring a new claim", () => {
    const { protection, purpose, tenant } = fixture();
    const snapshot = protection.seal(tenant, purpose, "synthetic invitation");
    expect(() => protection.open("another-message", snapshot)).toThrow("TRANSIENT_INPUT_UNAVAILABLE");
    protection.fence(purpose, snapshot.generation, "new-claim");
    protection.retire(purpose, "stale-claim");
    expect(protection.open(purpose, snapshot)).toBe("synthetic invitation");
    protection.retire(purpose, "new-claim");
    expect(() => protection.open(purpose, snapshot)).toThrow("TRANSIENT_INPUT_UNAVAILABLE");
  });
});

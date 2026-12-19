import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import {
  canonicalJson,
  parseCapability,
  parseExperience,
  parseJson,
} from "@servinexa/contracts";
import { TransitionEngine } from "@servinexa/runtime";
import { NonRetainingJournalValues } from "../../apps/api/src/infrastructure/non-retaining-journal.js";
import { PrivateJournalValues } from "../../apps/api/src/infrastructure/private-invocation-journal.js";

function fixture() {
  const document = JSON.parse(
    readFileSync("demos/rent-service.studio.json", "utf8"),
  );
  const definition = parseExperience(parseJson(document.definition));
  const capabilities = (parseJson(document.capabilities) as unknown[]).map(
    parseCapability,
  );
  const key = new Uint8Array(32).fill(7);
  const clock = { now: 100 };
  const protection = new NonRetainingJournalValues(key, () => clock.now);
  const engine = new TransitionEngine(definition, {
    capabilities,
    result_key: key,
  });
  const state = engine.initialize({
    execution_id: "private-journal-fixture",
    context: {
      channel: "simulator",
      user_id: "synthetic",
      conversation_id: "synthetic",
    },
  }).state!;
  state.values.invite_code = "A".repeat(43);
  const acquire = (id: string, tenant = "synthetic") =>
    protection.configure(id, definition, capabilities, tenant);
  return { protection, clock, key, state: canonicalJson(state), acquire };
}
it("keeps an in-flight key until its borrowed context releases, then expires it", () => {
  const f = fixture();
  const release = f.acquire("one");
  const stored = f.protection.seal("one", "state", f.state);
  f.clock.now += 301;
  expect(() => f.acquire("one")).toThrow("PRIVATE_INPUT_EXITING");
  expect(f.protection.open("one", "state", stored)).toContain("A".repeat(43));
  release();
  f.acquire("one")();
  expect(f.protection.open("one", "state", stored)).not.toContain(
    "A".repeat(43),
  );
});
it("rejects per-tenant capacity pressure without evicting another tenant's private input", () => {
  const f = fixture();
  let stored = "";
  for (let i = 0; i < 32; i++) {
    const release = f.acquire(String(i));
    const value = f.protection.seal(String(i), "state", f.state);
    if (!i) stored = value;
    release();
  }
  expect(() => f.acquire("overflow")).toThrow("PRIVATE_INPUT_CAPACITY");
  const release = f.acquire("independent", "another-tenant");
  expect(f.protection.open("0", "state", stored)).toContain("A".repeat(43));
  release();
});
it("never restores retired input from an earlier checkpoint, even in the same process or with a new generation", () => {
  const f = fixture();
  const release = f.acquire("one");
  const stored = f.protection.seal("one", "state", f.state);
  f.protection.forget("one");
  f.protection.seal("one", "state", f.state);
  expect(f.protection.open("one", "state", stored)).not.toContain(
    "A".repeat(43),
  );
  release();
});
it("refuses recoverable legacy encryption rather than reopening an older checkpoint", () => {
  const f = fixture();
  f.acquire("one")();
  const legacy = new PrivateJournalValues(f.key).seal("one", "state", f.state);
  expect(() => f.protection.open("one", "state", legacy)).toThrow(
    "PRIVATE_CHECKPOINT_UPGRADE_REQUIRED",
  );
});
it("retires without database access, waits for borrowed in-flight work and refuses new borrowers", () => {
  const f = fixture();
  const first = f.acquire("one");
  const last = f.acquire("one");
  const stored = f.protection.seal("one", "state", f.state);
  f.protection.retire("one");
  first();
  expect(() => f.acquire("one")).toThrow("PRIVATE_INPUT_EXITING");
  expect(f.protection.open("one", "state", stored)).toContain("A".repeat(43));
  last();
  expect(f.protection.open("one", "state", stored)).not.toContain(
    "A".repeat(43),
  );
});
it("retires an idle private key on its timer without waiting for more journal traffic", () => {
  vi.useFakeTimers();
  try {
    const f = fixture();
    const release = f.acquire("one");
    const stored = f.protection.seal("one", "state", f.state);
    release();
    vi.advanceTimersByTime(300_000);
    expect(f.protection.open("one", "state", stored)).not.toContain(
      "A".repeat(43),
    );
  } finally {
    vi.useRealTimers();
  }
});

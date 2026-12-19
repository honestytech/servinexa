import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import {
  canonicalJson,
  parseCapability,
  parseExperience,
  parseJson,
  digest,
  signResult,
  unsignedResult,
} from "@servinexa/contracts";
import { TransitionEngine } from "@servinexa/runtime";
import { NonRetainingJournalValues } from "../../apps/api/src/infrastructure/non-retaining-journal.js";
import { PrivateJournalValues } from "../../apps/api/src/infrastructure/private-invocation-journal.js";
import { RetentionJournalEligibility } from "../../apps/api/src/infrastructure/operation-retention.js";
import type { InvocationRow } from "../../apps/api/src/application/journal.js";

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
  return {
    protection,
    clock,
    key,
    definition,
    state: canonicalJson(state),
    acquire,
  };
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
it("authenticates terminal cleanup evidence after private outputs are erased without accepting changed journal facts", () => {
  const f = fixture();
  f.definition.variables.enrollment_result!.sensitivity = "sensitive";
  const conversation = "operations." + "a".repeat(48);
  const release = f.acquire(conversation);
  const row: InvocationRow = {
    id: "b".repeat(64),
    conversation_id: conversation,
    tenant_id: "synthetic",
    idempotency_key: "c".repeat(64),
    request: "{}",
    request_digest: "d".repeat(64),
    status: "succeeded",
    attempts: 1,
    claim_digest: null,
    dispatch_started_at: 100,
    integration_digest: null,
    claimed_by: null,
    lease_until: null,
    confirmation_id: null,
    authorized_by: null,
    authorized_at: null,
    result: null,
    result_digest: null,
    receipts: "[]",
    last_error: null,
    created_at: 100,
    updated_at: 100,
  };
  f.protection.invocation(row);
  const result = signResult(
    {
      invocation_id: row.id,
      input_digest: "e".repeat(64),
      capability_digest: "f".repeat(64),
      status: "succeeded",
      outputs: { result: "private-output" },
    },
    f.key,
  );
  const plaintext = canonicalJson(result);
  expect(() =>
    f.protection.seal(
      row.id,
      "result",
      canonicalJson({
        ...result,
        signature: "0".repeat(64),
      }),
    ),
  ).toThrow("PRIVATE_RESULT_INVALID");
  row.result = f.protection.seal(row.id, "result", plaintext);
  row.result_digest = digest(unsignedResult(result));
  f.protection.retire(conversation);
  release();
  expect(f.protection.open(row.id, "result", row.result)).not.toContain(
    "private-output",
  );
  const eligibility = new RetentionJournalEligibility(f.key);
  expect(eligibility.known(conversation, row)).toBe(true);
  for (const patch of [
    { status: "unknown" as const },
    { status: "failed" as const },
    { result_digest: "0".repeat(64) },
    { id: "c".repeat(64) },
    { attempts: 0 },
  ])
    expect(eligibility.known(conversation, { ...row, ...patch })).toBe(false);
  expect(
    new RetentionJournalEligibility(new Uint8Array(32).fill(8)).known(
      conversation,
      row,
    ),
  ).toBe(false);
});

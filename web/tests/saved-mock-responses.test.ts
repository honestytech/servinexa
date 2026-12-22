import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  digest,
  parseCapability,
  type CapabilityVersion,
  type ConnectIntegration,
} from "@servinexa/contracts";
import { savedMockResponses } from "../lib/saved-mock-responses";

const source = parseCapability(
  JSON.parse(readFileSync("../demos/service-request.mock.json", "utf8"))
    .capabilities[0],
);
const capabilities = Array.from({ length: 10 }, (_, index) => ({
  ...source,
  id: `owned.mock${index}`,
}));

function saved(
  capability: CapabilityVersion,
  index: number,
): ConnectIntegration {
  return {
    id: "a".repeat(32),
    revision: 1,
    name: "Synthetic mock",
    mode: "mock",
    capability: canonicalJson(capability),
    response: `{ "reference": "SAVED-${index}" }`,
    configuration: "{}",
    approved: false,
    execution_enabled: false,
  };
}

function deferredLookups() {
  const client = new ControlClient("synthetic-mock-concurrency");
  const pending: {
    resolve: (value: ConnectIntegration | null) => void;
    reject: (error: Error) => void;
  }[] = [];
  let active = 0;
  let peak = 0;
  const lookup = vi.spyOn(client, "latestMockResponse").mockImplementation(
    () =>
      new Promise<ConnectIntegration | null>((resolve, reject) => {
        active++;
        peak = Math.max(peak, active);
        pending.push({
          resolve: (value) => {
            active--;
            resolve(value);
          },
          reject: (error) => {
            active--;
            reject(error);
          },
        });
      }),
  );
  return { client, lookup, pending, peak: () => peak };
}

it("keeps four lookups in flight and maps out-of-order results in authored order without changing response bytes", async () => {
  const test = deferredLookups();
  const abort = new AbortController();
  const result = savedMockResponses(
    test.client,
    "owned-app",
    canonicalJson(capabilities, false),
    abort.signal,
  );
  expect(test.lookup).toHaveBeenCalledTimes(4);
  for (const index of [3, 0, 2, 1, 7, 5, 4, 6, 9, 8]) {
    expect(test.pending[index]).toBeDefined();
    test.pending[index]!.resolve(
      index === 5 ? null : saved(capabilities[index]!, index),
    );
    await Promise.resolve();
  }
  const responses = await result;
  expect(Object.entries(responses)).toEqual(
    capabilities.flatMap((cap, index) =>
      index === 5
        ? []
        : [[`${cap.id}:${cap.contract_version}`, saved(cap, index).response]],
    ),
  );
  expect(test.peak()).toBe(4);
  expect(test.lookup.mock.calls).toEqual(
    capabilities.map((cap) => ["owned-app", digest(cap), abort.signal]),
  );
});

it("starts no lookup for an already-aborted load", async () => {
  const test = deferredLookups();
  const abort = new AbortController();
  const reason = new Error("Fixture cancelled before loading");
  abort.abort(reason);
  await expect(
    savedMockResponses(
      test.client,
      "owned-app",
      canonicalJson(capabilities, false),
      abort.signal,
    ),
  ).rejects.toBe(reason);
  expect(test.lookup).not.toHaveBeenCalled();
});

it("does not enqueue more lookups or return late results after abort, even if an in-flight client ignores cancellation", async () => {
  const test = deferredLookups();
  const abort = new AbortController();
  const reason = new Error("Fixture cancelled while loading");
  const result = savedMockResponses(
    test.client,
    "owned-app",
    canonicalJson(capabilities, false),
    abort.signal,
  );
  const rejected = expect(result).rejects.toBe(reason);
  expect(test.lookup).toHaveBeenCalledTimes(4);
  abort.abort(reason);
  test.pending[0]!.resolve(saved(capabilities[0]!, 0));
  await rejected;
  for (const pending of test.pending.slice(1)) pending.resolve(null);
  await Promise.resolve();
  expect(test.lookup).toHaveBeenCalledTimes(4);
  expect(test.lookup.mock.calls.every((call) => call[2] === abort.signal)).toBe(
    true,
  );
});

it.each(["mode", "contract", "payload", "network"] as const)(
  "fails closed and stops queuing lookups after a %s failure",
  async (kind) => {
    const test = deferredLookups();
    const result = savedMockResponses(
      test.client,
      "owned-app",
      canonicalJson(capabilities, false),
      new AbortController().signal,
    );
    const rejected = expect(result).rejects.toThrow();
    const response = saved(capabilities[0]!, 0);
    if (kind === "network") {
      test.pending[0]!.reject(new Error("Fixture lookup failed"));
    } else {
      if (kind === "mode") response.mode = "http";
      else if (kind === "contract")
        response.capability = canonicalJson({
          ...capabilities[0],
          contract_version: "2.0",
        });
      else response.response = '{"unexpected":"INVALID"}';
      test.pending[0]!.resolve(response);
    }
    await rejected;
    for (const pending of test.pending.slice(1)) pending.resolve(null);
    await Promise.resolve();
    expect(test.lookup).toHaveBeenCalledTimes(4);
  },
);

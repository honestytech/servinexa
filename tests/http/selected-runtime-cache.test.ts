import { expect, it } from "vitest";
import { SelectedRuntimeCache } from "../../apps/api/src/infrastructure/selected-runtime-cache.js";

it("retains selected runtimes and private state needed by live sessions", async () => {
  let retired = false;
  const cache = new SelectedRuntimeCache<object>(2, async () => retired);
  const state = {privateInput: "synthetic transient input"};
  cache.select("first-service", "first");
  cache.select("second-service", "second");
  await cache.use("first", () => state, async () => undefined);
  await cache.use("second", () => ({}), async () => undefined);
  cache.select("first-service", "replacement");
  await expect(cache.use("replacement", () => ({}), async () => undefined))
    .rejects.toMatchObject({code: "NATIVE_USSD_RUNTIME_CAPACITY"});
  expect(cache.get("first")).toBe(state);
  retired = true;
  await cache.use("replacement", () => ({}), async () => undefined);
  expect(cache.get("first")).toBeUndefined();
  expect(cache.get("second")).toBeDefined();
});

it("cannot evict an in-flight runtime even after its menu is replaced", async () => {
  const cache = new SelectedRuntimeCache<object>(1, async () => true);
  let started!: () => void, finish!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const held = new Promise<void>(resolve => { finish = resolve; });
  cache.select("service", "original");
  const running = cache.use("original", () => ({}), async () => { started(); await held; });
  await ready;
  cache.select("service", "replacement");
  await expect(cache.use("replacement", () => ({}), async () => undefined))
    .rejects.toMatchObject({code: "NATIVE_USSD_RUNTIME_CAPACITY"});
  finish();
  await running;
  await cache.use("replacement", () => ({}), async () => undefined);
});

it("refreshes cache hits and retires the least recently used safe entry", async () => {
  const cache = new SelectedRuntimeCache<object>(2, async () => true);
  const retained = {};
  await cache.use("first", () => retained, async () => undefined);
  await cache.use("second", () => ({}), async () => undefined);
  await cache.use("first", () => { throw new Error("Must retain the existing runtime"); }, async () => undefined);
  await cache.use("third", () => ({}), async () => undefined);
  expect(cache.get("first")).toBe(retained);
  expect(cache.get("second")).toBeUndefined();
});

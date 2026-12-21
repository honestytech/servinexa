import { expect, it } from "vitest";
import { SelectedRuntimeCache } from "../../apps/api/src/infrastructure/selected-runtime-cache.js";

it("retains selected runtimes and private state needed by live sessions", async () => {
  let retired = false;
  const cache = new SelectedRuntimeCache<object>(2, async ids => retired ? ids : []);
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
  const cache = new SelectedRuntimeCache<object>(1, async ids => ids);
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
  const cache = new SelectedRuntimeCache<object>(2, async ids => ids);
  const retained = {};
  await cache.use("first", () => retained, async () => undefined);
  await cache.use("second", () => ({}), async () => undefined);
  await cache.use("first", () => { throw new Error("Must retain the existing runtime"); }, async () => undefined);
  await cache.use("third", () => ({}), async () => undefined);
  expect(cache.get("first")).toBe(retained);
  expect(cache.get("second")).toBeUndefined();
});

it("admits and pins a cache hit while a miss waits for its retirement query", async () => {
  let querying!: () => void, allowRetirement!: () => void, finishHit!: () => void;
  const started = new Promise<void>(resolve => { querying = resolve; });
  const retirement = new Promise<void>(resolve => { allowRetirement = resolve; });
  const held = new Promise<void>(resolve => { finishHit = resolve; });
  const cache = new SelectedRuntimeCache<object>(2, async ids => {
    if (ids.includes("first")) { querying(); await retirement; }
    return ids;
  });

  const state = {privateInput: "synthetic retained conversation"};
  await cache.use("first", () => state, async () => undefined);
  await cache.use("second", () => ({}), async () => undefined);
  const miss = cache.use("third", () => ({}), async () => "replacement");
  await started;
  let entered = false;
  const hit = cache.use("first", () => { throw new Error("Must not recreate a cached runtime"); },
    async () => { entered = true; await held; });
  try {
    expect(entered).toBe(true);
    allowRetirement();
    await expect(miss).resolves.toBe("replacement");
    expect(cache.get("first")).toBe(state);
    expect(cache.get("second")).toBeUndefined();
  } finally {
    allowRetirement();
    finishHit();
    await Promise.allSettled([miss, hit]);
  }
});

it("checks all idle runtime candidates in one bounded batch on capacity denial", async () => {
  const batches: string[][] = [];
  const cache = new SelectedRuntimeCache<object>(256, async ids => {
    batches.push([...ids]);
    return [];
  });
  for (let i = 0; i < 256; i++) await cache.use(String(i), () => ({}), async () => undefined);
  await expect(cache.use("next", () => ({}), async () => undefined))
    .rejects.toMatchObject({code: "NATIVE_USSD_RUNTIME_CAPACITY"});
  expect(batches).toHaveLength(1);
  expect(batches[0]).toHaveLength(256);
});

it("awaits private-policy construction and allows retry after construction fails", async () => {
  const cache = new SelectedRuntimeCache<object>(1, async ids => ids);
  await expect(cache.use("binding", async () => { throw new Error("Policy unavailable"); },
    async () => { throw new Error("Must not execute"); })).rejects.toThrow("Policy unavailable");
  expect(cache.get("binding")).toBeUndefined();
  const state = {privateInputs: true};
  await cache.use("binding", async () => state, async () => {
    expect(cache.get("binding")).toBe(state);
  });
});

it("releases a failed privacy preparation without discarding an in-flight runtime", async () => {
  const cache = new SelectedRuntimeCache<{privateInputs: boolean}>(1, async ids => ids);
  const state = {privateInputs: false};
  let started!: () => void, finish!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const held = new Promise<void>(resolve => { finish = resolve; });
  const running = cache.use("binding", () => state, async () => { started(); await held; });
  await ready;
  try {
    await expect(cache.use("binding", () => state, async () => undefined, (_, borrowers) => {
      if (borrowers > 1) throw new Error("Privacy refresh must wait");
    })).rejects.toThrow("Privacy refresh must wait");
    expect(cache.get("binding")).toBe(state);
    expect(state.privateInputs).toBe(false);
  } finally { finish(); await running; }
  await cache.use("binding", () => state, async () => undefined, (runtime, borrowers) => {
    expect(borrowers).toBe(1);
    runtime.privateInputs = true;
  });
  expect(cache.get("binding")).toEqual({privateInputs: true});
});

import { expect, it, vi } from "vitest";
import type { Pool } from "pg";
import type { ControlPlane } from "../../apps/api/src/application/control-plane.js";
import type { ProductionService } from "../../apps/api/src/application/production.js";
import type { MetaWorkflowConnection } from "../../apps/api/src/config/meta-workflow.js";
import type { ManagedMetaRegistry } from "../../apps/api/src/application/managed-meta.js";
import { createMetaWorkflowRuntime } from "../../apps/api/src/infrastructure/meta-workflow-runtime.js";

const cacheItem = (id: number) => ({
  tenant_id: "owner", application_id: "a".repeat(32),
  provider_connection_id: id.toString(16).padStart(32, "0"),
  binding_id: id.toString(16).padStart(32, "0"), version_id: "c".repeat(32),
  approved_at: 0, expires_at: 1000, integrations: [], grants: [], secrets: [], privacy_inputs: [],
}) as unknown as MetaWorkflowConnection;

it.each(["active", "expired", "revoked"])("retires idle %s projections across distinct WhatsApp connections", async mode => {
  const current = new Map<string, MetaWorkflowConnection>();
  const managed = {
    connection: async (scope: {connectionId: string}) => current.get(scope.connectionId),
    hasBinding: async () => true,
  } as unknown as ManagedMetaRegistry<never, MetaWorkflowConnection>;
  const runtime = createMetaWorkflowRuntime({
    pool: {query: vi.fn(async () => ({rows: []}))} as unknown as Pool,
    control: {} as ControlPlane, production: {} as ProductionService, managed,
    configuration: {schema_version: 1, connections: []}, key: new Uint8Array(32).fill(17), clock: () => 100,
  });
  for (let id = 0; id < 128; id++) {
    const item = cacheItem(id);
    current.set(item.provider_connection_id, item);
    await runtime.runTurn(item, String(id), async () => undefined);
  }
  if (mode === "revoked") current.clear();
  else if (mode === "expired") for (const [id, item] of current) current.set(id, {...item, expires_at: 99});
  const next = cacheItem(128);
  current.set(next.provider_connection_id, next);
  await runtime.runTurn(next, "new", async () => undefined);
  expect(() => runtime.port.runtime!(cacheItem(0).binding_id)).toThrow();
  expect(() => runtime.port.runtime!(next.binding_id)).not.toThrow();
  if (mode === "active") {
    await runtime.runTurn(cacheItem(0), "reconstructed", async () => undefined);
    expect(() => runtime.port.runtime!(cacheItem(0).binding_id)).not.toThrow();
  }
});

it("releases a borrowed runtime when static approval expires during asynchronous setup", async () => {
  let now = 100;
  const first = {...cacheItem(0), expires_at: 101};
  const runtime = createMetaWorkflowRuntime({
    pool: {query: vi.fn(async () => ({rows: []}))} as unknown as Pool,
    control: {} as ControlPlane, production: {scopedAdmission: {}} as unknown as ProductionService,
    configuration: {schema_version: 1, connections: [first]}, key: new Uint8Array(32).fill(17), clock: () => now,
  });
  const work = vi.fn(async () => undefined);
  const turn = runtime.runTurn(first, "expired", work);
  now = 101;
  await expect(turn).rejects.toMatchObject({code: "META_WORKFLOW_APPROVAL_EXPIRED"});
  expect(work).not.toHaveBeenCalled();
  for (let id = 1; id <= 128; id++) await runtime.runTurn(cacheItem(id), String(id), async () => undefined);
  expect(() => runtime.port.runtime!(first.binding_id)).toThrow();
});

it.each(["live", "in-flight"])("pins %s WhatsApp conversations when the runtime cache fills", async mode => {
  const item = (id: number) => ({
    tenant_id: "owner", application_id: "a".repeat(32), provider_connection_id: "b".repeat(32),
    binding_id: id.toString(16).padStart(32, "0"), version_id: "c".repeat(32),
    integrations: [], grants: [], secrets: [], privacy_inputs: [],
  }) as unknown as MetaWorkflowConnection;
  const first = item(0);
  const query = vi.fn(async (_sql: string, params: unknown[]) => ({
    rows: mode === "live" && params[0] === first.binding_id ? [{live: 1}] : [],
  }));
  const runtime = createMetaWorkflowRuntime({
    pool: {query} as unknown as Pool, control: {} as ControlPlane, production: {} as ProductionService,
    configuration: {schema_version: 1, connections: []}, key: new Uint8Array(32).fill(17), clock: () => 100,
  });
  let release!: () => void, started!: () => void;
  const entered = new Promise<void>(resolve => { started = resolve; });
  const wait = new Promise<void>(resolve => { release = resolve; });
  const held = runtime.runTurn(first, "first", async () => {
    started();
    if (mode === "in-flight") await wait;
  });
  await entered;
  try {
    for (let i = 1; i <= 128; i++) await runtime.runTurn(item(i), "next-" + i, async () => undefined);
    expect(() => runtime.port.runtime!(first.binding_id)).not.toThrow();
    expect(query).toHaveBeenCalledWith(expect.stringContaining("connect_channel_sessions"), expect.any(Array));
  } finally {
    release();
    await held;
  }
});

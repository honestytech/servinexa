import { describe, expect, it } from "vitest";
import { managedMetaConfiguration, managedMeta, scopedActivation } from "./managed-meta.js";

const source = () => ({
  schema_version: 1, app_slot: "owned-app", app_id: "123456",
  graph_version: "v27.0", graph_addresses: ["8.8.8.8"],
  processing_region: "owned-region",
});
describe("managed Meta opt-in boundary", () => {
  it("does not enable new activation or managed routing from stray approval/config values", () => {
    expect(managedMeta({})).toBeUndefined();
    expect(scopedActivation({})).toBeUndefined();
    expect(() => managedMeta({SERVINEXA_MANAGED_META_APPROVED: "owned"})).toThrow();
    expect(() => scopedActivation({SERVINEXA_SCOPED_ACTIVATION_APPROVED: "owned"})).toThrow();
    expect(() => scopedActivation({DEPLOY_ID: "owned", SERVINEXA_SCOPED_ACTIVATION: "policy"})).toThrow();
    expect(scopedActivation({
      DEPLOY_ID: "owned", SERVINEXA_SCOPED_ACTIVATION: "policy",
      SERVINEXA_SCOPED_ACTIVATION_APPROVED: "owned",
    })).toBe(true);
  });
  it("rejects unapproved Graph aliases, local pins and nonclosed identifiers", () => {
    for (const change of [
      {app_slot: "owned\n"}, {app_id: "123\n"}, {graph_version: "v27.0\n"},
      {graph_addresses: ["127.0.0.1"]}, {graph_addresses: []},
      {graph_addresses: ["8.8.8.8", "8.8.8.8"]}, {graph_origin: "https://owned.example"},
    ]) expect(() => managedMetaConfiguration({...source(), ...change})).toThrow();
    expect(managedMetaConfiguration(source())).toEqual(source());
  });
});

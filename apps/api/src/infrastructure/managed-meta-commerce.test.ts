import { describe, expect, it } from "vitest";
import { managedMetaCommerceChange, managedMetaCommerceHistoryQuery } from "../application/managed-meta-commerce.js";

const change = () => ({
  expected_revision: 0, acknowledge_pause: true,
  context: {provider_revision: 1, app_id: "123", waba_id: "456", phone_number_id: "789",
    graph_version: "v27.0", binding_id: "a".repeat(32), publication_id: "b".repeat(32)},
  configuration: {catalog_id: "12345", accept_order_requests: true},
});
describe("bounded managed commerce proposal input", () => {
  it("accepts only local catalog association and explicit pause acknowledgement, including deletion", () => {
    expect(managedMetaCommerceChange(change())).toEqual(change());
    expect(managedMetaCommerceChange({...change(), configuration: null}).configuration).toBeNull();
    expect(() => managedMetaCommerceChange({...change(), acknowledge_pause: false})).toThrow("INVALID_MANAGED_META_COMMERCE_BINDING");
    for (const field of ["checkout", "stock", "manage_availability", "manage_settings", "presentations", "secrets", "access_token"])
      expect(() => managedMetaCommerceChange({...change(), configuration: {...change().configuration, [field]: {}}}))
        .toThrow("INVALID_MANAGED_META_COMMERCE_BINDING");
  });
  it("rejects ambiguous revisions, partial contexts and unbounded identifiers", () => {
    for (const value of [-1, 0.1, 2147483646, "0"])
      expect(() => managedMetaCommerceChange({...change(), expected_revision: value})).toThrow();
    for (const context of [{}, {...change().context, provider_revision: 0}, {...change().context, app_id: "123\n"},
      {...change().context, graph_version: "v27.0\n"}, {...change().context, access_token: "unused"}])
      expect(() => managedMetaCommerceChange({...change(), context})).toThrow();
  });
  it("uses the shared table limits, exact revision sorting and bounded SQL pagination", () => {
    expect(managedMetaCommerceHistoryQuery({limit: "10", offset: "25", sort: "revision", order: "asc"}))
      .toEqual({limit: 10, offset: 25, order: "asc"});
    for (const query of [{limit: "1000"}, {offset: "1000001"}, {sort: "configuration"}, {order: "DESC"},
      {limit: 25}, {unknown: "value"}])
      expect(() => managedMetaCommerceHistoryQuery(query)).toThrow("INVALID_PAGINATION");
  });
});

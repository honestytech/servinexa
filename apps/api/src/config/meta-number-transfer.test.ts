import { describe, expect, it } from "vitest";
import { metaNumberTransfers } from "./meta-number-transfer.js";

describe("Meta number-transfer deployment selection", () => {
  it("keeps ordinary deployments unchanged and requires the exact deployed identity to opt in", () => {
    expect(metaNumberTransfers({}, false)).toBeUndefined();
    expect(metaNumberTransfers({
      DEPLOY_ID: "servinexa-demo-synthetic",
      SERVINEXA_META_NUMBER_TRANSFERS: "approved",
      SERVINEXA_META_NUMBER_TRANSFERS_APPROVED: "servinexa-demo-synthetic",
    }, true)).toBe(true);
  });

  it.each([
    [{ SERVINEXA_META_NUMBER_TRANSFERS_APPROVED: "unexpected" }, true],
    [{ SERVINEXA_META_NUMBER_TRANSFERS: "true" }, true],
    [{
      DEPLOY_ID: "servinexa-demo-synthetic",
      SERVINEXA_META_NUMBER_TRANSFERS: "approved",
      SERVINEXA_META_NUMBER_TRANSFERS_APPROVED: "another-deployment",
    }, true],
    [{
      DEPLOY_ID: "servinexa-demo-synthetic",
      SERVINEXA_META_NUMBER_TRANSFERS: "approved",
      SERVINEXA_META_NUMBER_TRANSFERS_APPROVED: "servinexa-demo-synthetic",
    }, false],
  ] as const)("rejects an ambiguous or unavailable transfer deployment", (env, ingress) => {
    expect(() => metaNumberTransfers(env, ingress)).toThrow();
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { addCanvasStep } from "../lib/canvas-editing";
import { menuDocument } from "../lib/control-workspace";
import {
  clearWorkspaceRecovery,
  readWorkspaceRecovery,
  saveWorkspaceRecovery,
} from "../lib/workspace-recovery";
import { fixtureMenu } from "./fixtures";

const identity = {
  actor_id: "member.synthetic",
  customer: { id: "synthetic-tenant", name: "Synthetic workspace" },
  role: "admin" as const,
  can_edit: true,
  can_publish: true,
  ai_configured: false,
};
const recovery = () => ({
  tenantId: identity.customer.id,
  actorId: identity.actor_id,
  applicationId: "a".repeat(32),
  baseVersion: 3,
  selected: "entry",
  title: "Work in progress",
  generic: true,
  experience: addCanvasStep(
    menuDocument({ ...fixtureMenu(), invalid_choice_text: "" }),
    "menu",
    { x: 123, y: 456 },
    "Unconnected work in progress",
  ).document,
});
afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("tab-scoped Studio recovery", () => {
  it("preserves incomplete applied edits, names and layout for the verified author", () => {
    const snapshot = recovery();
    expect(saveWorkspaceRecovery(snapshot)).toBe(true);
    expect(readWorkspaceRecovery(identity)).toMatchObject(snapshot);
    clearWorkspaceRecovery();
    expect(readWorkspaceRecovery(identity)).toBeNull();
  });
  it.each([
    { customer: { id: "another-tenant", name: "Other workspace" } },
    { actor_id: "member.another" },
    { actor_id: undefined },
  ])("does not restore another workspace or author's copy (%j)", (change) => {
    saveWorkspaceRecovery(recovery());
    expect(readWorkspaceRecovery({ ...identity, ...change })).toBeNull();
    expect(readWorkspaceRecovery(identity)).not.toBeNull();
  });
  it.each(["expired", "future", "corrupt", "invalid document"])(
    "discards %s recovery without affecting login",
    (kind) => {
      saveWorkspaceRecovery(recovery());
      const key = sessionStorage.key(0)!;
      const stored = JSON.parse(sessionStorage.getItem(key)!);
      if (kind === "expired") stored.savedAt -= 25 * 60 * 60 * 1000;
      if (kind === "future") stored.savedAt += 60000;
      if (kind === "invalid document") stored.experience.definition = "{}";
      sessionStorage.setItem(
        key,
        kind === "corrupt" ? "{" : JSON.stringify(stored),
      );
      expect(readWorkspaceRecovery(identity)).toBeNull();
      expect(sessionStorage.getItem(key)).toBeNull();
    },
  );
  it("reports quota failure and removes an older snapshot instead of offering stale recovery", () => {
    saveWorkspaceRecovery(recovery());
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(saveWorkspaceRecovery(recovery())).toBe(false);
    expect(readWorkspaceRecovery(identity)).toBeNull();
  });
});

import type { SandboxLimits } from "@servinexa/contracts";
import type { Workspace } from "./control-plane.js";
import { ControlRejected } from "./control-policy.js";

export function validateSandboxLimits(limits: SandboxLimits): SandboxLimits {
  for (const [key, maximum] of Object.entries({
    applications: 10000,
    preview_starts_per_day: 100000,
    preview_requests_per_minute: 10000,
    drafts_per_application: 1000,
    storage_bytes: 1024 * 1024 * 1024,
  })) {
    const value = limits[key as keyof SandboxLimits];
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum)
      throw new Error("Sandbox limits must be explicit, positive and bounded");
  }
  return { ...limits };
}

export function workspaceBytes(workspace: Workspace): number {
  return [
    workspace.app,
    ...workspace.drafts,
    ...workspace.versions,
    ...workspace.integrations,
    ...workspace.bindings,
    ...workspace.simulations,
    ...workspace.audit,
  ].reduce(
    (total, record) => total + Buffer.byteLength(JSON.stringify(record)),
    0,
  );
}

export function assertSandboxUsage(
  limits: SandboxLimits,
  workspace: Workspace,
  before: { bytes: number; drafts: number; simulations: number; audit: number },
  usage: {
    storage_bytes: number;
    preview_starts: number;
    preview_requests: number;
  },
) {
  const addedAudit = workspace.audit.slice(
    0,
    workspace.audit.length - before.audit,
  );
  const starts =
    workspace.simulations.length -
    before.simulations +
    addedAudit.filter((record) => record.action === "operation.test.created")
      .length;
  const requests = addedAudit.filter((record) =>
    [
      "simulation.created",
      "simulation.requested",
      "operation.test.created",
      "operation.test.requested",
    ].includes(record.action),
  ).length;
  if (
    usage.preview_starts + starts > limits.preview_starts_per_day &&
    starts > 0
  )
    throw new ControlRejected(429, "SANDBOX_PREVIEW_LIMIT");
  if (
    usage.preview_requests + requests > limits.preview_requests_per_minute &&
    requests > 0
  )
    throw new ControlRejected(429, "SANDBOX_RATE_LIMIT");
  const drafts = workspace.drafts.filter(
    (draft) => draft.status === "draft",
  ).length;
  if (drafts > limits.drafts_per_application && drafts > before.drafts)
    throw new ControlRejected(429, "SANDBOX_DRAFT_LIMIT");
  const bytes = workspaceBytes(workspace);
  const exitMetadata =
    workspace.app.status === "archived" &&
    !!workspace.app.offboarding &&
    starts === 0 &&
    requests === 0 &&
    drafts === before.drafts &&
    workspace.audit.length - before.audit <= 1 &&
    bytes - before.bytes <= 8192 &&
    [
      "application.offboarding.requested",
      "application.offboarding.credentials_revoked",
    ].includes(workspace.audit[0]?.action ?? "");
  const outcomeMetadata =
    addedAudit.length === 1 &&
    starts === 0 &&
    requests === 0 &&
    drafts === before.drafts &&
    workspace.simulations.length === before.simulations &&
    bytes - before.bytes <= 8192 &&
    [
      "operation.test.succeeded",
      "operation.test.failed",
      "operation.test.unknown",
    ].includes(addedAudit[0]?.action ?? "");
  if (
    usage.storage_bytes + bytes > limits.storage_bytes &&
    bytes > before.bytes &&
    !exitMetadata &&
    !outcomeMetadata
  )
    throw new ControlRejected(429, "SANDBOX_STORAGE_LIMIT");
  return { bytes, starts, requests };
}

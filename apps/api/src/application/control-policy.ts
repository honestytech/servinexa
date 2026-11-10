import type { ControlIdentity } from "@servinexa/contracts";

export class ControlRejected extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export function requireRole(
  actor: ControlIdentity,
  edit = false,
  publish = false,
): string {
  if (
    !actor.tenant_id ||
    actor.role === "operator" ||
    (publish && actor.role !== "admin") ||
    (edit && actor.role === "viewer")
  )
    throw new ControlRejected(403, "FORBIDDEN");
  return actor.tenant_id;
}

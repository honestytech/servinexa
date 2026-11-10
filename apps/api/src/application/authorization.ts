import type { InvocationRequest } from "@servinexa/contracts";

export type PrincipalRole = "customer" | "executor" | "reconciler";
export interface CapabilityGrant {
  readonly capability_id: string;
  readonly version: string;
  readonly permission: string;
  readonly risks: readonly string[];
  readonly resource_field?: string;
  readonly resource_ids?: readonly string[];
}
export interface TrustedPrincipal {
  readonly tenant_id: string;
  readonly actor_id: string;
  readonly roles: readonly PrincipalRole[];
  readonly grants: readonly CapabilityGrant[];
  readonly expires_at?: number;
}
export interface PrincipalVerifier {
  verify(token: unknown, role: PrincipalRole, now: number): TrustedPrincipal;
  actor(tenant: string, actor: string, now: number): TrustedPrincipal;
  isCredential(value: string): boolean;
}
export class ExecutionRejected extends Error {
  constructor(code: string) {
    super(/^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : "INTERNAL_ERROR");
    this.name = "ExecutionRejected";
  }
}
export function identifier(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$(?![\s\S])/.test(value)
  )
    throw new ExecutionRejected("INVALID_IDENTIFIER");
  return value;
}
export function checkGrant(
  principal: TrustedPrincipal,
  request: InvocationRequest,
): void {
  for (const grant of principal.grants) {
    if (
      grant.capability_id !== request.capability.id ||
      grant.version !== request.capability.version ||
      grant.permission !== request.permission ||
      !grant.risks.includes(request.policy.risk)
    )
      continue;
    if (grant.resource_field !== undefined) {
      const resource = request.inputs[grant.resource_field];
      if (
        typeof resource !== "string" ||
        !grant.resource_ids?.includes(resource)
      )
        continue;
    }
    return;
  }
  throw new ExecutionRejected("FORBIDDEN");
}
export interface ExecutionLogger {
  log(level: "warning" | "error", event: string, code: string): void;
}
export interface ClaimProofs {
  digest(token: string): string;
  equal(left: string, right: string): boolean;
}

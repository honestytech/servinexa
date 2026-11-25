import type {
  PrivacyLedgerExport,
  PrivacyRequest,
  PrivacyScope,
} from "@servinexa/contracts";
import type { RuntimeRetentionCatalog } from "./runtime-retention.js";

export const privacyDataInventory: PrivacyRequest["inventory"] = Object.freeze({
  supported: Object.freeze([
    "eligible-attributed-terminal-studio-preview-payloads",
  ]),
  retained: Object.freeze([
    "permanent-runtime-replay-fences",
    "publications-and-authored-drafts",
    "audit-and-privacy-ledger",
    "billing-and-usage",
  ]),
  unsupported: Object.freeze([
    "channel-and-provider-personal-data",
    "verification-and-identity-records",
    "connector-credentials-and-test-records",
    "operator-review-test-state-and-quotas",
    "protected-operator-review-configuration-and-template-parameters",
    "unmapped-runtime-histories",
    "external-provider-copies",
    "backup-copies-require-separate-expiry-and-restore-reconciliation",
  ]),
});

export interface PrivacyOperator {
  uid: number;
  reference: string;
}

export interface PrivacyPolicy {
  enabled: true;
  deployment: string;
  operators: readonly PrivacyOperator[];
  retention: RuntimeRetentionCatalog;
  planSeconds: number;
  exportLimit: number;
}

export type PrivacyCommand =
  | {
      action: "create";
      requestId: string;
      evidenceRef: string;
      scope: PrivacyScope;
    }
  | {
      action: "verify";
      requestId: string;
      revision: number;
      evidenceRef: string;
    }
  | {
      action: "hold";
      requestId: string;
      revision: number;
      hold: boolean;
      evidenceRef: string;
    }
  | { action: "plan"; requestId: string; revision: number }
  | {
      action: "apply";
      requestId: string;
      revision: number;
      confirmDigest: string;
    }
  | { action: "show"; requestId: string }
  | { action: "export" };

export interface PrivacyRepository {
  execute(
    operator: PrivacyOperator,
    policy: PrivacyPolicy,
    command: PrivacyCommand,
    now: number,
  ): Promise<PrivacyRequest | PrivacyLedgerExport>;
}

export class PrivacyRejected extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

export function privacyReference(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      value,
    )
  );
}

/** Authority is an injected OS principal, never a request-supplied operator name. */
export class PrivacyMaintenance {
  constructor(
    private readonly repository: PrivacyRepository,
    private readonly policy: PrivacyPolicy | undefined,
    private readonly osUid: () => number,
    private readonly clock: () => number,
  ) {}

  async execute(
    command: PrivacyCommand,
  ): Promise<PrivacyRequest | PrivacyLedgerExport> {
    const policy = this.policy;
    if (!policy?.enabled) throw new PrivacyRejected("disabled");
    const operator = policy.operators.find(({ uid }) => uid === this.osUid());
    if (!operator) throw new PrivacyRejected("operator_authority_required");
    const now = this.clock();
    if (!Number.isFinite(now) || now < 0)
      throw new PrivacyRejected("invalid_clock");
    if (command.action !== "export") {
      if (!privacyReference(command.requestId))
        throw new PrivacyRejected("opaque_reference_required");
      if (
        "revision" in command &&
        (!Number.isSafeInteger(command.revision) || command.revision < 1)
      )
        throw new PrivacyRejected("revision_required");
      if ("evidenceRef" in command && !privacyReference(command.evidenceRef))
        throw new PrivacyRejected("opaque_reference_required");
      if (
        command.action === "apply" &&
        !/^[a-f0-9]{64}$/.test(command.confirmDigest)
      )
        throw new PrivacyRejected("exact_plan_confirmation_required");
      if (command.action === "create") {
        const { tenantId, applicationId, environment } = command.scope;
        if (
          typeof tenantId !== "string" ||
          typeof applicationId !== "string" ||
          !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/.test(tenantId) ||
          !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,31}$/.test(applicationId) ||
          !["sandbox", "production"].includes(environment)
        )
          throw new PrivacyRejected("invalid_scope");
      }
    }
    return this.repository.execute(operator, policy, command, now);
  }
}

import {
  canonicalJson,
  digest,
  type ControlIdentity,
} from "@servinexa/contracts";
import type { HybridEnvelope, HybridScope } from "@servinexa/runtime";
import { ControlRejected } from "./control-policy.js";
import type { HybridSettlementService } from "./hybrid-settlement.js";

export type HybridUsageEvent = {
  eventId: string;
  executionId: string;
  releaseId: string;
  startedAt: number;
};
export type HybridUsageExport = {
  kind: "servinexa.hybrid-usage/1";
  scope: HybridScope;
  enrollmentId: string;
  metric: "conversation";
  purpose: "nonbillable-telemetry";
  events: HybridUsageEvent[];
};
export type HybridUsageAcknowledgement = {
  kind: "servinexa.hybrid-usage-ack/1";
  scope: HybridScope;
  enrollmentId: string;
  exportDigest: string;
  receiptId: string;
  acceptedAt: number;
  purpose: "nonbillable-telemetry";
  acceptedEventIds: string[];
};
export type HybridUsagePin = {
  scope: HybridScope;
  enrollmentId: string;
  bindingId: string;
  keyId: string;
  publicKey: string;
  releaseIds: readonly string[];
  collectors: readonly { actorId: string; role: "admin" | "operator" }[];
  approval: {
    reference: string;
    approvedBy: string;
    approvedAt: number;
    expiresAt: number;
  };
};
export interface HybridUsageRepository {
  accept(
    actor: ControlIdentity,
    pin: HybridUsagePin,
    report: HybridEnvelope<HybridUsageExport>,
    acknowledge: () => HybridEnvelope<HybridUsageAcknowledgement>,
    authorize: () => void,
  ): Promise<HybridEnvelope<HybridUsageAcknowledgement>>;
}
export function exactHybridUsageObject(
  value: unknown,
  fields: string,
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(",") !== fields.split(",").sort().join(",")
  )
    throw new ControlRejected(422, "INVALID_HYBRID_USAGE");
}
export const hybridUsageIdentifier = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_.:-]{1,128}$(?![\s\S])/.test(value);
export function validateHybridUsageScope(
  value: unknown,
): asserts value is HybridScope {
  exactHybridUsageObject(value, "tenantId,applicationId,runtimeId,environment");
  if (
    ![value.tenantId, value.applicationId, value.runtimeId].every(
      hybridUsageIdentifier,
    ) ||
    !["sandbox", "production"].includes(String(value.environment))
  )
    throw new ControlRejected(422, "INVALID_HYBRID_USAGE");
}

export function validateHybridUsageExport(
  value: unknown,
): asserts value is HybridEnvelope<HybridUsageExport> {
  exactHybridUsageObject(value, "keyId,signature,payload");
  if (
    typeof value.keyId !== "string" ||
    !/^[a-f0-9]{64}$(?![\s\S])/.test(value.keyId) ||
    typeof value.signature !== "string" ||
    !/^[A-Za-z0-9_-]{86}$(?![\s\S])/.test(value.signature)
  )
    throw new ControlRejected(422, "INVALID_HYBRID_USAGE");
  const report = value.payload;
  exactHybridUsageObject(
    report,
    "kind,scope,enrollmentId,metric,purpose,events",
  );
  validateHybridUsageScope(report.scope);
  if (
    report.kind !== "servinexa.hybrid-usage/1" ||
    report.metric !== "conversation" ||
    report.purpose !== "nonbillable-telemetry" ||
    !hybridUsageIdentifier(report.enrollmentId) ||
    !Array.isArray(report.events) ||
    report.events.length > 256
  )
    throw new ControlRejected(422, "INVALID_HYBRID_USAGE");
  const ids = new Set<string>();
  const executions = new Set<string>();
  for (const event of report.events) {
    exactHybridUsageObject(event, "eventId,executionId,releaseId,startedAt");
    if (
      ![event.eventId, event.executionId, event.releaseId].every(
        hybridUsageIdentifier,
      ) ||
      typeof event.startedAt !== "number" ||
      !Number.isSafeInteger(event.startedAt) ||
      event.startedAt < 0 ||
      ids.has(event.eventId as string) ||
      executions.has(event.executionId as string)
    )
      throw new ControlRejected(422, "INVALID_HYBRID_USAGE");
    ids.add(event.eventId as string);
    executions.add(event.executionId as string);
  }
}

export class HybridUsageService {
  constructor(
    private readonly ports: {
      pins: readonly HybridUsagePin[];
      repository: HybridUsageRepository;
      verify: (
        pin: HybridUsagePin,
        report: HybridEnvelope<HybridUsageExport>,
      ) => boolean;
      sign: (
        ack: HybridUsageAcknowledgement,
      ) => HybridEnvelope<HybridUsageAcknowledgement>;
      clock: () => number;
      newId: () => string;
      settlement?: HybridSettlementService;
    },
  ) {}
  get billingEnabled() {
    return !!this.ports.settlement;
  }
  async authority(actor: ControlIdentity, input: unknown) {
    if (!this.ports.settlement)
      throw new ControlRejected(403, "HYBRID_SETTLEMENT_DISABLED");
    return this.ports.settlement.authority(actor, input);
  }

  async ingest(actor: ControlIdentity, input: unknown) {
    if (
      (input as { payload?: { kind?: unknown } } | null)?.payload?.kind ===
      "servinexa.hybrid-usage/2"
    ) {
      if (!this.ports.settlement)
        throw new ControlRejected(403, "HYBRID_SETTLEMENT_DISABLED");
      return this.ports.settlement.ingest(actor, input);
    }
    validateHybridUsageExport(input);
    const report = input.payload;
    const pin = this.ports.pins.find(
      (entry) =>
        canonicalJson(entry.scope) === canonicalJson(report.scope) &&
        entry.enrollmentId === report.enrollmentId &&
        entry.keyId === input.keyId,
    );
    let now = Math.floor(this.ports.clock());
    const authorize = () => {
      now = Math.floor(this.ports.clock());
      if (
        !pin ||
        actor.development ||
        !pin.collectors.some(
          (collector) =>
            collector.actorId === actor.actor_id &&
            collector.role === actor.role &&
            (collector.role === "operator"
              ? actor.tenant_id === null
              : actor.tenant_id === pin.scope.tenantId),
        ) ||
        !Number.isSafeInteger(now) ||
        now < pin.approval.approvedAt ||
        now >= pin.approval.expiresAt ||
        report.events.some(
          (event) =>
            event.startedAt < pin.approval.approvedAt ||
            event.startedAt > now ||
            event.startedAt >= pin.approval.expiresAt ||
            !pin.releaseIds.includes(event.releaseId),
        ) ||
        !this.ports.verify(pin, input)
      )
        throw new ControlRejected(403, "HYBRID_USAGE_REFUSED");
    };
    authorize();
    if (!pin) throw new ControlRejected(403, "HYBRID_USAGE_REFUSED");
    return this.ports.repository.accept(
      actor,
      pin,
      input,
      () =>
        this.ports.sign({
          kind: "servinexa.hybrid-usage-ack/1",
          scope: report.scope,
          enrollmentId: report.enrollmentId,
          exportDigest: digest(input),
          receiptId: this.ports.newId(),
          acceptedAt: now,
          purpose: "nonbillable-telemetry",
          acceptedEventIds: report.events.map((event) => event.eventId),
        }),
      authorize,
    );
  }
}

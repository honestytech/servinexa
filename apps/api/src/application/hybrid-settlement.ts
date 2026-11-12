import {
  canonicalJson,
  digest,
  type ControlIdentity,
} from "@servinexa/contracts";
import {
  isHybridBillableExport,
  type HybridBillableAcknowledgement,
  type HybridBillableExport,
  type HybridConversationAuthority,
  type HybridEnvelope,
} from "@servinexa/runtime";
import { ControlRejected } from "./control-policy.js";
import { exactHybridUsageObject, type HybridUsagePin } from "./hybrid-usage.js";

export interface HybridSettlementRepository {
  run<T>(
    actor: ControlIdentity,
    pin: HybridConversationAuthority,
    authorize: () => void,
    work: (
      accept: (
        report: HybridEnvelope<HybridBillableExport>,
        acknowledge: () => HybridEnvelope<HybridBillableAcknowledgement>,
      ) => Promise<HybridEnvelope<HybridBillableAcknowledgement>>,
    ) => Promise<T>,
  ): Promise<T>;
}
export class HybridSettlementService {
  constructor(
    private readonly ports: {
      pins: readonly HybridConversationAuthority[];
      collectors: readonly HybridUsagePin[];
      repository: HybridSettlementRepository;
      verify: (pin: HybridUsagePin, report: HybridEnvelope<unknown>) => boolean;
      sign: <T>(payload: T) => HybridEnvelope<T>;
      clock: () => number;
      newId: () => string;
    },
  ) {}
  private authorization(actor: ControlIdentity, reference: string) {
    const pin = this.ports.pins.find((p) => p.reference === reference);
    const collector =
      pin &&
      this.ports.collectors.find(
        (p) =>
          canonicalJson(p.scope) === canonicalJson(pin.scope) &&
          p.enrollmentId === pin.enrollmentId &&
          p.bindingId === pin.bindingId &&
          p.keyId === pin.machineKeyId &&
          p.releaseIds.includes(pin.releaseId),
      );
    const authorize = () => {
      const now = Math.floor(this.ports.clock());
      if (
        !pin ||
        !collector ||
        actor.development ||
        !Number.isSafeInteger(now) ||
        now < pin.approvedAt ||
        now >= pin.expiresAt ||
        now < collector.approval.approvedAt ||
        now >= collector.approval.expiresAt ||
        !collector.collectors.some(
          (c) =>
            c.actorId === actor.actor_id &&
            c.role === actor.role &&
            (c.role === "operator"
              ? actor.tenant_id === null
              : actor.tenant_id === pin.scope.tenantId),
        )
      )
        throw new ControlRejected(403, "HYBRID_SETTLEMENT_REFUSED");
    };
    authorize();
    if (!pin || !collector)
      throw new ControlRejected(403, "HYBRID_SETTLEMENT_REFUSED");
    return { pin, collector, authorize };
  }
  async authority(actor: ControlIdentity, input: unknown) {
    exactHybridUsageObject(input, "reference");
    const { pin, authorize } = this.authorization(
      actor,
      String(input.reference),
    );
    return this.ports.repository.run(actor, pin, authorize, async () =>
      this.ports.sign(pin),
    );
  }
  async ingest(actor: ControlIdentity, input: unknown) {
    if (!isHybridBillableExport(input))
      throw new ControlRejected(422, "INVALID_HYBRID_SETTLEMENT");
    const report = input.payload;
    const { pin, collector, authorize } = this.authorization(
      actor,
      report.authority.payload.reference,
    );
    const check = () => {
      authorize();
      const now = Math.floor(this.ports.clock());
      const expected = this.ports.sign(pin);
      if (
        canonicalJson(report.authority) !== canonicalJson(expected) ||
        input.keyId !== pin.machineKeyId ||
        !this.ports.verify(collector, input) ||
        now < report.issuedAt ||
        now >= report.expiresAt ||
        report.issuedAt < pin.approvedAt ||
        report.expiresAt > pin.expiresAt ||
        report.events.some(
          (e) =>
            e.releaseId !== pin.releaseId ||
            e.startedAt < pin.approvedAt ||
            e.startedAt >= pin.expiresAt ||
            e.startedAt > report.issuedAt,
        )
      )
        throw new ControlRejected(403, "HYBRID_SETTLEMENT_REFUSED");
    };
    check();
    return this.ports.repository.run(actor, pin, check, (accept) =>
      accept(input, () =>
        this.ports.sign({
          kind: "servinexa.hybrid-usage-ack/2",
          purpose: "billable-managed-conversation",
          scope: pin.scope,
          enrollmentId: pin.enrollmentId,
          authorityDigest: digest(report.authority),
          exportDigest: digest(input),
          receiptId: this.ports.newId(),
          acceptedAt: Math.floor(this.ports.clock()),
          acceptedEventIds: report.events.map((e) => e.eventId),
        }),
      ),
    );
  }
}

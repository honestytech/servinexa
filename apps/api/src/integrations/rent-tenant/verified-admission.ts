import type { RentTenantIntegration } from "./configuration.js";
import { ControlRejected } from "../../application/control-policy.js";
import { VerifiedOperationAdmissions as ConfiguredAdmissions } from "../../infrastructure/verified-operation-admission.js";
import type {
  OperationScope,
  VerifiedOperationAdmission,
} from "../../infrastructure/operation-dispatcher.js";

export class VerifiedOperationAdmissions {
  constructor(
    private readonly connection: RentTenantIntegration,
    private readonly clock: () => number,
    private readonly environment: NodeJS.ProcessEnv = process.env,
  ) {}
  async verify(
    proof: unknown,
    scope: OperationScope,
  ): Promise<VerifiedOperationAdmission> {
    const item = this.connection;
    try {
      if (
        this.clock() < item.approved_at ||
        this.clock() >= item.expires_at ||
        !/^[a-z0-9_-]{1,64}$(?![\s\S])/.test(item.tenant_issuer)
      )
        throw new Error("Approval required");
      const admission = await new ConfiguredAdmissions(
        {
          tenant_id: item.tenant_id,
          application_id: item.application_id,
          permission: "rent.tenant",
          admission_issuer: item.admission_issuer,
          admission_audience: item.admission_audience,
          admission_public_key_environment:
            item.admission_public_key_environment,
          subject_key_environment: item.subject_key_environment,
          channels: item.channels,
          subject_prefix: "rent.tenant.subject.v1",
          subject_namespace: [item.landlord_reference, item.admission_issuer],
          claim_bindings: {
            rent_landlord_reference: item.landlord_reference,
            rent_tenant_issuer: item.tenant_issuer,
          },
        },
        this.clock,
        this.environment,
      ).verify(proof, scope);
      return Object.freeze({
        ...admission,
        expires_at: Math.min(admission.expires_at, item.expires_at),
      });
    } catch {
      throw new ControlRejected(403, "VERIFIED_TENANT_ADMISSION_REQUIRED");
    }
  }
}

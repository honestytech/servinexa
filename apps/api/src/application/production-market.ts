import type {
  ControlIdentity, ProductionMarketProfile, ProductionMarketQualification,
  ProductionMarketQualificationChange,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";

export interface ProductionMarketTransaction {
  authority: unknown;
  current(): Promise<ProductionMarketQualification | null>;
  save(value: ProductionMarketQualification, expectedRevision: number): Promise<void>;
}
export interface ProductionMarketRepository {
  transaction<T>(tenant: string, write: boolean, work: (transaction: ProductionMarketTransaction) => Promise<T>): Promise<T>;
}
export interface ProductionMarketWorkspace {
  country: string;
  profile_digest: string;
  verification_revision: number;
  verification_digest: string;
  verified: boolean;
  verification_expires_at: number;
}
export interface ProductionMarketAuthority {
  operator(actor: ControlIdentity, transaction: unknown): Promise<void>;
  workspace(tenant: string, transaction: unknown): Promise<ProductionMarketWorkspace>;
}
const fail = (status: number, code: string): never => { throw new ControlRejected(status, code); };
export class ProductionMarketService {
  constructor(
    private readonly repository: ProductionMarketRepository,
    private readonly authority: ProductionMarketAuthority,
    private readonly profiles: (now: number) => ProductionMarketProfile[],
    private readonly clock: () => number,
    private readonly isCredential: (value: string) => boolean,
  ) {}
  private async operator(actor: ControlIdentity, transaction: unknown) {
    if (actor.development || actor.role !== "operator" || !actor.actor_id ||
      (actor.session_expires_at ?? 0) <= this.clock()) fail(403, "OPERATOR_REQUIRED");
    await this.authority.operator(actor, transaction);
  }
  async listProfiles(actor: ControlIdentity) {
    await this.operator(actor, undefined);
    return {items: this.profiles(this.clock())};
  }
  async get(actor: ControlIdentity, tenant: string) {
    return this.repository.transaction(tenant, false, async (tx) => {
      await this.operator(actor, tx.authority);
      await this.authority.workspace(tenant, tx.authority);
      return {qualification: await tx.current()};
    });
  }
  async change(actor: ControlIdentity, tenant: string, input: ProductionMarketQualificationChange) {
    const now = this.clock();
    if (!input || !Number.isSafeInteger(input.expected_revision) || input.expected_revision < 0 ||
      input.expected_revision >= 2147483647 || !["approved", "revoked"].includes(input.state) ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$(?![\s\S])/.test(input.profile_id) ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$(?![\s\S])/.test(input.sector) ||
      typeof input.reason !== "string" || !input.reason.trim() || input.reason.length > 1000 ||
      !input.reason.isWellFormed() || this.isCredential(input.reason) ||
      /(?:Bearer\s|-----BEGIN .*PRIVATE KEY-----)/i.test(input.reason) ||
      !Number.isFinite(input.expires_at))
      fail(422, "INVALID_MARKET_QUALIFICATION");
    return this.repository.transaction(tenant, true, async (tx) => {
      await this.operator(actor, tx.authority);
      const workspace = await this.authority.workspace(tenant, tx.authority);
      const current = await tx.current();
      if ((current?.revision ?? 0) !== input.expected_revision) fail(409, "MARKET_QUALIFICATION_CONFLICT");
      const profile = this.profiles(now).find((item) => item.id === input.profile_id);
      if (input.state === "approved" && (!workspace.verified || !profile ||
        !profile.scopes.some((scope) => scope.country === workspace.country && scope.sector === input.sector) ||
        input.expires_at <= now || input.expires_at > Math.min(profile.expires_at, workspace.verification_expires_at)))
        fail(409, "MARKET_QUALIFICATION_PREREQUISITES_REQUIRED");
      const value: ProductionMarketQualification = {
        tenant_id: tenant, profile_id: input.profile_id, revision: input.expected_revision + 1,
        state: input.state, country: workspace.country, sector: input.sector,
        profile_digest: workspace.profile_digest, verification_revision: workspace.verification_revision,
        verification_digest: workspace.verification_digest,
        approved_by: actor.actor_id, approved_at: now,
        expires_at: input.state === "revoked" ? now : input.expires_at,
        reason: input.reason.trim(),
      };
      await tx.save(value, input.expected_revision);
      return {qualification: value};
    });
  }
}

import type {
  MetaOnboardingAssets,
  MetaOnboardingLaunch,
  MetaOnboardingView,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";

export interface MetaOnboardingSettings {
  appId: string;
  configurationId: string;
  graphVersion: string;
  configurationDigest: string;
}
export interface MetaOnboardingCryptography {
  randomId(): string;
  newState(): string;
  stateDigest(state: string): string;
}
export interface MetaOnboardingScope {
  tenantId: string;
  applicationId: string;
}
export interface MetaOnboardingBinding extends MetaOnboardingScope {
  actorId: string;
  configurationDigest: string;
}
export type MetaOnboardingPhase =
  | "pending"
  | "exchange_claimed"
  | "subscription_claimed"
  | "ready_to_commit"
  | "connected"
  | "cancelled"
  | "recovery_required";
export interface MetaOnboardingRecord {
  id: string;
  binding: MetaOnboardingBinding;
  stateDigest: string;
  idempotencyKey: string;
  phase: MetaOnboardingPhase;
  createdAt: number;
  expiresAt: number;
  assets?: MetaOnboardingAssets;
}
export type MetaOnboardingCommitAuthorization = (
  transaction: unknown,
) => Promise<void>;
export interface MetaOnboardingRepository {
  create(record: MetaOnboardingRecord): Promise<void>;
  get(
    binding: MetaOnboardingBinding,
    id: string,
  ): Promise<MetaOnboardingRecord | undefined>;
  claim(
    binding: MetaOnboardingBinding,
    id: string,
    stateDigest: string,
    codeDigest: string,
    now: number,
  ): Promise<boolean>;
  prepareSubscription(
    binding: MetaOnboardingBinding,
    id: string,
    assets: MetaOnboardingAssets,
    token: string,
  ): Promise<void>;
  subscribed(binding: MetaOnboardingBinding, id: string): Promise<void>;
  uncertain(binding: MetaOnboardingBinding, id: string): Promise<void>;
  cancel(binding: MetaOnboardingBinding, id: string): Promise<boolean>;
  commit(
    binding: MetaOnboardingBinding,
    id: string,
    now: number,
    authorize: MetaOnboardingCommitAuthorization,
  ): Promise<void>;
}
export interface MetaOnboardingGraph {
  exchange(code: string): Promise<string>;
  verify(token: string, now: number): Promise<MetaOnboardingAssets>;
  subscribe(token: string, assets: MetaOnboardingAssets): Promise<void>;
}
export interface MetaOnboardingAuthority<Actor> {
  /** Revalidate the original actor's session, current admin membership and app scope; lock using the supplied transaction. */
  requireDeveloper(
    actor: Actor,
    scope: MetaOnboardingScope,
    transaction?: unknown,
  ): Promise<{ actorId: string }>;
}
export const onboardingFail = (status: number, code: string): never => {
  throw new ControlRejected(status, code);
};
export function onboardingObject(
  value: unknown,
  keys: string[],
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(",") !== [...keys].sort().join(",")
  )
    return onboardingFail(422, "META_ONBOARDING_INVALID_REQUEST");
  return value as Record<string, unknown>;
}
export class MetaOnboardingService<Actor> {
  private readonly config: MetaOnboardingSettings;
  private readonly digest: string;
  constructor(
    config: MetaOnboardingSettings,
    private readonly authority: MetaOnboardingAuthority<Actor>,
    private readonly repository: MetaOnboardingRepository,
    private readonly graph: MetaOnboardingGraph,
    private readonly cryptography: MetaOnboardingCryptography,
    private readonly clock = () => Date.now() / 1000,
  ) {
    this.config = structuredClone(config);
    this.digest = this.config.configurationDigest;
  }
  private async binding(
    actor: Actor,
    scope: MetaOnboardingScope,
  ): Promise<MetaOnboardingBinding> {
    if (
      ![scope.tenantId, scope.applicationId].every(
        (v) =>
          typeof v === "string" && /^[A-Za-z0-9_.-]{1,64}$(?![\s\S])/.test(v),
      )
    )
      return onboardingFail(422, "META_ONBOARDING_INVALID_SCOPE");
    const identity = await this.authority.requireDeveloper(actor, scope);
    if (!identity.actorId || identity.actorId.length > 256)
      return onboardingFail(403, "META_ONBOARDING_FORBIDDEN");
    return {
      ...scope,
      actorId: identity.actorId,
      configurationDigest: this.digest,
    };
  }
  private view(record: MetaOnboardingRecord): MetaOnboardingView {
    const status =
      record.phase === "pending" && record.expiresAt <= this.clock()
        ? "expired"
        : ["exchange_claimed", "subscription_claimed"].includes(record.phase)
          ? "recovery_required"
          : record.phase;
    return {
      id: record.id,
      status: status as MetaOnboardingView["status"],
      expiresAt: record.expiresAt,
      ...(record.assets ? { assets: record.assets } : {}),
    };
  }
  private async record(binding: MetaOnboardingBinding, id: string) {
    if (!/^[a-f0-9]{32}$(?![\s\S])/.test(id))
      return onboardingFail(404, "META_ONBOARDING_NOT_FOUND");
    return (
      (await this.repository.get(binding, id)) ??
      onboardingFail(404, "META_ONBOARDING_NOT_FOUND")
    );
  }
  async start(
    actor: Actor,
    scope: MetaOnboardingScope,
    input: unknown,
  ): Promise<MetaOnboardingLaunch> {
    const binding = await this.binding(actor, scope);
    const body = onboardingObject(input, [
      "idempotencyKey",
      "confirmProviderCalls",
    ]);
    if (
      body.confirmProviderCalls !== true ||
      typeof body.idempotencyKey !== "string" ||
      !/^[a-f0-9]{32}$(?![\s\S])/.test(body.idempotencyKey)
    )
      return onboardingFail(422, "META_ONBOARDING_CONFIRMATION_REQUIRED");
    const state = this.cryptography.newState(),
      now = this.clock();
    const record: MetaOnboardingRecord = {
      id: this.cryptography.randomId(),
      binding,
      stateDigest: this.cryptography.stateDigest(state),
      idempotencyKey: body.idempotencyKey,
      phase: "pending",
      createdAt: now,
      expiresAt: now + 300,
    };
    await this.repository.create(record);
    return {
      ...this.view(record),
      state,
      appId: this.config.appId,
      configurationId: this.config.configurationId,
      graphVersion: this.config.graphVersion,
      embeddedSignupVersion: "v4",
    };
  }
  async status(actor: Actor, scope: MetaOnboardingScope, id: string) {
    return this.view(await this.record(await this.binding(actor, scope), id));
  }
  async cancel(
    actor: Actor,
    scope: MetaOnboardingScope,
    id: string,
    input: unknown,
  ) {
    onboardingObject(input, []);
    const binding = await this.binding(actor, scope);
    await this.record(binding, id);
    if (!(await this.repository.cancel(binding, id)))
      return onboardingFail(409, "META_ONBOARDING_ALREADY_CLAIMED");
    return this.status(actor, scope, id);
  }
  async complete(
    actor: Actor,
    scope: MetaOnboardingScope,
    id: string,
    input: unknown,
  ) {
    const binding = await this.binding(actor, scope);
    const body = onboardingObject(input, [
      "state",
      "code",
      "confirmProviderCalls",
    ]);
    if (
      body.confirmProviderCalls !== true ||
      typeof body.state !== "string" ||
      !/^[A-Za-z0-9_-]{43}$(?![\s\S])/.test(body.state) ||
      typeof body.code !== "string" ||
      !/^[\x21-\x7e]{1,8192}$(?![\s\S])/.test(body.code)
    )
      return onboardingFail(422, "META_ONBOARDING_CONFIRMATION_REQUIRED");
    const record = await this.record(binding, id);
    if (this.cryptography.stateDigest(body.state) !== record.stateDigest)
      return onboardingFail(403, "META_ONBOARDING_STATE_REJECTED");
    const authorize: MetaOnboardingCommitAuthorization = async (
      transaction,
    ) => {
      const current = await this.authority.requireDeveloper(
        actor,
        scope,
        transaction,
      );
      if (current.actorId !== binding.actorId)
        onboardingFail(403, "META_ONBOARDING_FORBIDDEN");
    };
    if (record.phase === "connected") return this.view(record);
    if (record.phase === "recovery_required")
      return onboardingFail(409, "META_ONBOARDING_RECOVERY_REQUIRED");
    if (record.phase === "ready_to_commit") {
      await this.repository.commit(binding, id, this.clock(), authorize);
      return this.status(actor, scope, id);
    }
    if (
      !(await this.repository.claim(
        binding,
        id,
        record.stateDigest,
        this.cryptography.stateDigest("code\0" + body.code),
        this.clock(),
      ))
    )
      return onboardingFail(409, "META_ONBOARDING_STATE_CONSUMED");
    try {
      const token = await this.graph.exchange(body.code);
      const assets = await this.graph.verify(token, this.clock());
      await this.authority.requireDeveloper(actor, scope);
      await this.repository.prepareSubscription(binding, id, assets, token);
      await this.graph.subscribe(token, assets);
      await this.repository.subscribed(binding, id);
    } catch (error) {
      await this.repository.uncertain(binding, id);
      if (
        error instanceof ControlRejected &&
        [
          "META_ONBOARDING_PERMISSION_DENIED",
          "META_ONBOARDING_REONBOARDING_REQUIRES_REVIEW",
        ].includes(error.code)
      )
        throw error;
      return onboardingFail(409, "META_ONBOARDING_RECOVERY_REQUIRED");
    }
    await this.repository.commit(binding, id, this.clock(), authorize);
    return this.status(actor, scope, id);
  }
}

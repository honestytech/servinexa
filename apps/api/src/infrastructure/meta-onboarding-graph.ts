import type { MetaOnboardingAssets } from "@servinexa/contracts";
import {
  onboardingFail,
  type MetaOnboardingGraph,
} from "../application/meta-onboarding.js";
import { ControlRejected } from "../application/control-policy.js";
import type { MetaOnboardingConfiguration } from "../config/meta-onboarding.js";
import {
  assertPrivateTransport,
  EgressPolicy,
  PinnedTransport,
} from "./http-egress.js";

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return onboardingFail(502, "META_ONBOARDING_PROVIDER_REJECTED");
  return value as Record<string, unknown>;
};
const asset = (value: unknown): value is string =>
  typeof value === "string" && /^[1-9][0-9]{0,31}$(?![\s\S])/.test(value);
export class MetaOnboardingGraphClient implements MetaOnboardingGraph {
  private readonly config: MetaOnboardingConfiguration;
  private readonly policy: EgressPolicy;
  constructor(
    config: MetaOnboardingConfiguration,
    private readonly transport = new PinnedTransport(),
  ) {
    this.config = structuredClone(config);
    this.policy = new EgressPolicy({
      origin: "https://graph.facebook.com",
      addresses: this.config.graphAddresses,
    });
  }
  private async request(
    method: "GET" | "POST",
    path: string,
    token?: string,
    params = new URLSearchParams(),
  ) {
    assertPrivateTransport();
    const url = `${this.policy.origin}/${this.config.graphVersion}/${path}${params.size ? "?" + params.toString() : ""}`;
    try {
      const reply = await this.transport.request(
        this.policy,
        {
          url,
          method,
          headers: {
            accept: "application/json",
            ...(token ? { authorization: "Bearer " + token } : {}),
          },
          body: Buffer.alloc(0),
        },
        65536,
        AbortSignal.timeout(8000),
        undefined,
        [200, 400, 401, 403],
      );
      if (reply.status === 401 || reply.status === 403)
        onboardingFail(403, "META_ONBOARDING_PERMISSION_DENIED");
      if (
        !/^application\/json(?:\s*;|$)/i.test(
          reply.headers["content-type"] ?? "",
        )
      )
        throw new Error();
      const result = object(
        JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(reply.payload),
        ),
      );
      if (
        result.error &&
        typeof result.error === "object" &&
        !Array.isArray(result.error)
      ) {
        const code = (result.error as Record<string, unknown>).code;
        if (
          typeof code === "number" &&
          Number.isInteger(code) &&
          ([3, 10, 102, 190].includes(code) || (code >= 200 && code <= 299))
        )
          onboardingFail(403, "META_ONBOARDING_PERMISSION_DENIED");
        throw new Error();
      }
      if (reply.status !== 200) throw new Error();
      return result;
    } catch (error) {
      if (
        error instanceof ControlRejected &&
        error.code === "META_ONBOARDING_PERMISSION_DENIED"
      )
        throw error;
      return onboardingFail(502, "META_ONBOARDING_PROVIDER_REJECTED");
    }
  }
  async exchange(code: string): Promise<string> {
    const result = await this.request(
      "GET",
      "oauth/access_token",
      undefined,
      new URLSearchParams({
        client_id: this.config.appId,
        client_secret: this.config.appSecret,
        code,
      }),
    );
    if (
      typeof result.access_token !== "string" ||
      !/^[A-Za-z0-9_-]{16,4096}$(?![\s\S])/.test(result.access_token) ||
      String(result.token_type).toLowerCase() !== "bearer"
    )
      return onboardingFail(502, "META_ONBOARDING_PROVIDER_REJECTED");
    return result.access_token;
  }
  async verify(token: string, now: number): Promise<MetaOnboardingAssets> {
    const data = object(
      (
        await this.request(
          "GET",
          "debug_token",
          this.config.debugToken,
          new URLSearchParams({ input_token: token }),
        )
      ).data,
    );
    if (
      data.is_valid === false ||
      (Array.isArray(data.scopes) &&
        !["whatsapp_business_management", "whatsapp_business_messaging"].every(
          (scope) => (data.scopes as unknown[]).includes(scope),
        )) ||
      (typeof data.expires_at === "number" &&
        Number.isSafeInteger(data.expires_at) &&
        data.expires_at > 0 &&
        data.expires_at <= now) ||
      (typeof data.data_access_expires_at === "number" &&
        Number.isSafeInteger(data.data_access_expires_at) &&
        data.data_access_expires_at !== 0 &&
        data.data_access_expires_at <= now)
    )
      onboardingFail(403, "META_ONBOARDING_PERMISSION_DENIED");
    if (
      data.is_valid !== true ||
      data.app_id !== this.config.appId ||
      data.type !== "SYSTEM_USER" ||
      !Array.isArray(data.scopes) ||
      !["whatsapp_business_management", "whatsapp_business_messaging"].every(
        (scope) => (data.scopes as unknown[]).includes(scope),
      ) ||
      !Array.isArray(data.granular_scopes) ||
      data.granular_scopes.length > 32 ||
      typeof data.expires_at !== "number" ||
      !Number.isSafeInteger(data.expires_at) ||
      data.expires_at <= now ||
      typeof data.data_access_expires_at !== "number" ||
      !Number.isSafeInteger(data.data_access_expires_at) ||
      (data.data_access_expires_at !== 0 && data.data_access_expires_at <= now)
    )
      return onboardingFail(403, "META_ONBOARDING_ASSET_PROOF_REJECTED");
    const targets = (scope: string) => {
      const matches = (data.granular_scopes as unknown[])
        .map(object)
        .filter((item) => item.scope === scope);
      if (
        !matches.length ||
        (matches.length === 1 &&
          Array.isArray(matches[0]!.target_ids) &&
          !matches[0]!.target_ids.length)
      )
        onboardingFail(403, "META_ONBOARDING_PERMISSION_DENIED");
      if (
        matches.length !== 1 ||
        !Array.isArray(matches[0]!.target_ids) ||
        matches[0]!.target_ids.length !== 1 ||
        !asset(matches[0]!.target_ids[0])
      )
        return onboardingFail(403, "META_ONBOARDING_AMBIGUOUS_ASSETS");
      return matches[0]!.target_ids[0] as string;
    };
    const wabaId = targets("whatsapp_business_management");
    if (targets("whatsapp_business_messaging") !== wabaId)
      return onboardingFail(403, "META_ONBOARDING_ASSET_PROOF_REJECTED");
    const account = await this.request(
      "GET",
      wabaId,
      token,
      new URLSearchParams({ fields: "id" }),
    );
    if (account.id !== wabaId)
      return onboardingFail(403, "META_ONBOARDING_ASSET_PROOF_REJECTED");
    const phones = await this.request(
      "GET",
      `${wabaId}/phone_numbers`,
      token,
      new URLSearchParams({ fields: "id", limit: "2" }),
    );
    // Fail closed on ambiguous portfolios, numbers or pagination; browser IDs are never authority.
    if (
      !Array.isArray(phones.data) ||
      phones.data.length !== 1 ||
      (phones.paging !== undefined && object(phones.paging).next !== undefined)
    )
      return onboardingFail(403, "META_ONBOARDING_AMBIGUOUS_ASSETS");
    const phone = object(phones.data[0]);
    if (!asset(phone.id))
      return onboardingFail(403, "META_ONBOARDING_ASSET_PROOF_REJECTED");
    return {
      metaAppId: this.config.appId,
      wabaId,
      phoneNumberId: phone.id,
      graphVersion: this.config.graphVersion,
      expiresAt: Math.min(
        data.expires_at,
        data.data_access_expires_at === 0
          ? data.expires_at
          : data.data_access_expires_at,
      ),
    };
  }
  async subscribe(token: string, assets: MetaOnboardingAssets): Promise<void> {
    if (assets.metaAppId !== this.config.appId || !asset(assets.wabaId))
      return onboardingFail(403, "META_ONBOARDING_ASSET_PROOF_REJECTED");
    const result = await this.request(
      "POST",
      `${assets.wabaId}/subscribed_apps`,
      token,
    );
    if (result.success !== true)
      onboardingFail(502, "META_ONBOARDING_PROVIDER_REJECTED");
  }
}

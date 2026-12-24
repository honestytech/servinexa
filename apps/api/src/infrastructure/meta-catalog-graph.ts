import {
  assertPrivateTransport,
  EgressPolicy,
  PinnedTransport,
} from "./http-egress.js";
import type { MetaStockUpdateInput, MetaCommerceSettings, MetaCommerceSettingsPatch } from "@servinexa/contracts";
import { parseJson } from "@servinexa/contracts";
import { settingsValues, settingsPatch } from "../application/meta-commerce-settings.js";
import {
  metaAvailability,
  stockInput,
  type MetaStockResult,
} from "../application/meta-stock.js";

export interface MetaCatalogGraphConfiguration {
  graphVersion: string;
  graphAddresses: readonly string[];
  approvalReference: string;
}

export type MetaCatalogGraphErrorCode =
  | "META_CATALOG_CONFIGURATION_REJECTED"
  | "META_CATALOG_REQUEST_REJECTED"
  | "META_CATALOG_PERMISSION_DENIED"
  | "META_CATALOG_ASSET_PROOF_REJECTED"
  | "META_CATALOG_NOT_LINKED"
  | "META_CATALOG_MULTIPLE_LINKED"
  | "META_CATALOG_PROVIDER_REJECTED";

export class MetaCatalogGraphError extends Error {
  constructor(readonly code: MetaCatalogGraphErrorCode) {
    super(code);
    this.name = "MetaCatalogGraphError";
  }
}

export interface MetaCatalogProduct {
  id: string;
  retailerId: string;
  name: string;
  /** Meta's price string is preserved verbatim, not parsed as a JS number. */
  price: string;
  currency: string;
  availability: string;
}

export interface MetaCatalogProductPage {
  products: MetaCatalogProduct[];
  hasMore: boolean;
  after?: string;
}

const fail = (code: MetaCatalogGraphErrorCode): never => {
  throw new MetaCatalogGraphError(code);
};
const asset = (value: unknown): value is string =>
  typeof value === "string" && /^[1-9][0-9]{0,31}$(?![\s\S])/.test(value);
const text = (value: unknown, maximum: number): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= maximum &&
  !Array.from(value).some(
    (character) =>
      character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
  );
const cursor = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[A-Za-z0-9_+/=-]{1,2048}$(?![\s\S])/.test(value);
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail("META_CATALOG_PROVIDER_REJECTED");
  return value as Record<string, unknown>;
};

/**
 * Catalog checks and explicitly approved availability updates;
 * never invoked by the deterministic Runtime.
 * The application supplies server-approved asset IDs/pins after tenant/role
 * checks and resolves a tenant-scoped token for each invocation.
 *
 * Meta references:
 * https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/product_catalogs/
 * https://developers.facebook.com/docs/marketing-api/reference/product-catalog/products/
 * https://developers.facebook.com/docs/marketing-api/reference/product-item/
 */
export class MetaCatalogGraphClient {
  private readonly config: MetaCatalogGraphConfiguration;
  private readonly policy: EgressPolicy;

  constructor(
    config: MetaCatalogGraphConfiguration,
    private readonly transport: Pick<
      PinnedTransport,
      "request"
    > = new PinnedTransport(),
  ) {
    try {
      if (
        !config ||
        !/^v[1-9][0-9]{1,2}\.0$(?![\s\S])/.test(config.graphVersion) ||
        typeof config.approvalReference !== "string" ||
        !/^[A-Za-z0-9_.:-]{1,128}$(?![\s\S])/.test(config.approvalReference)
      )
        fail("META_CATALOG_CONFIGURATION_REJECTED");
      this.config = structuredClone(config);
      this.policy = new EgressPolicy({
        origin: "https://graph.facebook.com",
        addresses: this.config.graphAddresses,
      });
    } catch {
      throw new MetaCatalogGraphError("META_CATALOG_CONFIGURATION_REJECTED");
    }
  }

  private authorize(wabaId: string, catalogId: string, token: string): void {
    if (
      !asset(wabaId) ||
      !asset(catalogId) ||
      typeof token !== "string" ||
      !/^[A-Za-z0-9_-]{16,4096}$(?![\s\S])/.test(token)
    )
      fail("META_CATALOG_REQUEST_REJECTED");
  }

  private async request(
    token: string,
    path: string,
    params: URLSearchParams,
    signal: AbortSignal,
    responseLimit = 65536,
    strict = false,
  ): Promise<Record<string, unknown>> {
    try {
      assertPrivateTransport();
      const reply = await this.transport.request(
        this.policy,
        {
          url: `${this.policy.origin}/${this.config.graphVersion}/${path}?${params}`,
          method: "GET",
          headers: {
            accept: "application/json",
            authorization: `Bearer ${token}`,
          },
          body: Buffer.alloc(0),
        },
        responseLimit,
        signal,
        undefined,
        [200, 400, 401, 403],
      );
      if (reply.status === 401 || reply.status === 403)
        fail("META_CATALOG_PERMISSION_DENIED");
      if (
        reply.payload.byteLength > responseLimit ||
        !/^application\/json(?:\s*;|$)/i.test(
          reply.headers["content-type"] ?? "",
        ) ||
        (reply.headers["content-encoding"] ?? "identity").toLowerCase() !==
          "identity"
      )
        fail("META_CATALOG_PROVIDER_REJECTED");
      const source = new TextDecoder("utf-8", { fatal: true }).decode(reply.payload);
      if (strict) parseJson(source);
      const result = object(JSON.parse(source));
      if (Object.hasOwn(result, "error")) {
        const code = object(result.error).code;
        if (
          typeof code === "number" &&
          Number.isInteger(code) &&
          ([3, 10, 102, 190].includes(code) || (code >= 200 && code <= 299))
        )
          fail("META_CATALOG_PERMISSION_DENIED");
        fail("META_CATALOG_PROVIDER_REJECTED");
      }
      if (reply.status !== 200 || signal.aborted)
        fail("META_CATALOG_PROVIDER_REJECTED");
      return result;
    } catch (error) {
      if (
        error instanceof MetaCatalogGraphError &&
        error.code === "META_CATALOG_PERMISSION_DENIED"
      )
        throw error;
      return fail("META_CATALOG_PROVIDER_REJECTED");
    }
  }

  private async verifyAssets(
    wabaId: string,
    catalogId: string,
    token: string,
    signal: AbortSignal,
  ): Promise<void> {
    const catalog = await this.request(
      token,
      catalogId,
      new URLSearchParams({ fields: "id" }),
      signal,
    );
    if (catalog.id !== catalogId) fail("META_CATALOG_ASSET_PROOF_REJECTED");
    const linked = await this.request(
      token,
      `${wabaId}/product_catalogs`,
      new URLSearchParams({ fields: "id", limit: "2" }),
      signal,
    );
    // This edge represents the connected catalog, not a discovery authority.
    if (
      !Array.isArray(linked.data) ||
      linked.data.length !== 1 ||
      object(linked.data[0]).id !== catalogId ||
      (linked.paging !== undefined && object(linked.paging).next !== undefined)
    )
      fail("META_CATALOG_ASSET_PROOF_REJECTED");
  }

  /**
   * Read-only discovery of the one catalog Meta reports as connected to this
   * WhatsApp account. Zero or several catalogs fail with actionable codes;
   * Servinexa never chooses between catalogs or follows provider pagination.
   */
  async discoverLinkedCatalog(
    wabaId: string,
    token: string,
  ): Promise<{ catalogId: string; name: string | null; graphVersion: string }> {
    if (
      !asset(wabaId) ||
      typeof token !== "string" ||
      !/^[A-Za-z0-9_-]{16,4096}$(?![\s\S])/.test(token)
    )
      fail("META_CATALOG_REQUEST_REJECTED");
    const linked = await this.request(
      token,
      `${wabaId}/product_catalogs`,
      new URLSearchParams({ fields: "id,name", limit: "2" }),
      AbortSignal.timeout(8000),
    );
    if (!Array.isArray(linked.data))
      return fail("META_CATALOG_PROVIDER_REJECTED");
    const more =
      linked.paging !== undefined && object(linked.paging).next !== undefined;
    if (linked.data.length > 1 || more) return fail("META_CATALOG_MULTIPLE_LINKED");
    if (!linked.data.length) return fail("META_CATALOG_NOT_LINKED");
    const item = object(linked.data[0]);
    if (!asset(item.id) || (item.name !== undefined && !text(item.name, 200)))
      return fail("META_CATALOG_PROVIDER_REJECTED");
    return {
      catalogId: item.id,
      name: typeof item.name === "string" ? item.name : null,
      graphVersion: this.config.graphVersion,
    };
  }

  async verifyLinkedCatalog(
    wabaId: string,
    catalogId: string,
    token: string,
  ): Promise<{
    wabaId: string;
    catalogId: string;
    graphVersion: string;
  }> {
    this.authorize(wabaId, catalogId, token);
    await this.verifyAssets(
      wabaId,
      catalogId,
      token,
      AbortSignal.timeout(8000),
    );
    return {
      wabaId,
      catalogId,
      graphVersion: this.config.graphVersion,
    };
  }

  async listProducts(
    wabaId: string,
    catalogId: string,
    token: string,
    options: { limit?: number; after?: string } = {},
  ): Promise<MetaCatalogProductPage> {
    this.authorize(wabaId, catalogId, token);
    const limit = options.limit ?? 25;
    const after = options.after;
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      (after !== undefined && !cursor(after))
    )
      fail("META_CATALOG_REQUEST_REJECTED");
    // Each explicit page re-proves the association; no cached token authority.
    const signal = AbortSignal.timeout(8000);
    await this.verifyAssets(wabaId, catalogId, token, signal);
    const params = new URLSearchParams({
      fields: "id,retailer_id,name,price,currency,availability",
      limit: String(limit),
    });
    if (after !== undefined) params.set("after", after);
    const result = await this.request(
      token,
      `${catalogId}/products`,
      params,
      signal,
      262144,
    );
    if (!Array.isArray(result.data) || result.data.length > limit)
      return fail("META_CATALOG_PROVIDER_REJECTED");
    const ids = new Set<string>();
    const retailerIds = new Set<string>();
    const products = result.data.map((value): MetaCatalogProduct => {
      const item = object(value);
      if (
        !asset(item.id) ||
        !text(item.retailer_id, 1000) ||
        !text(item.name, 4096) ||
        !text(item.price, 128) ||
        typeof item.currency !== "string" ||
        !/^[A-Z]{3}$(?![\s\S])/.test(item.currency) ||
        !text(item.availability, 64) ||
        ids.has(item.id) ||
        retailerIds.has(item.retailer_id)
      )
        return fail("META_CATALOG_PROVIDER_REJECTED");
      ids.add(item.id);
      retailerIds.add(item.retailer_id);
      return {
        id: item.id,
        retailerId: item.retailer_id,
        name: item.name,
        price: item.price,
        currency: item.currency,
        availability: item.availability,
      };
    });
    const paging =
      result.paging === undefined ? undefined : object(result.paging);
    const hasMore = paging?.next !== undefined;
    if (!hasMore) return { products, hasMore: false };
    const next = object(paging?.cursors).after;
    if (typeof paging?.next !== "string" || !cursor(next) || next === after)
      return fail("META_CATALOG_PROVIDER_REJECTED");
    // Never return or follow provider pagination URLs (which may contain tokens).
    return { products, hasMore: true, after: next };
  }

  private async productAvailability(
    waba: string,
    catalog: string,
    product: string,
    retailer: string,
    token: string,
    signal: AbortSignal,
  ) {
    this.authorize(waba, catalog, token);
    if (!asset(product) || !text(retailer, 1000))
      fail("META_CATALOG_REQUEST_REJECTED");
    await this.verifyAssets(waba, catalog, token, signal);
    const item = await this.request(
      token,
      product,
      new URLSearchParams({
        fields: "id,retailer_id,availability,product_catalog{id}",
      }),
      signal,
    );
    if (
      item.id !== product ||
      item.retailer_id !== retailer ||
      object(item.product_catalog).id !== catalog ||
      !metaAvailability(item.availability)
    )
      fail("META_CATALOG_ASSET_PROOF_REJECTED");
    return item.availability as string;
  }

  observeAvailability(
    waba: string,
    catalog: string,
    product: string,
    retailer: string,
    token: string,
  ) {
    return this.productAvailability(
      waba,
      catalog,
      product,
      retailer,
      token,
      AbortSignal.timeout(8000),
    );
  }

  async updateAvailability(
    waba: string,
    catalog: string,
    product: string,
    input: MetaStockUpdateInput,
    token: string,
  ): Promise<MetaStockResult> {
    stockInput(input);
    const signal = AbortSignal.timeout(8000);
    let observed: string;
    try {
      observed = await this.productAvailability(
        waba,
        catalog,
        product,
        input.retailer_id,
        token,
        signal,
      );
      if (
        observed !== input.expected_availability ||
        observed === input.availability
      )
        return { state: "not_sent", observed_availability: observed };
      assertPrivateTransport();
    } catch {
      return { state: "not_sent" };
    }
    // Only explicit authorization rejection below proves the write had no effect.
    try {
      const reply = await this.transport.request(
        this.policy,
        {
          url: `${this.policy.origin}/${this.config.graphVersion}/${product}`,
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            accept: "application/json",
            "content-type": "application/x-www-form-urlencoded",
          },
          body: Buffer.from(
            new URLSearchParams({
              availability: input.availability,
            }).toString(),
          ),
        },
        32768,
        signal,
        undefined,
        [200, 401, 403],
      );
      if (reply.status === 401 || reply.status === 403)
        return { state: "not_sent" };
      if (
        reply.status !== 200 ||
        reply.payload.byteLength > 32768 ||
        signal.aborted ||
        !/^application\/json(?:\s*;|$)/i.test(
          reply.headers["content-type"] ?? "",
        ) ||
        (reply.headers["content-encoding"] ?? "identity").toLowerCase() !==
          "identity"
      )
        return { state: "unknown" };
      const result = object(
        JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(reply.payload),
        ),
      );
      return {
        state:
          result.success === true && !Object.hasOwn(result, "error")
            ? "accepted"
            : "unknown",
      };
    } catch {
      return { state: "unknown" };
    }
  }

  async readCommerceSettings(
    waba: string, phone: string, token: string,
  ): Promise<MetaCommerceSettings> {
    this.authorize(waba, phone, token);
    const result = await this.request(
      token, `${phone}/whatsapp_commerce_settings`,
      new URLSearchParams({ fields: "id,is_cart_enabled,is_catalog_visible" }),
      AbortSignal.timeout(8000), 32768, true,
    );
    if (!Array.isArray(result.data) || result.data.length !== 1 || result.paging !== undefined)
      return fail("META_CATALOG_PROVIDER_REJECTED");
    const item = object(result.data[0]);
    // This is a settings-object ID, not necessarily the requested phone ID.
    if (!asset(item.id) || !settingsValues(item)) return fail("META_CATALOG_PROVIDER_REJECTED");
    return { is_cart_enabled: item.is_cart_enabled, is_catalog_visible: item.is_catalog_visible };
  }

  async updateCommerceSettings(
    waba: string, phone: string, input: MetaCommerceSettingsPatch, token: string,
  ): Promise<"accepted" | "not_sent" | "unknown"> {
    try {
      this.authorize(waba, phone, token);
      if (!settingsPatch(input)) return "not_sent";
      assertPrivateTransport();
    } catch { return "not_sent"; }
    const signal = AbortSignal.timeout(8000);
    try {
      const params = new URLSearchParams(Object.fromEntries(
        Object.entries(input).map(([key, value]) => [key, String(value)]),
      ));
      const reply = await this.transport.request(
        this.policy,
        {
          url: `${this.policy.origin}/${this.config.graphVersion}/${phone}/whatsapp_commerce_settings?${params}`,
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`, accept: "application/json",
          },
          body: Buffer.alloc(0),
        }, 32768, signal, undefined, [200, 400, 401, 403],
      );
      if (reply.status === 401 || reply.status === 403) return "not_sent";
      if (![200, 400].includes(reply.status) || reply.payload.byteLength > 32768 || signal.aborted ||
        !/^application\/json(?:\s*;|$)/i.test(reply.headers["content-type"] ?? "") ||
        (reply.headers["content-encoding"] ?? "identity").toLowerCase() !== "identity") return "unknown";
      const result = object(parseJson(new TextDecoder("utf-8", { fatal: true }).decode(reply.payload)));
      if (reply.status === 400) {
        if (Object.keys(result).join(",") !== "error") return "unknown";
        const error = object(result.error), code = error.code;
        const fields = ["message", "type", "code", "error_subcode", "is_transient",
          "error_user_title", "error_user_msg", "error_data", "fbtrace_id"];
        const rejected = typeof code === "number" && Number.isSafeInteger(code) &&
          ([3, 10, 100, 102, 190].includes(code) || (code >= 200 && code <= 299));
        if (!rejected || !text(error.message, 4096) ||
          !["OAuthException", "GraphMethodException"].includes(error.type as string) ||
          (error.is_transient !== undefined && error.is_transient !== false) ||
          Object.keys(error).some(key => !fields.includes(key)) ||
          (error.error_subcode !== undefined &&
            (typeof error.error_subcode !== "number" || !Number.isSafeInteger(error.error_subcode) || error.error_subcode < 0)) ||
          ["error_user_title", "error_user_msg", "fbtrace_id"].some(key =>
            error[key] !== undefined && !text(error[key], 4096)))
          return "unknown";
        if (error.error_data !== undefined) object(error.error_data);
        return "not_sent";
      }
      return result.success === true && !Object.hasOwn(result, "error") ? "accepted" : "unknown";
    } catch { return "unknown"; }
  }
}

import { describe, expect, it, vi } from "vitest";
import {
  MetaCatalogGraphClient,
  MetaCatalogGraphError,
  type MetaCatalogGraphConfiguration,
} from "../../apps/api/src/infrastructure/meta-catalog-graph.js";
import type { PinnedTransport } from "../../apps/api/src/infrastructure/http-egress.js";

const config: MetaCatalogGraphConfiguration = {
  graphVersion: "v27.0",
  graphAddresses: ["157.240.1.1"],
  approvalReference: "synthetic-catalog-approval",
};
const wabaId = "123456";
const catalogId = "234567";
const token = "synthetic-server-token-123456";
const product = {
  id: "900719925474099312345",
  retailer_id: "0000123/SKU-é ",
  name: "Produit vérifié",
  price: "9007199254740993.000100",
  currency: "CDF",
  availability: "in stock",
};
const reply = (value: unknown, status = 200) => ({
  status,
  headers: { "content-type": "application/json; charset=utf-8" },
  payload: Buffer.from(JSON.stringify(value)),
});
const proof = () => [
  reply({ id: catalogId }),
  reply({ data: [{ id: catalogId }] }),
];
function fixture(
  replies = [...proof(), reply({ data: [product] })],
  configuration = config,
) {
  const request = vi.fn<PinnedTransport["request"]>();
  for (const response of replies) request.mockResolvedValueOnce(response);
  const client = new MetaCatalogGraphClient(configuration, { request });
  return { client, request };
}
const rejected = (code: string) => ({
  name: "MetaCatalogGraphError",
  message: code,
  code,
});
const stockCommand=()=>({
  request_id:"a".repeat(32),expected_revision:0,retailer_id:product.retailer_id,
  expected_availability:"in stock",availability:"out of stock" as const,confirmProviderCalls:true as const,
});
describe("confirmed phone commerce settings transport", () => {
  const phone = "345678";
  const settings = { is_cart_enabled: true, is_catalog_visible: false };
  it("reads the actual single-item data envelope without conflating settings and phone IDs", async () => {
    const { client, request } = fixture([reply({ data: [{ id: "987654", ...settings }] })]);
    expect(await client.readCommerceSettings(wabaId, phone, token)).toEqual(settings);
    expect(request).toHaveBeenCalledOnce();
    const [policy, prepared, limit, signal] = request.mock.calls[0]!;
    expect(policy.local_fixture).toBe(false);
    expect(prepared.method).toBe("GET");
    const url = new URL(prepared.url);
    expect(url.pathname).toBe(`/v27.0/${phone}/whatsapp_commerce_settings`);
    expect(url.searchParams.get("fields")).toBe("id,is_cart_enabled,is_catalog_visible");
    expect(prepared.headers.authorization).toBe(`Bearer ${token}`);
    expect(limit).toBe(32768);
    expect(signal).toBeInstanceOf(AbortSignal);
  });
  it.each([
    {}, { ...settings, id: phone }, { data: [] },
    { data: [{ id: "987654", is_cart_enabled: true }] },
    { data: [{ id: "987654", ...settings, is_cart_enabled: "false" }] },
    { data: [{ id: "987654", ...settings, is_catalog_visible: null }] },
    { data: [{ id: "987654", ...settings }, { id: "987655", ...settings }] },
    { data: [{ ...settings }] },
    { data: [{ id: "987654", ...settings }], paging: { next: "https://example.com" } },
    { data: [{ id: "987654", ...settings }], error: { message: token } },
  ])("rejects malformed or ambiguous reads without returning provider data: %j", async value => {
    const { client, request } = fixture([reply(value)]);
    await expect(client.readCommerceSettings(wabaId, phone, token)).rejects.toMatchObject(
      rejected("META_CATALOG_PROVIDER_REJECTED"));
    expect(request).toHaveBeenCalledOnce();
  });
  it("posts exactly the two boolean query parameters with the approved bounded pinned transport", async () => {
    const { client, request } = fixture([reply({ success: true })]);
    expect(await client.updateCommerceSettings(wabaId, phone, settings, token)).toBe("accepted");
    expect(request).toHaveBeenCalledOnce();
    const [policy, prepared, limit, signal,, statuses] = request.mock.calls[0]!;
    expect(policy.local_fixture).toBe(false);
    const url = new URL(prepared.url);
    expect(url.origin + url.pathname).toBe(`https://graph.facebook.com/v27.0/${phone}/whatsapp_commerce_settings`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ is_cart_enabled: "true", is_catalog_visible: "false" });
    expect(prepared.method).toBe("POST");
    expect(prepared.body.byteLength).toBe(0);
    expect(prepared.headers.authorization).toBe(`Bearer ${token}`);
    expect(limit).toBe(32768);
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(statuses).toEqual([200, 400, 401, 403]);
  });
  it.each([{ is_cart_enabled: false }, { is_catalog_visible: true }])("posts only the selected settings patch: %j", async patch => {
    const { client, request } = fixture([reply({ success: true })]);
    expect(await client.updateCommerceSettings(wabaId, phone, patch, token)).toBe("accepted");
    const prepared = request.mock.calls[0]![1];
    const params = new URL(prepared.url).searchParams;
    expect(Object.fromEntries(params)).toEqual(Object.fromEntries(
      Object.entries(patch).map(([key, value]) => [key, String(value)])));
    expect(params.size).toBe(1);
    expect(prepared.body.byteLength).toBe(0);
  });
  it("rejects duplicate JSON keys, invalid encoding and unbounded settings read responses", async () => {
    for (const response of [
      { ...reply({}), payload: Buffer.from('{"data":[{"id":"987654","is_cart_enabled":true,"is_cart_enabled":false,"is_catalog_visible":true}]}') },
      { ...reply({}), payload: Buffer.from([0xc3, 0x28]) },
      { ...reply({}), payload: Buffer.alloc(32769) },
      { ...reply({}), headers: { "content-type": "text/plain" } },
      { ...reply({}), headers: { "content-type": "application/json", "content-encoding": "gzip" } },
    ]) {
      const { client, request } = fixture([response]);
      await expect(client.readCommerceSettings(wabaId, phone, token)).rejects.toMatchObject(
        rejected("META_CATALOG_PROVIDER_REJECTED"));
      expect(request).toHaveBeenCalledOnce();
    }
  });
  it.each([401, 403])("classifies explicit HTTP %s authorization rejection as not sent", async status => {
    const { client, request } = fixture([reply({ error: { message: token } }, status)]);
    expect(await client.updateCommerceSettings(wabaId, phone, settings, token)).toBe("not_sent");
    expect(request).toHaveBeenCalledOnce();
  });
  it.each([3, 10, 100, 102, 190, 200, 299])("classifies a well-formed HTTP 400 settings rejection with code %s as not sent", async code => {
    const { client, request } = fixture([reply({
      error: { message: "Synthetic rejected settings update", type: "OAuthException", code,
        error_subcode: 123, is_transient: false, fbtrace_id: "owned-trace",
        error_data: { details: "Synthetic validation failure" } },
    }, 400)]);
    expect(await client.updateCommerceSettings(wabaId, phone, settings, token)).toBe("not_sent");
    expect(request).toHaveBeenCalledOnce();
  });
  it("keeps malformed, transient, contradictory and non-validation HTTP 400 settings errors unknown", async () => {
    const error = { message: "Synthetic rejected settings update", type: "OAuthException", code: 100 };
    for (const body of [
      { error: {} }, { error: null }, { error: [] }, { error: { ...error, code: "100" } },
      { error: { ...error, code: 1 } }, { error: { ...error, code: 2 } },
      { error: { ...error, type: undefined } }, { error: { ...error, message: undefined } },
      { error: { ...error, is_transient: true } }, { error: { ...error, is_transient: "false" } },
      { error: { ...error, error_subcode: "123" } }, { error: { ...error, error_data: [] } },
      { error: { ...error, unexpected: true } }, { error, success: true }, { error, success: false },
      { error, data: [] },
    ]) {
      const { client, request } = fixture([reply(body, 400)]);
      expect(await client.updateCommerceSettings(wabaId, phone, settings, token)).toBe("unknown");
      expect(request).toHaveBeenCalledOnce();
    }
    for (const response of [
      { ...reply({ error }, 400), headers: { "content-type": "text/plain" } },
      { ...reply({ error }, 400), payload: Buffer.alloc(32769) },
      { ...reply({ error }, 400), payload: Buffer.from([0xc3, 0x28]) },
      { ...reply({ error }, 400), payload: Buffer.from('{"error":{"code":1,"code":100,"type":"OAuthException","message":"Rejected"}}') },
      { ...reply({ error }, 400), headers: { "content-type": "application/json", "content-encoding": "gzip" } },
    ]) {
      const { client, request } = fixture([response]);
      expect(await client.updateCommerceSettings(wabaId, phone, settings, token)).toBe("unknown");
      expect(request).toHaveBeenCalledOnce();
    }
  });
  it("never retries ambiguous writes or mistakes false/malformed success for acceptance", async () => {
    for (const response of [
      reply({ success: false }), reply({ success: "true" }), reply({}),
      reply({ success: true, error: { message: token } }), reply({ error: {} }, 400),
      { ...reply({ success: true }), headers: { "content-type": "text/plain" } },
      { ...reply({ success: true }), payload: Buffer.from("{") },
      { ...reply({ success: true }), payload: Buffer.from('{"success":false,"success":true}') },
      { ...reply({ success: true }), payload: Buffer.alloc(32769) },
      { ...reply({ success: true }), headers: { "content-type": "application/json", "content-encoding": "gzip" } },
    ]) {
      const { client, request } = fixture([response]);
      expect(await client.updateCommerceSettings(wabaId, phone, settings, token)).toBe("unknown");
      expect(request).toHaveBeenCalledOnce();
    }
    const { client, request } = fixture([]);
    request.mockRejectedValue(new Error(token));
    expect(await client.updateCommerceSettings(wabaId, phone, settings, token)).toBe("unknown");
    expect(request).toHaveBeenCalledOnce();
  });
  it("rejects unapproved assets and malformed booleans before any dispatch", async () => {
    const { client, request } = fixture([]);
    await expect(client.readCommerceSettings(wabaId, "../other", token)).rejects.toMatchObject(
      rejected("META_CATALOG_REQUEST_REJECTED"));
    expect(await client.updateCommerceSettings(wabaId, phone,
      { ...settings, is_cart_enabled: "false" } as unknown as typeof settings, token)).toBe("not_sent");
    expect(await client.updateCommerceSettings(wabaId, phone, {} as typeof settings, token)).toBe("not_sent");
    expect(request).not.toHaveBeenCalled();
  });
});
const stockProduct=(change:Record<string,unknown>={})=>reply({
  id:product.id,retailer_id:product.retailer_id,availability:"in stock",product_catalog:{id:catalogId},...change,
});
describe("explicit Meta availability writes",()=>{
  it("proves WABA/catalog/product/retailer identity and posts only availability with pinned bounded transport",async()=>{
    const {client,request}=fixture([...proof(),stockProduct(),reply({success:true})]);
    expect(await client.updateAvailability(wabaId,catalogId,product.id,stockCommand(),token)).toEqual({state:"accepted"});
    expect(request).toHaveBeenCalledTimes(4);
    const [policy,prepared,limit,signal,,statuses]=request.mock.calls[3]!;
    expect(policy.local_fixture).toBe(false);
    expect(prepared.method).toBe("POST");
    expect(prepared.url).toBe(`https://graph.facebook.com/v27.0/${product.id}`);
    expect(prepared.headers.authorization).toBe(`Bearer ${token}`);
    expect(prepared.body.toString()).toBe("availability=out+of+stock");
    expect(limit).toBe(32768);expect(signal).toBe(request.mock.calls[0]![3]);expect(statuses).toEqual([200,401,403]);
  });
  it.each([
    {product_catalog:{id:"987654"}},{retailer_id:"another-variant"},{id:"987654"},
    {availability:"out of stock"},{availability:"discontinued"},
  ])("never writes when scoped identity or the seller's observed state changed: %j",async change=>{
    const {client,request}=fixture([...proof(),stockProduct(change)]);
    expect(await client.updateAvailability(wabaId,catalogId,product.id,stockCommand(),token)).toMatchObject({state:"not_sent"});
    expect(request.mock.calls.every(([,prepared])=>prepared.method==="GET")).toBe(true);
  });
  it.each([401,403])("settles an explicit HTTP %s write rejection without an uncertain fence or exposing errors",async status=>{
    const {client,request}=fixture([...proof(),stockProduct(),reply({error:{message:token}},status)]);
    const result=await client.updateAvailability(wabaId,catalogId,product.id,stockCommand(),token);
    expect(result).toEqual({state:"not_sent"});
    expect(request.mock.calls.filter(([,prepared])=>prepared.method==="POST")).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain(token);
  });
  it("keeps ambiguous post-dispatch failures unknown without retrying or exposing provider errors",async()=>{
    for(const result of [reply({success:false}),reply({success:true,error:{message:token}}),reply({error:{message:token}},400)]) {
      const {client,request}=fixture([...proof(),stockProduct(),result]);
      expect(await client.updateAvailability(wabaId,catalogId,product.id,stockCommand(),token)).toEqual({state:"unknown"});
      expect(request.mock.calls.filter(([,prepared])=>prepared.method==="POST")).toHaveLength(1);
    }
    const {client,request}=fixture([...proof(),stockProduct()]);
    request.mockRejectedValue(new Error(token));
    const result=await client.updateAvailability(wabaId,catalogId,product.id,stockCommand(),token);
    expect(result.state).toBe("unknown");
    expect(JSON.stringify(result)).not.toContain(token);
  });
  it("re-proves product scope for every explicit observation",async()=>{
    const {client,request}=fixture([...proof(),stockProduct({availability:"out of stock"})]);
    expect(await client.observeAvailability(wabaId,catalogId,product.id,product.retailer_id,token)).toBe("out of stock");
    expect(request.mock.calls.every(([,prepared])=>prepared.method==="GET")).toBe(true);
  });
});

describe("bounded explicit direct-Meta catalog Graph reads", () => {
  it("makes no construction-time requests and verifies only approved IDs", async () => {
    const configuration = structuredClone(config);
    const { client, request } = fixture(proof(), configuration);
    configuration.graphVersion = "v26.0";
    configuration.graphAddresses = ["127.0.0.1"];
    expect(request).not.toHaveBeenCalled();
    await expect(
      client.verifyLinkedCatalog(wabaId, catalogId, token),
    ).resolves.toEqual({
      wabaId,
      catalogId,
      graphVersion: config.graphVersion,
    });
    expect(request).toHaveBeenCalledTimes(2);
    const paths = request.mock.calls.map(
      (call) => new URL(call[1].url).pathname,
    );
    expect(paths).toEqual(["/v27.0/234567", "/v27.0/123456/product_catalogs"]);
    for (const [
      policy,
      prepared,
      maximum,
      signal,
      certificate,
      statuses,
    ] of request.mock.calls) {
      expect(policy.origin).toBe("https://graph.facebook.com");
      expect(policy.protocol).toBe("https:");
      expect(policy.addresses).toEqual(["157.240.1.1"]);
      expect(policy.local_fixture).toBe(false);
      expect(prepared.method).toBe("GET");
      expect(prepared.headers.authorization).toBe(`Bearer ${token}`);
      expect(prepared.url).not.toContain(token);
      expect(prepared.body.length).toBe(0);
      expect(maximum).toBe(65536);
      expect(signal.aborted).toBe(false);
      expect(certificate).toBeUndefined();
      expect(statuses).not.toContain(302);
    }
    expect(request.mock.calls[0]![3]).toBe(request.mock.calls[1]![3]);
  });

  it("preserves exact Graph prices/SKUs and projects only allowed fields", async () => {
    const { client, request } = fixture([
      ...proof(),
      reply({
        data: [{ ...product, provider_secret: token }],
        paging: {
          next: `https://attacker.example/?access_token=${token}`,
          cursors: { after: "opaque_cursor==" },
        },
      }),
    ]);
    const result = await client.listProducts(wabaId, catalogId, token, {
      limit: 1,
    });
    expect(result).toEqual({
      products: [
        {
          id: product.id,
          retailerId: product.retailer_id,
          name: product.name,
          price: product.price,
          currency: "CDF",
          availability: "in stock",
        },
      ],
      hasMore: true,
      after: "opaque_cursor==",
    });
    expect(JSON.stringify(result)).not.toContain(token);
    expect(request).toHaveBeenCalledTimes(3);
    const [, prepared, maximum, signal] = request.mock.calls[2]!;
    const url = new URL(prepared.url);
    expect(url.origin).toBe("https://graph.facebook.com");
    expect(url.pathname).toBe("/v27.0/234567/products");
    expect(url.searchParams.get("fields")).toBe(
      "id,retailer_id,name,price,currency,availability",
    );
    expect(url.searchParams.get("limit")).toBe("1");
    expect(maximum).toBe(262144);
    expect(signal).toBe(request.mock.calls[0]![3]);
  });

  it("accepts only explicit bounded cursor pages, never auto-fetching", async () => {
    const { client, request } = fixture([
      ...proof(),
      reply({ data: [] }),
      ...proof(),
      reply({ data: [] }),
    ]);
    await expect(
      client.listProducts(wabaId, catalogId, token),
    ).resolves.toEqual({
      products: [],
      hasMore: false,
    });
    expect(
      new URL(request.mock.calls[2]![1].url).searchParams.get("limit"),
    ).toBe("25");
    await client.listProducts(wabaId, catalogId, token, {
      limit: 100,
      after: "opaque+/==",
    });
    expect(request).toHaveBeenCalledTimes(6);
    const url = new URL(request.mock.calls[5]![1].url);
    expect(url.searchParams.get("after")).toBe("opaque+/==");
    expect(url.searchParams.get("limit")).toBe("100");
  });

  it.each([
    { graphVersion: "v27.0/other" },
    { graphVersion: "v27.0\n" },
    { approvalReference: "" },
    { graphAddresses: [] },
    { graphAddresses: ["127.0.0.1"] },
    { graphAddresses: ["10.0.0.1"] },
    { graphAddresses: ["169.254.169.254"] },
    { graphAddresses: ["::1"] },
  ])("rejects unapproved configuration without I/O: %j", (change) => {
    const request = vi.fn<PinnedTransport["request"]>();
    expect(
      () => new MetaCatalogGraphClient({ ...config, ...change }, { request }),
    ).toThrow("META_CATALOG_CONFIGURATION_REJECTED");
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    ["../other", catalogId],
    [wabaId, "234\n"],
    ["0", catalogId],
    [wabaId, "1".repeat(33)],
  ])("rejects malformed asset IDs before I/O", async (waba, catalog) => {
    const { client, request } = fixture();
    await expect(
      client.verifyLinkedCatalog(waba, catalog, token),
    ).rejects.toMatchObject(rejected("META_CATALOG_REQUEST_REJECTED"));
    await expect(
      client.listProducts(waba, catalog, token),
    ).rejects.toMatchObject(rejected("META_CATALOG_REQUEST_REJECTED"));
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    { limit: 0 },
    { limit: 101 },
    { limit: 1.5 },
    { limit: NaN },
    { after: "" },
    { after: "https://attacker.example" },
    { after: "x\n" },
    { after: "x".repeat(2049) },
  ])("rejects invalid page inputs before I/O: %j", async (options) => {
    const { client, request } = fixture();
    await expect(
      client.listProducts(wabaId, catalogId, token, options),
    ).rejects.toMatchObject(rejected("META_CATALOG_REQUEST_REJECTED"));
    expect(request).not.toHaveBeenCalled();
  });

  it.each(["", "short", "x".repeat(4097), `${token}\r\ninjected: header`])(
    "rejects malformed tokens without transport calls",
    async (invalidToken) => {
      const { client, request } = fixture();
      await expect(
        client.verifyLinkedCatalog(wabaId, catalogId, invalidToken),
      ).rejects.toMatchObject(rejected("META_CATALOG_REQUEST_REJECTED"));
      expect(request).not.toHaveBeenCalled();
    },
  );

  it.each([
    { data: [] },
    { data: [{ id: "999999" }] },
    { data: [{ id: catalogId }, { id: "999999" }] },
    { data: [{ id: catalogId }], paging: { next: "https://example.com" } },
  ])(
    "blocks listing for unproven/ambiguous WABA association: %j",
    async (linked) => {
      const { client, request } = fixture([
        reply({ id: catalogId }),
        reply(linked),
      ]);
      await expect(
        client.listProducts(wabaId, catalogId, token),
      ).rejects.toMatchObject(rejected("META_CATALOG_ASSET_PROOF_REJECTED"));
      expect(request).toHaveBeenCalledTimes(2);
    },
  );

  it("blocks catalog ID mismatch before further requests", async () => {
    const { client, request } = fixture([reply({ id: "999999" })]);
    await expect(
      client.verifyLinkedCatalog(wabaId, catalogId, token),
    ).rejects.toMatchObject(rejected("META_CATALOG_ASSET_PROOF_REJECTED"));
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    { ...product, id: 9007199254740992 },
    { ...product, retailer_id: 123 },
    { ...product, price: 123.45 },
    { ...product, price: "" },
    { ...product, price: "x".repeat(129) },
    { ...product, currency: "usd" },
    { ...product, name: "x".repeat(4097) },
  ])("rejects lossy or malformed product fields: %j", async (item) => {
    const { client } = fixture([...proof(), reply({ data: [item] })]);
    await expect(
      client.listProducts(wabaId, catalogId, token),
    ).rejects.toMatchObject(rejected("META_CATALOG_PROVIDER_REJECTED"));
  });

  it.each([
    { data: [product, product] },
    { data: [product, { ...product, id: "345678" }] },
    { data: [product], paging: { next: "url" } },
    { data: [product], paging: { next: "url", cursors: { after: "bad\n" } } },
    { data: [product], paging: [] },
    { data: null },
  ])(
    "rejects malformed, duplicate or unbounded pagination data",
    async (page) => {
      const { client } = fixture([...proof(), reply(page)]);
      await expect(
        client.listProducts(wabaId, catalogId, token),
      ).rejects.toMatchObject(rejected("META_CATALOG_PROVIDER_REJECTED"));
    },
  );

  it("rejects responses exceeding the requested count and repeated cursors", async () => {
    for (const page of [
      { data: [product, { ...product, id: "345678", retailer_id: "other" }] },
      { data: [], paging: { next: "url", cursors: { after: "same" } } },
    ]) {
      const { client } = fixture([...proof(), reply(page)]);
      await expect(
        client.listProducts(wabaId, catalogId, token, {
          limit: 1,
          after: "same",
        }),
      ).rejects.toMatchObject(rejected("META_CATALOG_PROVIDER_REJECTED"));
    }
  });

  it("enforces the product-response byte cap even with an injected transport", async () => {
    const { client } = fixture([
      ...proof(),
      { ...reply({}), payload: Buffer.alloc(262145, 32) },
    ]);
    await expect(
      client.listProducts(wabaId, catalogId, token),
    ).rejects.toMatchObject(rejected("META_CATALOG_PROVIDER_REJECTED"));
  });

  it("uses one deadline for all page requests", async () => {
    const { client, request } = fixture([...proof(), reply({ data: [] })]);
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      await client.listProducts(wabaId, catalogId, token);
      expect(timeout).toHaveBeenCalledExactlyOnceWith(8000);
      const signals = request.mock.calls.map((call) => call[3]);
      expect(signals.every((signal) => signal === signals[0])).toBe(true);
    } finally {
      timeout.mockRestore();
    }
  });

  it("does not dispatch another request after the overall deadline", async () => {
    const controller = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(controller.signal);
    const { client, request } = fixture([]);
    request.mockImplementationOnce(async () => {
      controller.abort();
      return reply({ id: catalogId });
    });
    try {
      await expect(
        client.listProducts(wabaId, catalogId, token),
      ).rejects.toMatchObject(rejected("META_CATALOG_PROVIDER_REJECTED"));
      expect(request).toHaveBeenCalledTimes(1);
    } finally {
      timeout.mockRestore();
    }
  });

  it.each([401, 403])("sanitizes HTTP permission denial %i", async (status) => {
    const { client, request } = fixture([reply({ error: token }, status)]);
    await expect(
      client.verifyLinkedCatalog(wabaId, catalogId, token),
    ).rejects.toMatchObject(rejected("META_CATALOG_PERMISSION_DENIED"));
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([3, 10, 102, 190, 200, 299])(
    "maps Graph permission code %i",
    async (code) => {
      const { client } = fixture([
        reply({ error: { code, message: token } }, 400),
      ]);
      await expect(
        client.verifyLinkedCatalog(wabaId, catalogId, token),
      ).rejects.toMatchObject(rejected("META_CATALOG_PERMISSION_DENIED"));
    },
  );

  it.each([
    reply({ error: { code: 80009, message: token } }, 400),
    reply({ error: { code: 100, message: token } }),
    reply({ id: catalogId }, 302),
    reply({ id: catalogId }, 500),
    { ...reply({}), headers: { "content-type": "text/html" } },
    {
      ...reply({}),
      headers: {
        "content-type": "application/json",
        "content-encoding": "gzip",
      },
    },
    { ...reply({}), payload: Buffer.from("{bad JSON") },
    { ...reply({}), payload: Buffer.from([0xff]) },
    { ...reply({}), payload: Buffer.alloc(65537, 32) },
    reply([]),
  ])(
    "sanitizes malformed/error responses without retries",
    async (response) => {
      const { client, request } = fixture([response]);
      await expect(
        client.verifyLinkedCatalog(wabaId, catalogId, token),
      ).rejects.toMatchObject(rejected("META_CATALOG_PROVIDER_REJECTED"));
      expect(request).toHaveBeenCalledTimes(1);
    },
  );

  it("sanitizes transport exceptions, retaining no credential or provider cause", async () => {
    const { client, request } = fixture([]);
    request.mockRejectedValueOnce(new Error(`provider payload ${token}`));
    const error: unknown = await client
      .verifyLinkedCatalog(wabaId, catalogId, token)
      .catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(MetaCatalogGraphError);
    expect(error).toMatchObject(rejected("META_CATALOG_PROVIDER_REJECTED"));
    expect(String(error)).not.toContain(token);
    expect(error).not.toHaveProperty("cause");
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("confirmed linked-catalog discovery", () => {
  it("returns the single catalog Meta reports for the account with one bounded read", async () => {
    const { client, request } = fixture([reply({ data: [{ id: catalogId, name: "Boutique é" }] })]);
    expect(await client.discoverLinkedCatalog(wabaId, token)).toEqual({
      catalogId, name: "Boutique é", graphVersion: "v27.0",
    });
    expect(request).toHaveBeenCalledOnce();
    const [policy, prepared, limit] = request.mock.calls[0]!;
    expect(policy.local_fixture).toBe(false);
    expect(prepared.method).toBe("GET");
    const url = new URL(prepared.url);
    expect(url.origin).toBe("https://graph.facebook.com");
    expect(url.pathname).toBe(`/v27.0/${wabaId}/product_catalogs`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ fields: "id,name", limit: "2" });
    expect(prepared.headers.authorization).toBe(`Bearer ${token}`);
    expect(limit).toBe(65536);
  });
  it("keeps an unnamed catalog nameless instead of inventing a label", async () => {
    const { client } = fixture([reply({ data: [{ id: catalogId }] })]);
    expect((await client.discoverLinkedCatalog(wabaId, token)).name).toBeNull();
  });
  it.each([
    [{ data: [] }, "META_CATALOG_NOT_LINKED"],
    [{ data: [{ id: catalogId }, { id: "345678" }] }, "META_CATALOG_MULTIPLE_LINKED"],
    [{ data: [{ id: catalogId }], paging: { next: "https://graph.facebook.com/next?access_token=x" } }, "META_CATALOG_MULTIPLE_LINKED"],
    [{}, "META_CATALOG_PROVIDER_REJECTED"],
    [{ data: [{ id: "0123" }] }, "META_CATALOG_PROVIDER_REJECTED"],
    [{ data: [{ id: catalogId, name: "bad\u0000name" }] }, "META_CATALOG_PROVIDER_REJECTED"],
    [{ data: [{ id: catalogId, name: "x".repeat(201) }] }, "META_CATALOG_PROVIDER_REJECTED"],
    [{ error: { code: 10, message: token } }, "META_CATALOG_PERMISSION_DENIED"],
    [{ error: { code: 1, message: token } }, "META_CATALOG_PROVIDER_REJECTED"],
  ])("never chooses between catalogs or returns provider data: %j", async (value, code) => {
    const { client, request } = fixture([reply(value)]);
    const failure = client.discoverLinkedCatalog(wabaId, token);
    await expect(failure).rejects.toMatchObject(rejected(code));
    await expect(failure).rejects.not.toMatchObject({ message: expect.stringContaining(token) });
    expect(request).toHaveBeenCalledOnce();
  });
  it("rejects malformed scope before any network request", async () => {
    const { client, request } = fixture([]);
    await expect(client.discoverLinkedCatalog("0", token)).rejects.toBeInstanceOf(MetaCatalogGraphError);
    await expect(client.discoverLinkedCatalog(wabaId, "short")).rejects.toMatchObject(
      rejected("META_CATALOG_REQUEST_REJECTED"));
    expect(request).not.toHaveBeenCalled();
  });
});

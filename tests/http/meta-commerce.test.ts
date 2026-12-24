import { describe, expect, it, vi } from "vitest";
import { canonicalJson, parseJson, type ChannelConversation } from "@servinexa/contracts";
import { parseMetaWebhook } from "../../apps/api/src/application/meta-webhook-ingress.js";
import { validateChannelPresentation } from "../../apps/api/src/application/channels.js";
import {
  metaCartRequest,
  metaCommerceConfiguration,
  metaCommerceMessage,
} from "../../apps/api/src/application/meta-commerce.js";
import { createApp } from "../../apps/api/src/app.js";
import {
  ControlRejected,
  type ControlPlane,
} from "../../apps/api/src/application/control-plane.js";
import type { MetaCommerce } from "../../apps/api/src/infrastructure/meta-commerce.js";

const config = () => ({
  catalog_id: "12345",
  accept_order_requests: true,
  presentations: {
    browse: { type: "catalog" as const, thumbnail_retailer_id: "dress-red-M" },
    single: { type: "product" as const, retailer_id: "dress-red-M" },
    selection: {
      type: "product_list" as const,
      title: "Clothes",
      sections: [
        { title: "Dresses", retailer_ids: ["dress-red-M", "dress-blue-S"] },
      ],
    },
  },
});
it("keeps commerce routes behind trusted authentication and validates scope, cursor and body bounds", async () => {
  const identity = {
    actor_id: "owned-developer",
    tenant_id: "owned",
    role: "admin",
    development: false,
  };
  const control = {
    options: {
      validationKey: new Uint8Array(32).fill(1),
      identity: {
        development: false,
        verify: async (token: unknown) => {
          if (token !== "owned-token")
            throw new ControlRejected(401, "AUTH_REQUIRED");
          return identity;
        },
      },
    },
  } as unknown as ControlPlane;
  const status = vi.fn(async () => ({
    configured: true,
    has_requests: false,
    catalog_id: "12345",
    accepts_order_requests: true,
  }));
  const requests = vi.fn(async () => ({ items: [], next_cursor: null }));
  const catalog = vi.fn(async () => ({ products: [], hasMore: false }));
  const checkout = vi.fn(async () => ({revision:1,snapshot:null,operation:{id:"owned",command:"checkout.create",state:"unknown"}}));
  const availability=vi.fn(async()=>({state:"accepted"})),sellerStockCheck=vi.fn(async()=>({checked_at:1000}));
  const settings = vi.fn(async () => ({ revision: 1 }));
  const settingsHistory = vi.fn(async () => ({ items: [], total: 0 }));
  const settingsObservations = vi.fn(async () => ({ items: [], total: 0 }));
  const binding = vi.fn(async () => ({configured: true, can_save: true, proposal: null, has_active_binding: false}));
  const saveBinding = vi.fn(async () => ({configured: true, can_save: true, proposal: {revision: 1}, has_active_binding: false}));
  const bindingHistory = vi.fn(async () => ({items: [], total: 0}));
  const app = createApp(control, {
    metaCommerce: { status, requests, catalog, checkout, availability,sellerStockCheck, settings, settingsHistory, settingsObservations,
      binding, saveBinding, bindingHistory } as unknown as MetaCommerce,
  });
  const application = "a".repeat(32),
    connection = "b".repeat(32);
  const url = `/control/api/connect/apps/${application}/providers/${connection}/commerce`;
  const headers = { authorization: "Bearer owned-token" };
  try {
    expect((await app.inject(url)).statusCode).toBe(401);
    expect(status).not.toHaveBeenCalled();
    expect((await app.inject({ url, headers })).statusCode).toBe(200);
    expect(status).toHaveBeenCalledWith(identity, application, connection);
    expect((await app.inject({url: url + "/binding", headers})).statusCode).toBe(200);
    expect(binding).toHaveBeenCalledWith(identity, application, connection);
    const bindingChange = {expected_revision: 0, acknowledge_pause: true, configuration: null, context: {}};
    expect((await app.inject({method: "PUT", url: url + "/binding", headers, payload: bindingChange})).statusCode).toBe(200);
    expect(saveBinding).toHaveBeenCalledWith(identity, application, connection, bindingChange);
    expect((await app.inject({url: url + "/binding/history?limit=10&offset=0&sort=revision&order=asc", headers})).statusCode).toBe(200);
    expect(bindingHistory).toHaveBeenCalledWith(identity, application, connection, {limit: "10", offset: "0", sort: "revision", order: "asc"});
    const operatorBinding = `/control/api/operator/workspaces/owned/apps/${application}/providers/${connection}/commerce/binding`;
    expect((await app.inject({url: operatorBinding, headers})).statusCode).toBe(200);
    expect(binding).toHaveBeenCalledWith(identity, application, connection, "owned", true);
    expect((await app.inject({url: operatorBinding + "/history?limit=10", headers})).statusCode).toBe(200);
    expect(bindingHistory).toHaveBeenCalledWith(identity, application, connection, {limit: "10"}, "owned", true);
    expect((await app.inject({method: "PUT", url: operatorBinding, headers, payload: bindingChange})).statusCode).toBe(404);
    expect(
      (await app.inject({ url: url + "/requests?unexpected=true", headers }))
        .statusCode,
    ).toBe(422);
    expect(requests).not.toHaveBeenCalled();
    expect(
      (await app.inject({ url: url + "/requests?cursor=owned", headers }))
        .statusCode,
    ).toBe(200);
    expect(requests).toHaveBeenCalledWith(
      identity,
      application,
      connection,
      "owned",
    );
    expect(
      (
        await app.inject({
          method: "POST",
          url: url + "/catalog",
          headers,
          payload: { confirmProviderCalls: true },
        })
      ).statusCode,
    ).toBe(200);
    expect(catalog).toHaveBeenCalledWith(identity, application, connection, {
      confirmProviderCalls: true,
    });
    expect(
      (
        await app.inject({
          method: "POST",
          url: url + "/catalog",
          headers,
          payload: { padding: "x".repeat(5000) },
        })
      ).statusCode,
    ).toBe(413);
    expect(catalog).toHaveBeenCalledTimes(1);
    const reference="c".repeat(32),endpoint=url+`/requests/${reference}/checkout`;
    expect((await app.inject({method:"POST",url:endpoint,payload:{confirmProviderCalls:true}})).statusCode).toBe(401);
    expect(checkout).not.toHaveBeenCalled();
    expect((await app.inject({method:"POST",url:endpoint,headers,payload:{confirmProviderCalls:true}})).statusCode).toBe(200);
    expect(checkout).toHaveBeenCalledWith(identity,application,connection,reference,{confirmProviderCalls:true},false);
    expect((await app.inject({method:"POST",url:endpoint+"/reconcile",headers,payload:{confirmProviderCalls:true}})).statusCode).toBe(200);
    expect(checkout).toHaveBeenLastCalledWith(identity,application,connection,reference,{confirmProviderCalls:true},true);
    const stockUrl=url+"/products/67890/availability",payload={confirmProviderCalls:true};
    expect((await app.inject({method:"POST",url:stockUrl,payload})).statusCode).toBe(401);
    expect(availability).not.toHaveBeenCalled();
    expect((await app.inject({method:"POST",url:stockUrl,headers,payload})).statusCode).toBe(200);
    expect(availability).toHaveBeenCalledWith(identity,application,connection,"67890",payload,false);
    expect((await app.inject({method:"POST",url:stockUrl+"/observe",headers,payload})).statusCode).toBe(200);
    expect(availability).toHaveBeenLastCalledWith(identity,application,connection,"67890",payload,true);
    expect((await app.inject({method:"POST",url:stockUrl.replace("67890","not-an-asset"),headers,payload})).statusCode).toBe(422);
    expect((await app.inject({method:"POST",url:url+`/requests/${reference}/stock-check`,headers,payload:{request_id:reference,confirmPhysicalAvailability:true}})).statusCode).toBe(200);
    expect(sellerStockCheck).toHaveBeenCalledWith(identity,application,connection,reference,{request_id:reference,confirmPhysicalAvailability:true});
    for (const suffix of ["/settings", "/settings/read"]) {
      const payload = { confirmProviderCalls: true };
      expect((await app.inject({ method: "POST", url: url + suffix, payload })).statusCode).toBe(401);
      expect((await app.inject({ method: "POST", url: url + suffix, headers, payload })).statusCode).toBe(200);
      expect(settings).toHaveBeenLastCalledWith(identity, application, connection, payload, suffix.endsWith("/read"));
      expect((await app.inject({ method: "POST", url: url + suffix, headers,
        payload: { padding: "x".repeat(5000) } })).statusCode).toBe(413);
    }
    expect(settings).toHaveBeenCalledTimes(2);
    expect((await app.inject({ url: url + "/settings/history" })).statusCode).toBe(401);
    expect(settingsHistory).not.toHaveBeenCalled();
    expect((await app.inject({ url: url + "/settings/history?limit=10&offset=0&sort=created_at&order=asc", headers })).statusCode).toBe(200);
    expect(settingsHistory).toHaveBeenCalledWith(identity, application, connection,
      { limit: "10", offset: "0", sort: "created_at", order: "asc" });
    expect((await app.inject({ url: url + "/settings/observations" })).statusCode).toBe(401);
    expect(settingsObservations).not.toHaveBeenCalled();
    expect((await app.inject({ url: url + "/settings/observations?limit=10&offset=0&sort=phone_number_id&order=asc", headers })).statusCode).toBe(200);
    expect(settingsObservations).toHaveBeenCalledWith(identity, application, connection,
      { limit: "10", offset: "0", sort: "phone_number_id", order: "asc" });
  } finally {
    await app.close();
  }
});
it("keeps settings writes default-off and accepts only an explicit protected boolean opt-in", () => {
  expect(metaCommerceConfiguration(config()).manage_settings).toBeUndefined();
  for (const manage_settings of [false, true])
    expect(metaCommerceConfiguration({ ...config(), manage_settings }).manage_settings).toBe(manage_settings);
  for (const manage_settings of ["true", 1, null])
    expect(() => metaCommerceConfiguration({ ...config(), manage_settings })).toThrow("META_COMMERCE_INVALID");
});
const view = (node = "browse", type = "menu"): ChannelConversation =>
  ({
    node_id: node,
    id: "owned",
    binding_id: "owned",
    version_id: "owned",
    fingerprint: "owned",
    sequence: 0,
    invalid: false,
    expires_at: 10000,
    mode: "production",
    interaction: {
      type,
      message: "Browse",
      locale: "en",
      choices: [{ id: "back", label: "Back", enabled: true, navigation: true }],
    },
  }) as ChannelConversation;
describe("Meta commerce presentation", () => {
  it.each(["body", "translation", "choices", "display", "template", "choice template", "wide number"])("rejects oversized mapped %s before accepting a publication without reducing ordinary text limits", (kind) => {
    const menu = kind === "choices" || kind === "choice template";
    const templated = kind.includes("template");
    const definition = {
      schema_version: templated ? "1.2" : "1.1",
      id: "owned.limit",
      name: "Synthetic mapped limits",
      entry: "browse",
      default_locale: "en",
      capability_refs: {},
      variables: kind === "wide number"
        ? { note: { type: "number", minimum: 0, maximum: parseJson("1e300"), sensitivity: "public", persistence: "conversation" } }
        : kind === "display" || templated
        ? { note: { type: "string", max_length: 1100, sensitivity: "public", persistence: "conversation" } } : {},
      messages: { browse: kind === "wide number" ? "x".repeat(800) : kind === "body" ? "x".repeat(1100) : kind === "template" ? "Hello {note}" : "Browse", done: "Done" },
      nodes: {
        browse: menu
          ? { type: "menu", message: "browse", choices: templated
            ? [{ id: "1", label: "{note}", target: "done" }] : Array.from({ length: 9 }, (_, index) =>
              ({ id: String(index + 1), label: "x".repeat(100), target: "done" })) }
          : { type: "end", message: "browse", ...(["display", "wide number"].includes(kind) ? { display: ["note"] } : {}) },
        ...(menu ? { done: { type: "end", message: "done" } } : {}),
      },
    };
    const document = { definition: canonicalJson(definition), capabilities: "[]", canvas: { positions: {}, names: {} } };
    const translations = kind === "translation" ? { fr: { browse: { message: "x".repeat(1100) } } } : {};
    expect(() => validateChannelPresentation(document, translations)).not.toThrow();
    expect(() => validateChannelPresentation(document, translations, { browse: 1024 }))
      .toThrow("CHANNEL_RENDER_LIMIT");
  });
  it.each(["display", "template"])("accepts a mapped %s with an exactly bounded 401-digit integer", (kind) => {
    const definition = {
      schema_version: "1.2", id: "owned.bigint", name: "Synthetic exact bound",
      entry: "browse", default_locale: "en", capability_refs: {},
      variables: { note: { type: "number", minimum: 0, maximum: 10n ** 400n,
        sensitivity: "public", persistence: "conversation" } },
      messages: { browse: kind === "template" ? "Value {note}" : "Value" },
      nodes: { browse: { type: "end", message: "browse", ...(kind === "display" ? {display: ["note"]} : {}) } },
    };
    const document = { definition: canonicalJson(definition), capabilities: "[]", canvas: {positions: {}, names: {}} };
    expect(() => validateChannelPresentation(document, {}, {browse: 1024})).not.toThrow();
  });
  it("renders native catalog, single and multi-product messages without dropping authored navigation", () => {
    const source = config();
    expect(metaCommerceConfiguration(source)).toEqual(source);
    for (const [node, type] of [
      ["browse", "catalog_message"],
      ["single", "product"],
      ["selection", "product_list"],
    ]) {
      expect(
        metaCommerceMessage(source, view(node), "en", () => "CONFIRM"),
      ).toMatchObject({
        type: "interactive",
        interactive: { type, body: { text: "Browse\n1. Back" } },
      });
    }
    expect(
      metaCommerceMessage(source, view("single"), "en", () => ""),
    ).toMatchObject({
      interactive: {
        action: { catalog_id: "12345", product_retailer_id: "dress-red-M" },
      },
    });
  });
  it("preserves text-only, validation and confirmation behavior and rejects oversized interactive bodies", () => {
    for (const candidate of [
      view("unmapped"),
      { ...view(), invalid: true },
      view("browse", "confirmation"),
      {
        ...view(),
        interaction: { ...view().interaction, input_purpose: "otp" as const },
      },
    ])
      expect(
        metaCommerceMessage(config(), candidate, "en", () => "CONFIRM"),
      ).toHaveProperty("type", "text");
    const long = view();
    long.interaction.message = "x".repeat(1025);
    expect(() => metaCommerceMessage(config(), long, "en", () => "")).toThrow(
      "CHANNEL_RENDER_LIMIT",
    );
  });
  it("rejects unknown configuration, ambiguous products, invalid titles and oversized lists", () => {
    for (const change of [
      { catalog_id: "123\n" },
      { accept_order_requests: "true" },
      { unexpected: true },
      { presentations: { node: { type: "payment" } } },
      {
        presentations: {
          node: {
            type: "product_list",
            title: "Products",
            sections: [{ title: "A", retailer_ids: ["same", "same"] }],
          },
        },
      },
      {
        presentations: {
          node: {
            type: "product_list",
            title: "Products",
            sections: [
              {
                title: "A",
                retailer_ids: Array.from({ length: 31 }, (_, i) => "sku" + i),
              },
            ],
          },
        },
      },
    ])
      expect(() =>
        metaCommerceConfiguration({ ...config(), ...change }),
      ).toThrow("META_COMMERCE_INVALID");
  });
});
describe("submitted Meta carts", () => {
  it.each([
    ["0.00001", "0.00001"],
    ["1e-5", "0.00001"],
    ["19.9900000000000001", "19.9900000000000001"],
    ["1.99900e1", "19.9900"],
  ])("preserves the signed JSON price token %s as decimal data", (token, expected) => {
    const source = JSON.parse(canonicalJson(parseMetaWebhook(
      `{"entry":[{"changes":[{"value":{"messages":[{"type":"order","order":{"catalog_id":"12345","product_items":[{"product_retailer_id":"sku","quantity":1,"item_price":${token},"currency":"USD"}]}}]}}]}]}`,
    )));
    expect(metaCartRequest(source.entry[0].changes[0].value.messages[0].order, "12345").items[0]!.submitted_price).toBe(expected);
    expect(canonicalJson(parseMetaWebhook('{"other":9007199254740993,"fraction":0.00001}')))
      .toBe(canonicalJson(parseJson('{"other":9007199254740993,"fraction":0.00001}')));
  });
  const cart = () => ({
    catalog_id: "12345",
    text: "Size M please",
    product_items: [
      {
        product_retailer_id: "dress-red-M",
        quantity: 2,
        item_price: "19.9900",
        currency: "USD",
      },
    ],
  });
  it("keeps stable variant IDs and submitted decimal prices without claiming stock, totals or payment", () => {
    expect(metaCartRequest(cart(), "12345")).toEqual({
      catalog_id: "12345",
      text: "Size M please",
      items: [
        {
          retailer_id: "dress-red-M",
          quantity: 2,
          submitted_price: "19.9900",
          currency: "USD",
        },
      ],
    });
    const source = parseJson(
      '{"catalog_id":"12345","product_items":[{"product_retailer_id":"sku","quantity":1,"item_price":9007199254740993,"currency":"CDF"}]}',
    );
    expect(metaCartRequest(source, "12345").items[0]!.submitted_price).toBe(
      "9007199254740993",
    );
  });
  it("rejects foreign catalogs, duplicate variants, unsafe quantities, negative prices and mixed currencies", () => {
    for (const source of [
      { ...cart(), catalog_id: "foreign" },
      { ...cart(), product_items: [] },
      {
        ...cart(),
        product_items: [cart().product_items[0], cart().product_items[0]],
      },
      ...[0, 100, 1.5, "2"].map((quantity) => ({
        ...cart(),
        product_items: [{ ...cart().product_items[0], quantity }],
      })),
      {
        ...cart(),
        product_items: [{ ...cart().product_items[0], item_price: "-1" }],
      },
      {
        ...cart(),
        product_items: [
          cart().product_items[0],
          {
            ...cart().product_items[0],
            product_retailer_id: "other",
            currency: "CDF",
          },
        ],
      },
    ])
      expect(() => metaCartRequest(source, "12345")).toThrow(
        "META_COMMERCE_INVALID",
      );
  });
});

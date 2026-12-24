import { createHmac } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  canonicalJson,
  parseJson,
  type ChannelBinding,
  type ChannelConversation,
  type ChannelInput,
  type ChannelTranslations,
  type WhatsAppInbound,
  type WhatsAppStatus,
} from "@servinexa/contracts";
import {
  CanonicalChannels,
  type ChannelStore,
} from "../../apps/api/src/application/channels.js";
import { PostgresChannelStore } from "../../apps/api/src/infrastructure/channel-store.js";
import { controlFor, controlSystem } from "../control/support.js";
import {
  CONTROL_TOKENS,
  WHATSAPP_ACCOUNT,
  whatsappKeys,
  CHAT_CUSTOMER_TOKEN,
} from "../control/fixture-data.js";
import { poolFor } from "./support.js";
import {
  contextCapability,
  contextExperience,
} from "../fixtures/channel-context.js";

describe("canonical omnichannel on actual PostgreSQL", () => {
  let s: Awaited<ReturnType<typeof controlSystem>>;
  let appId: string,
    chat: ChannelBinding,
    wa: ChannelBinding,
    ussd: ChannelBinding;
  const translations: ChannelTranslations = {
    fr: {
      category: { message: "Indiquez une catégorie fictive." },
      description: { message: "Décrivez la demande fictive." },
      submit: { message: "Confirmez cette demande simulée." },
      done: { message: "Référence simulée retournée." },
      failed: { message: "Demande simulée annulée." },
    },
  };
  beforeAll(async () => {
    s = await controlSystem();
    await s.app.ready();
    const actor = await s.identity.verify(CONTROL_TOKENS.admin);
    appId = (
      await s.control.createApplication(actor, "Omnichannel fixture", "")
    ).id;
    const template = s.templates[1]!;
    for (const capability of parseJson(template.capabilities) as unknown[]) {
      const cap = capability as { id: string; contract_version: string };
      await s.control.integration(actor, appId, {
        name: "Mock",
        mode: "mock",
        capability: canonicalJson(cap),
        response: template.responses[cap.id + ":" + cap.contract_version]!,
        configuration: "{}",
      });
    }
    const draft = await s.control.saveDraft(actor, appId, {
      ...template,
      title: "Shared",
      base_version: 0,
    });
    const version = await s.control.publish(
      actor,
      appId,
      draft.id,
      draft.revision,
    );
    chat = await s.channels.bind(actor, appId, {
      channel: "web_chat",
      version_id: version.id,
      name: "Chat",
      translations,
    });
    wa = await s.channels.bind(actor, appId, {
      channel: "whatsapp",
      version_id: version.id,
      name: "WA",
      account_id: WHATSAPP_ACCOUNT,
      translations,
    });
    ussd = await s.ussd.bind(actor, appId, {
      service_key: "777601",
      name: "USSD",
      version_id: version.id,
    });
  });
  afterAll(async () => {
    await s?.app.close();
    await s?.pool.end();
  });
  const actor = () => s.identity.verify(CONTROL_TOKENS.admin);
  it("pins native USSD tester routing and exposes stable, scoped user context across real adapters", async () => {
    const identity = await actor();
    const sandbox = await s.control.createApplication(
      identity,
      "Native tester routing",
      "",
      "sandbox",
    );
    const source = {
      ...contextExperience,
      variables: {},
      capability_refs: {},
      messages: { start: "Production menu.", end: "Production end." },
      nodes: {
        start: {
          type: "menu",
          message: "start",
          choices: [{ id: "1", label: "Finish", target: "end" }],
        },
        end: { type: "end", message: "end" },
      },
    };
    const draft = await s.control.saveDraft(identity, sandbox.id, {
      definition: canonicalJson(source),
      capabilities: "[]",
      canvas: { positions: {}, names: {} },
      title: "Native source",
      base_version: 0,
    });
    const published = await s.control.publish(
      identity,
      sandbox.id,
      draft.id,
      draft.revision,
    );
    const promotion = await s.control.environments.promote(
      identity,
      sandbox.id,
      {
        version_id: published.id,
        reason: "Synthetic native routing",
      },
    );
    const live = await s.control.publish(
      identity,
      promotion.application.id,
      promotion.draft.id,
      promotion.draft.revision,
    );
    const physical = await s.ussd.bind(identity, promotion.application.id, {
      name: "Tester USSD",
      service_key: "777602",
      version_id: live.id,
    });
    await s.control.integration(identity, sandbox.id, {
      name: "Native mock",
      mode: "mock",
      capability: canonicalJson(contextCapability),
      response: canonicalJson({ reference: "native-sandbox-only" }),
      configuration: "{}",
    });
    const candidate = await s.control.saveDraft(identity, sandbox.id, {
      definition: canonicalJson(contextExperience),
      capabilities: canonicalJson([contextCapability]),
      canvas: { positions: {}, names: {} },
      title: "Native candidate",
      base_version: 1,
    });
    const target = await s.control.publish(
      identity,
      sandbox.id,
      candidate.id,
      candidate.revision,
    );
    const change = {
      revision: 0,
      enabled: true,
      application_id: sandbox.id,
      version_id: target.id,
      expires_at: Math.floor(s.control.options.clock()) + 600,
      add_user_ids: ["+24399903040"],
      remove_tester_ids: [] as string[],
    };
    await s.control.testerRouting.configure(
      identity,
      promotion.application.id,
      physical.id,
      change,
    );
    const run = (session: string, phone: string, sequence = 0, input = "") =>
      s.ussd.process("default", {
        SEQUENCE: String(sequence),
        END_OF_SESSION: "FALSE",
        LANGUAGE: "ENG",
        SESSION_ID: session,
        SERVICE_KEY: physical.service_key!,
        MOBILE_NUMBER: phone,
        USSD_BODY: input,
      });
    const first = await run("native-listed", "24399903040");
    expect(first.response.USSD_BODY).toContain("Sandbox menu.");
    expect(
      (await run("native-other", "24399903041")).response.USSD_BODY,
    ).toContain("Production menu.");
    const inspector = await s.ussd.inspect(
      identity,
      promotion.application.id,
      first.id,
    );
    if (inspector.view === undefined)
      throw new Error("Unprotected session inspection must include its view");
    const state = (
      parseJson(inspector.view) as unknown as {
        outcome: {
          state: {
            context: {
              channel: string;
              user_id: string;
              conversation_id: string;
            };
          };
        };
      }
    ).outcome.state;
    expect(state.context).toMatchObject({
      channel: "ussd",
      conversation_id: first.id,
    });
    expect(state.context.user_id).toMatch(/^usr_[a-f0-9]{64}$/);
    expect(inspector.version_id).toBe(target.id);
    await s.control.testerRouting.configure(
      identity,
      promotion.application.id,
      physical.id,
      {
        ...change,
        revision: 1,
        enabled: false,
        add_user_ids: [],
      },
    );
    expect(
      (await run("native-after-disable", "24399903040")).response.USSD_BODY,
    ).toContain("Production menu.");
    expect(
      (await run("native-listed", "24399903040", 1, "1")).response.USSD_BODY,
    ).toContain("native-sandbox-only");
    const same = s.control.testerRouting.context(
      "default",
      promotion.application.id,
      physical,
      "+24399903040",
      "another",
    );
    expect(same.user_id).toBe(state.context.user_id);
    const chatContext = s.control.testerRouting.context(
      "default",
      promotion.application.id,
      { ...physical, channel: "web_chat" },
      "24399903040",
      "another",
    );
    const otherBinding = s.control.testerRouting.context(
      "default",
      promotion.application.id,
      { ...physical, id: "f".repeat(32) },
      "24399903040",
      "another",
    );
    expect(chatContext.user_id).not.toBe(same.user_id);
    expect(otherBinding.user_id).not.toBe(same.user_id);
    const accountOne = s.control.testerRouting.context(
      "default",
      appId,
      wa,
      "24399903040",
      "one",
    );
    const accountTwo = s.control.testerRouting.context(
      "default",
      appId,
      { ...wa, account_id: "another-account" },
      "24399903040",
      "two",
    );
    expect(accountTwo.user_id).not.toBe(accountOne.user_id);
  });
  it("keeps shared CDF/USD sessions equivalent through Web Chat and USSD, including 0 and 00", async () => {
    const identity = await actor();
    const app = await s.control.createApplication(
      identity,
      "JobAlert 4308 shared currency",
      "",
    );
    const template = s.templates[3]!;
    const draft = await s.control.saveDraft(identity, app.id, {
      ...template,
      title: "Shared currency",
      base_version: 0,
    });
    const version = await s.control.publish(
      identity,
      app.id,
      draft.id,
      draft.revision,
    );
    const binding = await s.channels.bind(identity, app.id, {
      channel: "web_chat",
      version_id: version.id,
      name: "Currency chat",
    });
    const ussdBinding = await s.ussd.bind(identity, app.id, {
      service_key: "90430812",
      version_id: version.id,
      name: "Currency USSD",
    });
    const sessions = new Map<string, ChannelConversation>();
    for (const [currency, choice] of [
      ["CDF", "1"],
      ["USD", "2"],
    ]) {
      let browser = await s.channels.startChat(
        identity,
        binding.id,
        "currency-" + currency,
        "fr",
      );
      const carrier = (sequence: number, text: string) =>
        s.ussd.process("default", {
          SEQUENCE: String(sequence),
          END_OF_SESSION: "FALSE",
          LANGUAGE: "ENG",
          SESSION_ID: "currency-" + currency,
          SERVICE_KEY: ussdBinding.service_key,
          MOBILE_NUMBER: "24399903040",
          USSD_BODY: text,
        });
      await carrier(0, "");
      for (const [index, input] of [choice!, "1", "1"].entries()) {
        browser = await s.channels.chat(
          identity,
          browser.id,
          currency + "-turn-" + index,
          index + 1,
          { type: "selection", choice_id: input },
        );
        const wire = await carrier(index + 1, input);
        expect(wire.response.USSD_BODY).toContain(browser.interaction.message);
        for (const option of browser.interaction.choices ?? [])
          expect(wire.response.USSD_BODY).toContain(
            `${option.id}. ${option.label}`,
          );
      }
      if (currency === "USD") {
        expect((await carrier(4, "0")).response.USSD_BODY).toContain(
          "Choisissez votre domaine",
        );
        expect((await carrier(5, "00")).response.USSD_BODY).toContain(
          "Choisissez votre devise",
        );
      }
      sessions.set(currency!, browser);
    }
    const cdf = sessions.get("CDF")!,
      usd = sessions.get("USD")!;
    expect(cdf.interaction.choices![0]).toMatchObject({
      label: "Journalier (1000 CDF)",
      enabled: true,
    });
    expect(
      usd.interaction.choices!.slice(0, 3).map((choice) => choice.label),
    ).toEqual([
      "Journalier (Tarif à configurer USD)",
      "Hebdomadaire (2.0 USD)",
      "Mensuel (6.0 USD)",
    ]);
    expect(
      usd.interaction.choices!.slice(0, 3).every((choice) => choice.enabled),
    ).toBe(true);
    let browser = await s.channels.chat(identity, usd.id, "currency-back", 4, {
      type: "selection",
      choice_id: "0",
    });
    expect(browser.interaction.message).toBe("Choisissez votre domaine");
    browser = await s.channels.chat(identity, usd.id, "currency-main", 5, {
      type: "selection",
      choice_id: "00",
    });
    expect(browser.interaction.choices!.map((choice) => choice.id)).toEqual([
      "1",
      "2",
      "99",
    ]);
    browser = await s.channels.chat(identity, cdf.id, "currency-payment", 4, {
      type: "selection",
      choice_id: "1",
    });
    expect(browser.interaction).toMatchObject({
      type: "end",
      message: expect.stringContaining("1000 CDF"),
    });
  });
  const event = (
    conversation: string,
    sequence: number,
    input?: ChannelInput,
    changes: Partial<WhatsAppInbound> = {},
  ): WhatsAppInbound => ({
    kind: "message",
    event_id: conversation + "-event-" + sequence,
    message_id: conversation + "-message-" + sequence,
    conversation_id: conversation,
    sender: "24399903040",
    sequence,
    sent_at: s.control.options.clock(),
    locale: "en",
    ...(input ? { input } : {}),
    ...changes,
  });
  const webhook = (
    event: WhatsAppInbound | WhatsAppStatus,
    changes: {
      account?: string;
      keyAccount?: string;
      issued_at?: number;
      signature?: string;
      extra?: object;
    } = {},
  ) => {
    const account = changes.account ?? WHATSAPP_ACCOUNT;
    const bytes = Buffer.from(
      JSON.stringify({
        issued_at: changes.issued_at ?? s.control.options.clock(),
        event,
        ...changes.extra,
      }),
    );
    return s.app.inject({
      method: "POST",
      url: "/channels/whatsapp/" + account + "/webhook",
      payload: bytes,
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256":
          changes.signature ??
          "sha256=" +
            createHmac(
              "sha256",
              whatsappKeys().get(changes.keyAccount ?? account)!,
            )
              .update(bytes)
              .digest("hex"),
      },
    });
  };
  const chatHttp = (url: string, token = CONTROL_TOKENS.admin, body?: object) =>
    s.app.inject({
      url: "/control/api/channels/web-chat/conversations" + url,
      method: body ? "POST" : "GET",
      headers: { authorization: "Bearer " + token },
      ...(body ? { payload: body } : {}),
    });
  async function waSession(outbound: string) {
    const id = await s.channels.options.store.outboundSession(
      WHATSAPP_ACCOUNT,
      outbound,
    );
    const snapshot = await s.channels.whatsappSessions(
      await actor(),
      appId,
      id!,
    );
    return { id: id!, ...snapshot };
  }
  it("assigns WhatsApp turns server-side from opaque provider IDs and rejects stale prompt replies without carrier sequences", async () => {
    const start = event("opaque-events", 0);
    delete start.sequence;
    start.message_id = "opaque-z-message";
    const started = await webhook(start);
    const first = started.json<{ outbound_id: string }>().outbound_id;
    const next = event(
      "opaque-events",
      1,
      { type: "text", text: "synthetic" },
      { reply_to: first },
    );
    delete next.sequence;
    next.message_id = "opaque-a-message";
    const accepted = await webhook(next);
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(
      (await waSession(accepted.json<{ outbound_id: string }>().outbound_id))
        .conversation!.sequence,
    ).toBe(1);
    expect((await webhook(next)).json()).toEqual(accepted.json());
    const stale = event(
      "opaque-events",
      2,
      { type: "text", text: "Synthetic description" },
      { reply_to: first },
    );
    delete stale.sequence;
    expect((await webhook(stale)).statusCode).toBe(409);
  });
  it("uses one immutable definition, matching transitions/results and distinct actors through all three adapters", async () => {
    const identity = await actor();
    let browser = await s.channels.startChat(
      identity,
      chat.id,
      "equivalence-chat",
      "en",
    );
    const carrier = (sequence: number, text: string) =>
      s.ussd.process("default", {
        SEQUENCE: String(sequence),
        END_OF_SESSION: "FALSE",
        LANGUAGE: "ENG",
        SESSION_ID: "equivalence-ussd",
        SERVICE_KEY: ussd.service_key,
        MOBILE_NUMBER: "24399903040",
        USSD_BODY: text,
      });
    let wire = await carrier(0, "");
    let inbound = (await webhook(event("equivalence-wa", 0))).json<{
      outbound_id: string;
    }>();
    let messaging = await waSession(inbound.outbound_id);
    expect(messaging.conversation!.interaction.type).toBe(
      browser.interaction.type,
    );
    expect(wire.response.USSD_BODY).toContain(browser.interaction.message);
    const trace = [browser.interaction.type];
    for (const [index, text] of [
      "synthetic",
      "Synthetic request details",
    ].entries()) {
      browser = await s.channels.chat(
        identity,
        browser.id,
        "equivalence-chat-" + index,
        index + 1,
        { type: "text", text },
      );
      wire = await carrier(index + 1, text);
      inbound = (
        await webhook(
          event("equivalence-wa", index + 1, { type: "text", text }),
        )
      ).json();
      messaging = await waSession(inbound.outbound_id);
      expect(messaging.conversation!.interaction.type).toBe(
        browser.interaction.type,
      );
      expect(wire.response.USSD_BODY).toContain(browser.interaction.message);
      trace.push(browser.interaction.type);
    }
    browser = await s.channels.chat(
      identity,
      browser.id,
      "equivalence-chat-confirm",
      3,
      { type: "confirmation", confirmed: true },
    );
    wire = await carrier(3, "1");
    const confirmed = await webhook(
      event(
        "equivalence-wa",
        3,
        { type: "selection", choice_id: "confirm" },
        { reply_to: inbound.outbound_id },
      ),
    );
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    messaging = await waSession(
      confirmed.json<{ outbound_id: string }>().outbound_id,
    );
    expect(trace).toEqual(["collect", "collect", "confirmation"]);
    expect(browser.interaction).toEqual(messaging.conversation!.interaction);
    expect(browser.interaction.data).toEqual({
      reference: "mock-reference-001",
    });
    expect(wire.response.USSD_BODY).toContain("mock-reference-001");
    expect(wire.response.END_OF_SESSION).toBe("TRUE");
    expect(browser.fingerprint).toBe(messaging.conversation!.fingerprint);
    expect(chat.version_id).toBe(wa.version_id);
    expect(ussd.version_id).toBe(chat.version_id);
    const rows = (
      await s.pool.query(
        "SELECT actor_id,definition,state FROM runtime_conversations WHERE id=ANY($1::varchar[])",
        [[browser.id, messaging.id, wire.id]],
      )
    ).rows as { actor_id: string; definition: string; state: string }[];
    expect(new Set(rows.map((row) => row.definition)).size).toBe(1);
    expect(new Set(rows.map((row) => row.actor_id)).size).toBe(3);
    expect(
      rows.map((row) => (parseJson(row.state) as { values: object }).values),
    ).toEqual([
      expect.objectContaining({ reference: "mock-reference-001" }),
      expect.objectContaining({ reference: "mock-reference-001" }),
      expect.objectContaining({ reference: "mock-reference-001" }),
    ]);
    expect(JSON.stringify(browser)).not.toMatch(
      /pending|input_digest|actor_id|capabilities|state|claim|request.submit/,
    );
  });
  it("isolates browser sessions by independently verified tenant and actor, not by known session ID", async () => {
    const response = await chatHttp("", CONTROL_TOKENS.admin, {
      binding_id: chat.id,
      client_id: "isolation",
      locale: "en",
    });
    const conversation = response.json<ChannelConversation>();
    for (const token of [CONTROL_TOKENS.outsider, CONTROL_TOKENS.colleague]) {
      expect((await chatHttp("/" + conversation.id, token)).statusCode).toBe(
        404,
      );
      expect(
        (
          await chatHttp("/" + conversation.id + "/messages", token, {
            message_id: "unauthorized",
            sequence: 1,
            input: { type: "text", text: "synthetic" },
          })
        ).statusCode,
      ).toBe(404);
    }
    expect(
      (
        await chatHttp("", CONTROL_TOKENS.outsider, {
          binding_id: chat.id,
          client_id: "denied",
          locale: "en",
        })
      ).statusCode,
    ).toBe(404);
    expect((await chatHttp("/" + conversation.id, "bad")).statusCode).toBe(401);
    expect((await chatHttp("/" + conversation.id)).json()).toEqual(
      conversation,
    );
    const viewer = await chatHttp("", CONTROL_TOKENS.viewer, {
      binding_id: chat.id,
      client_id: "viewer-customer",
      locale: "en",
    });
    expect(viewer.statusCode).toBe(200);
    const customer = await chatHttp("", CHAT_CUSTOMER_TOKEN, {
      binding_id: chat.id,
      client_id: "customer-embed",
      locale: "en",
    });
    expect(customer.statusCode).toBe(200);
    const denied = await s.app.inject({
      method: "POST",
      url: "/control/api/studio/apps",
      headers: { authorization: "Bearer " + CHAT_CUSTOMER_TOKEN },
      payload: { name: "Forbidden", description: "" },
    });
    expect(denied.statusCode).toBe(401);
  });
  it("returns frozen duplicate receipts, rejects changed replay/out-of-order turns and prevents global provider ID reuse", async () => {
    const identity = await actor();
    const browser = await s.channels.startChat(
      identity,
      chat.id,
      "replays",
      "en",
    );
    const input: ChannelInput = { type: "text", text: "synthetic" };
    const first = await s.channels.chat(
      identity,
      browser.id,
      "replay-1",
      1,
      input,
    );
    expect(
      await s.channels.chat(identity, browser.id, "replay-1", 1, input),
    ).toEqual(first);
    await expect(
      s.channels.chat(identity, browser.id, "replay-1", 1, {
        type: "text",
        text: "changed",
      }),
    ).rejects.toMatchObject({ code: "CHANNEL_REPLAY_CONFLICT" });
    await expect(
      s.channels.chat(identity, browser.id, "out-of-order", 3, input),
    ).rejects.toMatchObject({ code: "CHANNEL_SEQUENCE_CONFLICT" });
    const provider = event("duplicate-wa", 0);
    const one = await webhook(provider);
    expect((await webhook(provider)).json()).toEqual(one.json());
    expect(
      (
        await webhook({
          ...provider,
          message_id: "reused-provider-event",
          sequence: 1,
          input: { type: "text", text: "synthetic" },
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (await webhook({ ...provider, conversation_id: "different-wa" }))
        .statusCode,
    ).toBe(409);
    expect((await webhook(event("duplicate-wa", 2, input))).statusCode).toBe(
      409,
    );
  });
  it("verifies exact bytes, signed freshness and account-specific keys before Runtime effects", async () => {
    const source = event("bad-signature", 0);
    expect(
      (await webhook(source, { signature: "sha256=" + "0".repeat(64) }))
        .statusCode,
    ).toBe(401);
    expect(
      (await webhook(source, { issued_at: s.control.options.clock() - 301 }))
        .statusCode,
    ).toBe(401);
    expect(
      (
        await webhook(source, {
          account: WHATSAPP_ACCOUNT,
          keyAccount: "fixture-other-account",
        })
      ).statusCode,
    ).toBe(401);
    expect((await webhook(source, { extra: { extra: true } })).statusCode).toBe(
      422,
    );
    const identity = await actor();
    await expect(
      s.channels.bind(identity, appId, {
        name: "Other",
        version_id: chat.version_id!,
        channel: "whatsapp",
        account_id: "fixture-other-account",
      }),
    ).rejects.toMatchObject({ code: "CHANNEL_ACCOUNT_DENIED" });
    expect(
      (
        await s.pool.query(
          "SELECT count(*)::int n FROM connect_channel_receipts WHERE message_id='bad-signature-message-0'",
        )
      ).rows[0].n,
    ).toBe(0);
  });
  it("does not mistake the simulation webhook for a Meta-compatible connection", async () => {
    const bytes = readFileSync(
      new URL("../fixtures/meta-whatsapp-message.json", import.meta.url),
    );
    const counts = async () =>
      (
        await s.pool.query(
          "SELECT (SELECT count(*) FROM connect_channel_sessions) sessions, " +
            "(SELECT count(*) FROM connect_channel_receipts) receipts, " +
            "(SELECT count(*) FROM connect_channel_outbound) outbound",
        )
      ).rows[0];
    const before = await counts();
    const url = "/channels/whatsapp/" + WHATSAPP_ACCOUNT + "/webhook";
    expect(
      (
        await s.app.inject({
          method: "GET",
          url:
            url +
            "?hub.mode=subscribe&hub.verify_token=fixture-only&hub.challenge=12345",
        })
      ).statusCode,
    ).toBe(404);
    for (const [signature, status] of [
      ["sha256=" + "0".repeat(64), 401],
      [
        "sha256=" +
          createHmac("sha256", whatsappKeys().get(WHATSAPP_ACCOUNT)!)
            .update(bytes)
            .digest("hex"),
        422,
      ],
    ] as const) {
      expect(
        (
          await s.app.inject({
            method: "POST",
            url,
            payload: bytes,
            headers: {
              "content-type": "application/json",
              "x-hub-signature-256": signature,
            },
          })
        ).statusCode,
      ).toBe(status);
    }
    expect(await counts()).toEqual(before);
  });
  it("keeps business-owned and platform-managed accounts tenant-scoped and binds each account once", async () => {
    const managed = await s.channels.bind(await actor(), appId, {
      name: "Managed fixture",
      version_id: chat.version_id!,
      channel: "whatsapp",
      account_id: "fixture-managed-account",
    });
    expect(managed.account_mode).toBe("platform_managed");
    expect(wa.account_mode).toBe("business_owned");
    await expect(
      s.channels.bind(await actor(), appId, {
        name: "Duplicate",
        version_id: chat.version_id!,
        channel: "whatsapp",
        account_id: WHATSAPP_ACCOUNT,
      }),
    ).rejects.toMatchObject({ code: "ACCOUNT_ALREADY_BOUND" });
    expect(JSON.stringify(managed)).not.toMatch(
      /credential_ref|LOCAL_WA|webhook|secret/,
    );
  });
  it("preserves French presentation without changing the published workflow or authorization", async () => {
    const identity = await actor();
    let view = await s.channels.startChat(identity, chat.id, "french", "fr");
    expect(view.interaction.message).toBe("Indiquez une catégorie fictive.");
    view = await s.channels.chat(identity, view.id, "french-1", 1, {
      type: "text",
      text: "synthetic",
    });
    expect(view.interaction.message).toBe("Décrivez la demande fictive.");
    view = await s.channels.chat(identity, view.id, "french-2", 2, {
      type: "text",
      text: "Description fictive",
    });
    view = await s.channels.chat(identity, view.id, "french-3", 3, {
      type: "confirmation",
      confirmed: false,
    });
    expect(view.interaction.type).toBe("end");
    expect(view.interaction.message).toBe("Demande simulée annulée.");
    const incoming = await webhook(
      event("french-wa", 0, undefined, { locale: "fr" }),
    );
    const snapshot = await waSession(
      incoming.json<{ outbound_id: string }>().outbound_id,
    );
    expect(snapshot.outbound[0]!.message).toEqual({
      type: "text",
      text: "Indiquez une catégorie fictive.",
    });
    expect(snapshot.conversation!.fingerprint).toBe(view.fingerprint);
  });
  it("requires confirmation replies to reference the current interaction and preserves decline with zero attempts", async () => {
    let result = await webhook(event("decline-wa", 0));
    for (const [index, text] of [
      "synthetic",
      "Synthetic description",
    ].entries())
      result = await webhook(
        event("decline-wa", index + 1, { type: "text", text }),
      );
    const snapshot = await waSession(
      result.json<{ outbound_id: string }>().outbound_id,
    );
    const consent = event("decline-wa", 3, {
      type: "confirmation",
      confirmed: false,
    });
    expect((await webhook(consent)).statusCode).toBe(409);
    const valid = await webhook({
      ...consent,
      message_id: "decline-wa-valid",
      event_id: "decline-wa-valid",
      reply_to: result.json<{ outbound_id: string }>().outbound_id,
    });
    expect(valid.statusCode).toBe(200);
    expect(
      (await waSession(valid.json<{ outbound_id: string }>().outbound_id))
        .conversation!.interaction.type,
    ).toBe("end");
    expect(
      (
        await s.pool.query(
          "SELECT attempts FROM runtime_invocations WHERE conversation_id=$1",
          [snapshot.id],
        )
      ).rows[0].attempts,
    ).toBe(0);
  });
  it("rejects stale provider ordering and secret input before preparation or journal advancement", async () => {
    const first = await webhook(event("ordering", 0));
    const snapshot = await waSession(
      first.json<{ outbound_id: string }>().outbound_id,
    );
    expect(
      (
        await webhook(
          event(
            "ordering",
            1,
            { type: "text", text: "synthetic" },
            { sent_at: s.control.options.clock() - 1 },
          ),
        )
      ).statusCode,
    ).toBe(409);
    const browser = await s.channels.startChat(
      await actor(),
      chat.id,
      "secret",
      "en",
    );
    await expect(
      s.channels.startChat(await actor(), chat.id, CONTROL_TOKENS.admin, "en"),
    ).rejects.toMatchObject({ code: "INVALID_CHANNEL_INPUT" });
    await expect(
      s.channels.chat(await actor(), browser.id, "secret-selection", 1, {
        type: "selection",
        choice_id: CONTROL_TOKENS.admin,
      }),
    ).rejects.toMatchObject({ code: "INVALID_CHANNEL_INPUT" });
    await expect(
      s.channels.chat(await actor(), browser.id, CONTROL_TOKENS.admin, 1, {
        type: "text",
        text: "synthetic",
      }),
    ).rejects.toMatchObject({ code: "INVALID_CHANNEL_INPUT" });
    for (const text of [
      CONTROL_TOKENS.admin,
      "Bearer fixture-secret",
      whatsappKeys().get(WHATSAPP_ACCOUNT)!.toString("hex"),
    ])
      await expect(
        s.channels.chat(await actor(), browser.id, "secret-" + text.length, 1, {
          type: "text",
          text,
        }),
      ).rejects.toMatchObject({ code: "INVALID_CHANNEL_INPUT" });
    expect(
      (await s.channels.whatsappSessions(await actor(), appId, snapshot.id))
        .conversation!.sequence,
    ).toBe(0);
    expect(
      (
        await s.pool.query(
          "SELECT document FROM connect_channel_sessions WHERE id=$1",
          [browser.id],
        )
      ).rows[0].document,
    ).not.toContain(CONTROL_TOKENS.admin);
  });
  it("reconnects across fresh instances and independent PostgreSQL connections with one turn commitment", async () => {
    const identity = await actor(),
      browser = await s.channels.startChat(identity, chat.id, "restart", "en");
    const pool = poolFor(s.schema),
      other = controlFor(pool, Buffer.from(s.key));
    try {
      const input: ChannelInput = { type: "text", text: "synthetic" };
      const results = await Promise.all([
        s.channels.chat(identity, browser.id, "restart-1", 1, input),
        other.channels.chat(identity, browser.id, "restart-1", 1, input),
      ]);
      expect(results[0]).toEqual(results[1]);
      expect(await other.channels.chat(identity, browser.id)).toEqual(
        results[0],
      );
      expect(
        (
          await s.pool.query(
            "SELECT count(*)::int n FROM runtime_turns WHERE conversation_id=$1",
            [browser.id],
          )
        ).rows[0].n,
      ).toBe(1);
    } finally {
      await other.app.close();
      await pool.end();
    }
  });
  it("recovers a committed Runtime turn after interruption before the channel receipt transaction", async () => {
    const identity = await actor(),
      browser = await s.channels.startChat(
        identity,
        chat.id,
        "interrupt",
        "en",
      );
    const base = new PostgresChannelStore(s.pool);
    let fail = true;
    const store: ChannelStore = {
      publication: (id) => base.publication(id),
      accountBinding: (id) => base.accountBinding(id),
      outboundSession: (account, id) => base.outboundSession(account, id),
      session: (id, work) =>
        base.session(id, (session, save, reserve) =>
          work(
            session,
            async (next, receipt) => {
              if (receipt && fail) {
                fail = false;
                throw new Error("Fixture interruption");
              }
              await save(next, receipt);
            },
            reserve,
          ),
        ),
    };
    const interrupted = new CanonicalChannels({ ...s.channels.options, store });
    await expect(
      interrupted.chat(identity, browser.id, "interrupt-1", 1, {
        type: "text",
        text: "synthetic",
      }),
    ).rejects.toThrow("Fixture interruption");
    const recovered = await s.channels.chat(
      identity,
      browser.id,
      "interrupt-1",
      1,
      { type: "text", text: "synthetic" },
    );
    expect(recovered.sequence).toBe(1);
    expect(recovered.interaction.message).toContain("Describe");
    expect(
      (
        await s.pool.query(
          "SELECT count(*)::int n FROM runtime_turns WHERE conversation_id=$1",
          [browser.id],
        )
      ).rows[0].n,
    ).toBe(1);
  });
  it("expires browser sessions without resurrecting them or linking by phone number", async () => {
    const identity = await actor(),
      browser = await s.channels.startChat(identity, chat.id, "expiry", "en");
    const expired = new CanonicalChannels({
      ...s.channels.options,
      clock: () => browser.expires_at,
    });
    await expect(expired.chat(identity, browser.id)).rejects.toMatchObject({
      code: "CONVERSATION_EXPIRED",
    });
    await expect(
      expired.chat(identity, browser.id, "expiry-1", 1, {
        type: "text",
        text: "synthetic",
      }),
    ).rejects.toMatchObject({ code: "CONVERSATION_EXPIRED" });
    // Exact old transport receipts can acknowledge duplicates, but never resume an expired conversation.
    expect(await expired.startChat(identity, chat.id, "expiry", "en")).toEqual(
      browser,
    );
  });
  it("fences outbound sends, preserves unknown without redispatch and accepts signed monotonic delivery callbacks", async () => {
    const response = await webhook(event("delivery", 0));
    const outboundId = response.json<{ outbound_id: string }>().outbound_id;
    const snapshot = await waSession(outboundId),
      identity = await actor();
    let calls = 0;
    const lost = new CanonicalChannels({
      ...s.channels.options,
      provider: {
        localOnly: true,
        send: async () => {
          calls++;
          throw new Error("Fixture lost acknowledgement");
        },
      },
    });
    expect(
      (await lost.dispatch(identity, appId, snapshot.id, outboundId)).status,
    ).toBe("unknown");
    expect(
      (await lost.dispatch(identity, appId, snapshot.id, outboundId)).status,
    ).toBe("unknown");
    expect(calls).toBe(1);
    const status: WhatsAppStatus = {
      kind: "status",
      event_id: "delivery-read",
      outbound_id: outboundId,
      provider_id: "fixture-late",
      status: "read",
    };
    expect((await webhook(status)).statusCode).toBe(200);
    expect((await webhook(status)).json()).toEqual({ accepted: true });
    expect(
      (
        await webhook({
          ...status,
          event_id: "delivery-delivered",
          status: "delivered",
        })
      ).statusCode,
    ).toBe(200);
    expect((await waSession(outboundId)).outbound[0]!.status).toBe("read");
    expect(
      (
        await webhook({
          ...status,
          event_id: "delivery-conflict",
          provider_id: "different",
        })
      ).statusCode,
    ).toBe(409);
  });
  it("uses only configured local templates outside the messaging window and orders outbound intentions", async () => {
    const response = await webhook(event("window", 0));
    const outboundId = response.json<{ outbound_id: string }>().outbound_id;
    const snapshot = await waSession(outboundId),
      identity = await actor();
    const sent: unknown[] = [];
    const delayed = new CanonicalChannels({
      ...s.channels.options,
      clock: () => s.control.options.clock() + 86401,
      provider: {
        localOnly: true,
        send: async (_account, message, key) => {
          sent.push(message);
          return "fixture-" + key;
        },
      },
    });
    const outgoing = await delayed.dispatch(
      identity,
      appId,
      snapshot.id,
      outboundId,
    );
    expect(outgoing.template_used).toBe(true);
    expect(sent).toEqual([
      { type: "template", name: "fixture_resume_en", locale: "en" },
    ]);
    await delayed.dispatch(identity, appId, snapshot.id, outboundId);
    expect(sent).toHaveLength(1);
  });
  it("blocks later outbound sends behind queued or unknown delivery and resumes only after a trusted callback", async () => {
    const first = await webhook(event("outbound-order", 0));
    const one = first.json<{ outbound_id: string }>().outbound_id;
    const second = await webhook(
      event("outbound-order", 1, { type: "text", text: "synthetic" }),
    );
    const two = second.json<{ outbound_id: string }>().outbound_id;
    const snapshot = await waSession(one),
      identity = await actor();
    await expect(
      s.channels.dispatch(identity, appId, snapshot.id, two),
    ).rejects.toMatchObject({ code: "OUTBOUND_ORDER" });
    const lost = new CanonicalChannels({
      ...s.channels.options,
      provider: {
        localOnly: true,
        send: async () => {
          throw new Error("Fixture disconnected");
        },
      },
    });
    await lost.dispatch(identity, appId, snapshot.id, one);
    await expect(
      s.channels.dispatch(identity, appId, snapshot.id, two),
    ).rejects.toMatchObject({ code: "OUTBOUND_ORDER" });
    expect(
      (
        await webhook({
          kind: "status",
          event_id: "outbound-order-read",
          outbound_id: one,
          provider_id: "fixture-order-late",
          status: "read",
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (await s.channels.dispatch(identity, appId, snapshot.id, two)).status,
    ).toBe("sent");
  });
  it("expires asynchronous conversations without accepting a new turn or restarting their execution", async () => {
    const start = event("whatsapp-expiry", 0);
    const response = await webhook(start);
    const snapshot = await waSession(
      response.json<{ outbound_id: string }>().outbound_id,
    );
    const expired = new CanonicalChannels({
      ...s.channels.options,
      clock: () => snapshot.conversation!.expires_at,
    });
    await expect(
      expired.inbound(
        WHATSAPP_ACCOUNT,
        event(
          "whatsapp-expiry",
          1,
          { type: "text", text: "synthetic" },
          { sent_at: snapshot.conversation!.expires_at },
        ),
      ),
    ).rejects.toMatchObject({ code: "CONVERSATION_EXPIRED" });
    expect(await expired.inbound(WHATSAPP_ACCOUNT, start)).toEqual(
      response.json(),
    );
    expect(
      (await waSession(response.json<{ outbound_id: string }>().outbound_id))
        .conversation!.sequence,
    ).toBe(0);
  });
  it("pins Web Chat and WhatsApp to immutable versions when an application publishes a later definition", async () => {
    const identity = await actor(),
      browser = await s.channels.startChat(
        identity,
        chat.id,
        "version-pin",
        "en",
      );
    const definition = parseJson(s.templates[1]!.definition) as Record<
      string,
      unknown
    >;
    (definition.messages as Record<string, string>).category =
      "Later publication prompt.";
    const draft = await s.control.saveDraft(identity, appId, {
      ...s.templates[1]!,
      definition: canonicalJson(definition),
      title: "Later version",
      base_version: 1,
    });
    const later = await s.control.publish(
      identity,
      appId,
      draft.id,
      draft.revision,
    );
    expect(later.id).not.toBe(browser.version_id);
    expect(
      (await s.channels.chat(identity, browser.id)).interaction.message,
    ).not.toContain("Later publication");
    const provider = await webhook(event("version-pin-wa", 0));
    expect(
      (await waSession(provider.json<{ outbound_id: string }>().outbound_id))
        .conversation!.version_id,
    ).toBe(browser.version_id);
  });
  it("returns durable uncertainty when result persistence fails after a provider send", async () => {
    const response = await webhook(event("outbound-rollback", 0));
    const outboundId = response.json<{ outbound_id: string }>().outbound_id;
    const snapshot = await waSession(outboundId),
      identity = await actor();
    const base = new PostgresChannelStore(s.pool);
    const store: ChannelStore = {
      publication: (id) => base.publication(id),
      accountBinding: (id) => base.accountBinding(id),
      outboundSession: (account, id) => base.outboundSession(account, id),
      session: (id, work) =>
        base.session(id, (session, save, reserve) =>
          work(
            session,
            async (next, receipt) => {
              if (next.outbound[outboundId]?.status === "sent")
                throw new Error("Fixture post-send rollback");
              await save(next, receipt);
            },
            reserve,
          ),
        ),
    };
    let calls = 0;
    const failed = new CanonicalChannels({
      ...s.channels.options,
      store,
      provider: {
        localOnly: true,
        send: async () => {
          calls++;
          return "fixture-rollback";
        },
      },
    });
    expect(
      (await failed.dispatch(identity, appId, snapshot.id, outboundId)).status,
    ).toBe("unknown");
    expect(
      (await s.channels.dispatch(identity, appId, snapshot.id, outboundId))
        .status,
    ).toBe("unknown");
    expect(calls).toBe(1);
  });
  it("keeps stalled outbound delivery unknown after cancellation and never automatically sends again", async () => {
    const response = await webhook(event("outbound-timeout", 0));
    const outboundId = response.json<{ outbound_id: string }>().outbound_id;
    const snapshot = await waSession(outboundId),
      identity = await actor();
    let signal: AbortSignal | undefined;
    const stalled = new CanonicalChannels({
      ...s.channels.options,
      provider: {
        localOnly: true,
        send: async (_account, _message, _key, cancellation) => {
          signal = cancellation;
          return new Promise<never>(() => {});
        },
      },
    });
    expect(
      (await stalled.dispatch(identity, appId, snapshot.id, outboundId)).status,
    ).toBe("unknown");
    expect(signal?.aborted).toBe(true);
    expect(
      (await s.channels.dispatch(identity, appId, snapshot.id, outboundId))
        .status,
    ).toBe("unknown");
  });
  it("keeps generic channel locking and an interrupted trusted write safe across an actual SIGKILL", async () => {
    const identity = await actor();
    let browser = await s.channels.startChat(
      identity,
      chat.id,
      "process-chat",
      "en",
    );
    for (const [index, text] of [
      "synthetic",
      "Synthetic process description",
    ].entries())
      browser = await s.channels.chat(
        identity,
        browser.id,
        "process-chat-" + index,
        index + 1,
        { type: "text", text },
      );
    const child = spawn(process.execPath, ["tests/postgres/ussd-worker.ts"], {
      env: { ...process.env, NODE_ENV: "test" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    const committed = new Promise<void>((resolve, reject) => {
      child.stdout.on("data", (chunk: Buffer) => {
        output += chunk.toString();
        if (output.includes("claim-committed")) resolve();
      });
      child.once("error", reject);
      child.once("exit", () => {
        if (!output.includes("claim-committed"))
          reject(new Error("Worker exited before claim"));
      });
    });
    const input: ChannelInput = { type: "confirmation", confirmed: true };
    child.stdin.end(
      JSON.stringify({
        schema: s.schema,
        key: Buffer.from(s.key).toString("base64"),
        chat: {
          id: browser.id,
          message_id: "process-chat-confirm",
          sequence: 3,
          input,
        },
      }),
    );
    try {
      await Promise.race([
        committed,
        new Promise<never>((_, reject) => {
          const timer = setTimeout(
            () => reject(new Error("Claim marker timed out")),
            10000,
          );
          timer.unref();
        }),
      ]);
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
      const pool = poolFor(s.schema),
        restored = controlFor(
          pool,
          Buffer.from(s.key),
          () => s.control.options.clock() + 31,
        );
      try {
        const recovered = await restored.channels.chat(
          identity,
          browser.id,
          "process-chat-confirm",
          3,
          input,
        );
        expect(recovered.interaction.type).toBe("pending");
        expect(
          (
            await s.pool.query(
              "SELECT attempts,status FROM runtime_invocations WHERE conversation_id=$1",
              [browser.id],
            )
          ).rows,
        ).toEqual([{ attempts: 1, status: "unknown" }]);
        expect(
          await restored.channels.chat(
            identity,
            browser.id,
            "process-chat-confirm",
            3,
            input,
          ),
        ).toEqual(recovered);
      } finally {
        await restored.app.close();
        await pool.end();
      }
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, "exit");
        child.kill("SIGKILL");
        await exited;
      }
    }
  });
  it("rejects unrenderable publication before creating an immutable version", async () => {
    const identity = await actor();
    const app = await s.control.createApplication(
      identity,
      "Oversized channel fixture",
      "",
    );
    const template = s.templates[1]!;
    const definition = parseJson(template.definition) as Record<
      string,
      unknown
    >;
    const messages = definition.messages as Record<string, string>;
    messages.done = "x".repeat(4050);
    const draft = await s.control.saveDraft(identity, app.id, {
      ...template,
      definition: canonicalJson(definition),
      title: "Too large",
      base_version: 0,
    });
    await expect(
      s.control.publish(identity, app.id, draft.id, draft.revision),
    ).rejects.toMatchObject({ code: "CHANNEL_RENDER_LIMIT" });
    expect(
      (
        await s.pool.query(
          "SELECT count(*)::int n FROM studio_versions WHERE application_id=$1",
          [app.id],
        )
      ).rows[0].n,
    ).toBe(0);
  });
  it("adapts menus, disabled choices and typed scalar collection without adding workflow logic", async () => {
    const identity = await actor(),
      app = await s.control.createApplication(identity, "Menu fixture", "");
    const definition = {
      schema_version: "1.1",
      id: "fixture.typed",
      name: "Typed fixture",
      entry: "menu",
      default_locale: "en",
      messages: {
        menu: "Choose a value",
        number: "Enter an integer",
        done: "Collected",
      },
      variables: {
        quantity: {
          type: "integer",
          minimum: 0,
          maximum: 100,
          sensitivity: "public",
          persistence: "conversation",
        },
      },
      capability_refs: {},
      nodes: {
        menu: {
          type: "menu",
          message: "menu",
          choices: [
            { id: "continue", label: "Continue", target: "number" },
            { id: "disabled", label: "Unavailable", enabled: false },
          ],
        },
        number: {
          type: "collect",
          message: "number",
          variable: "quantity",
          next: "done",
        },
        done: { type: "end", message: "done", display: ["quantity"] },
      },
    };
    const draft = await s.control.saveDraft(identity, app.id, {
      definition: canonicalJson(definition),
      capabilities: "[]",
      canvas: { positions: {}, names: {} },
      title: "Typed",
      base_version: 0,
    });
    const version = await s.control.publish(
      identity,
      app.id,
      draft.id,
      draft.revision,
    );
    const binding = await s.channels.bind(identity, app.id, {
      channel: "web_chat",
      version_id: version.id,
      name: "Typed chat",
    });
    let browser = await s.channels.startChat(
      identity,
      binding.id,
      "typed",
      "en",
    );
    expect(browser.interaction.choices![1]!.enabled).toBe(false);
    browser = await s.channels.chat(identity, browser.id, "typed-disabled", 1, {
      type: "selection",
      choice_id: "disabled",
    });
    expect(browser.invalid).toBe(true);
    expect(browser.interaction.type).toBe("menu");
    browser = await s.channels.chat(
      identity,
      browser.id,
      "typed-selection",
      2,
      { type: "selection", choice_id: "continue" },
    );
    expect(browser.interaction.input_type).toBe("integer");
    browser = await s.channels.chat(identity, browser.id, "typed-invalid", 3, {
      type: "text",
      text: "false",
    });
    expect(browser.invalid).toBe(true);
    browser = await s.channels.chat(identity, browser.id, "typed-valid", 4, {
      type: "text",
      text: "7",
    });
    expect(browser.interaction.data).toEqual({ quantity: "7" });
  });
});

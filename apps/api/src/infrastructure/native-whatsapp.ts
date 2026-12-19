import { createHash, createHmac } from "node:crypto";
import type { Pool } from "pg";
import twilio from "twilio";
import {
  applicationEnvironment,
  canonicalJson,
  digest,
  parseCapability,
  parseJson,
  type ChannelConversation,
  type ChannelInput,
  type StudioApplication,
} from "@servinexa/contracts";
import {
  type CanonicalChannels,
  type ChannelPublication,
  type ChannelsOptions,
  validateChannelPresentation,
} from "../application/channels.js";
import {
  ControlRejected,
  type ControlPlane,
} from "../application/control-plane.js";
import {
  productionPublication,
  type ProductionService,
} from "../application/production.js";
import type { CommercialMarketPolicyCatalog } from "../application/commercial-market-catalog.js";
import type {
  NativeWhatsAppConfiguration,
  NativeWhatsAppConnection,
} from "../config/native-whatsapp.js";
import { NativeChannelRuntime } from "./native-channel-runtime.js";
import { nativeChannelContext } from "./native-channel-context.js";
import type { VerifiedChannelIdentity } from "../application/channel-execution.js";
import { PostgresInvocationJournal } from "./postgres-journal.js";
import { PostgresProviderSecrets } from "./provider-secrets.js";
import {
  EnvironmentSecrets,
  HttpCapabilityExecutor,
} from "./http-capabilities.js";
import {
  PostgresNativeWhatsAppStore,
  verifyNativeWhatsAppSchema,
} from "./native-whatsapp-store.js";

const fail = (status: number, code: string): never => {
  throw new ControlRejected(status, code);
};
function form(bytes: Buffer): Record<string, string> {
  if (!bytes.length || bytes.length > 65536)
    return fail(422, "INVALID_TWILIO_WEBHOOK");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return fail(422, "INVALID_TWILIO_WEBHOOK");
  }
  if (/%(?![a-f0-9]{2})/i.test(text))
    return fail(422, "INVALID_TWILIO_WEBHOOK");
  const result: Record<string, string> = Object.create(null) as Record<
    string,
    string
  >;
  for (const [key, value] of new URLSearchParams(text)) {
    if (
      !/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(key) ||
      Object.hasOwn(result, key) ||
      Object.keys(result).length >= 64 ||
      value.includes("\ufffd") ||
      value.includes("\0")
    )
      return fail(422, "INVALID_TWILIO_WEBHOOK");
    result[key] = value;
  }
  return result;
}
export function createNativeWhatsApp(options: {
  pool: Pool;
  control: ControlPlane;
  production: ProductionService;
  configuration: NativeWhatsAppConfiguration;
  key: Uint8Array;
  clock: () => number;
  marketCatalog?: CommercialMarketPolicyCatalog;
  fixtureCertificate?: string;
}) {
  if (options.fixtureCertificate && process.env.NODE_ENV !== "test")
    throw new Error("Owned native WhatsApp test fixture only");
  const { pool, control, production, key, clock } = options;
  const connections = structuredClone(options.configuration.connections);
  const providers = new PostgresProviderSecrets(pool, key, clock);
  const store = new PostgresNativeWhatsAppStore(pool, key, clock);
  const journal = new PostgresInvocationJournal(pool);
  const credentials = new Set<string>();
  const hashCredential = (value: string) => {
    credentials.add(createHash("sha256").update(value).digest("hex"));
    return value;
  };
  const active = (item: NativeWhatsAppConnection) => {
    if (clock() < item.approved_at || clock() >= item.expires_at)
      fail(403, "NATIVE_WHATSAPP_APPROVAL_EXPIRED");
    if (!options.marketCatalog) fail(503, "COMMERCIAL_POLICY_UNCONFIGURED");
    options.marketCatalog!.assertEligible(
      {
        tenant_id: item.tenant_id,
        application_id: item.application_id,
        environment: "production",
      },
      item.market_id,
      item.eligibility,
      clock(),
    );
  };
  const credential = async (item: NativeWhatsAppConnection) =>
    hashCredential(
      await providers.resolve(
        {
          tenant: item.tenant_id,
          application: item.application_id,
          connection: item.provider_connection_id,
          environment: "production",
          revision: item.provider_revision,
        },
        "webhook_secret",
        {
          provider: "whatsapp_bsp",
          assets: { provider_id: "twilio", account_id: item.account_sid },
        },
      ),
    );
  const publication = async (
    item: NativeWhatsAppConnection,
  ): Promise<ChannelPublication> => {
    active(item);
    const row = (
      await pool.query<{ app: string; binding: string; version: string }>(
        `SELECT a.document app,b.document binding,v.document version
       FROM studio_applications a JOIN connect_bindings b ON b.application_id=a.id AND b.tenant_id=a.tenant_id
       JOIN studio_versions v ON v.application_id=a.id AND v.id=b.version_id
       WHERE a.tenant_id=$1 AND a.id=$2 AND b.id=$3 AND v.id=$4`,
        [item.tenant_id, item.application_id, item.binding_id, item.version_id],
      )
    ).rows[0];
    if (!row) return fail(403, "NATIVE_WHATSAPP_PUBLICATION_CHANGED");
    const app = JSON.parse(row.app) as StudioApplication;
    const result: ChannelPublication = {
      tenant_id: item.tenant_id,
      application_id: item.application_id,
      binding: JSON.parse(row.binding) as ChannelPublication["binding"],
      version: JSON.parse(row.version) as ChannelPublication["version"],
    };
    if (
      app.status !== "active" ||
      app.offboarding ||
      applicationEnvironment(app) !== "production" ||
      result.binding.account_id !== item.provider_connection_id ||
      result.binding.account_mode !== "business_owned" ||
      result.binding.sandbox_test_routing ||
      result.binding.channel !== "whatsapp" ||
      digest({ binding: result.binding, version: result.version }) !==
        item.fingerprint
    )
      return fail(403, "NATIVE_WHATSAPP_PUBLICATION_CHANGED");
    productionPublication(result);
    validateChannelPresentation(
      result.version,
      result.binding.translations ?? {},
    );
    await control.lifecycle.assertServing(
      item.tenant_id,
      item.application_id,
      item.version_id,
      true,
      "production",
    );
    return result;
  };
  const executorFor = (
    item: NativeWhatsAppConnection,
    pinned: ChannelPublication,
    identity?: VerifiedChannelIdentity,
  ) => {
    const raw = parseJson(pinned.version.capabilities);
    if (!Array.isArray(raw)) return fail(422, "INVALID_CAPABILITIES");
    const capabilities = raw.map(parseCapability);
    if (
      capabilities.some(
        (cap) =>
          !item.integrations.some(
            (integration) =>
              integration.capability_id === cap.id &&
              integration.version === cap.contract_version,
          ),
      )
    )
      return fail(409, "NATIVE_INTEGRATION_NOT_APPROVED");
    const secrets = new EnvironmentSecrets(
      item.secrets.map((secret) => ({ ...secret, tenant: item.tenant_id })),
    );
    for (const secret of item.secrets)
      hashCredential(
        secrets.resolve(item.tenant_id, secret.revision, secret.reference),
      );
    if (
      item.integrations.some(
        (integration) => integration.egress.local_fixture,
      ) &&
      !options.fixtureCertificate
    )
      throw new Error("Public native WhatsApp HTTPS pins required");
    return new HttpCapabilityExecutor({
      capabilities,
      integrations: item.integrations,
      secrets,
      resultKey: key,
      clock,
      verifiedContext: nativeChannelContext({
        ...item, channel: "whatsapp", key,
      }, identity),
      enableNonproduction: true,
      ...(options.fixtureCertificate
        ? { fixtureCertificate: options.fixtureCertificate }
        : {}),
    });
  };
  const runtimes = new Map(
    connections.map((item) => [
      item.binding_id,
      new NativeChannelRuntime({
        channel: "whatsapp",
        journal,
        key,
        clock,
        grants: item.grants,
        sensitiveInputs: item.integrations.map((binding) => ({
          capability_digest: binding.capability_digest,
          fields: binding.sensitive_inputs ?? [],
        })),
        publication: () => publication(item),
        executor: (identity) => ({
          kind: "secure_http",
          enabled: true,
          forClaim: (service, token, claim) => ({
            execute: async (request) => {
              await credential(item);
              return executorFor(item, await publication(item), identity)
                .forClaim(service, token, claim)
                .execute(request);
            },
          }),
        }),
      }),
    ]),
  );
  const confirmation = (
    item: NativeWhatsAppConnection,
    view: ChannelConversation,
  ) =>
    (item.locale === "fr" ? "CONFIRMER " : "CONFIRM ") +
    createHmac("sha256", key)
      .update(
        canonicalJson({
          kind: "native.whatsapp.confirmation.v1",
          connection: item.provider_connection_id,
          binding: view.binding_id,
          conversation: view.id,
          sequence: view.sequence,
          fingerprint: view.fingerprint,
        }),
      )
      .digest("hex")
      .slice(0, 24);
  const render = (
    item: NativeWhatsAppConnection,
    view: ChannelConversation,
  ) => {
    let text =
      (view.invalid
        ? item.locale === "fr"
          ? "Saisie invalide.\n"
          : "Invalid input.\n"
        : "") + view.interaction.message;
    if (view.interaction.type === "end" && view.interaction.data)
      text +=
        "\n" +
        Object.entries(view.interaction.data)
          .map(([name, value]) => name + ": " + value)
          .join("\n");
    if (view.interaction.type === "confirmation")
      text +=
        "\n" +
        confirmation(item, view) +
        (item.locale === "fr" ? "\nANNULER" : "\nCANCEL");
    else if (view.interaction.choices)
      text +=
        "\n" +
        view.interaction.choices
          .map((choice, index) =>
            choice.enabled ? `${index + 1}. ${choice.label}` : undefined,
          )
          .filter(Boolean)
          .join("\n");
    if (Array.from(text).length > 4096)
      return fail(422, "CHANNEL_RENDER_LIMIT");
    const response = new twilio.twiml.MessagingResponse();
    response.message(text);
    return response.toString();
  };
  const port: NonNullable<ChannelsOptions["production"]>["nativeWhatsApp"] = {
    validateCandidate: async (tenant, application, connection) => {
      const row = (
        await pool.query(
          `SELECT id FROM servinexa_provider_connections
         WHERE tenant_id=$1 AND application_id=$2 AND id=$3
           AND document->>'environment'='production'
           AND document->>'provider'='whatsapp_bsp'
           AND document->'assets'->>'provider_id'='twilio'
           AND document->'assets'->>'account_id' ~ '^AC[a-f0-9]{32}$'`,
          [tenant, application, connection],
        )
      ).rows[0];
      if (!row) fail(403, "CHANNEL_ACCOUNT_DENIED");
    },
    runtime: (binding, identity) =>
      (runtimes.get(binding) ?? fail(403, "NATIVE_EXECUTION_DENIED")).forIdentity(identity),
    authorize: async (candidate, work, admitted) => {
      const item = connections.find(
        (item) => item.binding_id === candidate.binding.id,
      );
      if (!item) return fail(403, "NATIVE_EXECUTION_DENIED");
      const pinned = await publication(item);
      if (digest(pinned) !== digest(candidate))
        return fail(403, "NATIVE_EXECUTION_DENIED");
      await credential(item);
      return production.executeApprovedPublication(
        pinned,
        work,
        undefined,
        admitted ? "admitted_conversation" : "new_conversation",
      );
    },
  };
  return {
    port,
    isCredential: (value: string) =>
      credentials.has(createHash("sha256").update(value).digest("hex")),
    ready: async () => {
      await verifyNativeWhatsAppSchema(pool);
      for (const item of connections) {
        executorFor(item, await publication(item));
        await credential(item);
      }
    },
    receive: async (
      channels: CanonicalChannels,
      connection: string,
      signature: unknown,
      bytes: Buffer,
    ) => {
      const item = connections.find(
        (item) => item.provider_connection_id === connection,
      );
      if (!item) return fail(401, "TWILIO_SIGNATURE_INVALID");
      const fields = form(bytes);
      const secret = await credential(item);
      if (
        typeof signature !== "string" ||
        !/^[A-Za-z0-9+/]{27}=$/.test(signature) ||
        !twilio.validateRequest(secret, signature, item.webhook_url, fields)
      )
        return fail(401, "TWILIO_SIGNATURE_INVALID");
      if (
        fields.AccountSid !== item.account_sid ||
        fields.To !== "whatsapp:" + item.whatsapp_number ||
        !/^whatsapp:\+[1-9][0-9]{7,14}$/.test(fields.From ?? "") ||
        !/^(SM|MM)[a-f0-9]{32}$/.test(fields.MessageSid ?? "") ||
        typeof fields.Body !== "string" ||
        Array.from(fields.Body).length > 2048 ||
        (fields.NumMedia !== undefined && fields.NumMedia !== "0") ||
        Object.keys(fields).some((key) =>
          /^Media(?:Url|ContentType)\d+$/.test(key),
        )
      )
        return fail(422, "INVALID_TWILIO_MESSAGE");
      const pinned = await publication(item);
      await production.executeApprovedPublication(
        pinned,
        async () => undefined,
        undefined,
        "admitted_conversation",
      );
      const pending = await store.claim({
        protectedInputs: item.integrations.some(
          (binding) => !!binding.sensitive_inputs?.length,
        ),
        tenant: item.tenant_id,
        connection,
        peer: createHmac("sha256", key)
          .update(connection + ":" + fields.From)
          .digest("hex"),
        message: fields.MessageSid!,
        scope: digest(item),
        request: createHmac("sha256", key)
          .update("native.whatsapp.request.v1\0" + canonicalJson(fields))
          .digest("hex"),
        binding: item.binding_id,
        version: item.version_id,
        identify: channels.options.identify,
        prepare: (session) => {
          if (
            session &&
            (session.tenant_id !== item.tenant_id ||
              session.application_id !== item.application_id ||
              session.binding.id !== item.binding_id ||
              session.version.id !== item.version_id)
          )
            return fail(403, "NATIVE_WHATSAPP_CONVERSATION_CHANGED");
          let input: ChannelInput | undefined;
          if (session?.last) {
            input = { type: "text", text: fields.Body! };
            if (session.last.interaction.type === "menu") {
              const choices = session.last.interaction.choices ?? [];
              const body = fields.Body!.trim();
              const selected =
                choices.find(
                  (choice) => choice.navigation && choice.id === body,
                ) ??
                (/^[1-9][0-9]*$/.test(body)
                  ? choices[Number(body) - 1]
                  : undefined);
              input = {
                type: "selection",
                choice_id: selected?.enabled ? selected.id : "invalid_input",
              };
            } else if (session.last.interaction.type === "confirmation") {
              const body = fields.Body!.trim();
              input =
                body === confirmation(item, session.last)
                  ? { type: "confirmation", confirmed: true }
                  : ["CANCEL", "ANNULER", "0"].includes(body)
                    ? { type: "confirmation", confirmed: false }
                    : { type: "selection", choice_id: "invalid_input" };
            }
          }
          return {
            message: fields.MessageSid!,
            locale: item.locale,
            sequence: (session?.last_sequence ?? -1) + 1,
            sent_at: clock(),
            phone: fields.From!.slice("whatsapp:".length),
            ...(input ? { input } : {}),
            ...(session
              ? {
                  reply_to: channels.options.identify(
                    "channel.outbound",
                    session.id + ":" + session.last_sequence,
                  ),
                }
              : {}),
          };
        },
      });
      if ("response" in pending) return pending.response;
      try {
        const view = await channels.publishedNativeTurn(
          pinned,
          pending.payload,
        );
        const response = render(item, view);
        await store.complete(
          connection,
          fields.MessageSid!,
          pending.claim,
          response,
        );
        return response;
      } catch (error) {
        await store.release(connection, fields.MessageSid!, pending.claim);
        throw error;
      }
    },
  };
}

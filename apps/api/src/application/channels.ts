import {
  canonicalJson,
  applicationEnvironment,
  isNavigationChoice,
  codePointLength,
  numeric,
  navigationFor,
  parseExperience,
  parseJson,
  supportsHistory,
  type ChannelBinding,
  type ChannelConversation,
  type ChannelInput,
  type ChannelLocale,
  type ChannelTranslations,
  type ControlIdentity,
  type ConversationChannel,
  type ConversationInteraction,
  type ExperienceDocument,
  type StudioSimulation,
  type StudioVersion,
  type WhatsAppInbound,
  type WhatsAppMessage,
  type WhatsAppOutbound,
  type WhatsAppAccountMode,
  type WhatsAppStatus,
  type ChannelContext,
  type InvocationRequest,
} from "@servinexa/contracts";
import type { Interaction } from "@servinexa/runtime";
import { ControlPlane, ControlRejected } from "./control-plane.js";
import type { StudioRuntime } from "./control-plane.js";
import { productionPublication, type ProductionService } from "./production.js";
import {
  exactMockResponses,
  executeChannelTurn,
  openChannelView,
  type PreparedChannelTurn,
  type VerifiedChannelIdentity,
  persistedChannelTurn,
  privateChannelRuntime,
  restoredChannelTurn,
} from "./channel-execution.js";
import type {
  PhoneVerification,
  PhoneVerificationState,
} from "./phone-verification.js";

export interface ChannelAccount {
  id: string;
  tenant_id: string;
  mode: WhatsAppAccountMode;
  credential_ref: string;
  resume_template: { en: string; fr: string };
}
export interface ChannelPublication {
  tenant_id: string;
  application_id: string;
  binding: ChannelBinding;
  version: StudioVersion;
}
export interface ChannelSession {
  phone_verification?: PhoneVerificationState;
  phone_authenticated?: true;
  sandbox?: {
    application_id: string;
    version_id: string;
    fingerprint: string;
    revision: number;
    execution?: "http";
    integration_id?: string;
    actor_id?: string;
  };
  id: string;
  tenant_id: string;
  application_id: string;
  binding: ChannelBinding;
  version: StudioVersion;
  channel: ConversationChannel;
  owner: string;
  locale: ChannelLocale;
  started_at: number;
  expires_at: number;
  last_sequence: number;
  last_inbound_at: number;
  simulation: StudioSimulation;
  prepared?: PreparedChannelTurn & {
    message_id: string;
    digest: string;
    sequence: number;
  };
  last?: ChannelConversation;
  outbound: Record<string, WhatsAppOutbound>;
}
export interface ChannelReceipt {
  scope: string;
  message_id: string;
  digest: string;
  session_id: string;
  response?: ChannelConversation | { accepted: true };
}
export interface ChannelStore {
  publication(binding: string): Promise<ChannelPublication | undefined>;
  sandboxPublication?(binding: string): Promise<ChannelPublication | undefined>;
  accountBinding(account: string): Promise<ChannelPublication | undefined>;
  outboundSession(
    account: string,
    outbound: string,
  ): Promise<string | undefined>;
  session<T>(
    id: string,
    work: (
      session: ChannelSession | undefined,
      save: (
        session: ChannelSession,
        receipt?: ChannelReceipt | ChannelReceipt[],
      ) => Promise<void>,
      reserve: (receipt: ChannelReceipt) => Promise<ChannelReceipt>,
    ) => Promise<T>,
  ): Promise<T>;
}
export interface SandboxChannelHttp {
  authorize(
    actor: ControlIdentity,
    app: string,
    integration: string,
    version: string,
  ): Promise<void>;
  reserveTurn(
    actor: ControlIdentity,
    scope: {
      application_id: string;
      integration_id: string;
      version_id: string;
      run_id: string;
      turn_id: string;
      digest: string;
    },
  ): Promise<() => Promise<void>>;
  runtime(
    actor: ControlIdentity,
    scope: {
      application_id: string;
      integration_id: string;
      version_id: string;
      run_id: string;
      context: ChannelContext;
      beforeExecute(request: InvocationRequest): Promise<void>;
    },
  ): StudioRuntime;
}
export interface WhatsAppProvider {
  readonly localOnly: true;
  send(
    account: ChannelAccount,
    message: WhatsAppMessage,
    idempotencyKey: string,
    signal: AbortSignal,
  ): Promise<string>;
}
export interface ChannelsOptions {
  sandboxHttp?: SandboxChannelHttp;
  phoneVerification?: PhoneVerification;
  control: ControlPlane;
  store: ChannelStore;
  clock: () => number;
  identify: (purpose: string, value: string) => string;
  isCredential: (value: string) => boolean;
  accounts: ReadonlyMap<string, ChannelAccount>;
  provider: WhatsAppProvider;
  production?: {
    service: ProductionService;
    runtime: StudioRuntime;
    sandboxRuntime?: StudioRuntime;
    nativeWhatsApp?: {
      validateCandidate(
        tenant: string,
        application: string,
        connection: string,
      ): Promise<void>;
      runtime(binding: string, identity?: VerifiedChannelIdentity): StudioRuntime;
      authorize<T>(
        publication: ChannelPublication,
        work: () => Promise<T>,
        admitted: boolean,
      ): Promise<T>;
    };
  };
}
const reject = (status: number, code: string): never => {
  throw new ControlRejected(status, code);
};
const idText = (value: string) => /^[A-Za-z0-9_.:-]{1,128}$/.test(value);
const localeCheck = (value: string) => value === "en" || value === "fr";
export function channelSessionId(
  identify: ChannelsOptions["identify"],
  channel: string,
  binding: string,
  owner: string,
  external: string,
) {
  return identify(
    "channel.session",
    channel + ":" + binding + ":" + owner + ":" + external,
  );
}
function prepare(
  input: ChannelInput | undefined,
  interaction: Interaction,
  revision: number,
  inputDigest?: string,
): PreparedChannelTurn {
  const turn: PreparedChannelTurn = { revision };
  if (!input) return turn;
  if (interaction.type === "collect" && input.type === "text") {
    let value: unknown = input.text;
    if (interaction.input_schema.type !== "string")
      try {
        value = parseJson(input.text);
      } catch {
        /* Runtime validates the original text. */
      }
    turn.event = canonicalJson({ type: "value", value });
  } else if (interaction.type === "menu" && input.type === "selection")
    turn.event = canonicalJson({
      type: "selection",
      choice_id: input.choice_id,
    });
  else if (
    interaction.type === "confirmation" &&
    input.type === "confirmation"
  ) {
    if (input.confirmed) turn.confirm_digest = inputDigest!;
    else turn.event = canonicalJson({ type: "confirmation", confirmed: false });
  } else
    turn.event = canonicalJson({
      type: "selection",
      choice_id: "invalid_input",
    });
  return turn;
}
function project(
  interaction: Interaction,
  session: ChannelSession,
): ConversationInteraction {
  const translation = session.sandbox
    ? undefined
    : session.binding.translations?.[session.locale]?.[interaction.node_id];
  const result: ConversationInteraction = {
    type: interaction.type,
    message: translation?.message ?? interaction.message,
    locale: session.locale,
  };
  if (interaction.type === "menu")
    result.choices = interaction.choices.map((choice) => ({
      ...choice,
      label: translation?.choices?.[choice.id] ?? choice.label,
    }));
  if (interaction.type === "collect")
    result.input_type = interaction.input_schema.type;
  if (interaction.type === "end" && interaction.data)
    result.data = Object.fromEntries(
      Object.entries(interaction.data).map(([key, value]) => [
        key,
        typeof value === "string" ? value : canonicalJson(value, false),
      ]),
    );
  return result;
}
export function renderWhatsApp(view: ChannelConversation): WhatsAppMessage {
  const value = view.interaction;
  let text =
    (view.invalid
      ? value.locale === "fr"
        ? "Saisie invalide.\n"
        : "Invalid input.\n"
      : "") + value.message;
  if (value.type === "end" && value.data)
    text +=
      "\n" +
      Object.entries(value.data)
        .map(([key, data]) => key + ": " + data)
        .join("\n");
  const replies =
    value.type === "confirmation"
      ? [
          {
            id: "confirm",
            title: value.locale === "fr" ? "Confirmer" : "Confirm",
          },
          {
            id: "decline",
            title: value.locale === "fr" ? "Refuser" : "Decline",
          },
        ]
      : value.choices
          ?.filter((choice) => choice.enabled)
          .map((choice) => ({ id: choice.id, title: choice.label }));
  if (codePointLength(text) > 4096) reject(422, "CHANNEL_RENDER_LIMIT");
  if (
    replies?.length &&
    (!value.choices?.some(isNavigationChoice) ||
      value.choices.every((choice) => choice.enabled)) &&
    replies.length <= 3 &&
    replies.every((reply) => codePointLength(reply.title) <= 20)
  )
    return { type: "interactive", text, replies };
  if (value.choices)
    text +=
      "\n" +
      value.choices
        .map(
          (choice, index) =>
            `${isNavigationChoice(choice) || value.choices!.every((item) => /^[0-9]+$/.test(item.id)) ? choice.id : index + 1}. ${choice.label}${choice.enabled ? "" : value.locale === "fr" ? " (indisponible)" : " (unavailable)"}`,
        )
        .join("\n");
  if (codePointLength(text) > 4096) reject(422, "CHANNEL_RENDER_LIMIT");
  return { type: "text", text };
}
export function validateChannelPresentation(
  document: ExperienceDocument,
  translations: ChannelTranslations = {},
  bodyLimits: Readonly<Record<string, number>> = {},
  inputLimit = 2048,
  rendering: { confirmationInputs?: boolean } = {},
) {
  const definition = parseExperience(parseJson(document.definition));
  for (const [nodeId, node] of Object.entries(definition.nodes)) {
    if (node.type === "decision") continue;
    const bounded = Object.hasOwn(bodyLimits, nodeId);
    const variableLength = (name: string) => {
      const variable = definition.variables[name];
      if (!variable) return 4096;
      if (variable.type === "array") return 4096;
      return variable.type === "string" ? (variable.max_length ?? 4096) :
        Math.max(128, ...[variable.minimum, variable.maximum]
          .filter((value) => value !== undefined).map((value) => {
            const bound = numeric(value), width = codePointLength(canonicalJson(value));
            return typeof bound === "bigint" ? width : Math.max(width,
              Number.isFinite(bound) ? Math.floor(Math.log10(Math.max(1, Math.abs(bound)))) + 2 : 4096);
          }));
    };
    const renderedLength = (text: string) => {
      let length = codePointLength(text);
      if (bounded && supportsHistory(definition.schema_version))
        for (const match of text.matchAll(/\{([A-Za-z0-9][A-Za-z0-9_.-]{0,63})\}/g))
          length += variableLength(match[1]!) - codePointLength(match[0]);
      return length;
    };
    if (node.type === "collect") {
      const variable = definition.variables[node.variable];
      const minimum = Math.max(node.validation?.min_length ?? 0,
        variable?.type === "string" ? (variable.min_length ?? 0) : 0);
      if (minimum > inputLimit) reject(422, "CHANNEL_INPUT_LIMIT");
    }
    for (const locale of ["en", "fr"] as const) {
      const translated = translations[locale]?.[nodeId];
      const text = translated?.message ?? definition.messages[node.message]!;
      const numericChoices = node.type === "menu" && node.choices.every(choice =>
        /^[0-9]+$/.test(choice.id) || choice.when !== undefined);
      let listChoices = 0;
      if (bounded && node.type === "menu" && node.list) {
        const source = definition.variables[node.list.variable];
        if (source?.type === "array") {
          const schema = source.items.type === "object"
            ? source.items.properties[node.list.label_field ?? node.list.value_field ?? ""]
            : source.items;
          const labelWidth = Math.min(120, schema?.enum?.length
            ? Math.max(...schema.enum.map(value => codePointLength(typeof value === "string" ? value : canonicalJson(value, false))))
            : schema?.type === "string" ? (schema.maxLength ?? 120) : schema?.type === "boolean" ? 5 : 120);
          const navigation = navigationFor(definition, nodeId);
          const navigationCount = Number(navigation.history_return) + Number(navigation.main_menu_return) +
            Number(!!navigation.goodbye_target);
          if (source.max_items + navigationCount > 32) reject(422, "CHANNEL_RENDER_LIMIT");
          listChoices = source.max_items * (labelWidth + codePointLength(String(source.max_items)) + 3);
        }
      }
      const choices =
        node.type === "menu"
          ? node.choices.reduce(
              (length, choice) =>
                length +
                renderedLength(
                  translated?.choices?.[choice.id] ?? choice.label,
                ) +
                Math.max(25, (numericChoices && /^[0-9]+$/.test(choice.id)
                  ? codePointLength(choice.id) : codePointLength(String(node.choices.length))) + 3 + " (unavailable)".length),
              0,
            )
          : 0;
      const display =
        node.type === "end"
          ? (node.display ?? []).reduce((length, name) => {
              const variable = definition.variables[name]!;
              return (
                length +
                name.length +
                4 +
                (bounded ? variableLength(name) : variable.type === "string"
                  ? (variable.max_length ?? 4096)
                  : 128)
              );
            }, 0)
          : bounded && node.type === "action" && node.confirmation_required && rendering.confirmationInputs !== false
            ? Object.entries(node.inputs).reduce((length, [name, variable]) =>
                length + codePointLength(name) + variableLength(variable) + 4, 0)
            : 0;
      const limit = bounded ? bodyLimits[nodeId]! : 4096;
      if (renderedLength(text) + choices + listChoices + display + 80 > limit)
        reject(422, "CHANNEL_RENDER_LIMIT");
    }
  }
}
export function validateChannelInputText(
  value: string,
  isCredential: (value: string) => boolean,
) {
  if (
    !value.isWellFormed() ||
    codePointLength(value) > 2048 ||
    isCredential(value) ||
    /(?:^Bearer\s|-----BEGIN .*PRIVATE KEY-----|^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$)/i.test(value)
  )
    reject(422, "INVALID_CHANNEL_INPUT");
}
export class CanonicalChannels {
  constructor(readonly options: ChannelsOptions) {
    if (
      options.production
        ? options.control.options.identity.development ||
          options.accounts.size > 0
        : process.env.NODE_ENV === "production" ||
          !options.control.options.identity.development ||
          !options.provider.localOnly
    )
      throw new Error("Explicit local channels only");
  }
  #local() {
    if (this.options.production || process.env.NODE_ENV === "production")
      reject(403, "LOCAL_CHANNELS_ONLY");
  }
  #webChat() {
    if (!this.options.production) this.#local();
  }
  #runtime(
    session?: ChannelSession,
    principal?: ControlIdentity,
    verifiedPhone?: string,
  ) {
    if (session?.sandbox?.execution === "http") {
      if (
        !principal ||
        !this.options.sandboxHttp ||
        !session.sandbox.integration_id ||
        !session.simulation.context
      )
        return reject(503, "SANDBOX_HTTP_DISABLED");
      return this.options.sandboxHttp.runtime(principal, {
        application_id: session.sandbox.application_id,
        integration_id: session.sandbox.integration_id,
        version_id: session.sandbox.version_id,
        run_id: session.id,
        context: session.simulation.context,
        beforeExecute: async (request) => {
          if (!this.options.phoneVerification)
            return reject(503, "PHONE_VERIFICATION_UNAVAILABLE");
          const verified = await this.options.phoneVerification.require(
            {
              tenant: session.tenant_id,
              application: session.sandbox!.application_id,
              binding: session.binding.id,
              conversation: session.id,
              mock: false,
            },
            request,
            session.phone_verification,
            undefined,
            async () => {},
          );
          if (!verified.allowed) reject(403, "PHONE_VERIFICATION_REQUIRED");
        },
      });
    }
    if (session?.sandbox) {
      if (this.options.production && !this.options.production.sandboxRuntime)
        reject(503, "SANDBOX_TEST_TARGET_UNAVAILABLE");
      return (
        this.options.production?.sandboxRuntime ??
        this.options.control.options.runtime
      );
    }
    if (
      session?.channel === "whatsapp" &&
      this.options.production?.nativeWhatsApp
    )
      return this.options.production.nativeWhatsApp.runtime(
        session.binding.id,
        verifiedPhone ? {
          phone: verifiedPhone,
          conversation_id: session.simulation.id,
        } : undefined,
      );
    return (
      this.options.production?.runtime ?? this.options.control.options.runtime
    );
  }
  async #guard<T>(
    publication: ChannelPublication,
    actor: ControlIdentity | undefined,
    session: ChannelSession | undefined,
    work: () => Promise<T>,
  ) {
    if (publication.binding.runtime_placement === "hybrid")
      reject(403, "HYBRID_PRIVATE_SDK_REQUIRED");
    const real =
      !!publication.binding.sandbox_http ||
      session?.sandbox?.execution === "http";
    if (real) {
      const target = session?.sandbox ?? publication.binding.sandbox_http;
      if (
        !actor ||
        !this.options.sandboxHttp ||
        !target?.integration_id ||
        publication.binding.channel !== "web_chat" ||
        (session?.sandbox?.actor_id &&
          session.sandbox.actor_id !== actor.actor_id)
      )
        return reject(403, "SANDBOX_ONLY");
      const version = session?.version ?? publication.version;
      if (publication.binding.sandbox_http?.fingerprint !== version.fingerprint)
        return reject(409, "SANDBOX_WORKFLOW_CONFLICT");
      await this.options.control.lifecycle.assertServing(
        publication.tenant_id,
        publication.application_id,
        version.id,
        !!session,
        "sandbox",
      );
      await this.options.sandboxHttp.authorize(
        actor,
        publication.application_id,
        target.integration_id,
        version.id,
      );
      return work();
    }
    await this.options.control.lifecycle.assertServing(
      publication.tenant_id,
      publication.application_id,
      session?.version.id ?? publication.version.id,
      !!session,
      this.options.production ? "production" : undefined,
    );
    if (session?.sandbox)
      await this.options.control.lifecycle.assertServing(
        session.tenant_id,
        session.sandbox.application_id,
        session.sandbox.version_id,
        true,
        "sandbox",
      );
    if (!this.options.production) return work();
    if (
      !actor &&
      publication.binding.channel === "whatsapp" &&
      this.options.production.nativeWhatsApp
    )
      return this.options.production.nativeWhatsApp.authorize(
        publication,
        work,
        !!session,
      );
    if (!actor) reject(401, "AUTH_REQUIRED");
    return this.options.production.service.execute(
      publication,
      actor!,
      work,
      session ? "admitted_conversation" : "new_conversation",
    );
  }
  #clean(value: string) {
    validateChannelInputText(value, this.options.isCredential);
  }
  #identifier(value: string) {
    return idText(value) && !this.options.isCredential(value);
  }
  async bind(
    actor: ControlIdentity,
    appId: string,
    source: {
      channel: ConversationChannel;
      version_id: string;
      name: string;
      translations?: ChannelTranslations;
      account_id?: string;
      sandbox_http?: { confirmed: true; integration_id: string };
      runtime_placement?: "hybrid";
    },
  ) {
    if (
      source.runtime_placement !== undefined &&
      (source.runtime_placement !== "hybrid" ||
        source.channel !== "web_chat" ||
        source.sandbox_http ||
        !this.options.production)
    )
      reject(422, "INVALID_BINDING");
    if (this.options.production) {
      if (
        source.channel !== "web_chat" &&
        !(
          source.channel === "whatsapp" &&
          this.options.production.nativeWhatsApp
        )
      )
        reject(403, "PRODUCTION_CHANNEL_UNSUPPORTED");
    } else this.#local();
    const real = source.sandbox_http;
    if (real) {
      if (
        real.confirmed !== true ||
        source.channel !== "web_chat" ||
        !this.options.sandboxHttp
      )
        return reject(403, "SANDBOX_ONLY");
      await this.options.sandboxHttp.authorize(
        actor,
        appId,
        real.integration_id,
        source.version_id,
      );
    }
    this.#clean(source.name);
    if (
      !source.name.trim() ||
      source.name.length > 120 ||
      !["web_chat", "whatsapp"].includes(source.channel)
    )
      reject(422, "INVALID_BINDING");
    const account = source.account_id
      ? this.options.accounts.get(source.account_id)
      : undefined;
    if (
      source.channel === "whatsapp" &&
      (this.options.production?.nativeWhatsApp
        ? !source.account_id || !/^[a-f0-9]{32}$/.test(source.account_id)
        : !account || account.tenant_id !== actor.tenant_id)
    )
      reject(403, "CHANNEL_ACCOUNT_DENIED");
    if (source.channel === "web_chat" && source.account_id)
      reject(422, "INVALID_BINDING");
    return this.options.control.workspace(
      actor,
      appId,
      async (workspace) => {
        if (
          (this.options.production || real) &&
          applicationEnvironment(workspace.app) !==
            (real ? "sandbox" : "production")
        )
          reject(409, "ENVIRONMENT_MISMATCH");
        const version = workspace.versions.find(
          (item) => item.id === source.version_id,
        );
        if (!version) return reject(404, "NOT_FOUND");
        if (
          source.channel === "whatsapp" &&
          this.options.production?.nativeWhatsApp
        )
          await this.options.production.nativeWhatsApp.validateCandidate(
            actor.tenant_id!,
            appId,
            source.account_id!,
          );
        if (
          source.channel === "whatsapp" &&
          workspace.bindings.some(
            (item) =>
              item.account_id === source.account_id &&
              (!this.options.production?.nativeWhatsApp ||
                item.version_id === version.id),
          )
        )
          reject(409, "ACCOUNT_ALREADY_BOUND");
        const definition = parseExperience(parseJson(version.definition));
        const translations = source.translations ?? {};
        for (const [locale, nodes] of Object.entries(translations)) {
          if (!localeCheck(locale) || !nodes || Object.keys(nodes).length > 128)
            reject(422, "INVALID_TRANSLATIONS");
          for (const [id, presentation] of Object.entries(nodes)) {
            const node = definition.nodes[id];
            if (
              !node ||
              typeof presentation.message !== "string" ||
              Object.keys(presentation).some(
                (key) => !["message", "choices"].includes(key),
              )
            )
              return reject(422, "INVALID_TRANSLATIONS");
            this.#clean(presentation.message);
            for (const [choice, label] of Object.entries(
              presentation.choices ?? {},
            )) {
              if (
                node.type !== "menu" ||
                !node.choices.some((item) => item.id === choice)
              )
                return reject(422, "INVALID_TRANSLATIONS");
              this.#clean(label);
            }
          }
        }
        validateChannelPresentation(version, translations);
        const binding: ChannelBinding = {
          ...(source.runtime_placement
            ? { runtime_placement: source.runtime_placement }
            : {}),
          id: this.options.control.options.newId(),
          name: source.name,
          channel: source.channel,
          enabled: !!this.options.production && !real,
          ...(real
            ? {
                sandbox_http: {
                  integration_id: real.integration_id,
                  fingerprint: version.fingerprint,
                  consented_by: actor.actor_id,
                },
              }
            : this.options.production
              ? { execution_mode: "production" as const }
              : { local_active: true as const }),
          version_id: version.id,
          ...(this.options.production || real
            ? {}
            : {
                responses: exactMockResponses(workspace, version.capabilities),
              }),
          translations: JSON.parse(
            JSON.stringify(translations),
          ) as ChannelTranslations,
          ...(account
            ? { account_id: account.id, account_mode: account.mode }
            : source.channel === "whatsapp" &&
                this.options.production?.nativeWhatsApp
              ? {
                  account_id: source.account_id!,
                  account_mode: "business_owned" as const,
                }
              : {}),
        };
        if (this.options.production && !real)
          productionPublication({
            tenant_id: workspace.app.tenant_id,
            application_id: workspace.app.id,
            binding,
            version,
          });
        workspace.bindings.unshift(binding);
        workspace.audit.unshift(
          this.options.control.audit(
            actor,
            real
              ? "channel.bound.sandbox-http"
              : this.options.production
                ? "channel.bound.production"
                : "channel.bound.local",
            binding.id,
          ),
        );
        return binding;
      },
      true,
      true,
    );
  }
  #actor(
    session: ChannelSession,
    principal?: ControlIdentity,
  ): ControlIdentity {
    if (session.sandbox?.execution === "http") {
      if (
        !principal ||
        principal.actor_id !== session.sandbox.actor_id ||
        principal.tenant_id !== session.tenant_id
      )
        return reject(403, "SANDBOX_ONLY");
      return principal;
    }
    return {
      actor_id: session.simulation.actor_id,
      tenant_id: session.tenant_id,
      role: "editor",
      development: !this.options.production,
      production_allowed: !!this.options.production && !session.sandbox,
      session_expires_at: session.expires_at,
    };
  }
  #owner(channel: string, binding: string, subject: string) {
    return this.options.identify(
      "channel.owner",
      channel + ":" + binding + ":" + subject,
    );
  }
  #snapshot(
    session: ChannelSession,
    interaction: Interaction,
    invalid = false,
  ): ChannelConversation {
    let projected = project(interaction, session);
    const verification = session.phone_verification;
    if (verification && verification.step !== "approved") {
      const fr = session.locale === "fr";
      if (verification.step === "cancelled")
        projected = {
          type: "end",
          message: fr ? "Demande annulée." : "Request cancelled.",
          locale: session.locale,
        };
      else {
        const code = verification.step === "code";
        const mock =
          session.sandbox?.execution !== "http" &&
          (!this.options.production || !!session.sandbox);
        const error = verification.error
          ? fr
            ? "Vérification non aboutie. Réessayez plus tard ou saisissez 0 pour annuler.\n"
            : "Verification unsuccessful. Try again later or enter 0 to cancel.\n"
          : "";
        projected = {
          type: "collect",
          input_type: "string",
          input_purpose: code ? "otp" : "phone_number",
          locale: session.locale,
          message:
            error +
            (code
              ? mock
                ? fr
                  ? "Simulation uniquement : saisissez 123456 pour vérifier, ou 0 pour annuler. Aucun SMS envoyé."
                  : "Simulation only: enter 123456 to verify, or 0 to cancel. No SMS was sent."
                : fr
                  ? "Saisissez le code reçu par SMS pour envoyer votre demande. Saisissez resend pour renvoyer le code, ou 0 pour annuler."
                  : "Enter the SMS code to submit your request. Enter resend to resend the code, or 0 to cancel."
              : fr
                ? "Avant l’envoi, vérifiez votre numéro de téléphone au format international (+...). Saisissez 0 pour annuler."
                : "Before submitting, verify your phone number in international format (+...). Enter 0 to cancel."),
        };
      }
    }
    return {
      id: session.id,
      binding_id: session.binding.id,
      version_id: session.sandbox?.version_id ?? session.version.id,
      fingerprint: session.sandbox?.fingerprint ?? session.version.fingerprint,
      sequence: session.last_sequence,
      interaction: projected,
      ...(session.channel === "whatsapp" && this.options.production && !session.sandbox &&
        (!verification || verification.step === "approved")
        ? { node_id: interaction.node_id } : {}),
      invalid: invalid || !!verification?.error,
      expires_at: session.expires_at,
      mode:
        session.sandbox?.execution === "http"
          ? "sandbox_http"
          : this.options.production && !session.sandbox
            ? "production"
            : "mock",
      ...(session.simulation.context
        ? { context: session.simulation.context }
        : {}),
    };
  }
  async startChat(
    actor: ControlIdentity,
    bindingId: string,
    clientId: string,
    locale: ChannelLocale,
    realSandboxConsent = false,
  ) {
    this.#webChat();
    const publication = realSandboxConsent
      ? await this.options.store.sandboxPublication?.(bindingId)
      : await this.options.store.publication(bindingId);
    if (
      !publication ||
      publication.tenant_id !== actor.tenant_id ||
      publication.binding.channel !== "web_chat"
    )
      return reject(404, "NOT_FOUND");
    if (!this.#identifier(clientId) || !localeCheck(locale))
      reject(422, "INVALID_CHANNEL_INPUT");
    const owner = this.#owner("web_chat", bindingId, actor.actor_id);
    return this.#turn(
      actor,
      publication,
      clientId,
      owner,
      locale,
      "start:" + clientId,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      realSandboxConsent,
    );
  }
  async chat(
    actor: ControlIdentity,
    sessionId: string,
    messageId?: string,
    sequence?: number,
    input?: ChannelInput,
  ) {
    this.#webChat();
    return this.options.store
      .session(sessionId, async (session) => {
        if (
          !session ||
          session.channel !== "web_chat" ||
          session.tenant_id !== actor.tenant_id ||
          session.owner !==
            this.#owner("web_chat", session.binding.id, actor.actor_id)
        )
          return reject(404, "NOT_FOUND");
        if (!messageId) {
          if (this.options.clock() >= session.expires_at)
            reject(410, "CONVERSATION_EXPIRED");
          return this.#guard(
            {
              tenant_id: session.tenant_id,
              application_id: session.application_id,
              binding: session.binding,
              version: session.version,
            },
            actor,
            session,
            async () => {
              const view = await openChannelView(
                this.#runtime(session, actor),
                this.#actor(session, actor),
                session.simulation,
              );
              return this.#snapshot(session, view.outcome.interaction);
            },
          );
        }
        return session;
      })
      .then(async (result) => {
        if (!("simulation" in result)) return result;
        return this.#turn(
          actor,
          {
            tenant_id: result.tenant_id,
            application_id: result.application_id,
            binding: result.binding,
            version: result.version,
          },
          sessionId,
          result.owner,
          result.locale,
          messageId!,
          sequence!,
          input,
          undefined,
          sessionId,
        );
      });
  }
  async #turn(
    principal: ControlIdentity | undefined,
    publication: ChannelPublication,
    externalId: string,
    owner: string,
    locale: ChannelLocale,
    messageId: string,
    requestedSequence: number | undefined,
    input?: ChannelInput,
    inboundAt?: number,
    existingId?: string,
    replyTo?: string,
    eventId?: string,
    nativeUser?: string,
    realSandboxConsent = false,
  ) {
    if (
      !this.#identifier(externalId) ||
      !this.#identifier(messageId) ||
      (requestedSequence !== undefined &&
        (!Number.isInteger(requestedSequence) ||
          requestedSequence < 0 ||
          requestedSequence > 255))
    )
      reject(422, "INVALID_CHANNEL_INPUT");
    if (input?.type === "text") this.#clean(input.text);
    if (
      input?.type === "selection" &&
      (!/^[A-Za-z0-9_.-]{1,64}$/.test(input.choice_id) ||
        this.options.isCredential(input.choice_id))
    )
      reject(422, "INVALID_CHANNEL_INPUT");
    const channel = publication.binding.channel as ConversationChannel;
    const id =
      existingId ??
      channelSessionId(
        this.options.identify,
        channel,
        publication.binding.id,
        owner,
        externalId,
      );
    const receipt: ChannelReceipt = {
      scope:
        channel +
        ":" +
        (publication.binding.account_id ?? publication.binding.id),
      message_id: messageId,
      session_id: id,
      digest: this.options.identify(
        "channel.request",
        canonicalJson({
          owner,
          locale,
          sequence: requestedSequence ?? null,
          input: input ?? null,
          sent_at: inboundAt ?? null,
          reply_to: replyTo ?? null,
        }),
      ),
    };
    return this.options.store.session(id, (current, save, reserve) =>
      this.#guard(publication, principal, current, async () => {
        if (
          current &&
          (current.owner !== owner ||
            current.tenant_id !== publication.tenant_id)
        )
          reject(404, "NOT_FOUND");
        if (
          current &&
          channel === "whatsapp" &&
          this.options.production?.nativeWhatsApp &&
          !current.sandbox &&
          (current.application_id !== publication.application_id ||
            current.binding.id !== publication.binding.id ||
            current.version.id !== publication.version.id ||
            canonicalJson(current.binding) !==
              canonicalJson(publication.binding))
        )
          reject(409, "NATIVE_WHATSAPP_CONVERSATION_CHANGED");
        if (current && current.locale !== locale)
          reject(409, "CHANNEL_LOCALE_CONFLICT");
        const real =
          current?.sandbox?.execution === "http" || realSandboxConsent;
        const finishTurn = real
          ? await this.options.sandboxHttp!.reserveTurn(principal!, {
              application_id: publication.application_id,
              integration_id:
                current?.sandbox?.integration_id ??
                publication.binding.sandbox_http!.integration_id,
              version_id: (current?.version ?? publication.version).id,
              run_id: id,
              turn_id: messageId,
              digest: receipt.digest,
            })
          : undefined;
        const eventReceipt: ChannelReceipt | undefined = eventId
          ? {
              ...receipt,
              scope: "wa.event:" + publication.binding.account_id,
              message_id: eventId,
            }
          : undefined;
        if (eventReceipt) await reserve(eventReceipt);
        const previous = await reserve(receipt);
        if (previous.response) {
          if (current && eventReceipt)
            await save(current, {
              ...eventReceipt,
              response: previous.response,
            });
          await finishTurn?.();
          return previous.response as ChannelConversation;
        }
        const sequence =
          requestedSequence ??
          current?.prepared?.sequence ??
          (current?.last_sequence ?? -1) + 1;
        if (sequence > 255) reject(409, "CHANNEL_TURN_LIMIT");
        const now = this.options.clock();
        const selected =
          current || real
            ? undefined
            : await this.options.control.testerRouting.select(
                publication.tenant_id,
                publication.application_id,
                publication.binding,
                principal?.actor_id ?? nativeUser ?? owner,
              );
        const session: ChannelSession = current ?? {
          id,
          tenant_id: publication.tenant_id,
          application_id: publication.application_id,
          binding: publication.binding,
          version: publication.version,
          ...(real
            ? {
                sandbox: {
                  application_id: publication.application_id,
                  version_id: publication.version.id,
                  fingerprint: publication.version.fingerprint,
                  revision: 0,
                  execution: "http" as const,
                  integration_id:
                    publication.binding.sandbox_http!.integration_id,
                  actor_id: principal!.actor_id,
                },
              }
            : selected
              ? {
                  sandbox: {
                    application_id: selected.application_id,
                    version_id: selected.version.id,
                    fingerprint: selected.version.fingerprint,
                    revision: selected.revision,
                  },
                }
              : {}),
          channel,
          owner,
          locale,
          started_at: now,
          expires_at: now + (channel === "web_chat" ? 86400 : 604800),
          last_sequence: -1,
          last_inbound_at: inboundAt ?? now,
          outbound: {},
          simulation: {
            ...(selected?.version ?? publication.version),
            id,
            actor_id: real
              ? principal!.actor_id
              : (selected ? "channel.test." : "") + channel + "." + owner,
            responses:
              selected?.responses ?? publication.binding.responses ?? {},
            context: this.options.control.testerRouting.context(
              publication.tenant_id,
              publication.application_id,
              publication.binding,
              principal?.actor_id ?? nativeUser ?? owner,
              id,
            ),
          },
        };
        if (
          channel === "whatsapp" &&
          /^\+?[1-9][0-9]{7,14}$/.test(nativeUser ?? "")
        )
          session.phone_authenticated = true;
        if (selected)
          await this.options.control.lifecycle.assertServing(
            publication.tenant_id,
            selected.application_id,
            selected.version.id,
            false,
            "sandbox",
          );
        if (now >= session.expires_at) reject(410, "CONVERSATION_EXPIRED");
        if (sequence !== session.last_sequence + 1)
          reject(409, "CHANNEL_SEQUENCE_CONFLICT");
        if (sequence === 0 ? !!input : !input)
          reject(422, "INVALID_CHANNEL_INPUT");
        if (session.last?.interaction.type === "end")
          reject(409, "CONVERSATION_COMPLETED");
        if (
          inboundAt !== undefined &&
          (inboundAt < session.last_inbound_at || inboundAt > now + 30)
        )
          reject(409, "CHANNEL_EVENT_ORDER");
        if (
          session.prepared &&
          (session.prepared.message_id !== messageId ||
            session.prepared.digest !== receipt.digest)
        )
          reject(409, "CHANNEL_SEQUENCE_CONFLICT");
        const actor = this.#actor(session, principal);
        if (
          channel === "whatsapp" &&
          sequence > 0 &&
          requestedSequence === undefined &&
          replyTo !==
            this.options.identify(
              "channel.outbound",
              id + ":" + session.last_sequence,
            )
        )
          reject(409, "STALE_INTERACTION");
        if (!current) await save(session);
        const runtime = this.#runtime(
          session,
          principal,
          nativeUser ? "+" + nativeUser : undefined,
        );
        let attempted = false;
        try {
          const view = await openChannelView(
            runtime,
            actor,
            session.simulation,
          );
          const verifyingPhone =
            session.phone_verification &&
            ["phone", "code"].includes(session.phone_verification.step);
          let phoneInput =
            verifyingPhone && input?.type === "text" ? input.text : undefined;
          let normalized = input;
          if (
            channel === "whatsapp" &&
            input?.type === "selection" &&
            view.outcome.interaction.type === "confirmation" &&
            ["confirm", "decline"].includes(input.choice_id)
          )
            normalized = {
              type: "confirmation",
              confirmed: input.choice_id === "confirm",
            };
          if (
            channel === "whatsapp" &&
            input?.type === "text" &&
            view.outcome.interaction.type === "menu"
          ) {
            const index = /^[1-9][0-9]*$/.test(input.text)
              ? Number(input.text) - 1
              : -1;
            const choices = view.outcome.interaction.choices;
            const reserved = choices.find(
              (item) => item.id === input.text && isNavigationChoice(item),
            );
            const choice = reserved
              ? reserved
              : choices.every((item) => /^[0-9]+$/.test(item.id))
                ? choices.find((item) => item.id === input.text)
                : choices[index];
            normalized = {
              type: "selection",
              choice_id: choice?.enabled ? choice.id : "invalid_input",
            };
          }
          if (
            channel === "whatsapp" &&
            normalized?.type === "confirmation" &&
            replyTo !==
              this.options.identify(
                "channel.outbound",
                id + ":" + session.last_sequence,
              )
          )
            reject(409, "STALE_INTERACTION");
          if (!session.prepared) {
            session.prepared = persistedChannelTurn(runtime, {
              ...(verifyingPhone
                ? { revision: view.revision }
                : prepare(
                    normalized,
                    view.outcome.interaction,
                    view.revision,
                    view.outcome.state.pending?.request.input_digest,
                  )),
              message_id: messageId,
              digest: receipt.digest,
              sequence,
            });
            attempted = true;
            await save(session);
          }
          attempted = true;
          const result = await executeChannelTurn(
            runtime,
            actor,
            session.simulation,
            restoredChannelTurn(
              session.prepared,
              input?.type === "text" ? input.text : undefined,
            ),
            this.options.identify("channel.turn", id + ":" + messageId),
            async (pending) => {
              if (session.phone_authenticated && !real) return true;
              if (!this.options.phoneVerification) {
                if (real || (this.options.production && !session.sandbox))
                  reject(503, "PHONE_VERIFICATION_UNAVAILABLE");
                return true;
              }
              const request = pending.outcome.state.pending?.request;
              if (!request) return reject(409, "NO_PENDING_INVOCATION");
              const result = await this.options.phoneVerification.require(
                {
                  tenant: session.tenant_id,
                  application: real
                    ? session.sandbox!.application_id
                    : session.application_id,
                  binding: session.binding.id,
                  conversation: session.id,
                  mock:
                    !real && (!this.options.production || !!session.sandbox),
                },
                request,
                session.phone_verification,
                phoneInput,
                async (state) => {
                  session.phone_verification = state;
                  await save(session);
                },
              );
              phoneInput = undefined;
              return result.allowed;
            },
          );
          session.last_sequence = sequence;
          session.last_inbound_at = inboundAt ?? now;
          session.last = this.#snapshot(
            session,
            result.view.outcome.interaction,
            result.invalid,
          );
          if (channel === "whatsapp") {
            const outboundId = this.options.identify(
              "channel.outbound",
              id + ":" + sequence,
            );
            session.outbound[outboundId] = {
              id: outboundId,
              sequence,
              message: renderWhatsApp(session.last),
              status: "queued",
            };
          }
          delete session.prepared;
          await save(session, [
            { ...receipt, response: session.last },
            ...(eventReceipt
              ? [{ ...eventReceipt, response: session.last }]
              : []),
          ]);
          await finishTurn?.();
          return session.last;
        } catch (error) {
          if (attempted && privateChannelRuntime(runtime))
            runtime.retirePrivateInputs(session.simulation.id);
          throw error;
        }
      }),
    );
  }
  async inbound(accountId: string, event: WhatsAppInbound) {
    this.#local();
    const publication = await this.options.store.accountBinding(accountId);
    const account = this.options.accounts.get(accountId);
    if (!publication || !account || account.tenant_id !== publication.tenant_id)
      return reject(404, "NOT_FOUND");
    if (
      !this.#identifier(event.sender) ||
      !this.#identifier(event.event_id) ||
      !localeCheck(event.locale) ||
      !Number.isFinite(event.sent_at)
    )
      reject(422, "INVALID_CHANNEL_INPUT");
    // Sender is scoped to this provider account. It never identifies a USSD/chat customer.
    const owner = this.#owner(
      "whatsapp",
      publication.binding.id,
      accountId + ":" + event.sender,
    );
    const response = await this.#turn(
      undefined,
      publication,
      event.conversation_id,
      owner,
      event.locale,
      event.message_id,
      event.sequence,
      event.input,
      event.sent_at,
      undefined,
      event.reply_to,
      event.event_id,
      event.sender,
    );
    return {
      accepted: true as const,
      conversation_id: response.id,
      outbound_id: this.options.identify(
        "channel.outbound",
        response.id + ":" + response.sequence,
      ),
    };
  }
  async publishedMockTurn(
    publication: ChannelPublication,
    source: {
      conversation: string;
      owner: string;
      message: string;
      locale: ChannelLocale;
      sequence: number;
      sent_at: number;
      input?: ChannelInput;
      reply_to?: string;
    },
  ) {
    this.#local();
    if (
      publication.binding.channel !== "whatsapp" ||
      publication.binding.enabled !== false ||
      publication.binding.local_active ||
      !publication.binding.account_id
    )
      reject(403, "RESTRICTED_MOCK_PUBLICATION_REQUIRED");
    // Internal mock execution only; native ingress authorization and Graph dispatch are separate.
    return this.#turn(
      undefined,
      publication,
      source.conversation,
      source.owner,
      source.locale,
      source.message,
      source.sequence,
      source.input,
      source.sent_at,
      undefined,
      source.reply_to,
    );
  }
  async publishedNativeTurn(
    publication: ChannelPublication,
    source: {
      conversation: string;
      owner: string;
      message: string;
      locale: ChannelLocale;
      sequence: number;
      sent_at: number;
      phone?: string;
      provider_user?: string;
      input?: ChannelInput;
      reply_to?: string;
    },
  ) {
    if (
      !this.options.production?.nativeWhatsApp ||
      publication.binding.channel !== "whatsapp" ||
      publication.binding.execution_mode !== "production" ||
      !publication.binding.enabled ||
      publication.binding.local_active ||
      publication.binding.sandbox_test_routing ||
      !publication.binding.account_id ||
      (source.phone !== undefined &&
        !/^\+[1-9][0-9]{7,14}$/.test(source.phone)) ||
      (!source.phone &&
        !/^[A-Z]{2}\.[A-Za-z0-9]{1,128}$/.test(source.provider_user ?? ""))
    )
      reject(403, "NATIVE_EXECUTION_DENIED");
    return this.#turn(
      undefined,
      publication,
      source.conversation,
      source.owner,
      source.locale,
      source.message,
      source.sequence,
      source.input,
      source.sent_at,
      undefined,
      source.reply_to,
      undefined,
      source.phone?.slice(1),
    );
  }
  async #authorized(actor: ControlIdentity, appId: string, sessionId: string) {
    await this.options.control.workspace(actor, appId, () => undefined, true);
    return this.options.store.session(sessionId, async (session) => {
      if (
        !session ||
        session.application_id !== appId ||
        session.tenant_id !== actor.tenant_id ||
        session.channel !== "whatsapp"
      )
        return reject(404, "NOT_FOUND");
      return session;
    });
  }
  async whatsappSessions(
    actor: ControlIdentity,
    appId: string,
    sessionId: string,
  ) {
    if (!this.options.production?.nativeWhatsApp) this.#local();
    const session = await this.#authorized(actor, appId, sessionId);
    return {
      conversation: session.last,
      outbound: Object.values(session.outbound),
    };
  }
  async dispatch(
    actor: ControlIdentity,
    appId: string,
    sessionId: string,
    outboundId: string,
  ) {
    this.#local();
    await this.#authorized(actor, appId, sessionId);
    return this.options.store.session(sessionId, async (session, save) => {
      await this.options.control.lifecycle.assertServing(
        session!.tenant_id,
        session!.application_id,
        session!.version.id,
        true,
      );
      const outbound = session!.outbound[outboundId];
      if (!outbound) return reject(404, "NOT_FOUND");
      if (outbound.status !== "queued") return outbound;
      const account = this.options.accounts.get(session!.binding.account_id!);
      if (!account || account.tenant_id !== session!.tenant_id)
        return reject(403, "CHANNEL_ACCOUNT_DENIED");
      if (
        Object.values(session!.outbound).some(
          (item) =>
            item.sequence < outbound.sequence &&
            ["queued", "unknown"].includes(item.status),
        )
      )
        reject(409, "OUTBOUND_ORDER");
      let message = outbound.message;
      if (this.options.clock() - session!.last_inbound_at >= 86400) {
        message = {
          type: "template",
          name: account.resume_template[session!.locale],
          locale: session!.locale,
        };
        outbound.template_used = true;
      }
      // Commit uncertainty before any provider effect. Restart cannot redispatch an ambiguous send.
      outbound.status = "unknown";
      await save(session!);
      const cancellation = new AbortController();
      const timer = setTimeout(() => cancellation.abort(), 3000);
      try {
        const providerId = await Promise.race([
          this.options.provider.send(
            account,
            message,
            outbound.id,
            cancellation.signal,
          ),
          new Promise<never>((_, reject) =>
            cancellation.signal.addEventListener(
              "abort",
              () => reject(new Error("Local provider timeout")),
              { once: true },
            ),
          ),
        ]);
        if (!this.#identifier(providerId)) return outbound;
        outbound.provider_id = providerId;
        outbound.status = "sent";
        await save(session!);
      } catch {
        outbound.status = "unknown";
        delete outbound.provider_id;
        /* An ambiguous provider outcome remains unknown, never queued. */
      } finally {
        clearTimeout(timer);
      }
      return outbound;
    });
  }
  async delivery(accountId: string, event: WhatsAppStatus) {
    this.#local();
    if (
      !this.#identifier(event.event_id) ||
      !this.#identifier(event.provider_id)
    )
      reject(422, "INVALID_CHANNEL_INPUT");
    const sessionId = await this.options.store.outboundSession(
      accountId,
      event.outbound_id,
    );
    if (!sessionId) return reject(404, "NOT_FOUND");
    return this.options.store.session(
      sessionId,
      async (session, save, reserve) => {
        const receipt: ChannelReceipt = {
          scope: "wa.status:" + accountId,
          message_id: event.event_id,
          digest: this.options.identify("channel.status", canonicalJson(event)),
          session_id: sessionId,
        };
        const previous = await reserve(receipt);
        if (previous.response) return { accepted: true as const };
        const outbound = session!.outbound[event.outbound_id]!;
        if (
          outbound.status === "queued" ||
          !idText(event.provider_id) ||
          (outbound.provider_id && outbound.provider_id !== event.provider_id)
        )
          reject(409, "DELIVERY_CONFLICT");
        const rank = {
          queued: 0,
          unknown: 0,
          accepted: 1,
          sent: 2,
          failed: 2,
          delivered: 3,
          read: 4,
        };
        if (
          rank[event.status] > rank[outbound.status] ||
          (event.status === "failed" && outbound.status === "sent")
        )
          outbound.status = event.status;
        outbound.provider_id = event.provider_id;
        await save(session!, { ...receipt, response: { accepted: true } });
        return { accepted: true as const };
      },
    );
  }
}

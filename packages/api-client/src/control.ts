import {
  API_PATHS,
  canonicalJson,
  type ConnectIntegration,
  type ExperienceDocument,
  type InputEvent,
  type Page,
  type SimulationResponse,
  type StudioApplication,
  type StudioAudit,
  type StudioDraft,
  type StudioTemplate,
  type StudioVersion,
  type ChannelBinding,
  type ChannelUsage,
  type UssdFields,
  type UssdSessionResponse,
  type ChannelConversation,
  type ChannelInput,
  type ChannelLocale,
  type ChannelTranslations,
  type ConversationChannel,
  type WhatsAppOutbound,
  type ApplicationAvailability,
  type AvailabilityState,
  type ApplicationEnvironment,
  type ApplicationPromotion,
  type SandboxUsage,
  type SandboxHttpPolicy,
  type SandboxHttpTestRequest,
  type SandboxHttpTestResult,
  type SandboxTestRoutingSettings,
  type SandboxTestRoutingChange,
  type OperationRunRequest,
  type OperationRunPolicy,
  type OperationRunView,
  type ManagedConnectionView,
  type ManagedConnectionChange,
} from "@servinexa/contracts";
import { ApiError } from "./api.js";
import type { ScopedControlIdentity } from "./scoped-production.js";

export function controlMessage(code: string): string {
  const messages: Record<string, string> = {
    META_COMMERCE_SCHEMA_NOT_APPROVED:
      "WhatsApp commerce storage is unavailable. A Servinexa Operator must complete the separately approved schema setup.",
    INVALID_MANAGED_META_COMMERCE_BINDING:
      "Check the catalog ID, cart-request option and exact published workflow before saving commerce setup.",
    MANAGED_META_COMMERCE_DISABLED:
      "Managed commerce setup is not enabled for this connection.",
    MANAGED_META_COMMERCE_SCHEMA_NOT_APPROVED:
      "Managed commerce storage is unavailable. A Servinexa Operator must complete the approved schema setup.",
    MANAGED_META_COMMERCE_READ_ONLY:
      "This commerce setup is read-only. Only the workspace Developer can edit an eligible managed connection.",
    MANAGED_META_COMMERCE_CONTEXT_CHANGED:
      "The connection or published workflow changed. Reload the saved commerce setup before another change.",
    MANAGED_META_COMMERCE_NOT_READY:
      "This connection is not ready for commerce setup. Check its current provider and route approval.",
    META_COMMERCE_CONFIRMATION_REQUIRED:
      "Confirm the Meta request before Servinexa contacts Meta.",
    FIRST_DRAFT_CONFLICT:
      "This app already has a saved draft. Open the app to review it.",
    META_CATALOG_NOT_LINKED:
      "Meta reports no catalog connected to this WhatsApp account. Connect your existing catalog to this account in Meta Commerce Manager, then find it again.",
    META_CATALOG_MULTIPLE_LINKED:
      "Meta reports more than one catalog for this WhatsApp account. Keep only the catalog you want to sell from connected in Meta Commerce Manager, then find it again.",
    META_CATALOG_PERMISSION_DENIED:
      "Meta denied catalog access for this connection. Its authorization may have expired or been revoked, or it may lack catalog access: reconnect with Meta, or grant catalog access to the Servinexa app in Meta Business settings, then find it again.",
    META_CATALOG_PROVIDER_REJECTED:
      "Meta did not return a usable catalog answer. Nothing was saved; try again later.",
    MANAGED_META_COMMERCE_REVISION_CONFLICT:
      "Another commerce setup was saved. Reload the current setup before making another change.",
    PRODUCTION_ELIGIBILITY_CONFIRMATION_REQUIRED:
      "Review the current commerce setup and exact workflow before approving activation.",
    PRODUCTION_ELIGIBILITY_CHANGED:
      "Production eligibility changed after review. Reload the approval details and review them again.",
    PROVIDER_RETRY_REQUIRED:
      "The change was not confirmed. Refresh and retry after the current operation finishes.",
    SCOPED_PRODUCTION_RETRY_REQUIRED:
      "The change was not confirmed. Retry after the current operation finishes.",
    OPERATOR_REVOKED:
      "Revoked by a Servinexa Operator; explicit Operator approval is required.",
    MARKET_QUALIFICATION_REQUIRED:
      "An Operator must qualify this workspace against an approved market profile and current verification before Production activation.",
    PRODUCTION_ELIGIBILITY_WINDOW_EXCEEDED:
      "Choose an expiry within 30 days and no later than the current policy, workspace qualification and provider approval. No activation was granted.",
    PRIVACY_POLICY_LIMIT_EXCEEDED:
      "Activation denied: this menu exceeds the channel's privacy-policy capacity. Refresh the channel status before another decision; do not assume the current menu remains active.",
    STANDING_RULE_REQUIRED:
      "An approved global standing rule must cover this market scope and requested expiry. Ask a Servinexa Operator to review the policy.",
    EXACT_OPERATOR_APPROVAL_REQUIRED:
      "This publication requires explicit approval by a Servinexa Operator. A standing rule alone cannot activate it.",
    WORKSPACE_RULE_RESTRICTED:
      "A workspace standing rule blocks this activation request. Ask a Servinexa Operator to review its scope, status and expiry.",
    OPENAPI_REQUIRED:
      "Import an OpenAPI contract before configuring this endpoint.",
    INVALID_OPENAPI_CONTRACT:
      "The connection must match its imported OpenAPI operation.",
    INVALID_TEST_USER_ID: "Enter a valid user ID for this channel.",
    INVALID_TEST_ROUTING:
      "Choose a version, at least one tester and an expiry within 30 days.",
    INVALID_SANDBOX_TEST_TARGET:
      "Choose a published version from this application's Sandbox.",
    SANDBOX_TEST_TARGET_UNAVAILABLE:
      "The selected Sandbox version is unavailable. No Production fallback was used.",
    TEST_ROUTING_CONFLICT:
      "Tester routing changed. Reload the settings before saving.",
    SANDBOX_HTTP_DISABLED:
      "Real Sandbox HTTPS tests are not configured on this server. The phone simulator remains mock-only.",
    SANDBOX_HTTP_LIMIT:
      "The workspace Sandbox API test allowance or retained storage limit is reached. Inspect the existing test before starting another attempt.",
    SANDBOX_TEST_CONFLICT:
      "This test ID already belongs to different inputs or integration scope. It cannot be reused for another request.",
    SANDBOX_TEST_ORIGIN_DENIED:
      "Use an authorized public HTTPS test API supported by this Sandbox configuration.",
    SANDBOX_API_AUTHORIZATION_REQUIRED:
      "Confirm that you are authorized to connect this test API.",
    SANDBOX_CREDENTIAL_LIMIT:
      "The workspace Sandbox credential limit is reached. Remove an unused test credential.",
    SANDBOX_ONLY:
      "This operation requires an active Sandbox app and a verified Developer session.",
    SANDBOX_APPLICATION_LIMIT:
      "The workspace Sandbox app limit is reached, including archived apps. Reuse an existing app or request a reviewed increase.",
    SANDBOX_PREVIEW_LIMIT:
      "The daily workspace Sandbox preview allowance is exhausted. Check the reset time or request a reviewed increase.",
    SANDBOX_RATE_LIMIT:
      "Too many Sandbox preview requests. Wait for the next minute before trying again.",
    SANDBOX_DRAFT_LIMIT:
      "This Sandbox app has reached its saved draft limit. Reuse or remove an unpublished draft.",
    SANDBOX_STORAGE_LIMIT:
      "The workspace Sandbox authoring storage limit is reached. Remove unused drafts or request a reviewed increase.",
    PRODUCTION_VERIFICATION_REQUIRED:
      "Obtain current operator workspace approval before creating a production release. Sandbox testing needs no documents or payment.",
    PRODUCTION_DOCUMENTS_UNAVAILABLE:
      "Production verification documents are not enabled by the platform operator. Sandbox testing remains available.",
    ENVIRONMENT_MISMATCH:
      "This operation is not allowed in this app's environment.",
    INVALID_PROMOTION:
      "Select a published sandbox version and enter a reason of at most 2,000 characters without credentials.",
    APP_PAUSED:
      "This app or version is paused. New sessions are temporarily unavailable.",
    APP_UNPUBLISHED:
      "This app or version is unpublished. Channel access is unavailable.",
    AVAILABILITY_CONFLICT: "Availability changed. Reload before continuing.",
    AVAILABILITY_UNCHANGED: "Availability is already in the selected state.",
    NO_PUBLISHED_VERSION: "Publish a version before managing availability.",
    INVALID_AVAILABILITY:
      "Choose an availability action and enter a reason of at most 2,000 characters without credentials.",
    INVALID_WEBSITE_ORIGIN:
      "Enter an exact public HTTPS website origin without paths or wildcards.",
    INVALID_WEBSITE_SETTINGS:
      "Check the chat title, allowed websites and company privacy notice URL.",
    WEBSITE_SETTINGS_CONFLICT:
      "The website connection changed. Reload before continuing.",
    WEBSITE_CHAT_UNAVAILABLE:
      "Anonymous website chat is not configured by the platform operator.",
    WEBSITE_ORIGIN_DENIED: "This website is not allowed to use the chat.",
    WEBSITE_CHAT_PAUSED: "This website connection is paused.",
    WEBSITE_CHAT_QUOTA: "The website chat is busy. Please try again shortly.",
    WEBSITE_CHAT_BUSY: "The website chat is busy. Please try again shortly.",
    LOCAL_API_UNAVAILABLE: "The local API is unavailable.",
    EXPERIENCE_VALID: "The canonical experience is valid.",
    DRAFT_SAVED: "Draft saved. Nothing was published.",
    MOCK_CONFIGURED: "Mock capabilities configured. No external call was made.",
    LOCAL_VERSION_PUBLISHED:
      "Immutable local version published. Production remains disabled.",
    TENANT_IDENTITY_REQUIRED: "A tenant identity is required.",
    OPERATOR_REQUIRED: "Operator permission is required.",
    APPLICATION_NOT_FOUND:
      "The selected application is unavailable in this tenant.",
    INVALID_CONTRACT: "The canonical contract is invalid.",
    INVALID_REQUEST: "The request is invalid.",
    INVALID_CAPABILITIES: "The capabilities are invalid.",
    INVALID_MOCK_OUTPUT: "The mock output is invalid.",
    CONTROL_PLANE_UNAVAILABLE: "The control plane is unavailable.",
    AUTH_REQUIRED: "Sign-in is required.",
    FORBIDDEN: "Your role does not permit this action.",
    CONFIGURE_EXACT_MOCK_CAPABILITY:
      "Configure a mock matching the exact capability contract.",
    VERSION_CONFLICT: "The version changed. Reload before continuing.",
    DRAFT_CONFLICT: "The draft changed. Reload before continuing.",
    SECRET_PAYLOAD: "Credentials are forbidden in experience documents.",
    HTTP_ACTIVATION_DISABLED: "HTTP provider execution is disabled.",
    INVALID_HTTP_CONFIGURATION: "The HTTP configuration is unsafe or invalid.",
    INVALID_BINDING: "Choose a valid local code and published version.",
    USSD_PROTOCOL_ERROR:
      "The USSD request is invalid, closed, expired or out of sequence.",
    OIDC_DISABLED: "OIDC provider activation is disabled.",
    PRODUCTION_NOT_ALLOWED:
      "Production access is inactive, expired, suspended or no longer approved.",
    PRODUCTION_NOT_CONFIGURED:
      "Production composition is not configured. Activation is unavailable.",
    PRODUCTION_PREREQUISITES_REQUIRED:
      "Complete verification, valid evidence and a Google-bound administrator before activation.",
    PRODUCTION_PUBLICATION_UNSUPPORTED:
      "Choose an eligible production Web Chat publication without external capabilities.",
    PRODUCTION_CHANNEL_UNSUPPORTED:
      "This channel is not supported by the production composition.",
    ACTIVATION_CONFLICT:
      "Production approval changed. Reload before continuing.",
    INVALID_ACTIVATION:
      "Check the verification reference, publication and expiry. Activation cannot exceed 30 days or evidence validity.",
    SANDBOX_COMPOSITION_REQUIRED:
      "Author simulation is available only in the separate sandbox composition.",
    WORKSPACE_APPROVAL_REQUIRED:
      "Current operator workspace approval is required.",
    WORKSPACE_APPROVAL_CONFLICT:
      "Workspace approval changed. Refresh before retrying.",
    INVALID_WORKSPACE_APPROVAL:
      "Provide a non-secret external reference, reason and a future expiry within one year.",
    WORKSPACE_APPROVAL_UNAVAILABLE:
      "Workspace approval storage is unavailable.",
    BILLING_ENTITLEMENT_REQUIRED:
      "Separate commercial admission is required for Production.",
    BILLING_SUSPENDED: "Commercial admission is suspended.",
    BILLING_PERIOD_INACTIVE: "The commercial period is not active.",
    BILLING_ALLOWANCE_EXHAUSTED:
      "The Production conversation allowance is exhausted.",
    BILLING_SPEND_CAP_REACHED: "The Production spend cap has been reached.",
    VERIFICATION_REQUIRED: "Current business verification is required.",
    INCOMPLETE_PROFILE: "Complete the business profile.",
    DOCUMENTS_REQUIRED:
      "Current required verification documents are missing or expired.",
    PRIVATE_DOCUMENTS_UNAVAILABLE:
      "Private document storage is not enabled. Contact the platform operator.",
    INVALID_DOCUMENT:
      "Choose a valid PDF, PNG or JPEG of at most 5 MB with a future expiry.",
    DOCUMENT_QUOTA_EXCEEDED:
      "Document storage is full. Remove an obsolete document before uploading another.",
    DOCUMENT_NOT_FOUND: "This private document is unavailable.",
    DOCUMENT_RETENTION_EXPIRED: "The document retention period has ended.",
    ONBOARDING_CONFLICT: "Verification changed. Refresh before continuing.",
    SUBMISSION_LOCKED:
      "Verification is under review. Editing is locked until a decision.",
    BOUND_ADMIN_REQUIRED: "A Google-bound tenant administrator is required.",
    ACTIVATION_EXPIRED: "Production approval has expired.",
    VERIFICATION_CHANGED: "Verification changed after production approval.",
    PUBLICATION_CHANGED: "An approved publication or binding changed.",
    USSD_CODE_IN_USE:
      "This local USSD code is already bound. Choose another code.",
  };
  return messages[code] ?? code;
}

export class ControlClient {
  constructor(
    private readonly token: string,
    private readonly base = "/servinexa-api",
  ) {}
  private document(value: ExperienceDocument): ExperienceDocument {
    return {
      definition: value.definition,
      capabilities: value.capabilities,
      canvas: value.canvas,
      ...(value.api_imports ? { api_imports: value.api_imports } : {}),
      ...(value.api_connections
        ? { api_connections: value.api_connections }
        : {}),
    };
  }
  async request<T>(
    path: string,
    data?: unknown,
    method = data === undefined ? "GET" : "POST",
    signal?: AbortSignal,
    admissionProof?: string,
  ): Promise<T> {
    const response = await fetch(
      this.base +
        (path.startsWith(API_PATHS.control + "/")
          ? path
          : API_PATHS.control + path),
      {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          ...(admissionProof
            ? { "X-Servinexa-Channel-Admission": admissionProof }
            : {}),
          ...(data === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
        cache: "no-store",
        redirect: "error",
        ...(signal ? { signal } : {}),
      },
    );
    const result = (await response.json()) as T & { error?: string };
    if (!response.ok)
      throw new ApiError(
        response.status,
        result.error ?? "CONTROL_PLANE_UNAVAILABLE",
      );
    return result;
  }
  identity() {
    return this.request<ScopedControlIdentity>("/platform/me");
  }
  latestMockResponse(app: string, capabilityDigest: string, signal?: AbortSignal) {
    return this.request<ConnectIntegration | null>(
      `${API_PATHS.control}/connect/apps/${encodeURIComponent(app)}/mock-responses/${encodeURIComponent(capabilityDigest)}`,
      undefined, "GET", signal,
    );
  }
  managedConnection(app: string, capability: string, version: string, capabilityDigest: string, signal?: AbortSignal) {
    return this.request<ManagedConnectionView>(
      `${API_PATHS.control}/connect/apps/${encodeURIComponent(app)}/managed-actions/${encodeURIComponent(capability)}/${encodeURIComponent(version)}/connection?digest=${encodeURIComponent(capabilityDigest)}`,
      undefined, "GET", signal,
    );
  }
  saveManagedConnection(app: string, capability: string, version: string, change: ManagedConnectionChange) {
    return this.request<ManagedConnectionView>(
      `${API_PATHS.control}/connect/apps/${encodeURIComponent(app)}/managed-actions/${encodeURIComponent(capability)}/${encodeURIComponent(version)}/connection`,
      change, "PUT",
    );
  }
  operationPolicy(appId: string) {
    return this.request<OperationRunPolicy>(
      `${API_PATHS.control}/studio/apps/${appId}/operation-runs`,
    );
  }
  operationRun(
    appId: string,
    runId: string,
    source: OperationRunRequest,
    admissionProof?: string,
  ) {
    return this.request<OperationRunView>(
      `${API_PATHS.control}/studio/apps/${appId}/operation-runs/${runId}`,
      { ...source, document: this.document(source.document) },
      "POST",
      undefined,
      admissionProof,
    );
  }
  sandboxUsage() {
    return this.request<SandboxUsage | null>("/studio/sandbox-usage");
  }
  async upload<T>(path: string, file: File): Promise<T> {
    const response = await fetch(this.base + API_PATHS.control + path, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": file.type,
      },
      body: file,
      cache: "no-store",
      redirect: "error",
    });
    const result = (await response.json()) as T & { error?: string };
    if (!response.ok)
      throw new ApiError(
        response.status,
        controlMessage(result.error ?? "CONTROL_PLANE_UNAVAILABLE"),
      );
    return result;
  }
  async download(path: string, filename: string) {
    const response = await fetch(this.base + "/control/api" + path, {
      headers: { Authorization: `Bearer ${this.token}` },
      cache: "no-store",
      redirect: "error",
    });
    if (!response.ok) {
      const error = (await response.json()) as { error?: string };
      throw new ApiError(
        response.status,
        controlMessage(error.error ?? "DOCUMENT_NOT_FOUND"),
      );
    }
    const url = URL.createObjectURL(await response.blob()),
      link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  bindChannel(
    app: string,
    channel: ConversationChannel,
    version_id: string,
    translations: ChannelTranslations = {},
    account_id?: string,
    name = "Local " + channel,
    sandbox_http?: { confirmed: true; integration_id: string },
  ) {
    return this.request<ChannelBinding>(
      `/connect/apps/${app}/channel-bindings`,
      {
        channel,
        version_id,
        name,
        translations,
        ...(account_id ? { account_id } : {}),
        ...(sandbox_http ? { sandbox_http } : {}),
      },
    );
  }
  startChat(
    binding_id: string,
    client_id: string,
    locale: ChannelLocale,
    sandbox_http?: { confirmed: true },
  ) {
    return this.request<ChannelConversation>(
      "/channels/web-chat/conversations",
      {
        binding_id,
        client_id,
        locale,
        ...(sandbox_http ? { sandbox_http } : {}),
      },
    );
  }
  chat(id: string) {
    return this.request<ChannelConversation>(
      `/channels/web-chat/conversations/${id}`,
    );
  }
  chatInput(
    id: string,
    message_id: string,
    sequence: number,
    input: ChannelInput,
  ) {
    return this.request<ChannelConversation>(
      `/channels/web-chat/conversations/${id}/messages`,
      { message_id, sequence, input },
    );
  }
  whatsapp(app: string, id: string) {
    return this.request<{
      conversation: ChannelConversation;
      outbound: WhatsAppOutbound[];
    }>(`/connect/apps/${app}/whatsapp-conversations/${id}`);
  }
  dispatchWhatsApp(app: string, id: string, outbound_id: string) {
    return this.request<WhatsAppOutbound>(
      `/connect/apps/${app}/whatsapp-conversations/${id}/dispatch`,
      { outbound_id },
    );
  }
  tenants(offset = 0) {
    return this.request<Page<{ id: string; name: string }>>(
      `/platform/tenants?offset=${offset}`,
    );
  }
  createTenant(name: string) {
    return this.request<{ id: string; name: string }>("/platform/tenants", {
      name,
    });
  }
  applications(offset = 0, environment?: ApplicationEnvironment) {
    return this.request<Page<StudioApplication>>(
      `/studio/apps?offset=${offset}${environment ? "&environment=" + environment : ""}`,
    );
  }
  createApplication(
    name: string,
    description = "",
    environment: ApplicationEnvironment = "sandbox",
  ) {
    return this.request<StudioApplication>("/studio/apps", {
      name,
      description,
      environment,
    });
  }
  promote(
    app: string,
    source: { version_id: string; reason: string; name?: string },
  ) {
    return this.request<ApplicationPromotion>(
      `/studio/apps/${app}/promotions`,
      source,
    );
  }
  templates() {
    return this.request<{ items: StudioTemplate[] }>("/studio/templates");
  }
  drafts(app: string, offset = 0) {
    return this.request<Page<StudioDraft>>(
      `/studio/apps/${app}/drafts?offset=${offset}`,
    );
  }
  versions(app: string, offset = 0) {
    return this.request<Page<StudioVersion>>(
      `/studio/apps/${app}/versions?offset=${offset}`,
    );
  }
  versionSummaries(app: string, offset = 0) {
    return this.request<Page<{id: string; version: number}>>(
      `/studio/apps/${app}/versions?summary=true&offset=${offset}`,
    );
  }
  availability(app: string, version_id?: string) {
    return this.request<ApplicationAvailability>(
      `/studio/apps/${app}/availability${version_id ? "?version_id=" + encodeURIComponent(version_id) : ""}`,
    );
  }
  changeAvailability(
    app: string,
    source: {
      state: AvailabilityState;
      revision: number;
      reason: string;
      version_id?: string;
    },
  ) {
    return this.request<ApplicationAvailability>(
      `/studio/apps/${app}/availability`,
      source,
      "PUT",
    );
  }
  audit(app: string) {
    return this.request<Page<StudioAudit>>(`/studio/apps/${app}/audit`);
  }
  validate(app: string, document: ExperienceDocument) {
    return this.request<{ valid: true; fingerprint: string }>(
      `/studio/apps/${app}/validate`,
      this.document(document),
    );
  }
  saveDraft(
    app: string,
    document: ExperienceDocument,
    title: string,
    base_version: number,
    draft?: StudioDraft,
    options: { firstDraft?: boolean } = {},
  ) {
    return draft?.status === "draft"
      ? this.request<StudioDraft>(
          `/studio/apps/${app}/drafts/${draft.id}`,
          {
            ...this.document(document),
            title,
            base_version,
            revision: draft.revision,
          },
          "PUT",
        )
      : this.request<StudioDraft>(`/studio/apps/${app}/drafts`, {
          ...this.document(document),
          title,
          base_version,
          ...(options.firstDraft ? { first_draft: true } : {}),
        });
  }
  publish(app: string, draft: StudioDraft) {
    return this.request<StudioVersion>(
      `/studio/apps/${app}/drafts/${draft.id}/publish`,
      { revision: draft.revision },
    );
  }
  configureMock(
    app: string,
    name: string,
    capability: string,
    response: string,
  ) {
    return this.request<ConnectIntegration>(
      `/connect/apps/${app}/integrations`,
      { name, mode: "mock", capability, response, configuration: "{}" },
    );
  }
  sandboxHttpPolicy() {
    return this.request<SandboxHttpPolicy>("/connect/sandbox-http");
  }
  configureHttp(
    app: string,
    name: string,
    capability: string,
    configuration: string,
    authorized?: true,
  ) {
    return this.request<ConnectIntegration>(
      `/connect/apps/${app}/integrations`,
      {
        name,
        mode: "http",
        capability,
        response: "{}",
        configuration,
        ...(authorized === true ? { authorized: true } : {}),
      },
    );
  }
  sandboxCredential(
    app: string,
    integration: string,
    reference: string,
    value: string | null,
  ) {
    return this.request<{ configured: boolean }>(
      `/connect/apps/${app}/integrations/${integration}/sandbox-credential`,
      { reference, value },
      "PUT",
    );
  }
  sandboxHttpTest(
    app: string,
    integration: string,
    request: SandboxHttpTestRequest,
  ) {
    return this.request<SandboxHttpTestResult>(
      `/connect/apps/${app}/integrations/${integration}/sandbox-test`,
      request,
    );
  }
  sandboxHttpTestResult(app: string, integration: string, test: string) {
    return this.request<SandboxHttpTestResult>(
      `/connect/apps/${app}/integrations/${integration}/sandbox-tests/${test}`,
    );
  }
  simulate(app: string, document: ExperienceDocument) {
    return this.request<SimulationResponse>(
      `/studio/apps/${app}/simulations`,
      this.document(document),
    );
  }
  simulation(app: string, id: string) {
    return this.request<SimulationResponse>(
      `/studio/apps/${app}/simulations/${id}`,
    );
  }
  input(
    app: string,
    simulation: SimulationResponse,
    revision: number,
    event: InputEvent,
    turn_id = crypto.randomUUID().replaceAll("-", ""),
  ) {
    return this.request<SimulationResponse>(
      `/studio/apps/${app}/simulations/${simulation.id}/input`,
      { event: canonicalJson(event, false), revision, turn_id },
    );
  }
  confirm(app: string, id: string, input_digest: string) {
    return this.request<SimulationResponse>(
      `/studio/apps/${app}/simulations/${id}/confirm`,
      { input_digest },
    );
  }
  execute(app: string, id: string) {
    return this.request<SimulationResponse>(
      `/studio/apps/${app}/simulations/${id}/execute`,
      {},
    );
  }
  bindUssd(app: string, version_id: string, service_key: string) {
    return this.request<ChannelBinding>(`/connect/apps/${app}/ussd-bindings`, {
      name: "Local USSD",
      version_id,
      service_key,
    });
  }
  ussd(app: string, request: UssdFields) {
    return this.request<UssdSessionResponse>(
      `/connect/apps/${app}/ussd-simulate`,
      request,
    );
  }
  ussdSession(app: string, id: string) {
    return this.request<{ id: string; version_id: string; view: string }>(
      `/connect/apps/${app}/ussd-sessions/${id}`,
    );
  }
  usage(app: string) {
    return this.request<ChannelUsage>(`/studio/apps/${app}/usage`);
  }
  bindings(app: string, offset = 0, cursor?: string) {
    return this.request<Page<ChannelBinding>>(
      `/connect/apps/${app}/bindings${cursor ? "?offset=" + offset + "&cursor=" + encodeURIComponent(cursor)
        : offset ? "?offset=" + offset : ""}`,
    );
  }
  sandboxTestRouting(app: string) {
    return this.request<SandboxTestRoutingSettings>(
      `/connect/apps/${app}/sandbox-test-routing`,
    );
  }
  saveSandboxTestRouting(
    app: string,
    binding: string,
    change: SandboxTestRoutingChange,
  ) {
    return this.request<ChannelBinding>(
      `/connect/apps/${app}/bindings/${binding}/sandbox-test-routing`,
      change,
      "PUT",
    );
  }
}

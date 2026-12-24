import * as http from "node:http";
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import {
  canonicalJson,
  digest,
  parseExperience,
  parseJson,
  type ControlIdentity,
  type ExperienceDefinition,
  type JsonObject,
  type StudioSimulation,
} from "@servinexa/contracts";
import type { ConversationView } from "../../apps/api/src/application/execution.js";
import { HttpCapabilityExecutor } from "../../apps/api/src/infrastructure/http-capabilities.js";
import { NativeChannelRuntime } from "../../apps/api/src/infrastructure/native-channel-runtime.js";
import { NonRetainingJournalValues } from "../../apps/api/src/infrastructure/non-retaining-journal.js";
import { nativeChannelContext } from "../../apps/api/src/infrastructure/native-channel-context.js";
import { rentTenantCapabilities } from "../../apps/api/src/integrations/rent-tenant/contracts.js";
import { rentTenantPhoneBindings } from "../../apps/api/src/integrations/rent-tenant/phone-bindings.js";
import {
  emptyLocalJournal,
  LocalInvocationJournal,
} from "../../scripts/hybrid/local-journal.js";

const key = new Uint8Array(32).fill(17);
const app = "a".repeat(32);
const phone = "+12025550123";
const spoofedPhone = "+12025550124";
const invitation = "owned_synthetic_invitation_".padEnd(43, "x");
const bearer = "owned-synthetic-bearer-not-a-real-credential";
const leaseInputs = { lease_id: "synthetic-lease" };
const chargeInputs = { ...leaseInputs, charge_id: "synthetic-charge" };
const pageInputs = { cursor: "", page_size: "3" };
const expectedInputs: Record<string, JsonObject> = {
  leases: pageInputs,
  enroll: { invitation_code: invitation },
  lease: leaseInputs,
  charges: { ...leaseInputs, ...pageInputs },
  charge: chargeInputs,
  payments: { ...chargeInputs, cursor: "", page_size: "1" },
  receipts: { ...leaseInputs, cursor: "", page_size: "1" },
  support: leaseInputs,
};
const capabilities = rentTenantCapabilities();
const enrollment = capabilities.find(
  (capability) => capability.id === "rent.tenant.enroll",
)!;
const actor: ControlIdentity = {
  actor_id: "channel.ussd.synthetic",
  tenant_id: "synthetic-tenant",
  role: "editor",
  development: false,
  production_allowed: true,
  session_expires_at: 600,
  native_ussd_configured: true,
};
const closes: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const close of closes.splice(0)) await close();
});

const outputs: Record<string, JsonObject> = {
  leases: {
    items: [{ label: "Synthetic rental", value: "synthetic-lease" }],
    next_cursor: "",
    cleared_code: "",
  },
  enroll: { result: "ok", cleared_code: "" },
  lease: {
    unit_label: "Synthetic unit",
    activation_status: "active",
    deposit_currency: "XAF",
    deposit_required_minor: "9007199254740993123456",
    deposit_paid_minor: "9007199254740993123455",
    deposit_balance_minor: "1",
    deposit_balance_display: "Synthetic balance",
  },
  charges: {
    items: [{ label: "Synthetic charge", value: "synthetic-charge" }],
    next_cursor: "",
  },
  charge: {
    period: "Synthetic period",
    currency: "XAF",
    amount_minor: "900719925474099313",
    paid_minor: "900719925474099312",
    balance_minor: "1",
    status: "unpaid",
    balance_display: "Synthetic balance",
    paid_display: "Synthetic paid amount",
  },
  payments: {
    payment_text: "Synthetic recorded payment",
    next_cursor: "",
    has_more: false,
  },
  receipts: {
    payment_text: "Synthetic receipt",
    next_cursor: "",
    has_more: false,
  },
  support: {
    contact_available: true,
    phone: "+12025550125",
    email: "landlord@example.invalid",
    whatsapp_url: "https://wa.me/12025550125",
  },
};

async function serverFixture() {
  const requests: {
    method: string;
    path: string;
    headers: http.IncomingHttpHeaders;
    body: unknown;
  }[] = [];
  const state = {
    disconnectEnrollment: false,
    supportStatus: 200,
    contactAvailable: true,
    activationStatus: "active",
    supportResponse: structuredClone(outputs.support!),
  };
  const server = http.createServer((request, response) => {
    const body: Buffer[] = [];
    request.on("data", (chunk: Buffer) => body.push(chunk));
    request.on("end", () => {
      requests.push({
        method: request.method!,
        path: request.url!,
        headers: request.headers,
        body: JSON.parse(Buffer.concat(body).toString()),
      });
      const operation = request.url!.split("/").at(-1)!;
      if (state.disconnectEnrollment && operation === "enroll") {
        request.socket.destroy();
        return;
      }
      if (operation === "support" && state.supportStatus !== 200) {
        response.writeHead(state.supportStatus, {
          "content-type": "application/json",
        });
        response.end(JSON.stringify({
          error: {
            code: state.supportStatus === 404 ? "NOT_FOUND" : "FORBIDDEN",
          },
        }));
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(
        operation === "support" && !state.contactAvailable
          ? { contact_available: false, phone: "", email: "", whatsapp_url: "" }
          : operation === "support"
            ? state.supportResponse
          : operation === "lease"
            ? { ...outputs.lease, activation_status: state.activationStatus }
            : outputs[operation],
      ));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  closes.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Owned synthetic server did not start");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    state,
  };
}

function workflow(name: string, spoof = false): ExperienceDefinition {
  const document = JSON.parse(
    readFileSync(
      new URL("../../demos/rent-service.studio.json", import.meta.url),
      "utf8",
    ),
  ) as { definition: string };
  const source = parseExperience(parseJson(document.definition));
  const action = Object.values(source.nodes).find(
    (node) =>
      node.type === "action" && node.capability === `rent.tenant.${name}`,
  );
  if (!action || action.type !== "action")
    throw new Error("Missing authored rental operation");
  const variables = Object.fromEntries(
    [
      ...new Set([
        ...Object.values(action.inputs),
        ...Object.values(action.outputs),
      ]),
    ].map((variable) => [
      variable,
      structuredClone(source.variables[variable]!),
    ]),
  );
  for (const [variable, value] of [
    ["lease_key", "synthetic-lease"],
    ["charge_key", "synthetic-charge"],
  ] as const) {
    if (variables[variable]) variables[variable]!.default = value;
  }
  if (spoof) {
    variables.workflow_phone = {
      type: "string",
      max_length: 32,
      sensitivity: "public",
      persistence: "conversation",
    };
  }
  return parseExperience({
    ...source,
    id: `synthetic.phone.${name}`,
    name: "Synthetic native phone operation",
    entry: "start",
    navigation: { history_return: false },
    variables,
    capability_refs: {
      [action.capability]: source.capability_refs[action.capability]!,
    },
    messages: {
      start: "Synthetic input",
      invoke: "Synthetic operation",
      done: "Synthetic complete",
      failed: "Synthetic unavailable",
    },
    nodes: {
      start:
        name === "enroll" || spoof
          ? {
              type: "collect",
              message: "start",
              variable: spoof ? "workflow_phone" : "invite_code",
              next: "invoke",
            }
          : {
              type: "menu",
              message: "start",
              choices: [
                { id: "1", label: "Synthetic continue", target: "invoke" },
              ],
            },
      invoke: {
        ...action,
        message: "invoke",
        success: "done",
        failure: "failed",
      },
      done: { type: "end", message: "done" },
      failed: { type: "end", message: "failed" },
    },
  });
}

function harness(
  server: Awaited<ReturnType<typeof serverFixture>>,
  name: string,
  spoof = false,
  phoneHeaders = true,
  channel: "ussd" | "whatsapp" = "ussd",
  options: { fullFlow?: boolean; support_enabled?: boolean; locale?: string } = {},
) {
  vi.stubEnv("NODE_ENV", "test");
  let durable = emptyLocalJournal();
  const journal = new LocalInvocationJournal(
    () => durable,
    (next) => {
      durable = next;
    },
  );
  const definition = options.fullFlow
    ? parseExperience(parseJson(JSON.parse(
        readFileSync(new URL("../../demos/rent-service.studio.json", import.meta.url), "utf8"),
      ).definition))
    : workflow(name, spoof);
  const support_enabled = options.support_enabled ?? name === "support";
  const capabilities = rentTenantCapabilities({ support_enabled });
  if (options.locale) definition.default_locale = options.locale;
  const simulation: StudioSimulation = {
    id: `synthetic-${name}`,
    actor_id: actor.actor_id,
    definition: canonicalJson(definition),
    capabilities: canonicalJson(capabilities),
    canvas: { positions: {}, names: {} },
    responses: {},
    context: {
      channel,
      user_id: "usr_" + "b".repeat(64),
      conversation_id: `synthetic-${name}`,
    },
  };
  const identity = {
    phone,
    conversation_id: simulation.context!.conversation_id,
  };
  const bindings = rentTenantPhoneBindings(
    {
      schema_version: 1,
      profile: "verified_phone",
      tenant_id: actor.tenant_id,
      application_id: app,
      revision: app + ".phone-r1",
      client_id: "existing-synthetic-client",
      landlord_reference: "approved-synthetic-landlord",
      tenant_issuer: "synthetic-issuer",
      credential_scope: "tenants:access",
      credential_reference: "CONNECTOR_EXISTING_RENT_TENANT",
      approval_ref: "synthetic-phone-approval",
      approved_at: 90,
      expires_at: 600,
      support_enabled,
      egress: {
        origin: server.origin,
        addresses: ["127.0.0.1"],
        local_fixture: true,
      },
    },
    100,
    true,
  );
  if (!phoneHeaders) for (const binding of bindings) binding.context_headers = {};
  const secrets = { resolve: vi.fn(() => bearer) };
  const clock = { now: 100 };
  const context = {
    channel,
    tenant_id: actor.tenant_id!,
    application_id: app,
    binding_id: "synthetic-binding",
    expires_at: 600,
    key,
  };
  const publication = async () => ({
    tenant_id: actor.tenant_id!,
    application_id: app,
    binding: {
      id: "synthetic-binding",
      name: "Synthetic native binding",
      channel,
      enabled: true,
      execution_mode: "production" as const,
      version_id: "synthetic-version",
    },
    version: {
      definition: simulation.definition,
      capabilities: simulation.capabilities,
      canvas: simulation.canvas,
      id: "synthetic-version",
      draft_id: "synthetic-draft",
      version: 1,
      fingerprint: "c".repeat(64),
      published_by: actor.actor_id,
      published_at: 90,
    },
  });
  const runtime = (privateValues?: NonRetainingJournalValues) =>
    new NativeChannelRuntime({
      channel,
      journal,
      key,
      clock: () => clock.now,
      publication,
      grants: capabilities.map((capability) => ({
        capability_id: capability.id,
        version: capability.contract_version,
        permission: "rent.tenant",
        risks: ["R0", "R1"],
      })),
      ...(privateValues ? {privateValues} : {}),
      verifiedPhoneCapabilities: bindings.filter(binding =>
        Object.values(binding.context_headers ?? {}).includes("verified_phone")).map(binding => binding.capability_digest),
      sensitiveInputs: [
        { capability_digest: digest(enrollment), fields: ["invitation_code"] },
      ],
      executor: (verified) =>
        new HttpCapabilityExecutor({
          capabilities,
          integrations: bindings,
          secrets,
          resultKey: key,
          enableNonproduction: true,
          clock: () => clock.now,
          verifiedContext: nativeChannelContext(context, verified),
        }),
    });
  const initialRuntime = runtime();
  const run = async (
    operation: Parameters<NativeChannelRuntime["run"]>[2],
    payload?: Parameters<NativeChannelRuntime["run"]>[3],
    verified: typeof identity | null = identity,
    instance = initialRuntime,
  ) =>
    parseJson(
      (
        await instance
          .forIdentity(verified ?? undefined)
          .run(actor, simulation, operation, payload)
      ).view,
    ) as unknown as ConversationView;
  const input = (view: ConversationView, event: object) =>
    run("input", {
      revision: view.revision,
      turn_id: `synthetic-turn-${view.revision}`,
      event: canonicalJson(event),
    });
  return {
    run,
    input,
    identity,
    runtime,
    initialRuntime,
    simulation,
    secrets,
    clock,
    context,
    snapshot: () => structuredClone(durable),
  };
}

function choose(
  f: ReturnType<typeof harness>,
  view: ConversationView,
  label: string,
) {
  const interaction = view.outcome.interaction;
  if (interaction.type !== "menu") throw new Error("Expected menu");
  const choice = interaction.choices.find((item) => item.label === label);
  if (!choice) throw new Error(`Missing choice: ${label}`);
  return f.input(view, { type: "selection", choice_id: choice.id });
}

async function openLandlordSupport(f: ReturnType<typeof harness>) {
  let view = await f.run("create");
  await choose(f, view, "My rentals");
  view = await f.run("execute");
  await choose(f, view, "Synthetic rental");
  view = await f.run("execute");
  const origin = view.outcome.state.current_node;
  await choose(f, view, "Contact my landlord");
  return { view: await f.run("execute"), origin };
}

it("preserves transient collected inputs across compatible runtime renewal without recoverable durable values", async () => {
  const server = await serverFixture();
  const f = harness(server, "enroll");
  const values = new NonRetainingJournalValues(key, () => f.clock.now);
  const first = f.runtime(values);
  const created = await f.run("create", undefined, f.identity, first);
  await f.run("input", {revision: created.revision, turn_id: "renewal-input",
    event: canonicalJson({type: "value", value: invitation})}, f.identity, first);
  const sent = server.requests.length;
  const renewed = f.runtime(values);
  const recovered = await f.run("get", undefined, f.identity, renewed);
  expect(canonicalJson(recovered.outcome.state)).toContain(invitation);
  expect(canonicalJson(f.snapshot())).not.toContain(invitation);
  expect(server.requests).toHaveLength(sent);
});

it("dispatches all seven native operations with exact POST mappings, versions and lossless string money", async () => {
  const server = await serverFixture();
  for (const capability of capabilities) {
    const name = capability.id.split(".").at(-1)!;
    const f = harness(server, name);
    let view = await f.run("create");
    view = await f.input(
      view,
      name === "enroll"
        ? { type: "value", value: invitation }
        : { type: "selection", choice_id: "1" },
    );
    if (name === "enroll") {
      expect(server.requests).toHaveLength(1);
      await f.run("confirm", {
        input_digest: view.outcome.state.pending!.request.input_digest,
      });
      expect(
        Object.values(f.snapshot().confirmations).some(
          (confirmation) => confirmation.consumed_at !== null,
        ),
      ).toBe(true);
    }
    view = await f.run("execute");
    expect(view.outcome.state.current_node).toBe("done");
    const request = server.requests.at(-1)!;
    expect(request.method).toBe("POST");
    expect(request.path).toBe(`/api/v1/tenant/operations/${name}`);
    expect(request.headers).toMatchObject({
      authorization: "Bearer " + bearer,
      "content-type": "application/json",
      "x-rent-operation-version": "1.0",
      "x-rent-contract-version": capability.contract_version,
      "x-rent-tenant-subject": phone,
    });
    expect(request.headers["x-rent-tenant-confirmation"]).toBe(
      name === "enroll" ? "confirmed" : undefined,
    );
    expect(request.headers["x-rent-tenant-admission"]).toBeUndefined();
    expect(Object.keys(request.body as object).sort()).toEqual(
      Object.keys(capability.inputs.properties).sort(),
    );
    expect(request.body).toEqual(expectedInputs[name]);
    for (const value of Object.values(request.body as object))
      expect(typeof value).toBe("string");
    for (const [field, value] of Object.entries(outputs[name]!)) {
      if (!field.endsWith("_minor")) continue;
      const variable = field;
      expect(view.outcome.state.values[variable]).toBe(value);
    }
    const snapshot = canonicalJson(f.snapshot());
    expect(snapshot).not.toContain(bearer);
    expect(snapshot).not.toContain(invitation);
    expect(snapshot).not.toContain(phone);
  }
  expect(server.requests).toHaveLength(7);
});

it("rejects absent and noncanonical identity without resolving credentials or dispatching", async () => {
  const server = await serverFixture();
  for (const candidate of [undefined, "", "12025550123", "+1 2025550123"]) {
    const f = harness(server, "enroll");
    await expect(
      f.run(
        "create",
        undefined,
        candidate === undefined ? null : { ...f.identity, phone: candidate },
      ),
    ).rejects.toThrow("VERIFIED_CHANNEL_IDENTITY_REQUIRED");
    expect(f.secrets.resolve).not.toHaveBeenCalled();
  }
  expect(server.requests).toHaveLength(0);
});

it.each(["ussd", "whatsapp"] as const)(
  "dispatches opt-in support as a verified %s read without confirmation",
  async (channel) => {
    const server = await serverFixture();
    const f = harness(server, "support", false, true, channel);
    await expect(f.run("create", undefined, null)).rejects.toThrow(
      "VERIFIED_CHANNEL_IDENTITY_REQUIRED",
    );
    expect(f.secrets.resolve).not.toHaveBeenCalled();
    let view = await f.run("create");
    await f.input(view, { type: "selection", choice_id: "1" });
    view = await f.run("execute");
    expect(view.outcome.state.current_node).toBe("done");
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]).toMatchObject({
      method: "POST",
      path: "/api/v1/tenant/operations/support",
      body: leaseInputs,
      headers: {
        "x-rent-tenant-subject": phone,
        "x-rent-operation-version": "1.0",
        "x-rent-contract-version": "1.1",
      },
    });
    expect(server.requests[0]!.headers["x-rent-tenant-confirmation"]).toBeUndefined();
    expect(canonicalJson(f.snapshot())).not.toContain(phone);
    expect(canonicalJson(f.snapshot())).not.toContain(bearer);
  },
);

it.each([403, 404])(
  "does not turn provider support denial (%s) into successful empty contacts",
  async (status) => {
    const server = await serverFixture();
    server.state.supportStatus = status;
    const f = harness(server, "support");
    let view = await f.run("create");
    await f.input(view, { type: "selection", choice_id: "1" });
    view = await f.run("execute");
    expect(view.outcome.state.current_node).toBe("failed");
    expect(server.requests).toHaveLength(1);
    expect(canonicalJson(view)).not.toContain("landlord@example.invalid");
  },
);

it("keeps unavailable published contacts a distinct successful support result", async () => {
  const server = await serverFixture();
  server.state.contactAvailable = false;
  const f = harness(server, "support");
  let view = await f.run("create");
  await f.input(view, { type: "selection", choice_id: "1" });
  view = await f.run("execute");
  expect(view.outcome.state.current_node).toBe("done");
  const action = workflow("support").nodes.invoke!;
  if (action.type !== "action") throw new Error("Missing support action");
  for (const [field, variable] of Object.entries(action.outputs)) {
    expect(view.outcome.state.values[variable]).toBe(
      field === "contact_available" ? false : "",
    );
  }
});

it.each([
  { contact_available: "true" },
  { phone: "1".repeat(17) },
  { email: "e".repeat(255) },
  { whatsapp_url: "w".repeat(65) },
])("rejects malformed or oversized provider support outputs (%j)", async (invalid) => {
  const server = await serverFixture();
  Object.assign(server.state.supportResponse, invalid);
  const f = harness(server, "support");
  let view = await f.run("create");
  await f.input(view, { type: "selection", choice_id: "1" });
  view = await f.run("execute");
  expect(view.outcome.state.current_node).toBe("failed");
  expect(server.requests).toHaveLength(1);
});

it("does not grant a support-bearing workflow an unapproved eighth operation", async () => {
  const server = await serverFixture();
  const f = harness(server, "support", false, true, "ussd", {
    support_enabled: false,
  });
  await expect(f.run("create")).rejects.toThrow();
  expect(f.secrets.resolve).not.toHaveBeenCalled();
  expect(server.requests).toHaveLength(0);
});

it.each([
  { activationStatus: "active", locale: "en" },
  { activationStatus: "deposit_required", locale: "en" },
  { activationStatus: "active", locale: "fr" },
  { activationStatus: "deposit_required", locale: "fr" },
])(
  "offers landlord contact, preserves authored locale/data and clears contacts on return (%j)",
  async ({ activationStatus, locale }) => {
    const server = await serverFixture();
    server.state.activationStatus = activationStatus;
    const f = harness(server, "support", false, true, "ussd", { fullFlow: true, locale });
    const opened = await openLandlordSupport(f);
    const origin = opened.origin;
    let view = opened.view;
    expect(view.outcome.interaction.message).toContain("landlord@example.invalid");
    expect(view.outcome.interaction.message).toContain("+12025550125");
    expect(view.outcome.interaction.message).toContain("https://wa.me/12025550125");
    expect(view.outcome.interaction.locale).toBe(locale);
    const callCount = server.requests.length;
    view = await choose(f, view, "Back to rental");
    expect(view.outcome.state.values).toMatchObject({
      support_phone: "",
      support_email: "",
      support_whatsapp_url: "",
      support_available: false,
    });
    view = await f.run("execute");
    expect(view.outcome.state.current_node).toBe(origin);
    expect(server.requests).toHaveLength(callCount + 1);
    expect(server.requests.map((request) => request.path)).toEqual([
      "/api/v1/tenant/operations/leases",
      "/api/v1/tenant/operations/lease",
      "/api/v1/tenant/operations/support",
      "/api/v1/tenant/operations/lease",
    ]);
  },
);

it.each([
  { contactAvailable: false, supportStatus: 200 },
  { contactAvailable: true, supportStatus: 403 },
])("renders a safe contact outcome with authored return navigation (%j)", async (state) => {
  const server = await serverFixture();
  Object.assign(server.state, state);
  const f = harness(server, "support", false, true, "ussd", { fullFlow: true });
  const opened = await openLandlordSupport(f);
  const origin = opened.origin;
  let view = opened.view;
  expect(view.outcome.interaction.message).not.toContain("landlord@example.invalid");
  expect(view.outcome.interaction.message).toMatch(
    state.supportStatus === 200 ? /not.*publish|no.*contact/i : /could not|cannot|unable|not available/i,
  );
  await choose(f, view, "Back to rental");
  view = await f.run("execute");
  expect(view.outcome.state.current_node).toBe(origin);
});

it.each([
  [true, false, false],
  [false, true, false],
  [false, false, true],
  [true, true, false],
  [true, false, true],
  [false, true, true],
  [true, true, true],
] as const)("renders independently published phone=%s email=%s WhatsApp=%s contacts", async (phone, email, whatsapp) => {
  const server = await serverFixture();
  const published = { phone, email, whatsapp_url: whatsapp };
  for (const [field, available] of Object.entries(published)) {
    if (!available) server.state.supportResponse[field] = "";
  }
  const f = harness(server, "support", false, true, "ussd", { fullFlow: true });
  const { view } = await openLandlordSupport(f);
  for (const [field, label] of [
    ["phone", "Phone:"],
    ["email", "Email:"],
    ["whatsapp_url", "WhatsApp:"],
  ]) {
    const value = server.state.supportResponse[field!];
    if (value) {
      expect(view.outcome.interaction.message).toContain(value);
      expect(view.outcome.interaction.message).toContain(label);
    } else {
      expect(view.outcome.interaction.message).not.toContain(label);
    }
  }
});

it.each(["ussd", "whatsapp"] as const)("requires verified %s identity for sensitive operations without phone headers", async channel => {
  const server = await serverFixture();
  const f = harness(server, "enroll", false, false, channel);
  await expect(f.run("create", undefined, null)).rejects.toThrow("VERIFIED_CHANNEL_IDENTITY_REQUIRED");
  expect(f.secrets.resolve).not.toHaveBeenCalled();
  expect(server.requests).toHaveLength(0);
  await expect(f.run("create")).resolves.toHaveProperty("outcome");
});

it("never substitutes a workflow-supplied phone for authenticated channel identity", async () => {
  const server = await serverFixture();
  const f = harness(server, "lease", true);
  await expect(f.run("create", undefined, null)).rejects.toThrow(
    "VERIFIED_CHANNEL_IDENTITY_REQUIRED",
  );
  expect(server.requests).toHaveLength(0);
  let view = await f.run("create");
  await f.input(view, { type: "value", value: spoofedPhone });
  view = await f.run("execute");
  expect(view.outcome.state.current_node).toBe("done");
  expect(server.requests).toHaveLength(1);
  expect(server.requests[0]!.headers["x-rent-tenant-subject"]).toBe(phone);
  expect(JSON.stringify(server.requests[0])).not.toContain(spoofedPhone);
});

it("does not call enrollment before durable confirmation or after cancellation", async () => {
  const server = await serverFixture();
  const f = harness(server, "enroll");
  let view = await f.run("create");
  view = await f.input(view, { type: "value", value: invitation });
  await expect(f.run("execute")).rejects.toThrow();
  await expect(
    f.run("confirm", {
      input_digest: "0".repeat(64),
    }),
  ).rejects.toThrow();
  await expect(
    f.input(view, { type: "confirmation", confirmed: true }),
  ).rejects.toThrow("CONFIRMATION_EVIDENCE_REQUIRED");
  expect(f.secrets.resolve).not.toHaveBeenCalled();
  view = await f.input(view, { type: "confirmation", confirmed: false });
  expect(view.outcome.state.current_node).toBe("failed");
  expect((await f.run("execute")).outcome.state.current_node).toBe("failed");
  expect(server.requests).toHaveLength(0);
  expect(canonicalJson(f.snapshot())).not.toContain(invitation);
});

it("does not redispatch an uncertain enrollment, including after a fresh runtime restart", async () => {
  const server = await serverFixture();
  server.state.disconnectEnrollment = true;
  const f = harness(server, "enroll");
  let view = await f.run("create");
  view = await f.input(view, { type: "value", value: invitation });
  await f.run("confirm", {
    input_digest: view.outcome.state.pending!.request.input_digest,
  });
  view = await f.run("execute");
  expect(view.invocation_status).toBe("unknown");
  expect(server.requests).toHaveLength(1);
  const invocation = Object.values(f.snapshot().invocations)[0]!;
  expect(invocation.status).toBe("unknown");
  expect(invocation.attempts).toBe(1);
  await expect(f.run("execute")).rejects.toThrow();
  await expect(
    f.run("execute", undefined, f.identity, f.runtime()),
  ).rejects.toThrow();
  expect(server.requests).toHaveLength(1);
  const snapshot = canonicalJson(f.snapshot());
  expect(snapshot).not.toContain(invitation);
  expect(snapshot).not.toContain(bearer);
  expect(snapshot).not.toContain(phone);
});

it("rechecks verified identity expiry after secret preparation and before durable dispatch", async () => {
  const server = await serverFixture();
  const f = harness(server, "lease");
  let view = await f.run("create");
  await f.input(view, { type: "selection", choice_id: "1" });
  f.context.expires_at = 110;
  f.secrets.resolve.mockImplementation(() => {
    f.clock.now = 111;
    return bearer;
  });
  view = await f.run("execute");
  expect(view.outcome.state.current_node).toBe("failed");
  expect(f.secrets.resolve).toHaveBeenCalledOnce();
  expect(server.requests).toHaveLength(0);
  const invocation = Object.values(f.snapshot().invocations)[0]!;
  expect(invocation.dispatch_started_at).toBeNull();
});

it("cannot reopen a pending invitation from persistent journal snapshots after restart", async () => {
  const server = await serverFixture();
  const f = harness(server, "enroll");
  const initial = await f.run("create");
  const pending = await f.input(initial, { type: "value", value: invitation });
  expect(pending.outcome.state.values.invite_code).toBe(invitation);
  expect(canonicalJson(f.snapshot())).not.toContain(invitation);
  await expect(
    f.run("get", undefined, f.identity, f.runtime()),
  ).rejects.toThrow("PRIVATE_INPUT_EXPIRED");
  expect(canonicalJson(f.snapshot())).not.toContain(invitation);
  expect(server.requests).toHaveLength(0);
  expect(f.secrets.resolve).not.toHaveBeenCalled();
});

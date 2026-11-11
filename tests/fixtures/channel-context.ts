import type {
  CapabilityVersion,
  ExperienceDefinition,
  ChannelContext,
} from "@servinexa/contracts";

export const contextCapability: CapabilityVersion = {
  id: "fixture.context",
  contract_version: "1.0",
  inputs: {
    type: "object",
    properties: {
      channel: { type: "string", minLength: 1, maxLength: 128 },
      user: { type: "string", minLength: 1, maxLength: 128 },
      conversation: { type: "string", minLength: 1, maxLength: 128 },
    },
    required: ["channel", "user", "conversation"],
    additionalProperties: false,
  },
  outputs: {
    type: "object",
    properties: { reference: { type: "string", maxLength: 128 } },
    required: ["reference"],
    additionalProperties: false,
  },
  execution: {
    kind: "http",
    integration_revision: "fixture.context",
    method: "POST",
    path: "/context",
  },
  policy: { effect: "read", risk: "R0", confirmation_required: false },
};

export const contextExperience: ExperienceDefinition = {
  navigation: { history_return: false },
  schema_version: "1.1",
  id: "fixture.context",
  name: "Context fixture",
  entry: "start",
  default_locale: "en",
  messages: {
    start: "Sandbox menu.",
    call: "Checking context.",
    end: "Sandbox response.",
    failed: "Sandbox failed.",
  },
  variables: {
    reference: {
      type: "string",
      max_length: 128,
      sensitivity: "internal",
      persistence: "conversation",
    },
  },
  capability_refs: {
    context: {
      id: contextCapability.id,
      version: contextCapability.contract_version,
    },
  },
  nodes: {
    start: {
      type: "menu",
      message: "start",
      choices: [{ id: "1", label: "Check context", target: "call" }],
    },
    call: {
      type: "action",
      message: "call",
      capability: "context",
      inputs: {
        channel: "context.channel",
        user: "context.user_id",
        conversation: "context.conversation_id",
      },
      outputs: { reference: "reference" },
      success: "end",
      failure: "failed",
      authorization: { permission: "fixture.context" },
      confirmation_required: false,
    },
    end: { type: "end", message: "end", display: ["reference"] },
    failed: { type: "end", message: "failed" },
  },
};

export const fixtureChannelContext: ChannelContext = {
  channel: "ussd",
  user_id: "usr_" + "a".repeat(64),
  conversation_id: "conversation.1",
};

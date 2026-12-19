import { Type, type Static } from "@sinclair/typebox";
import type { Numeric, Scalar } from "./json.js";

const options = { additionalProperties: false } as const;
export const IdentifierSchema = Type.String({
  pattern: "^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$(?![\\s\\S])",
  maxLength: 64,
});
export const VersionSchema = Type.String({
  pattern: "^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$(?![\\s\\S])",
  maxLength: 16,
});
export const DigestSchema = Type.String({
  pattern: "^[a-f0-9]{64}$",
  maxLength: 64,
});
const Text = (limit: number) => Type.String({ maxLength: limit });
const NumericSchema = Type.Unsafe<Numeric>({ type: "number" });
export const ScalarValueSchema = Type.Unsafe<Scalar>({
  anyOf: [Text(4096), Type.Number(), Type.Boolean()],
});
const Bound = Type.Optional(NumericSchema);
const Length = Type.Optional(Type.Integer({ minimum: 0, maximum: 4096 }));
export const ScalarSchemaModel = Type.Object(
  {
    type: Type.Union([
      Type.Literal("string"),
      Type.Literal("integer"),
      Type.Literal("number"),
      Type.Literal("boolean"),
    ]),
    enum: Type.Optional(
      Type.Array(ScalarValueSchema, { minItems: 1, maxItems: 64 }),
    ),
    minLength: Type.Optional(Type.Integer({ minimum: 0 })),
    maxLength: Length,
    minimum: Bound,
    maximum: Bound,
  },
  options,
);
export type ScalarSchema = Static<typeof ScalarSchemaModel>;
export const ObjectSchemaModel = Type.Object(
  {
    type: Type.Literal("object"),
    properties: Type.Record(IdentifierSchema, ScalarSchemaModel, {
      maxProperties: 32,
      additionalProperties: false,
    }),
    required: Type.Array(IdentifierSchema, { maxItems: 32 }),
    additionalProperties: Type.Literal(false),
    $schema: Type.Optional(
      Type.Literal("https://json-schema.org/draft/2020-12/schema"),
    ),
  },
  options,
);
export type ObjectSchema = Static<typeof ObjectSchemaModel>;
export const ArraySchemaModel = Type.Object(
  {
    type: Type.Literal("array"),
    items: Type.Union([ScalarSchemaModel, ObjectSchemaModel]),
    minItems: Type.Optional(Type.Integer({ minimum: 0, maximum: 32 })),
    maxItems: Type.Integer({ minimum: 0, maximum: 32 }),
  },
  options,
);
export type ArraySchema = Static<typeof ArraySchemaModel>;
export type ValueSchema = ScalarSchema | ArraySchema;
export type FlowValue = Scalar | Scalar[] | Record<string, Scalar>[];
export const FlowValueSchema = Type.Union([
  ScalarValueSchema,
  Type.Array(ScalarValueSchema, { maxItems: 32 }),
  Type.Array(
    Type.Record(IdentifierSchema, ScalarValueSchema, {
      maxProperties: 32,
      additionalProperties: false,
    }),
    { maxItems: 32 },
  ),
]);
export const ResponseObjectSchemaModel = Type.Object(
  {
    ...ObjectSchemaModel.properties,
    properties: Type.Record(
      IdentifierSchema,
      Type.Union([ScalarSchemaModel, ArraySchemaModel]),
      {
        maxProperties: 32,
        additionalProperties: false,
      },
    ),
  },
  options,
);
export type ResponseObjectSchema = Static<typeof ResponseObjectSchemaModel>;
export const CapabilityReferenceSchema = Type.Object(
  { id: IdentifierSchema, version: VersionSchema },
  options,
);
export type CapabilityReference = Static<typeof CapabilityReferenceSchema>;
export const CapabilityPolicySchema = Type.Object(
  {
    effect: Type.Union([Type.Literal("read"), Type.Literal("write")]),
    risk: Type.Union(
      ["R0", "R1", "R2", "R3"].map((value) =>
        Type.Literal(value as "R0" | "R1" | "R2" | "R3"),
      ),
    ),
    confirmation_required: Type.Boolean(),
  },
  options,
);
export const CapabilitySchema = Type.Object(
  {
    id: IdentifierSchema,
    contract_version: VersionSchema,
    inputs: ObjectSchemaModel,
    outputs: ResponseObjectSchemaModel,
    execution: Type.Union([
      Type.Object(
        {
          kind: Type.Literal("http"),
          integration_revision: IdentifierSchema,
          method: Type.Union(
            (
              [
                "GET",
                "POST",
                "PUT",
                "PATCH",
                "DELETE",
                "HEAD",
                "OPTIONS",
              ] as const
            ).map((method) => Type.Literal(method)),
          ),
          path: Type.String({ minLength: 1, maxLength: 2048 }),
        },
        options,
      ),
      Type.Object(
        {
          kind: Type.Literal("generic_operation"),
          operation_id: IdentifierSchema,
          operation_version: VersionSchema,
        },
        options,
      ),
    ]),
    policy: CapabilityPolicySchema,
    description: Type.Optional(Text(500)),
  },
  options,
);
export type CapabilityVersion = Static<typeof CapabilitySchema>;
export type CapabilityPolicy = Static<typeof CapabilityPolicySchema>;

const ScalarVariableSchema = Type.Object(
  {
    type: ScalarSchemaModel.properties.type,
    sensitivity: Type.Union(
      ["public", "internal", "sensitive"].map((value) =>
        Type.Literal(value as "public" | "internal" | "sensitive"),
      ),
    ),
    persistence: Type.Literal("conversation"),
    default: Type.Optional(ScalarValueSchema),
    enum: ScalarSchemaModel.properties.enum,
    min_length: Type.Optional(Type.Integer({ minimum: 0 })),
    max_length: Length,
    minimum: Bound,
    maximum: Bound,
  },
  options,
);
export const VariableSchema = Type.Union([
  ScalarVariableSchema,
  Type.Object(
    {
      type: Type.Literal("array"),
      items: ArraySchemaModel.properties.items,
      min_items: ArraySchemaModel.properties.minItems,
      max_items: ArraySchemaModel.properties.maxItems,
      sensitivity: ScalarVariableSchema.properties.sensitivity,
      persistence: Type.Literal("conversation"),
      default: Type.Optional(
        Type.Union([
          Type.Array(ScalarValueSchema, { maxItems: 32 }),
          Type.Array(
            Type.Record(IdentifierSchema, ScalarValueSchema, {
              maxProperties: 32,
              additionalProperties: false,
            }),
            { maxItems: 32 },
          ),
        ]),
      ),
    },
    options,
  ),
]);
export type VariableDefinition = Static<typeof VariableSchema>;
export const CollectValidationSchema = Type.Object(
  {
    min_length: Type.Optional(Type.Integer({ minimum: 0 })),
    max_length: Length,
    minimum: Bound,
    maximum: Bound,
  },
  options,
);
export type CollectValidation = Static<typeof CollectValidationSchema>;
const NodeNavigationSchema = Type.Object(
  {
    history_return: Type.Optional(Type.Boolean()),
    main_menu_return: Type.Optional(Type.Boolean()),
    goodbye: Type.Optional(Type.Boolean()),
  },
  options,
);
export const MenuNodeSchema = Type.Object(
  {
    type: Type.Literal("menu"),
    message: IdentifierSchema,
    navigation: Type.Optional(NodeNavigationSchema),
    list: Type.Optional(
      Type.Object(
        {
          variable: IdentifierSchema,
          selected_variable: IdentifierSchema,
          target: IdentifierSchema,
          empty_target: IdentifierSchema,
          label_field: Type.Optional(IdentifierSchema),
          value_field: Type.Optional(IdentifierSchema),
        },
        options,
      ),
    ),
    choices: Type.Array(
      Type.Object(
        {
          id: IdentifierSchema,
          label: Text(120),
          enabled: Type.Optional(Type.Boolean()),
          target: Type.Optional(IdentifierSchema),
          assign: Type.Optional(
            Type.Record(IdentifierSchema, ScalarValueSchema, {
              maxProperties: 64,
              additionalProperties: false,
            }),
          ),
          assign_from: Type.Optional(
            Type.Record(IdentifierSchema, IdentifierSchema, {
              maxProperties: 64,
              additionalProperties: false,
            }),
          ),
          when: Type.Optional(
            Type.Object(
              { variable: IdentifierSchema, equals: ScalarValueSchema },
              options,
            ),
          ),
        },
        options,
      ),
      { maxItems: 32 },
    ),
  },
  options,
);
export const CollectNodeSchema = Type.Object(
  {
    type: Type.Literal("collect"),
    message: IdentifierSchema,
    variable: IdentifierSchema,
    next: IdentifierSchema,
    validation: Type.Optional(CollectValidationSchema),
    navigation: Type.Optional(NodeNavigationSchema),
  },
  options,
);
export const DecisionNodeSchema = Type.Object(
  {
    type: Type.Literal("decision"),
    cases: Type.Array(
      Type.Object(
        {
          variable: IdentifierSchema,
          operator: Type.Literal("equals"),
          value: ScalarValueSchema,
          target: IdentifierSchema,
        },
        options,
      ),
      { maxItems: 32 },
    ),
    default: IdentifierSchema,
  },
  options,
);
export const EndNodeSchema = Type.Object(
  {
    type: Type.Literal("end"),
    message: IdentifierSchema,
    display: Type.Optional(Type.Array(IdentifierSchema, { maxItems: 64 })),
  },
  options,
);
export const ActionNodeSchema = Type.Object(
  {
    type: Type.Literal("action"),
    message: IdentifierSchema,
    capability: IdentifierSchema,
    inputs: Type.Record(IdentifierSchema, IdentifierSchema, {
      maxProperties: 32,
      additionalProperties: false,
    }),
    outputs: Type.Record(IdentifierSchema, IdentifierSchema, {
      maxProperties: 32,
      additionalProperties: false,
    }),
    success: IdentifierSchema,
    failure: IdentifierSchema,
    routing: Type.Optional(
      Type.Object(
        {
          output: IdentifierSchema,
          targets: Type.Record(IdentifierSchema, IdentifierSchema, {
            minProperties: 1,
            maxProperties: 32,
            additionalProperties: false,
          }),
        },
        options,
      ),
    ),
    authorization: Type.Object({ permission: IdentifierSchema }, options),
    confirmation_required: Type.Boolean(),
  },
  options,
);
export type MenuNode = Static<typeof MenuNodeSchema>;
export type CollectNode = Static<typeof CollectNodeSchema>;
export type DecisionNode = Static<typeof DecisionNodeSchema>;
export type EndNode = Static<typeof EndNodeSchema>;
export type ActionNode = Static<typeof ActionNodeSchema>;
export const NodeSchema = Type.Union([
  MenuNodeSchema,
  CollectNodeSchema,
  DecisionNodeSchema,
  EndNodeSchema,
  ActionNodeSchema,
]);
export type ExperienceNode = Static<typeof NodeSchema>;
export const ExperienceSchema = Type.Object(
  {
    schema_version: Type.Union([
      Type.Literal("1.0"),
      Type.Literal("1.1"),
      Type.Literal("1.2"),
      Type.Literal("1.3"),
    ]),
    id: IdentifierSchema,
    name: Text(120),
    entry: IdentifierSchema,
    default_locale: Text(32),
    messages: Type.Record(IdentifierSchema, Text(4096), {
      maxProperties: 256,
      additionalProperties: false,
    }),
    nodes: Type.Record(IdentifierSchema, NodeSchema, {
      minProperties: 1,
      maxProperties: 128,
      additionalProperties: false,
    }),
    variables: Type.Optional(
      Type.Record(IdentifierSchema, VariableSchema, {
        maxProperties: 64,
        additionalProperties: false,
      }),
    ),
    capability_refs: Type.Optional(
      Type.Record(IdentifierSchema, CapabilityReferenceSchema, {
        maxProperties: 64,
        additionalProperties: false,
      }),
    ),
    navigation: Type.Optional(
      Type.Object(
        {
          history_return: Type.Optional(Type.Boolean()),
          main_menu_return: Type.Optional(Type.Boolean()),
          goodbye_enabled: Type.Optional(Type.Boolean()),
          goodbye_target: Type.Optional(IdentifierSchema),
        },
        options,
      ),
    ),
  },
  options,
);
export type ExperienceDefinition = Omit<
  Static<typeof ExperienceSchema>,
  "variables" | "capability_refs" | "navigation"
> & {
  variables: Record<string, VariableDefinition>;
  capability_refs: Record<string, CapabilityReference>;
  navigation: {
    history_return: boolean;
    main_menu_return?: boolean;
    goodbye_enabled?: boolean;
    goodbye_target?: string;
  };
};
export function supportsHistory(schemaVersion: string): boolean {
  return schemaVersion === "1.2" || schemaVersion === "1.3";
}

export const InvocationRequestSchema = Type.Object(
  {
    invocation_id: DigestSchema,
    execution_id: IdentifierSchema,
    definition_digest: DigestSchema,
    node_id: IdentifierSchema,
    ordinal: Type.Integer({ minimum: 0, maximum: 1024 }),
    capability: CapabilityReferenceSchema,
    capability_digest: DigestSchema,
    inputs: Type.Record(IdentifierSchema, ScalarValueSchema, {
      maxProperties: 32,
      additionalProperties: false,
    }),
    input_digest: DigestSchema,
    permission: IdentifierSchema,
    policy: CapabilityPolicySchema,
    confirmed: Type.Boolean(),
    max_attempts: Type.Optional(Type.Integer({ minimum: 1, maximum: 1 })),
  },
  options,
);
export type InvocationRequest = Omit<
  Static<typeof InvocationRequestSchema>,
  "max_attempts"
> & { max_attempts: 1 };
export const InvocationResultSchema = Type.Object(
  {
    invocation_id: DigestSchema,
    input_digest: DigestSchema,
    capability_digest: DigestSchema,
    status: Type.Union(
      ["succeeded", "failed", "pending", "unknown"].map((value) =>
        Type.Literal(value as "succeeded" | "failed" | "pending" | "unknown"),
      ),
    ),
    outputs: Type.Optional(
      Type.Record(IdentifierSchema, FlowValueSchema, {
        maxProperties: 32,
        additionalProperties: false,
      }),
    ),
    error_code: Type.Optional(IdentifierSchema),
    signature: DigestSchema,
  },
  options,
);
export type InvocationResult = Omit<
  Static<typeof InvocationResultSchema>,
  "outputs"
> & { outputs: Record<string, FlowValue> };
export const PendingSchema = Type.Object(
  {
    request: InvocationRequestSchema,
    uncertain: Type.Optional(Type.Boolean()),
  },
  options,
);
export type PendingInvocation = {
  request: InvocationRequest;
  uncertain: boolean;
};
export const ChannelContextSchema = Type.Object(
  {
    channel: Type.Union([
      Type.Literal("ussd"),
      Type.Literal("whatsapp"),
      Type.Literal("web_chat"),
      Type.Literal("simulator"),
    ]),
    user_id: Type.String({ minLength: 1, maxLength: 128 }),
    conversation_id: IdentifierSchema,
  },
  options,
);
export type ChannelContext = Static<typeof ChannelContextSchema>;

export const StateSchema = Type.Object(
  {
    state_version: Type.Optional(
      Type.Union([Type.Literal("1.0"), Type.Literal("1.1")]),
    ),
    experience_id: IdentifierSchema,
    schema_version: Type.Union([
      Type.Literal("1.0"),
      Type.Literal("1.1"),
      Type.Literal("1.2"),
      Type.Literal("1.3"),
    ]),
    definition_digest: DigestSchema,
    current_node: IdentifierSchema,
    context: Type.Optional(ChannelContextSchema),
    history: Type.Optional(Type.Array(IdentifierSchema, { maxItems: 128 })),
    menu_snapshots: Type.Optional(
      Type.Record(
        IdentifierSchema,
        Type.Object(
          {
            message: Text(4096),
            choices: Type.Array(
              Type.Object(
                {
                  id: IdentifierSchema,
                  label: Text(120),
                  value: ScalarValueSchema,
                },
                options,
              ),
              { maxItems: 32 },
            ),
          },
          options,
        ),
        { maxProperties: 128, additionalProperties: false },
      ),
    ),
    values: Type.Optional(
      Type.Record(IdentifierSchema, FlowValueSchema, {
        maxProperties: 64,
        additionalProperties: false,
      }),
    ),
    completed: Type.Optional(Type.Boolean()),
    expected_input: Type.Union(
      ["menu", "collect", "none", "confirmation", "pending"].map((value) =>
        Type.Literal(
          value as "menu" | "collect" | "none" | "confirmation" | "pending",
        ),
      ),
    ),
    transition_count: Type.Optional(
      Type.Integer({ minimum: 0, maximum: 1024 }),
    ),
    execution_id: Type.Optional(IdentifierSchema),
    pending: Type.Optional(PendingSchema),
    receipts: Type.Optional(
      Type.Record(DigestSchema, DigestSchema, {
        maxProperties: 1024,
        additionalProperties: false,
      }),
    ),
  },
  options,
);
export type ExecutionState = Omit<
  Static<typeof StateSchema>,
  "state_version" | "values" | "completed" | "transition_count" | "pending"
> & {
  state_version: "1.0" | "1.1";
  values: Record<string, FlowValue>;
  completed: boolean;
  transition_count: number;
  pending?: PendingInvocation;
};
export const InputSchema = Type.Union([
  Type.Object(
    {
      type: Type.Optional(Type.Literal("selection")),
      choice_id: IdentifierSchema,
    },
    options,
  ),
  Type.Object(
    { type: Type.Optional(Type.Literal("value")), value: ScalarValueSchema },
    options,
  ),
  Type.Object(
    {
      type: Type.Optional(Type.Literal("confirmation")),
      confirmed: Type.Boolean(),
    },
    options,
  ),
]);
export type InputEvent =
  | { type: "selection"; choice_id: string }
  | { type: "value"; value: Scalar }
  | { type: "confirmation"; confirmed: boolean };

const InteractionBase = {
  node_id: IdentifierSchema,
  message: Text(4096),
  locale: Text(32),
};
export const InteractionSchema = Type.Union([
  Type.Object(
    {
      ...InteractionBase,
      type: Type.Literal("menu"),
      choices: Type.Array(
        Type.Object(
          {
            id: IdentifierSchema,
            label: Text(120),
            enabled: Type.Boolean(),
            navigation: Type.Optional(Type.Boolean()),
          },
          options,
        ),
        { maxItems: 32 },
      ),
    },
    options,
  ),
  Type.Object(
    {
      ...InteractionBase,
      type: Type.Literal("collect"),
      variable: IdentifierSchema,
      input_schema: ScalarSchemaModel,
    },
    options,
  ),
  Type.Object(
    {
      ...InteractionBase,
      type: Type.Literal("end"),
      data: Type.Optional(
        Type.Record(IdentifierSchema, ScalarValueSchema, {
          maxProperties: 64,
          additionalProperties: false,
        }),
      ),
    },
    options,
  ),
  Type.Object(
    {
      ...InteractionBase,
      type: Type.Union([Type.Literal("confirmation"), Type.Literal("pending")]),
      capability: IdentifierSchema,
    },
    options,
  ),
]);
export const TransitionErrorSchema = Type.Object(
  {
    category: Type.Union([
      Type.Literal("validation"),
      Type.Literal("execution"),
    ]),
    code: Type.Union(
      (
        [
          "invalid_state",
          "definition_mismatch",
          "invalid_input",
          "input_not_expected",
          "invalid_choice",
          "invalid_value",
          "missing_variable",
          "automatic_transition_limit",
          "transition_limit",
          "state_limit",
          "invalid_action_inputs",
          "invalid_result",
          "unauthenticated_result",
          "stale_result",
        ] as const
      ).map((value) => Type.Literal(value)),
    ),
    message: Text(240),
    node_id: Type.Optional(IdentifierSchema),
    variable: Type.Optional(IdentifierSchema),
  },
  options,
);
export const OutcomeSchema = Type.Object(
  {
    status: Type.Union([
      Type.Literal("waiting"),
      Type.Literal("completed"),
      Type.Literal("error"),
      Type.Literal("pending"),
    ]),
    state: Type.Optional(StateSchema),
    interaction: Type.Optional(InteractionSchema),
    error: Type.Optional(TransitionErrorSchema),
    invocation: Type.Optional(InvocationRequestSchema),
  },
  options,
);
export type Interaction = Static<typeof InteractionSchema>;
export type TransitionError = Static<typeof TransitionErrorSchema>;
export type ContractOutcome = Omit<
  Static<typeof OutcomeSchema>,
  "state" | "invocation"
> & {
  state?: ExecutionState;
  invocation?: InvocationRequest;
};

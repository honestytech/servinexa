"""Bounded internal experience contracts, not a complete publication format.

Schema 1.0 supports four pure node types; 1.1 adds typed capability actions and
explicit output display. Authorization and execution belong outside this module.
"""

from typing import Annotated, Literal

from pydantic import Field, StrictBool, StrictInt, StrictStr, model_validator

from ussd_app.domain.capabilities import (
    CapabilityReference,
    ContractDocument,
    ContractModel,
    Identifier,
    Numeric,
    Scalar,
    ScalarSchema,
    ScalarType,
)


class VariableDefinition(ContractModel):
    type: ScalarType
    sensitivity: Literal["public", "internal", "sensitive"]
    persistence: Literal["conversation"]
    default: Scalar | None = None
    enum: list[Scalar] | None = Field(default=None, min_length=1, max_length=64)
    min_length: StrictInt | None = Field(default=None, ge=0)
    max_length: StrictInt | None = Field(default=None, ge=0, le=4096)
    minimum: Numeric | None = None
    maximum: Numeric | None = None

    def scalar_schema(self) -> ScalarSchema:
        data = {"type": self.type}
        for name, alias in (
            ("enum", "enum"),
            ("min_length", "minLength"),
            ("max_length", "maxLength"),
            ("minimum", "minimum"),
            ("maximum", "maximum"),
        ):
            value = getattr(self, name)
            if value is not None:
                data[alias] = value
        return ScalarSchema.model_validate(data)

    @model_validator(mode="after")
    def bounded_default(self):
        schema = self.scalar_schema()
        if "default" in self.model_fields_set:
            schema.validate_value(self.default)
        return self


class CollectValidation(ContractModel):
    min_length: StrictInt | None = Field(default=None, ge=0)
    max_length: StrictInt | None = Field(default=None, ge=0, le=4096)
    minimum: Numeric | None = None
    maximum: Numeric | None = None

    def validate_narrowing(self, variable: VariableDefinition) -> None:
        overrides = self.model_dump(exclude_none=True)
        if variable.type == "string":
            if set(overrides) - {"min_length", "max_length"}:
                raise ValueError("String collect overrides require length bounds")
            if self.min_length is not None and self.min_length < (
                variable.min_length or 0
            ):
                raise ValueError("Collect minimum length cannot widen the variable")
            if self.max_length is not None and self.max_length > variable.max_length:
                raise ValueError("Collect maximum length cannot widen the variable")
        elif variable.type in ("integer", "number"):
            if set(overrides) - {"minimum", "maximum"}:
                raise ValueError("Numeric collect overrides require numeric bounds")
            if self.minimum is not None and self.minimum < variable.minimum:
                raise ValueError("Collect minimum cannot widen the variable")
            if self.maximum is not None and self.maximum > variable.maximum:
                raise ValueError("Collect maximum cannot widen the variable")
        elif overrides:
            raise ValueError("Boolean collect cannot override bounds")
        schema_data = variable.scalar_schema().model_dump(
            by_alias=True, exclude_none=True
        )
        schema_data.pop("enum", None)
        for name, value in overrides.items():
            schema_data[
                {"min_length": "minLength", "max_length": "maxLength"}.get(name, name)
            ] = value
        narrowed = ScalarSchema.model_validate(schema_data)
        if variable.enum is not None:
            for value in variable.enum:
                try:
                    narrowed.validate_value(value)
                except ValueError:
                    continue
                break
            else:
                raise ValueError("Collect bounds exclude every declared enum member")


class MenuChoice(ContractModel):
    id: Identifier
    label: StrictStr = Field(max_length=120)
    enabled: StrictBool = True
    target: Identifier | None = None

    @model_validator(mode="after")
    def executable_target(self):
        if self.enabled and self.target is None:
            raise ValueError("Enabled choices require a target")
        if not self.enabled and self.target is not None:
            raise ValueError("Disabled choices cannot have an executable target")
        return self


class MenuNode(ContractModel):
    type: Literal["menu"]
    message: Identifier
    choices: list[MenuChoice] = Field(max_length=32)

    @model_validator(mode="after")
    def unique_choices(self):
        ids = [choice.id for choice in self.choices]
        if len(set(ids)) != len(ids):
            raise ValueError("Choice IDs must be unique within a menu")
        return self


class CollectNode(ContractModel):
    type: Literal["collect"]
    message: Identifier
    variable: Identifier
    next: Identifier
    validation: CollectValidation | None = None


class DecisionCase(ContractModel):
    variable: Identifier
    operator: Literal["equals"]
    value: Scalar
    target: Identifier


class DecisionNode(ContractModel):
    type: Literal["decision"]
    cases: list[DecisionCase] = Field(max_length=32)
    default: Identifier


class EndNode(ContractModel):
    type: Literal["end"]
    message: Identifier
    display: list[Identifier] | None = Field(default=None, max_length=64)


class ActionAuthorization(ContractModel):
    permission: Identifier


class ActionNode(ContractModel):
    type: Literal["action"]
    message: Identifier
    capability: Identifier
    inputs: dict[Identifier, Identifier] = Field(max_length=32)
    outputs: dict[Identifier, Identifier] = Field(max_length=32)
    success: Identifier
    failure: Identifier
    authorization: ActionAuthorization
    confirmation_required: StrictBool

    @model_validator(mode="after")
    def unique_output_targets(self):
        if len(set(self.outputs.values())) != len(self.outputs):
            raise ValueError("Action output targets must be unique")
        return self


ExperienceNode = Annotated[
    MenuNode | CollectNode | DecisionNode | EndNode | ActionNode,
    Field(discriminator="type"),
]


class NavigationPolicy(ContractModel):
    history_return: Literal[False] = False

    @model_validator(mode="before")
    @classmethod
    def only_disabled_history(cls, value):
        if (
            isinstance(value, dict)
            and "history_return" in value
            and type(value["history_return"]) is not bool
        ):
            raise ValueError("history_return must be the boolean false")
        return value


class ExperienceDefinition(ContractDocument):
    schema_version: Literal["1.0", "1.1"]
    id: Identifier
    name: StrictStr = Field(max_length=120)
    entry: Identifier
    default_locale: StrictStr = Field(max_length=32)
    messages: dict[Identifier, Annotated[StrictStr, Field(max_length=4096)]] = Field(
        max_length=256
    )
    nodes: dict[Identifier, ExperienceNode] = Field(min_length=1, max_length=128)
    variables: dict[Identifier, VariableDefinition] = Field(
        default_factory=dict, max_length=64
    )
    capability_refs: dict[Identifier, CapabilityReference] = Field(
        default_factory=dict, max_length=64
    )
    navigation: NavigationPolicy = Field(default_factory=NavigationPolicy)

    @model_validator(mode="after")
    def valid_graph(self):
        if self.entry not in self.nodes:
            raise ValueError("Entry must reference a declared node")
        edges = {}
        for node_id, node in self.nodes.items():
            if isinstance(node, (MenuNode, CollectNode, EndNode, ActionNode)):
                if node.message not in self.messages:
                    raise ValueError("Node message must reference a declared message")
            if isinstance(node, MenuNode):
                targets = [choice.target for choice in node.choices if choice.enabled]
            elif isinstance(node, CollectNode):
                if node.variable not in self.variables:
                    raise ValueError("Collect variable must be declared")
                if node.validation is not None:
                    node.validation.validate_narrowing(self.variables[node.variable])
                targets = [node.next]
            elif isinstance(node, DecisionNode):
                for case in node.cases:
                    if case.variable not in self.variables:
                        raise ValueError("Decision variable must be declared")
                    self.variables[case.variable].scalar_schema().validate_value(
                        case.value
                    )
                targets = [case.target for case in node.cases] + [node.default]
            elif isinstance(node, ActionNode):
                if self.schema_version != "1.1":
                    raise ValueError("Actions require explicit schema version 1.1")
                if node.capability not in self.capability_refs:
                    raise ValueError(
                        "Action requires an exact declared capability alias"
                    )
                if any(
                    value not in self.variables
                    for value in (*node.inputs.values(), *node.outputs.values())
                ):
                    raise ValueError("Action mappings require declared variables")
                targets = [node.success, node.failure]
            else:
                targets = []
                if node.display is not None:
                    if self.schema_version != "1.1":
                        raise ValueError("Display mappings require schema version 1.1")
                    if len(set(node.display)) != len(node.display) or any(
                        key not in self.variables for key in node.display
                    ):
                        raise ValueError(
                            "Display variables must be unique and declared"
                        )
                    if any(
                        self.variables[key].sensitivity == "sensitive"
                        for key in node.display
                    ):
                        raise ValueError("Sensitive variables cannot be displayed")
            if any(target not in self.nodes for target in targets):
                raise ValueError("Transitions must reference declared nodes")
            edges[node_id] = targets
        reachable = {self.entry}
        pending = [self.entry]
        while pending:
            for target in edges[pending.pop()]:
                if target not in reachable:
                    reachable.add(target)
                    pending.append(target)
        if reachable != self.nodes.keys():
            raise ValueError("Every node must be reachable from entry")
        reverse = {node_id: [] for node_id in self.nodes}
        for source, targets in edges.items():
            for target in targets:
                reverse[target].append(source)
        terminating = {
            node_id for node_id, node in self.nodes.items() if isinstance(node, EndNode)
        }
        pending = list(terminating)
        while pending:
            for source in reverse[pending.pop()]:
                if source not in terminating:
                    terminating.add(source)
                    pending.append(source)
        if terminating != self.nodes.keys():
            raise ValueError("Every node requires a path to an end")
        return self

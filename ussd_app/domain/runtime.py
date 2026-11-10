"""Pure transitions and invocation intents, without channels or external effects."""

from hashlib import sha256
from typing import Annotated, Literal

from pydantic import (
    Field,
    StrictBool,
    StrictInt,
    StrictStr,
    TypeAdapter,
    model_validator,
)

from ussd_app.domain.capabilities import (
    CapabilityVersion,
    ContractDocument,
    ContractModel,
    Identifier,
    Scalar,
    ScalarSchema,
    validate_mapping,
)
from ussd_app.domain.experience import (
    ActionNode,
    CollectNode,
    DecisionNode,
    EndNode,
    ExperienceDefinition,
    ExperienceNode,
    MenuNode,
)
from ussd_app.domain.invocations import (
    Digest,
    InvocationRequest,
    InvocationResult,
    PendingInvocation,
    digest,
    verify_result,
)

MAX_AUTOMATIC_TRANSITIONS = 128
MAX_TRANSITIONS = 1024
InputExpectation = Literal["menu", "collect", "none", "confirmation", "pending"]


class ExecutionState(ContractDocument):
    state_version: Literal["1.0", "1.1"] = "1.0"
    experience_id: Identifier
    schema_version: Literal["1.0", "1.1"]
    definition_digest: Annotated[StrictStr, Field(pattern=r"^[a-f0-9]{64}$")]
    current_node: Identifier
    values: dict[Identifier, Scalar] = Field(
        default_factory=dict, max_length=64, repr=False
    )
    completed: StrictBool = False
    expected_input: InputExpectation
    transition_count: StrictInt = Field(default=0, ge=0, le=MAX_TRANSITIONS)
    execution_id: Identifier | None = None
    pending: PendingInvocation | None = None
    receipts: dict[Digest, Digest] | None = Field(default=None, max_length=1024)

    def safe_summary(self) -> dict:
        data = self.model_dump(mode="json")
        data["values"] = {key: "[redacted]" for key in self.values}
        if self.pending is not None:
            data["pending"]["request"] = self.pending.request.safe_summary()
        return data


class SelectionInput(ContractModel):
    type: Literal["selection"] = "selection"
    choice_id: Identifier


class ValueInput(ContractModel):
    type: Literal["value"] = "value"
    value: Scalar


class ConfirmationInput(ContractModel):
    type: Literal["confirmation"] = "confirmation"
    confirmed: StrictBool


InputEvent = Annotated[
    SelectionInput | ValueInput | ConfirmationInput, Field(discriminator="type")
]
_INPUT_ADAPTER = TypeAdapter(InputEvent)


class ChoiceOption(ContractModel):
    id: Identifier
    label: StrictStr = Field(max_length=120)
    enabled: StrictBool


class Interaction(ContractModel):
    node_id: Identifier
    message: StrictStr = Field(max_length=4096)
    locale: StrictStr = Field(max_length=32)


class MenuInteraction(Interaction):
    type: Literal["menu"] = "menu"
    choices: list[ChoiceOption] = Field(max_length=32)


class CollectInteraction(Interaction):
    type: Literal["collect"] = "collect"
    variable: Identifier
    input_schema: ScalarSchema


class CompletionInteraction(Interaction):
    type: Literal["end"] = "end"
    data: dict[Identifier, Scalar] | None = Field(default=None, max_length=64)


class ActionInteraction(Interaction):
    type: Literal["confirmation", "pending"]
    capability: Identifier


InteractionResult = Annotated[
    MenuInteraction | CollectInteraction | CompletionInteraction | ActionInteraction,
    Field(discriminator="type"),
]


ErrorCode = Literal[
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
]


class TransitionError(ContractModel):
    category: Literal["validation", "execution"]
    code: ErrorCode
    message: StrictStr = Field(max_length=240)
    node_id: Identifier | None = None
    variable: Identifier | None = None


class TransitionOutcome(ContractModel):
    status: Literal["waiting", "completed", "error", "pending"]
    state: ExecutionState | None = None
    interaction: InteractionResult | None = None
    error: TransitionError | None = None
    invocation: InvocationRequest | None = None

    @model_validator(mode="after")
    def consistent_outcome(self):
        if self.status == "error":
            if (
                self.error is None
                or self.interaction is not None
                or self.invocation is not None
            ):
                raise ValueError("Error outcomes require an error and no interaction")
        else:
            if self.state is None or self.interaction is None or self.error is not None:
                raise ValueError("Ready outcomes require state and interaction")
            if self.state.current_node != self.interaction.node_id:
                raise ValueError("Interaction must identify the current node")
            if self.status == "pending":
                if (
                    self.state.pending is None
                    or self.invocation != self.state.pending.request
                    or self.state.expected_input != "pending"
                    or self.interaction.type != "pending"
                ):
                    raise ValueError("Pending outcome requires matching invocation")
            elif self.invocation is not None:
                raise ValueError("Only pending outcomes expose executable invocations")
            if self.status == "completed":
                if (
                    not self.state.completed
                    or self.state.expected_input != "none"
                    or not isinstance(self.interaction, CompletionInteraction)
                ):
                    raise ValueError("Completion requires an end interaction")
            elif (
                self.state.completed
                or self.state.expected_input != self.interaction.type
                or isinstance(self.interaction, CompletionInteraction)
            ):
                raise ValueError("Waiting requires a matching input interaction")
        return self


class TransitionEngine:
    """One definition snapshot, reusable across independent execution states."""

    def __init__(
        self,
        experience: ExperienceDefinition,
        *,
        capabilities: tuple[CapabilityVersion, ...] = (),
        result_key: bytes | None = None,
    ):
        if not isinstance(experience, ExperienceDefinition):
            raise TypeError("A validated ExperienceDefinition is required")
        self._definition = ExperienceDefinition.model_validate(
            experience.model_dump(mode="python", by_alias=True, warnings=False)
        )
        self._digest = sha256(
            self._definition.canonical_json().encode("utf-8")
        ).hexdigest()
        self._schemas = {
            key: variable.scalar_schema()
            for key, variable in self._definition.variables.items()
        }
        self._collect_schemas = {
            key: self._collect_schema(node)
            for key, node in self._definition.nodes.items()
            if isinstance(node, CollectNode)
        }
        if len(capabilities) > 64:
            raise ValueError("Capability catalog exceeds its bound")
        catalog = {}
        for capability in capabilities:
            snapshot = CapabilityVersion.model_validate(capability.model_dump())
            key = (snapshot.id, snapshot.contract_version)
            if key in catalog:
                raise ValueError("Duplicate exact capability version")
            catalog[key] = snapshot
        self._actions = {}
        self._result_key = result_key
        for key, node in self._definition.nodes.items():
            if not isinstance(node, ActionNode):
                continue
            reference = self._definition.capability_refs[node.capability]
            capability = catalog.get((reference.id, reference.version))
            if capability is None:
                raise ValueError("Action capability version is not registered")
            if result_key is None or len(result_key) < 32:
                raise ValueError(
                    "Actions require a trusted mock result verification key"
                )
            if (
                capability.policy.confirmation_required
                and not node.confirmation_required
            ):
                raise ValueError("Action cannot weaken capability confirmation policy")
            if (
                set(node.inputs) - capability.inputs.properties.keys()
                or not set(capability.inputs.required) <= node.inputs.keys()
            ):
                raise ValueError("Action input mapping does not match capability")
            if set(node.outputs) - capability.outputs.properties.keys():
                raise ValueError("Action output mapping does not match capability")
            for name, variable in node.inputs.items():
                validate_mapping(
                    self._schemas[variable], capability.inputs.properties[name]
                )
            for name, variable in node.outputs.items():
                validate_mapping(
                    capability.outputs.properties[name], self._schemas[variable]
                )
            self._actions[key] = capability

    def initialize(self, *, execution_id: str | None = None) -> TransitionOutcome:
        node = self._definition.nodes[self._definition.entry]
        extra = {}
        if self._definition.schema_version == "1.1":
            if execution_id is None:
                raise ValueError(
                    "Schema 1.1 requires a caller-owned unique execution ID"
                )
            extra = {
                "state_version": "1.1",
                "execution_id": execution_id,
                "receipts": {},
            }
        state = ExecutionState(
            experience_id=self._definition.id,
            schema_version=self._definition.schema_version,
            definition_digest=self._digest,
            current_node=self._definition.entry,
            values={
                key: variable.default
                for key, variable in self._definition.variables.items()
                if variable.default is not None
            },
            completed=isinstance(node, EndNode),
            expected_input=self._expectation(node),
            **extra,
        )
        return self._settle(state)

    def resume(self, state: ExecutionState | dict[str, object]) -> TransitionOutcome:
        """Reconstruct a trusted checkpoint; no customer input is consumed."""
        checked = self._check_state(state)
        if isinstance(checked, TransitionOutcome):
            return checked
        return self._settle(checked)

    def advance(
        self,
        state: ExecutionState | dict[str, object],
        event: SelectionInput | ValueInput | ConfirmationInput | dict[str, object],
    ) -> TransitionOutcome:
        checked = self._check_state(state)
        if isinstance(checked, TransitionOutcome):
            return checked
        node = self._definition.nodes[checked.current_node]
        if not isinstance(node, (MenuNode, CollectNode, ActionNode)):
            return self._error(
                "input_not_expected", "This node does not accept input.", checked
            )
        try:
            payload = (
                event.model_dump(mode="python", warnings=False)
                if isinstance(event, (SelectionInput, ValueInput, ConfirmationInput))
                else event
            )
            event = _INPUT_ADAPTER.validate_python(payload)
        except (ValueError, TypeError):
            return self._error("invalid_input", "Use a supported typed input.", checked)
        if checked.transition_count == MAX_TRANSITIONS:
            return self._error(
                "transition_limit", "Execution transition budget is exhausted.", checked
            )
        if isinstance(node, ActionNode):
            if checked.expected_input != "confirmation" or not isinstance(
                event, ConfirmationInput
            ):
                return self._error(
                    "input_not_expected",
                    "Action awaits confirmation or a verified result.",
                    checked,
                )
            if not event.confirmed:
                return self._settle(self._move(checked, node.failure), original=checked)
            candidate = checked.model_copy(deep=True)
            candidate.pending.request.confirmed = True
            candidate.expected_input = "pending"
            return self._settle(candidate, original=checked)
        if isinstance(node, MenuNode):
            if not isinstance(event, SelectionInput):
                return self._error(
                    "invalid_input", "A menu requires a choice selection.", checked
                )
            choice = next(
                (choice for choice in node.choices if choice.id == event.choice_id),
                None,
            )
            if choice is None or not choice.enabled:
                return self._error(
                    "invalid_choice", "Select an enabled menu choice.", checked
                )
            candidate = self._move(checked, choice.target)
        else:
            if not isinstance(event, ValueInput):
                return self._error(
                    "invalid_input", "Collection requires a typed value.", checked
                )
            try:
                self._collect_schemas[checked.current_node].validate_value(event.value)
            except ValueError:
                return self._error(
                    "invalid_value",
                    "Value does not match the declared type or constraints.",
                    checked,
                    variable=node.variable,
                )
            candidate = self._move(checked, node.next)
            candidate.values[node.variable] = event.value
        return self._settle(candidate, original=checked)

    @staticmethod
    def _expectation(node: ExperienceNode) -> InputExpectation:
        if isinstance(node, MenuNode):
            return "menu"
        if isinstance(node, CollectNode):
            return "collect"
        return "none"

    def _check_state(
        self, state: ExecutionState | dict[str, object]
    ) -> ExecutionState | TransitionOutcome:
        try:
            data = (
                state.model_dump(mode="python", warnings=False)
                if isinstance(state, ExecutionState)
                else state
            )
            checked = ExecutionState.model_validate(data)
            if (
                checked.experience_id != self._definition.id
                or checked.schema_version != self._definition.schema_version
                or checked.definition_digest != self._digest
            ):
                return self._error(
                    "definition_mismatch", "State belongs to a different definition."
                )
            node = self._definition.nodes.get(checked.current_node)
            if checked.schema_version == "1.0":
                if checked.state_version != "1.0" or any(
                    value is not None
                    for value in (
                        checked.execution_id,
                        checked.pending,
                        checked.receipts,
                    )
                ):
                    raise ValueError("Legacy state cannot contain action metadata")
            elif (
                checked.state_version != "1.1"
                or checked.execution_id is None
                or checked.receipts is None
            ):
                raise ValueError(
                    "Action state requires execution identity and receipts"
                )
            expected = self._expectation(node)
            if isinstance(node, ActionNode):
                if checked.pending is None:
                    expected = "none"
                else:
                    request = self._request(
                        checked, node, confirmed=checked.pending.request.confirmed
                    )
                    if (
                        request != checked.pending.request
                        or request.invocation_id in checked.receipts
                    ):
                        raise ValueError(
                            "Pending invocation identity or inputs changed"
                        )
                    expected = (
                        "confirmation"
                        if node.confirmation_required and not request.confirmed
                        else "pending"
                    )
            elif checked.pending is not None:
                raise ValueError("Pending invocation requires an action position")
            if (
                node is None
                or checked.expected_input != expected
                or checked.completed != isinstance(node, EndNode)
            ):
                raise ValueError("Inconsistent execution position")
            for key, value in checked.values.items():
                if key not in self._schemas:
                    raise ValueError("Undeclared state variable")
                self._schemas[key].validate_value(value)
        except (ValueError, TypeError, KeyError):
            return self._error("invalid_state", "State is malformed or inconsistent.")
        return checked

    def _collect_schema(self, node: CollectNode) -> ScalarSchema:
        original = self._schemas[node.variable]
        data = original.model_dump(mode="python", by_alias=True)
        data.pop("enum", None)
        if node.validation is not None:
            for key, value in node.validation.model_dump().items():
                data[
                    {"min_length": "minLength", "max_length": "maxLength"}.get(key, key)
                ] = value
        narrowed = ScalarSchema.model_validate(data)
        if original.enum is not None:
            allowed = []
            for value in original.enum:
                try:
                    narrowed.validate_value(value)
                except ValueError:
                    continue
                allowed.append(value)
            data["enum"] = allowed
            narrowed = ScalarSchema.model_validate(data)
        return narrowed

    def _move(self, state: ExecutionState, target: str) -> ExecutionState:
        node = self._definition.nodes[target]
        moved = state.model_copy(deep=True)
        moved.current_node = target
        moved.expected_input = self._expectation(node)
        moved.completed = isinstance(node, EndNode)
        moved.transition_count += 1
        moved.pending = None
        return moved

    def _settle(
        self, state: ExecutionState, *, original: ExecutionState | None = None
    ) -> TransitionOutcome:
        checkpoint = original if original is not None else state
        automatic = 0
        while isinstance(
            node := self._definition.nodes[state.current_node], DecisionNode
        ):
            if automatic == MAX_AUTOMATIC_TRANSITIONS:
                return self._error(
                    "automatic_transition_limit",
                    "Automatic transition budget is exhausted.",
                    checkpoint,
                    node_id=state.current_node,
                )
            if state.transition_count == MAX_TRANSITIONS:
                return self._error(
                    "transition_limit",
                    "Execution transition budget is exhausted.",
                    checkpoint,
                    node_id=state.current_node,
                )
            target = node.default
            for case in node.cases:
                if case.variable not in state.values:
                    return self._error(
                        "missing_variable",
                        "Decision requires a value for a declared variable.",
                        checkpoint,
                        node_id=state.current_node,
                        variable=case.variable,
                    )
                if state.values[case.variable] == case.value:
                    target = case.target
                    break
            state = self._move(state, target)
            automatic += 1
        try:
            state = ExecutionState.model_validate(state.model_dump(mode="python"))
        except (ValueError, TypeError):
            return self._error(
                "state_limit",
                "Result exceeds the bounded state contract.",
                checkpoint,
                node_id=state.current_node,
            )
        fields = {
            "node_id": state.current_node,
            "message": self._definition.messages[node.message],
            "locale": self._definition.default_locale,
        }
        if isinstance(node, ActionNode):
            if state.transition_count == MAX_TRANSITIONS:
                return self._error(
                    "transition_limit",
                    "No budget remains to complete this action.",
                    checkpoint,
                )
            try:
                if state.pending is None:
                    state.pending = PendingInvocation(
                        request=self._request(state, node, confirmed=False)
                    )
                state.expected_input = (
                    "confirmation"
                    if node.confirmation_required
                    and not state.pending.request.confirmed
                    else "pending"
                )
                state = ExecutionState.model_validate(state.model_dump())
            except (ValueError, TypeError, KeyError):
                return self._error(
                    "invalid_action_inputs",
                    "Action requires valid mapped inputs and bounded state.",
                    checkpoint,
                )
            pending = state.expected_input == "pending"
            result = {
                "status": "pending" if pending else "waiting",
                "state": state,
                "interaction": ActionInteraction(
                    **fields, type=state.expected_input, capability=node.capability
                ),
            }
            if pending:
                result["invocation"] = state.pending.request.model_copy(deep=True)
            return TransitionOutcome(**result)
        if isinstance(node, MenuNode):
            interaction = MenuInteraction(
                **fields,
                choices=[
                    ChoiceOption(
                        id=choice.id, label=choice.label, enabled=choice.enabled
                    )
                    for choice in node.choices
                ],
            )
        elif isinstance(node, CollectNode):
            interaction = CollectInteraction(
                **fields,
                variable=node.variable,
                input_schema=self._collect_schemas[state.current_node].model_copy(
                    deep=True
                ),
            )
        else:
            extra = {}
            if node.display is not None:
                if any(key not in state.values for key in node.display):
                    return self._error(
                        "missing_variable",
                        "Display requires collected output values.",
                        checkpoint,
                    )
                extra["data"] = {key: state.values[key] for key in node.display}
            interaction = CompletionInteraction(**fields, **extra)
        return TransitionOutcome(
            status="completed" if state.completed else "waiting",
            state=state,
            interaction=interaction,
        )

    @staticmethod
    def _error(
        code: ErrorCode,
        message: str,
        state: ExecutionState | None = None,
        *,
        node_id: str | None = None,
        variable: str | None = None,
    ) -> TransitionOutcome:
        fields = {
            "category": (
                "execution"
                if code
                in {
                    "missing_variable",
                    "automatic_transition_limit",
                    "transition_limit",
                    "state_limit",
                    "invalid_action_inputs",
                }
                else "validation"
            ),
            "code": code,
            "message": message,
        }
        if node_id is not None or state is not None:
            fields["node_id"] = node_id if node_id is not None else state.current_node
        if variable is not None:
            fields["variable"] = variable
        result = {"status": "error", "error": TransitionError(**fields)}
        if state is not None:
            result["state"] = state.model_copy(deep=True)
        return TransitionOutcome(**result)

    def _request(
        self, state: ExecutionState, node: ActionNode, *, confirmed: bool
    ) -> InvocationRequest:
        capability = self._actions[state.current_node]
        inputs = {
            name: state.values[variable] for name, variable in node.inputs.items()
        }
        capability.inputs.validate_payload(inputs)
        input_hash = digest(inputs)
        capability_hash = digest(capability.model_dump(mode="json"))
        identity = {
            "execution": state.execution_id,
            "definition": self._digest,
            "node": state.current_node,
            "ordinal": state.transition_count,
            "capability": capability_hash,
            "input": input_hash,
        }
        return InvocationRequest(
            invocation_id=digest(identity),
            execution_id=state.execution_id,
            definition_digest=self._digest,
            node_id=state.current_node,
            ordinal=state.transition_count,
            capability=self._definition.capability_refs[node.capability],
            capability_digest=capability_hash,
            inputs=inputs,
            input_digest=input_hash,
            permission=node.authorization.permission,
            policy=capability.policy.model_copy(deep=True),
            confirmed=confirmed,
        )

    def accept_result(
        self, state: ExecutionState | dict[str, object], result: InvocationResult | dict
    ) -> TransitionOutcome:
        checked = self._check_state(state)
        if isinstance(checked, TransitionOutcome):
            return checked
        try:
            result = InvocationResult.model_validate(
                result.model_dump(warnings=False)
                if isinstance(result, InvocationResult)
                else result
            )
        except (ValueError, TypeError):
            return self._error("invalid_result", "Result shape is invalid.", checked)
        if self._result_key is None or not verify_result(result, self._result_key):
            return self._error(
                "unauthenticated_result", "Result proof is not trusted.", checked
            )
        receipt = digest(result.unsigned())
        if checked.receipts is not None and result.invocation_id in checked.receipts:
            if checked.receipts[result.invocation_id] == receipt:
                return self._settle(checked)
            return self._error("stale_result", "Conflicting terminal result.", checked)
        if checked.pending is None or checked.expected_input != "pending":
            return self._error(
                "stale_result", "No matching executable invocation is pending.", checked
            )
        request = checked.pending.request
        if (result.invocation_id, result.input_digest, result.capability_digest) != (
            request.invocation_id,
            request.input_digest,
            request.capability_digest,
        ):
            return self._error(
                "stale_result",
                "Result correlation does not match pending intent.",
                checked,
            )
        if result.status in ("pending", "unknown"):
            candidate = checked.model_copy(deep=True)
            candidate.pending.uncertain = (
                candidate.pending.uncertain or result.status == "unknown"
            )
            return self._settle(candidate)
        node = self._definition.nodes[checked.current_node]
        capability = self._actions[checked.current_node]
        if result.status == "succeeded":
            try:
                capability.outputs.validate_payload(result.outputs)
                if not set(node.outputs) <= result.outputs.keys():
                    raise ValueError("Mapped outputs are missing")
            except ValueError:
                return self._error(
                    "invalid_result",
                    "Result outputs do not match the pinned contract.",
                    checked,
                )
        if checked.transition_count == MAX_TRANSITIONS:
            return self._error(
                "transition_limit", "No result transition budget remains.", checked
            )
        candidate = self._move(
            checked, node.success if result.status == "succeeded" else node.failure
        )
        if result.status == "succeeded":
            for name, variable in node.outputs.items():
                candidate.values[variable] = result.outputs[name]
        candidate.receipts[result.invocation_id] = receipt
        return self._settle(candidate, original=checked)

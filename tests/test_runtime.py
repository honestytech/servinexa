import json
import os
import socket
from copy import deepcopy
from pathlib import Path

import pytest

from ussd_app.domain.experience import ExperienceDefinition
from ussd_app.domain.runtime import (
    MAX_TRANSITIONS,
    ExecutionState,
    SelectionInput,
    TransitionEngine,
    TransitionOutcome,
    ValueInput,
)

DEMOS = Path(__file__).resolve().parents[1] / "demos"


@pytest.fixture
def definition():
    return ExperienceDefinition.model_validate_json(
        (DEMOS / "service-selection.experience.json").read_text()
    )


@pytest.fixture
def engine(definition):
    return TransitionEngine(definition)


def test_initialization_defaults_order_and_resume(engine):
    result = engine.initialize()
    assert result.status == "waiting"
    assert result.state.values == {"units": 1}
    assert result.state.expected_input == "menu"
    assert result.state.transition_count == 0
    assert [choice.id for choice in result.interaction.choices] == [
        "individual",
        "group",
        "unavailable",
    ]
    assert not result.interaction.choices[-1].enabled
    assert engine.resume(result.state) == result


@pytest.mark.parametrize(
    ("filename", "events", "end", "values"),
    [
        (
            "service-selection",
            [SelectionInput(choice_id="individual")],
            "individual",
            {"units": 1},
        ),
        (
            "service-selection",
            [SelectionInput(choice_id="group"), ValueInput(value=5)],
            "group",
            {"units": 5},
        ),
        (
            "incident-intake",
            [
                ValueInput(value="facility"),
                ValueInput(value="Synthetic example issue"),
                ValueInput(value=3),
            ],
            "review",
            {
                "category": "facility",
                "description": "Synthetic example issue",
                "severity": 3,
            },
        ),
        (
            "incident-intake",
            [
                ValueInput(value="other"),
                ValueInput(value="Synthetic example issue"),
                ValueInput(value=1),
            ],
            "complete",
            {
                "category": "other",
                "description": "Synthetic example issue",
                "severity": 1,
            },
        ),
    ],
)
def test_unrelated_configurations_use_same_engine(filename, events, end, values):
    definition = ExperienceDefinition.model_validate_json(
        (DEMOS / f"{filename}.experience.json").read_text()
    )
    engine = TransitionEngine(definition)
    before = definition.canonical_json()
    result = engine.initialize()
    for event in events:
        previous = result.state.canonical_json()
        next_result = engine.advance(result.state, event)
        assert result.state.canonical_json() == previous
        assert engine.advance(result.state, event) == next_result
        result = next_result
    assert result.status == "completed"
    assert result.state.completed
    assert result.state.current_node == end
    assert result.state.values == values
    assert result.state.expected_input == "none"
    assert result.interaction.type == "end"
    assert engine.resume(result.state) == result
    assert definition.canonical_json() == before


def test_collect_schema_and_automatic_decision(engine):
    first = engine.initialize()
    collect = engine.advance(first.state, SelectionInput(choice_id="group"))
    assert collect.interaction.input_schema.minimum == 3
    assert collect.interaction.input_schema.maximum == 10
    assert collect.state.transition_count == 1
    result = engine.advance(collect.state, ValueInput(value=3))
    assert result.state.current_node == "group"
    assert result.state.transition_count == 3


@pytest.mark.parametrize(
    "event",
    [
        {"type": "selection", "choice_id": "missing"},
        {"type": "selection", "choice_id": "unavailable"},
        {"type": "selection", "choice_id": 1},
        {"type": "value", "value": 1},
        {"type": "action", "handler": "eval"},
        {"type": "selection", "choice_id": "group", "target": "individual"},
        {},
        None,
    ],
)
def test_invalid_menu_input_preserves_checkpoint(engine, event):
    initial = engine.initialize()
    before = initial.state.canonical_json()
    result = engine.advance(initial.state, event)
    assert result.status == "error"
    assert result.error.category == "validation"
    assert result.state.canonical_json() == before
    assert initial.state.canonical_json() == before


@pytest.mark.parametrize(
    "value", ["3", True, 3.5, 0, 2, 11, None, [], {}, float("nan"), float("inf")]
)
def test_collection_rejects_wrong_types_and_narrowed_bounds(engine, value):
    collect = engine.advance(
        engine.initialize().state, SelectionInput(choice_id="group")
    )
    before = collect.state.canonical_json()
    result = engine.advance(collect.state, {"type": "value", "value": value})
    assert result.status == "error"
    assert result.error.category == "validation"
    assert result.state.canonical_json() == before
    assert collect.state.canonical_json() == before


def test_incident_enum_and_description_are_not_coerced_or_echoed():
    definition = ExperienceDefinition.model_validate_json(
        (DEMOS / "incident-intake.experience.json").read_text()
    )
    engine = TransitionEngine(definition)
    initial = engine.initialize()
    rejected = engine.advance(initial.state, ValueInput(value="Facility"))
    assert rejected.error.code == "invalid_value"
    description = engine.advance(initial.state, ValueInput(value="facility"))
    sensitive_input = "private"
    rejected = engine.advance(description.state, ValueInput(value=sensitive_input))
    assert rejected.error.variable == "description"
    assert sensitive_input not in rejected.error.model_dump_json()
    assert "description" not in rejected.state.values


def test_state_and_outcome_serialization_restore_without_effects(engine):
    collect = engine.advance(
        engine.initialize().state, SelectionInput(choice_id="group")
    )
    encoded = collect.state.canonical_json()
    restored = ExecutionState.model_validate_json(encoded)
    assert engine.resume(json.loads(encoded)) == collect
    assert engine.advance(restored, ValueInput(value=4)) == engine.advance(
        collect.state, ValueInput(value=4)
    )
    assert TransitionOutcome.model_validate_json(collect.model_dump_json()) == collect


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("current_node", "missing"),
        ("completed", True),
        ("completed", 1),
        ("expected_input", "collect"),
        ("transition_count", -1),
        ("transition_count", MAX_TRANSITIONS + 1),
        ("transition_count", "1"),
        ("state_version", "2.0"),
        ("schema_version", "2.0"),
        ("values", {"units": "1"}),
        ("values", {"units": True}),
        ("values", {"units": 11}),
        ("values", {"unknown": 1}),
        ("extra", "unsupported"),
    ],
)
def test_inconsistent_restored_states_are_rejected(engine, key, value):
    state = engine.initialize().state.model_dump()
    state[key] = value
    result = engine.resume(state)
    assert result.error.code == "invalid_state"
    assert result.state is None


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("experience_id", "different"),
        ("definition_digest", "0" * 64),
    ],
)
def test_definition_binding_rejects_wrong_definition(engine, key, value):
    state = engine.initialize().state.model_dump()
    state[key] = value
    assert engine.resume(state).error.code == "definition_mismatch"


def test_definition_snapshot_and_interaction_objects_are_independent(definition):
    engine = TransitionEngine(definition)
    before = engine.initialize()
    definition.messages["select"] = "Changed outside the engine"
    before.interaction.choices[0].enabled = False
    next_result = engine.initialize()
    assert next_result.interaction.message != definition.messages["select"]
    assert next_result.interaction.choices[0].enabled
    assert (
        TransitionEngine(definition).resume(next_result.state).error.code
        == "definition_mismatch"
    )


def decision_definition(variable, case_value):
    return ExperienceDefinition.model_validate(
        {
            "schema_version": "1.0",
            "id": "decision-demo",
            "name": "Decision",
            "entry": "decide",
            "default_locale": "en",
            "messages": {"match": "Matched.", "fallback": "Fallback."},
            "variables": {
                "flag": {
                    **variable,
                    "sensitivity": "public",
                    "persistence": "conversation",
                }
            },
            "nodes": {
                "decide": {
                    "type": "decision",
                    "cases": [
                        {
                            "variable": "flag",
                            "operator": "equals",
                            "value": case_value,
                            "target": "match",
                        }
                    ],
                    "default": "fallback",
                },
                "match": {"type": "end", "message": "match"},
                "fallback": {"type": "end", "message": "fallback"},
            },
        }
    )


@pytest.mark.parametrize(
    ("variable", "value"),
    [
        ({"type": "boolean", "default": False}, False),
        ({"type": "integer", "minimum": 0, "maximum": 5, "default": 0}, 0),
        ({"type": "string", "min_length": 0, "max_length": 8, "default": ""}, ""),
        ({"type": "number", "minimum": 0, "maximum": 5, "default": 1.0}, 1),
    ],
)
def test_decisions_use_typed_falsy_defaults_and_numeric_equality(variable, value):
    result = TransitionEngine(decision_definition(variable, value)).initialize()
    assert result.status == "completed"
    assert result.state.current_node == "match"
    assert result.state.transition_count == 1


def test_missing_decision_value_is_structured_error():
    definition = decision_definition({"type": "boolean"}, True)
    result = TransitionEngine(definition).initialize()
    assert result.error.code == "missing_variable"
    assert result.error.node_id == "decide"
    assert result.error.variable == "flag"
    assert result.state.values == {}
    assert result.state.transition_count == 0


def test_decisions_honor_case_order():
    definition = decision_definition({"type": "boolean", "default": True}, True)
    data = definition.model_dump()
    data["nodes"]["decide"]["cases"].append(
        {"variable": "flag", "operator": "equals", "value": True, "target": "fallback"}
    )
    result = TransitionEngine(ExperienceDefinition.model_validate(data)).initialize()
    assert result.state.current_node == "match"


def test_automatic_cycle_is_bounded_and_does_not_commit_partial_state():
    definition = decision_definition(
        {"type": "boolean", "default": False}, True
    ).model_dump()
    definition["nodes"]["decide"]["default"] = "decide"
    definition["nodes"].pop("fallback")
    engine = TransitionEngine(ExperienceDefinition.model_validate(definition))
    result = engine.initialize()
    assert result.error.code == "automatic_transition_limit"
    assert result.state.current_node == "decide"
    assert result.state.transition_count == 0
    assert engine.resume(result.state) == result
    rejected = engine.advance(result.state, ValueInput(value=True))
    assert rejected.error.code == "input_not_expected"


def test_lifetime_transition_budget_is_atomic(engine):
    initial = engine.initialize().state
    initial.transition_count = MAX_TRANSITIONS - 1
    result = engine.advance(initial, SelectionInput(choice_id="individual"))
    assert result.error.code == "transition_limit"
    assert result.state == initial
    collect = engine.advance(initial, SelectionInput(choice_id="group"))
    assert collect.status == "waiting"
    assert collect.state.transition_count == MAX_TRANSITIONS
    rejected = engine.advance(collect.state, ValueInput(value=3))
    assert rejected.error.code == "transition_limit"
    assert rejected.state == collect.state


def test_end_entry_completes_without_input_and_rejects_late_input():
    definition = decision_definition({"type": "boolean"}, True).model_dump()
    definition["entry"] = "match"
    definition["nodes"] = {"match": definition["nodes"]["match"]}
    engine = TransitionEngine(ExperienceDefinition.model_validate(definition))
    initial = engine.initialize()
    assert initial.status == "completed"
    assert initial.state.transition_count == 0
    assert engine.resume(initial.state) == initial
    rejected = engine.advance(initial.state, ValueInput(value=True))
    assert rejected.error.code == "input_not_expected"
    assert rejected.state == initial.state


def test_narrowed_enums_expose_only_values_that_can_be_collected():
    definition = json.loads((DEMOS / "incident-intake.experience.json").read_text())
    definition["nodes"]["category"]["validation"] = {"max_length": 5}
    engine = TransitionEngine(ExperienceDefinition.model_validate(definition))
    initial = engine.initialize()
    assert initial.interaction.input_schema.enum == ["other"]
    assert (
        engine.advance(initial.state, ValueInput(value="facility")).error.code
        == "invalid_value"
    )
    assert engine.advance(initial.state, ValueInput(value="other")).status == "waiting"
    initial.interaction.input_schema.enum.append("facility")
    assert engine.initialize().interaction.input_schema.enum == ["other"]


def test_reordered_definition_maps_produce_equivalent_results(definition):
    data = deepcopy(definition.model_dump())
    data["nodes"] = dict(reversed(list(data["nodes"].items())))
    data["messages"] = dict(reversed(list(data["messages"].items())))
    first = TransitionEngine(definition)
    second = TransitionEngine(ExperienceDefinition.model_validate(data))
    assert first.initialize() == second.initialize()
    initial = first.initialize()
    assert first.advance(
        initial.state, SelectionInput(choice_id="individual")
    ) == second.advance(initial.state, SelectionInput(choice_id="individual"))


@pytest.mark.parametrize(
    ("variable", "value"),
    [
        ({"type": "boolean"}, False),
        ({"type": "integer", "minimum": 0, "maximum": 4}, 0),
        ({"type": "number", "minimum": 0, "maximum": 4}, 2.5),
        ({"type": "string", "min_length": 0, "max_length": 8}, ""),
    ],
)
def test_all_scalar_types_can_be_collected_without_coercion(variable, value):
    data = decision_definition(variable, value).model_dump()
    data["entry"] = "collect"
    data["messages"]["collect"] = "Provide a value."
    data["nodes"]["collect"] = {
        "type": "collect",
        "message": "collect",
        "variable": "flag",
        "next": "decide",
    }
    engine = TransitionEngine(ExperienceDefinition.model_validate(data))
    initial = engine.initialize()
    result = engine.advance(initial.state, ValueInput(value=value))
    assert result.status == "completed"
    assert result.state.current_node == "match"
    assert type(result.state.values["flag"]) is type(value)


def test_failed_decision_does_not_commit_collected_input():
    data = decision_definition({"type": "boolean"}, True).model_dump()
    data["variables"]["answer"] = {
        "type": "boolean",
        "sensitivity": "public",
        "persistence": "conversation",
    }
    data["entry"] = "collect"
    data["messages"]["collect"] = "Provide a value."
    data["nodes"]["collect"] = {
        "type": "collect",
        "message": "collect",
        "variable": "answer",
        "next": "decide",
    }
    engine = TransitionEngine(ExperienceDefinition.model_validate(data))
    initial = engine.initialize()
    result = engine.advance(initial.state, ValueInput(value=True))
    assert result.error.code == "missing_variable"
    assert result.error.node_id == "decide"
    assert result.state == initial.state
    assert result.state.values == {}


def test_interactive_cycle_can_exit_after_new_collection(definition):
    data = definition.model_dump()
    data["nodes"]["evaluate"]["cases"].append(
        {"variable": "units", "operator": "equals", "value": 5, "target": "select"}
    )
    engine = TransitionEngine(ExperienceDefinition.model_validate(data))
    collect = engine.advance(
        engine.initialize().state, SelectionInput(choice_id="group")
    )
    repeated = engine.advance(collect.state, ValueInput(value=5))
    assert repeated.state.current_node == "select"
    assert repeated.state.values == {"units": 5}
    collect = engine.advance(repeated.state, SelectionInput(choice_id="group"))
    completed = engine.advance(collect.state, ValueInput(value=3))
    assert completed.status == "completed"
    assert completed.state.values == {"units": 3}
    assert completed.state.transition_count == 6


def test_end_is_allowed_on_last_available_transition():
    data = decision_definition({"type": "boolean", "default": True}, True).model_dump()
    data["entry"] = "menu"
    data["nodes"] = {
        "menu": {
            "type": "menu",
            "message": "match",
            "choices": [
                {"id": "finish", "label": "Finish", "target": "match"},
            ],
        },
        "match": data["nodes"]["match"],
    }
    engine = TransitionEngine(ExperienceDefinition.model_validate(data))
    initial = engine.initialize()
    initial.state.transition_count = MAX_TRANSITIONS - 1
    result = engine.advance(initial.state, SelectionInput(choice_id="finish"))
    assert result.status == "completed"
    assert result.state.transition_count == MAX_TRANSITIONS


def test_state_capacity_failure_preserves_previous_checkpoint():
    variables = {
        f"value-{i}": {
            "type": "string",
            "min_length": 1,
            "max_length": 4096,
            "sensitivity": "internal",
            "persistence": "conversation",
        }
        for i in range(64)
    }
    nodes = {
        f"collect-{i}": {
            "type": "collect",
            "message": "collect",
            "variable": f"value-{i}",
            "next": f"collect-{i + 1}" if i < 63 else "end",
        }
        for i in range(64)
    }
    nodes["end"] = {"type": "end", "message": "end"}
    definition = ExperienceDefinition.model_validate(
        {
            "schema_version": "1.0",
            "id": "bounded-state",
            "name": "Bounded",
            "entry": "collect-0",
            "default_locale": "en",
            "messages": {"collect": "Value.", "end": "Done."},
            "variables": variables,
            "nodes": nodes,
        }
    )
    engine = TransitionEngine(definition)
    result = engine.initialize()
    for _ in range(63):
        result = engine.advance(result.state, ValueInput(value="x" * 4096))
        assert result.status == "waiting"
    previous = result.state.canonical_json()
    rejected = engine.advance(result.state, ValueInput(value="x" * 4096))
    assert rejected.error.code == "state_limit"
    assert rejected.state.canonical_json() == previous
    assert result.state.canonical_json() == previous


def test_runtime_uses_no_file_network_or_environment_io(definition, monkeypatch):
    def forbidden(*args, **kwargs):
        raise AssertionError("External I/O is forbidden during execution")

    with monkeypatch.context() as guard:
        guard.setattr("builtins.open", forbidden)
        guard.setattr(Path, "open", forbidden)
        guard.setattr(socket, "create_connection", forbidden)
        guard.setattr(socket.socket, "connect", forbidden)
        guard.setattr(os, "getenv", forbidden)
        engine = TransitionEngine(definition)
        initial = engine.initialize()
        collect = engine.advance(initial.state, SelectionInput(choice_id="group"))
        result = engine.advance(collect.state, ValueInput(value=4))
        assert engine.resume(result.state) == result
    assert result.status == "completed"


def test_corrupted_model_input_produces_no_serializer_warning(engine, capsys):
    initial = engine.initialize()
    initial.state.values["units"] = "private-sentinel"
    result = engine.resume(initial.state)
    assert result.error.code == "invalid_state"
    output = capsys.readouterr()
    assert "private-sentinel" not in output.out + output.err


@pytest.mark.parametrize(
    "payload",
    [
        {"status": "waiting"},
        {"status": "completed"},
        {"status": "error"},
    ],
)
def test_incomplete_structured_outcomes_are_rejected(payload):
    with pytest.raises(ValueError):
        TransitionOutcome.model_validate(payload)

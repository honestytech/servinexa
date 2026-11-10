import json
from copy import deepcopy

import pytest
from pydantic import ValidationError

from ussd_app.domain.capabilities import MAX_DOCUMENT_BYTES
from ussd_app.domain.experience import ExperienceDefinition, VariableDefinition


@pytest.fixture
def experience():
    return {
        "schema_version": "1.0",
        "id": "experience.Status-1",
        "name": "Status",
        "entry": "menu",
        "default_locale": "en",
        "messages": {"prompt": "Enter a code.", "end": "Finished."},
        "variables": {
            "code": {
                "type": "string",
                "min_length": 1,
                "max_length": 16,
                "enum": ["a", "bb"],
                "default": "a",
                "sensitivity": "public",
                "persistence": "conversation",
            }
        },
        "capability_refs": {"lookup": {"id": "lookup", "version": "1.0"}},
        "nodes": {
            "menu": {
                "type": "menu",
                "message": "prompt",
                "choices": [
                    {"id": "choose", "label": "Choose", "target": "collect"},
                    {"id": "disabled", "label": "Unavailable", "enabled": False},
                ],
            },
            "collect": {
                "type": "collect",
                "message": "prompt",
                "variable": "code",
                "next": "decide",
                "validation": {"max_length": 8},
            },
            "decide": {
                "type": "decision",
                "cases": [
                    {
                        "variable": "code",
                        "operator": "equals",
                        "value": "bb",
                        "target": "end",
                    },
                    {
                        "variable": "code",
                        "operator": "equals",
                        "value": "a",
                        "target": "end",
                    },
                ],
                "default": "end",
            },
            "end": {"type": "end", "message": "end"},
        },
    }


def test_four_nodes_ordered_semantic_roundtrip(experience):
    model = ExperienceDefinition.model_validate(experience)
    canonical = model.canonical_json()
    assert ExperienceDefinition.model_validate_json(canonical) == model
    assert ExperienceDefinition.model_validate_json(model.model_dump_json()) == model
    assert [choice.id for choice in model.nodes["menu"].choices] == [
        "choose",
        "disabled",
    ]
    assert [case.value for case in model.nodes["decide"].cases] == ["bb", "a"]
    assert model.navigation.history_return is False
    payload = json.loads(canonical)
    assert payload["nodes"]["menu"]["choices"][0]["enabled"] is True
    assert "target" not in payload["nodes"]["menu"]["choices"][1]
    assert payload["capability_refs"] == experience["capability_refs"]
    assert payload["variables"] == experience["variables"]


def test_optional_defaults_and_authored_empty_text(experience):
    experience.pop("variables")
    experience.pop("capability_refs")
    experience["name"] = ""
    experience["default_locale"] = ""
    experience["messages"]["end"] = ""
    experience["nodes"] = {
        "menu": {
            "type": "menu",
            "message": "prompt",
            "choices": [{"id": "finish", "label": "", "target": "end"}],
        },
        "end": experience["nodes"]["end"],
    }
    model = ExperienceDefinition.model_validate(experience)
    assert model.variables == {}
    assert model.capability_refs == {}
    assert ExperienceDefinition.model_validate_json(model.model_dump_json()) == model


def test_exited_cycles_are_valid_but_closed_component_is_not(experience):
    experience["nodes"]["decide"]["cases"][0]["target"] = "menu"
    ExperienceDefinition.model_validate(experience)
    experience["nodes"]["collect"]["next"] = "collect"
    experience["nodes"]["menu"]["choices"].append(
        {"id": "finish", "label": "Finish", "target": "decide"}
    )
    with pytest.raises(ValidationError, match="path to an end"):
        ExperienceDefinition.model_validate(experience)


@pytest.mark.parametrize(
    ("section", "key", "value"),
    [
        (None, "entry", "missing"),
        ("collect", "message", "missing"),
        ("collect", "variable", "missing"),
        ("collect", "next", "missing"),
        ("decide", "default", "missing"),
        ("end", "message", "missing"),
        ("end", "completion_effect", "lookup"),
        ("collect", "validation", {"regex": ".*"}),
        ("decide", "expression", "eval()"),
        (None, "presentation", {}),
        (None, "schema_version", "2.0"),
        (None, "schema_version", 1.0),
        (None, "default_locale", "x" * 33),
        (None, "name", "x" * 121),
        (None, "id", "bad/id"),
        (None, "id", "x" * 65),
        (None, "navigation", {"history_return": True}),
        (None, "navigation", {"history_return": 0}),
        (None, "variables", None),
    ],
)
def test_bad_references_and_unsupported_fields(experience, section, key, value):
    target = experience if section is None else experience["nodes"][section]
    target[key] = value
    with pytest.raises(ValidationError):
        ExperienceDefinition.model_validate(experience)


@pytest.mark.parametrize(
    "kind", ["action", "transform", "confirm", "subflow", "wait", "appointment"]
)
def test_reject_advanced_or_vertical_nodes(experience, kind):
    experience["nodes"]["collect"]["type"] = kind
    with pytest.raises(ValidationError):
        ExperienceDefinition.model_validate(experience)


@pytest.mark.parametrize(
    "patch",
    [
        {"target": "missing"},
        {"target": None},
        {"enabled": "true"},
        {"enabled": 1},
        {"enabled": False, "target": "end"},
        {"label": "x" * 121},
        {"id": "bad choice"},
    ],
)
def test_invalid_choices(experience, patch):
    experience["nodes"]["menu"]["choices"][0].update(patch)
    with pytest.raises(ValidationError):
        ExperienceDefinition.model_validate(experience)


def test_duplicate_choices_unreachable_nodes_and_no_terminal(experience):
    duplicate = deepcopy(experience)
    duplicate["nodes"]["menu"]["choices"][1]["id"] = "choose"
    with pytest.raises(ValidationError, match="unique"):
        ExperienceDefinition.model_validate(duplicate)
    unreachable = deepcopy(experience)
    unreachable["nodes"]["unused"] = {"type": "end", "message": "end"}
    with pytest.raises(ValidationError, match="reachable"):
        ExperienceDefinition.model_validate(unreachable)
    experience["nodes"]["end"] = {"type": "decision", "cases": [], "default": "menu"}
    with pytest.raises(ValidationError, match="path to an end"):
        ExperienceDefinition.model_validate(experience)


@pytest.mark.parametrize(
    "patch",
    [
        {"default": None},
        {"default": 1},
        {"default": "unknown"},
        {"default": ["a"]},
        {"default": {"a": 1}},
        {"enum": ["a", "a"]},
        {"enum": [None]},
        {"max_length": None},
        {"max_length": "16"},
        {"max_length": 4097},
        {"min_length": 17},
        {"minimum": 0},
        {"sensitivity": "private"},
        {"persistence": "session"},
        {"regex": ".*"},
    ],
)
def test_variable_type_bounds_and_grammar(experience, patch):
    variable = experience["variables"]["code"]
    variable.update(patch)
    with pytest.raises(ValidationError):
        VariableDefinition.model_validate(variable)


@pytest.mark.parametrize("missing", ["max_length", "sensitivity", "persistence"])
def test_variables_require_bounds_and_explicit_policy(experience, missing):
    del experience["variables"]["code"][missing]
    with pytest.raises(ValidationError):
        ExperienceDefinition.model_validate(experience)


@pytest.mark.parametrize(
    ("type_name", "bounds", "valid", "invalid"),
    [
        ("integer", {"minimum": 0, "maximum": 10}, 2, [True, 2.0, "2", -1, 11]),
        (
            "number",
            {"minimum": -1.5, "maximum": 10},
            2.5,
            [True, "2", float("inf"), float("nan"), 11],
        ),
        ("boolean", {}, False, [0, 1, "false", None]),
    ],
)
def test_defaults_and_decisions_are_strictly_typed(
    experience, type_name, bounds, valid, invalid
):
    variable = {
        "type": type_name,
        "sensitivity": "internal",
        "persistence": "conversation",
        **bounds,
        "default": valid,
    }
    experience["variables"]["code"] = variable
    experience["nodes"]["collect"].pop("validation")
    experience["nodes"]["decide"]["cases"] = [
        {"variable": "code", "operator": "equals", "value": valid, "target": "end"}
    ]
    ExperienceDefinition.model_validate(experience)
    for value in invalid:
        with pytest.raises(ValidationError):
            VariableDefinition.model_validate({**variable, "default": value})
        experience["nodes"]["decide"]["cases"][0]["value"] = value
        with pytest.raises(ValidationError):
            ExperienceDefinition.model_validate(experience)


@pytest.mark.parametrize(
    "patch",
    [
        {"variable": "missing"},
        {"operator": "greater"},
        {"value": "unknown"},
        {"target": "missing"},
    ],
)
def test_invalid_decision_cases(experience, patch):
    experience["nodes"]["decide"]["cases"][0].update(patch)
    with pytest.raises(ValidationError):
        ExperienceDefinition.model_validate(experience)


@pytest.mark.parametrize(
    "overrides",
    [
        {"max_length": 17},
        {"min_length": 0},
        {"min_length": 9, "max_length": 8},
        {"minimum": 0},
        {"max_length": "8"},
        {"min_length": 3},  # Excludes both declared enum members.
        {"enum": ["a"]},
    ],
)
def test_collect_overrides_cannot_widen_or_change_type(experience, overrides):
    experience["nodes"]["collect"]["validation"] = overrides
    with pytest.raises(ValidationError):
        ExperienceDefinition.model_validate(experience)


def test_narrowing_collect_does_not_restrict_existing_default(experience):
    experience["nodes"]["collect"]["validation"] = {"min_length": 2, "max_length": 2}
    assert (
        ExperienceDefinition.model_validate(experience).variables["code"].default == "a"
    )


@pytest.mark.parametrize(
    "overrides",
    [
        {"minimum": -1},
        {"maximum": 11},
        {"minimum": 9, "maximum": 8},
        {"minimum": 1.0},
        {"min_length": 1},
        {"maximum": float("inf")},
    ],
)
def test_numeric_collect_narrowing(experience, overrides):
    experience["variables"]["code"] = {
        "type": "integer",
        "minimum": 0,
        "maximum": 10,
        "sensitivity": "sensitive",
        "persistence": "conversation",
    }
    experience["nodes"]["decide"]["cases"] = []
    experience["nodes"]["collect"]["validation"] = {"minimum": 1, "maximum": 9}
    ExperienceDefinition.model_validate(experience)
    experience["nodes"]["collect"]["validation"] = overrides
    with pytest.raises(ValidationError):
        ExperienceDefinition.model_validate(experience)


def test_exact_resource_boundaries(experience):
    experience["variables"].update(
        {
            f"v{index}": {
                "type": "boolean",
                "sensitivity": "public",
                "persistence": "conversation",
            }
            for index in range(63)
        }
    )
    experience["capability_refs"] = {
        f"a{index}": {"id": "not-resolved", "version": "0.0"} for index in range(64)
    }
    experience["messages"].update({f"m{index}": "x" for index in range(254)})
    experience["nodes"]["menu"]["choices"] = [
        {"id": f"c{index}", "label": "Continue", "target": "collect"}
        for index in range(32)
    ]
    experience["nodes"]["decide"]["cases"] = [
        {"variable": "code", "operator": "equals", "value": "a", "target": "end"}
        for _ in range(32)
    ]
    experience["nodes"]["collect"]["next"] = "n0"
    experience["nodes"].update(
        {
            f"n{index}": {
                "type": "collect",
                "message": "prompt",
                "variable": "code",
                "next": f"n{index + 1}" if index < 123 else "decide",
            }
            for index in range(124)
        }
    )
    ExperienceDefinition.model_validate(experience)
    for section, key, value in [
        ("variables", "extra", experience["variables"]["v0"]),
        ("capability_refs", "extra", {"id": "lookup", "version": "1.0"}),
        ("messages", "extra", "x"),
        ("nodes", "extra", {"type": "end", "message": "end"}),
    ]:
        over = deepcopy(experience)
        over[section][key] = value
        with pytest.raises(ValidationError):
            ExperienceDefinition.model_validate(over)
    for node_id, field in [("menu", "choices"), ("decide", "cases")]:
        over = deepcopy(experience)
        over["nodes"][node_id][field].append(over["nodes"][node_id][field][0])
        with pytest.raises(ValidationError):
            ExperienceDefinition.model_validate(over)


def test_message_and_document_utf8_limits(experience):
    experience["messages"]["prompt"] = "x" * 4096
    ExperienceDefinition.model_validate(experience)
    experience["messages"]["prompt"] += "x"
    with pytest.raises(ValidationError):
        ExperienceDefinition.model_validate(experience)
    experience["messages"] = {
        "prompt": "x" * 4096,
        "end": "x" * 4096,
        **{f"m{index}": "x" * 4096 for index in range(62)},
    }
    # Add semantic defaults before measuring the serialized resource budget.
    experience["navigation"] = {"history_return": False}
    experience["nodes"]["menu"]["choices"][0]["enabled"] = True
    size = len(
        json.dumps(
            experience, sort_keys=True, separators=(",", ":"), ensure_ascii=False
        ).encode()
    )
    experience["messages"]["m61"] = "x" * (4096 - (size - MAX_DOCUMENT_BYTES))
    model = ExperienceDefinition.model_validate(experience)
    assert len(model.canonical_json().encode()) == MAX_DOCUMENT_BYTES
    experience["messages"]["m61"] += "é"
    with pytest.raises(ValidationError, match="256 KiB"):
        ExperienceDefinition.model_validate(experience)


def test_json_duplicates_and_reference_versions(experience):
    encoded = json.dumps(experience)
    encoded = encoded.replace('"entry": "menu"', '"entry": "end", "entry": "menu"')
    with pytest.raises(ValidationError, match="Duplicate"):
        ExperienceDefinition.model_validate_json(encoded)
    experience["capability_refs"]["lookup"]["version"] = "latest"
    with pytest.raises(ValidationError):
        ExperienceDefinition.model_validate(experience)

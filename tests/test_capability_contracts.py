import builtins
import json
import socket
from copy import deepcopy

import pytest
from pydantic import ValidationError

from ussd_app.domain.capabilities import (
    MAX_DOCUMENT_BYTES,
    CapabilityReference,
    CapabilityVersion,
    ObjectSchema,
    ScalarSchema,
)


@pytest.fixture
def capability():
    return {
        "id": "status.Lookup-1",
        "contract_version": "1.0",
        "inputs": {
            "$schema": "https://json-schema.org/draft/2020-12/schema",
            "type": "object",
            "properties": {
                "code": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 32,
                    "enum": ["a", "b"],
                },
                "count": {"type": "integer", "minimum": 0, "maximum": 100},
                "ratio": {"type": "number", "minimum": -1.5, "maximum": 1},
                "active": {"type": "boolean", "enum": [True, False]},
            },
            "required": ["code", "count"],
            "additionalProperties": False,
        },
        "outputs": {
            "type": "object",
            "properties": {
                "state": {
                    "type": "string",
                    "maxLength": 32,
                    "enum": ["available", "degraded"],
                }
            },
            "required": ["state"],
            "additionalProperties": False,
        },
        "execution": {
            "kind": "http",
            "integration_revision": "integration.rev-1",
            "method": "POST",
            "path": "/status/{code}",
        },
        "policy": {
            "effect": "read",
            "risk": "R0",
            "confirmation_required": False,
        },
    }


@pytest.mark.parametrize("generic", [False, True])
def test_bindings_roundtrip_without_io(capability, monkeypatch, generic):
    if generic:
        capability["execution"] = {
            "kind": "generic_operation",
            "operation_id": "lookup",
            "operation_version": "2.10",
        }

    def forbidden(*args, **kwargs):
        pytest.fail("Contract validation must not perform file or network I/O")

    monkeypatch.setattr(builtins, "open", forbidden)
    monkeypatch.setattr(socket, "socket", forbidden)
    model = CapabilityVersion.model_validate(capability)
    encoded = model.canonical_json()
    assert CapabilityVersion.model_validate_json(encoded) == model
    assert CapabilityVersion.model_validate_json(model.model_dump_json()) == model
    assert model.model_dump(mode="json") == capability
    assert json.loads(encoded) == capability
    assert model.inputs.required == ["code", "count"]
    assert model.inputs.properties["ratio"].minimum == -1.5
    assert model.policy.effect == "read"  # POST does not imply a write.


@pytest.mark.parametrize(
    "schema",
    [
        {"type": "string"},
        {"type": "string", "maxLength": 4097},
        {"type": "string", "minLength": 4, "maxLength": 3},
        {"type": "string", "maxLength": "32"},
        {"type": "string", "maxLength": True},
        {"type": "string", "maxLength": 1, "enum": ["ab"]},
        {"type": "string", "maxLength": 32, "enum": [1]},
        {"type": "string", "maxLength": 32, "enum": ["a", "a"]},
        {"type": "string", "maxLength": 32, "enum": []},
        {"type": "string", "maxLength": 32, "minimum": 0},
        {"type": "string", "max_length": 32},
        {"type": "string", "maxLength": 32, "pattern": ".*"},
        {"type": "string", "maxLength": 32, "default": "a"},
        {"type": "string", "maxLength": 32, "enum": None},
        {"type": "integer", "minimum": 0},
        {"type": "integer", "minimum": 0.0, "maximum": 1},
        {"type": "integer", "minimum": False, "maximum": 1},
        {"type": "integer", "minimum": 0, "maximum": 1, "enum": [True]},
        {"type": "integer", "minimum": 0, "maximum": 1, "enum": [1.0]},
        {"type": "integer", "minimum": 2, "maximum": 1},
        {"type": "number", "minimum": 0, "maximum": float("inf")},
        {"type": "number", "minimum": float("nan"), "maximum": 1},
        {"type": "number", "minimum": 0, "maximum": 1, "enum": [2]},
        {"type": "number", "minimum": 0, "maximum": 1, "enum": [1, 1.0]},
        {"type": "boolean", "enum": [0]},
        {"type": "boolean", "maximum": 1},
        {"type": ["string", "null"], "maxLength": 32},
        {"type": "array", "items": {"type": "boolean"}},
        {"type": "object", "properties": {}},
        {"$ref": "https://schemas.invalid/remote"},
        {"type": "boolean", "oneOf": [{"type": "boolean"}]},
    ],
)
def test_unsupported_or_unbounded_scalar_schema(schema):
    with pytest.raises(ValidationError):
        ScalarSchema.model_validate(schema)


@pytest.mark.parametrize(
    ("schema", "accepted", "rejected"),
    [
        (
            {"type": "string", "minLength": 1, "maxLength": 2},
            ["a", "ab"],
            ["", "abc", 1, True, None],
        ),
        (
            {"type": "integer", "minimum": 0, "maximum": 2},
            [0, 2],
            [-1, 3, 1.0, True, "1", None],
        ),
        (
            {"type": "number", "minimum": -1, "maximum": 2},
            [-1, 1.5, 2],
            [True, "1", float("inf"), float("nan"), None],
        ),
        ({"type": "boolean"}, [True, False], [0, 1, "true", None]),
    ],
)
def test_explicit_scalar_validation(schema, accepted, rejected):
    model = ScalarSchema.model_validate(schema)
    for value in accepted:
        model.validate_value(value)
    for value in rejected:
        with pytest.raises(ValueError):
            model.validate_value(value)


@pytest.mark.parametrize(
    "patch",
    [
        {"required": ["missing"]},
        {"required": ["code", "code"]},
        {"required": None},
        {"additionalProperties": True},
        {"additionalProperties": 0},
        {"additionalProperties": "false"},
        {"additional_properties": False},
        {"$schema": "http://json-schema.org/draft-07/schema"},
        {"$ref": "https://schemas.invalid/remote"},
        {"unevaluatedProperties": False},
        {"allOf": []},
        {"properties": {"bad/name": {"type": "boolean"}}},
    ],
)
def test_invalid_object_vocabulary(capability, patch):
    schema = deepcopy(capability["inputs"])
    schema.update(patch)
    if "additional_properties" in patch:
        del schema["additionalProperties"]
    with pytest.raises(ValidationError):
        ObjectSchema.model_validate(schema)


@pytest.mark.parametrize(
    "path",
    [
        "https://example.invalid/a",
        "//example.invalid/a",
        "///example.invalid/a",
        "relative",
        "/../a",
        "/a/./b",
        "/a/%2e%2e/b",
        "/a/%252e%252e/b",
        "/%2fexample.invalid",
        "/a\\..\\b",
        "/a%5c..%5cb",
        "/a?token=example",
        "/a#fragment",
        "/a\nb",
        "/a%00b",
        "/a/{secret:API_KEY}",
        "/a/{CONNECTOR:KEY}",
        "/a/{unknown",
        "/a/" + "x" * 2046,
    ],
)
def test_unsafe_http_paths(capability, path):
    capability["execution"]["path"] = path
    with pytest.raises(ValidationError):
        CapabilityVersion.model_validate(capability)


@pytest.mark.parametrize(
    "version",
    ["latest", "1", "01.0", "1.00", "-1.0", "1.0.0", "1.0\n", "1" * 15 + ".0", 1.0],
)
def test_versions_are_exact(capability, version):
    capability["contract_version"] = version
    with pytest.raises(ValidationError):
        CapabilityVersion.model_validate(capability)
    with pytest.raises(ValidationError):
        CapabilityReference.model_validate({"id": "lookup", "version": version})
    capability["contract_version"] = "1.0"
    capability["execution"] = {
        "kind": "generic_operation",
        "operation_id": "lookup",
        "operation_version": version,
    }
    with pytest.raises(ValidationError):
        CapabilityVersion.model_validate(capability)


@pytest.mark.parametrize("effect", ["read", "write"])
@pytest.mark.parametrize("risk", ["R0", "R1", "R2", "R3"])
@pytest.mark.parametrize("confirmation", [False, True])
def test_policy_matrix(capability, effect, risk, confirmation):
    capability["policy"] = {
        "effect": effect,
        "risk": risk,
        "confirmation_required": confirmation,
    }
    valid = not (effect == "write" and risk == "R0") and (
        confirmation or (effect == "read" and risk == "R0")
    )
    if valid:
        assert CapabilityVersion.model_validate(capability).policy.risk == risk
    else:
        with pytest.raises(ValidationError):
            CapabilityVersion.model_validate(capability)


@pytest.mark.parametrize(
    ("section", "key", "value"),
    [
        (None, "tenant_id", "client-asserted"),
        (None, "principal", "client-asserted"),
        (None, "credentials", "not-allowed"),
        (None, "description", "x" * 501),
        (None, "id", "x" * 65),
        (None, "id", "é"),
        ("execution", "host", "https://example.invalid"),
        ("execution", "handler", "uploaded.py"),
        ("execution", "kind", "plugin"),
        ("execution", "method", "get"),
        ("execution", "integration_revision", "latest/revision"),
        ("policy", "confirmation_required", 1),
        ("policy", "confirmation_required", "true"),
        ("policy", "risk", "R4"),
        ("policy", "effect", "unknown"),
    ],
)
def test_unknown_binding_policy_metadata(capability, section, key, value):
    target = capability if section is None else capability[section]
    target[key] = value
    with pytest.raises(ValidationError):
        CapabilityVersion.model_validate(capability)


@pytest.mark.parametrize("section", ["inputs", "outputs", "execution", "policy"])
def test_required_sections(capability, section):
    del capability[section]
    with pytest.raises(ValidationError):
        CapabilityVersion.model_validate(capability)


def test_property_enum_and_text_boundaries(capability):
    schema = capability["inputs"]
    schema["properties"] = {
        f"p{index}": {"type": "string", "maxLength": 4096} for index in range(32)
    }
    schema["required"] = list(schema["properties"])
    schema["properties"]["p0"]["enum"] = [str(index) for index in range(64)]
    capability["description"] = "x" * 500
    capability["execution"]["path"] = "/" + "x" * 2047
    CapabilityVersion.model_validate(capability)
    too_many = deepcopy(capability)
    too_many["inputs"]["properties"]["p32"] = {"type": "boolean"}
    with pytest.raises(ValidationError):
        CapabilityVersion.model_validate(too_many)
    schema["properties"]["p0"]["enum"].append("extra")
    with pytest.raises(ValidationError):
        CapabilityVersion.model_validate(capability)


def test_document_size_exact_utf8_limit(capability):
    schema = capability["inputs"]
    schema["properties"] = {
        "text": {
            "type": "string",
            "maxLength": 4096,
            "enum": [f"{index}:" + "x" * 4090 for index in range(64)],
        }
    }
    schema["required"] = []
    values = schema["properties"]["text"]["enum"]
    # Measure compact canonical JSON, not Python character count or raw whitespace.
    size = len(
        json.dumps(
            capability, sort_keys=True, separators=(",", ":"), ensure_ascii=False
        ).encode()
    )
    values[-1] = values[-1][: len(values[-1]) - (size - MAX_DOCUMENT_BYTES)]
    model = CapabilityVersion.model_validate(capability)
    assert len(model.canonical_json().encode()) == MAX_DOCUMENT_BYTES
    values[-1] += "é"
    with pytest.raises(ValidationError, match="256 KiB"):
        CapabilityVersion.model_validate(capability)


def test_json_rejects_duplicate_keys_and_nonfinite_numbers(capability):
    encoded = json.dumps(capability)
    duplicate = encoded.replace(
        '"contract_version": "1.0"',
        '"contract_version": "2.0", "contract_version": "1.0"',
    )
    with pytest.raises(ValidationError, match="Duplicate"):
        CapabilityVersion.model_validate_json(duplicate)
    with pytest.raises(ValidationError, match="Nonfinite"):
        CapabilityVersion.model_validate_json(
            encoded.replace('"minimum": -1.5', '"minimum": NaN')
        )

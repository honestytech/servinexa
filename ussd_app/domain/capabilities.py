"""Pure, bounded capability declarations; acceptance grants no execution authority.

This is an internal JSON Schema-compatible subset, not a registry, dispatcher,
egress approval, confirmation proof or arbitrary JSON Schema implementation.
"""

import json
import math
import re
from typing import Annotated, Literal
from urllib.parse import unquote

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictFloat,
    StrictInt,
    StrictStr,
    ValidationError,
    model_serializer,
    model_validator,
)

MAX_DOCUMENT_BYTES = 256 * 1024
Identifier = Annotated[
    StrictStr, Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$", max_length=64)
]
ContractVersion = Annotated[
    StrictStr,
    Field(pattern=r"^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$", max_length=16),
]
Scalar = (
    Annotated[StrictStr, Field(max_length=4096)] | StrictInt | StrictFloat | StrictBool
)
Numeric = StrictInt | StrictFloat
ScalarType = Literal["string", "integer", "number", "boolean"]


class ContractModel(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        strict=True,
        validate_default=True,
        allow_inf_nan=False,
        serialize_by_alias=True,
    )

    @model_serializer(mode="wrap")
    def semantic_fields(self, handler):
        return {key: value for key, value in handler(self).items() if value is not None}

    @model_validator(mode="after")
    def no_explicit_nulls(self):
        for name in self.model_fields_set:
            if getattr(self, name) is None:
                raise ValueError(f"{name} must be omitted rather than null")
        return self


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Duplicate JSON object key: {key}")
        result[key] = value
    return result


def _invalid_constant(value):
    raise ValueError(f"Nonfinite JSON number: {value}")


class ContractDocument(ContractModel):
    """Document parsing rejects duplicate keys; serialization preserves list order."""

    @classmethod
    def model_validate_json(cls, json_data, **kwargs):
        try:
            data = json.loads(
                json_data,
                object_pairs_hook=_unique_object,
                parse_constant=_invalid_constant,
            )
        except (ValueError, UnicodeDecodeError) as exc:
            raise ValidationError.from_exception_data(
                cls.__name__,
                [
                    {
                        "type": "value_error",
                        "loc": (),
                        "input": json_data,
                        "ctx": {"error": exc},
                    }
                ],
            ) from exc
        return cls.model_validate(data, **kwargs)

    def canonical_json(self) -> str:
        """Deterministic semantic JSON, not an RFC 8785 signing format."""
        result = json.dumps(
            self.model_dump(mode="json", by_alias=True, exclude_none=True),
            ensure_ascii=False,
            allow_nan=False,
            sort_keys=True,
            separators=(",", ":"),
        )
        if len(result.encode("utf-8")) > MAX_DOCUMENT_BYTES:
            raise ValueError("Canonical JSON exceeds 256 KiB")
        return result

    @model_validator(mode="after")
    def bounded_document(self):
        self.canonical_json()
        return self


class ScalarSchema(ContractModel):
    """One bounded scalar property in the approved JSON Schema vocabulary."""

    type: ScalarType
    enum: list[Scalar] | None = Field(default=None, min_length=1, max_length=64)
    min_length: StrictInt | None = Field(default=None, alias="minLength", ge=0)
    max_length: StrictInt | None = Field(default=None, alias="maxLength", ge=0, le=4096)
    minimum: Numeric | None = None
    maximum: Numeric | None = None

    @model_validator(mode="after")
    def consistent_bounds(self):
        if self.type == "string":
            if self.minimum is not None or self.maximum is not None:
                raise ValueError("Strings cannot have numeric bounds")
            if self.max_length is None:
                raise ValueError("Strings require maxLength")
            if (self.min_length or 0) > self.max_length:
                raise ValueError("String bounds are inconsistent")
        elif self.type in ("integer", "number"):
            if self.min_length is not None or self.max_length is not None:
                raise ValueError("Numbers cannot have length bounds")
            if self.minimum is None or self.maximum is None:
                raise ValueError("Numbers require minimum and maximum")
            for bound in (self.minimum, self.maximum):
                if self.type == "integer" and type(bound) is not int:
                    raise ValueError("Integer bounds must be integers")
                if isinstance(bound, float) and not math.isfinite(bound):
                    raise ValueError("Numeric bounds must be finite")
            if self.minimum > self.maximum:
                raise ValueError("Numeric bounds are inconsistent")
        elif any(
            value is not None
            for value in (
                self.min_length,
                self.max_length,
                self.minimum,
                self.maximum,
            )
        ):
            raise ValueError("Booleans cannot have length or numeric bounds")
        if self.enum is not None:
            for index, value in enumerate(self.enum):
                self.validate_value(value, check_enum=False)
                if value in self.enum[:index]:
                    raise ValueError("Enum values must be unique")
        return self

    def validate_value(self, value, *, check_enum=True) -> None:
        """Validate a scalar without coercion; does not evaluate an operation."""
        types = {
            "string": (str,),
            "integer": (int,),
            "number": (int, float),
            "boolean": (bool,),
        }
        if type(value) not in types[self.type]:
            raise ValueError(f"Value must match declared {self.type} type")
        if self.type == "string":
            if not (self.min_length or 0) <= len(value) <= self.max_length:
                raise ValueError("String value is outside its bounds")
        elif self.type in ("integer", "number"):
            if isinstance(value, float) and not math.isfinite(value):
                raise ValueError("Numeric values must be finite")
            if not self.minimum <= value <= self.maximum:
                raise ValueError("Numeric value is outside its bounds")
        if check_enum and self.enum is not None and value not in self.enum:
            raise ValueError("Value is not a declared enum member")


class ObjectSchema(ContractModel):
    type: Literal["object"]
    properties: dict[Identifier, ScalarSchema] = Field(max_length=32)
    required: list[Identifier] = Field(max_length=32)
    additional_properties: Literal[False] = Field(alias="additionalProperties")
    schema_uri: Literal["https://json-schema.org/draft/2020-12/schema"] | None = Field(
        default=None, alias="$schema"
    )

    @model_validator(mode="before")
    @classmethod
    def strict_additional_properties(cls, value):
        if (
            isinstance(value, dict)
            and type(value.get("additionalProperties")) is not bool
        ):
            raise ValueError("additionalProperties must be the boolean false")
        return value

    @model_validator(mode="after")
    def valid_required(self):
        if len(set(self.required)) != len(self.required):
            raise ValueError("Required property names must be unique")
        if not set(self.required) <= self.properties.keys():
            raise ValueError("Required properties must be declared")
        return self

    def validate_payload(self, payload: dict) -> None:
        if type(payload) is not dict:
            raise ValueError("Capability payload must be an object")
        if (
            set(payload) - self.properties.keys()
            or not set(self.required) <= payload.keys()
        ):
            raise ValueError("Capability payload fields do not match its schema")
        for name, value in payload.items():
            self.properties[name].validate_value(value)


def validate_mapping(producer: ScalarSchema, consumer: ScalarSchema) -> None:
    """Require assignable scalar domains, without implicit conversion."""
    if producer.type != consumer.type and not (
        producer.type == "integer" and consumer.type == "number"
    ):
        raise ValueError("Mapping scalar types are incompatible")
    if producer.enum is not None:
        for value in producer.enum:
            consumer.validate_value(value)
        return
    if consumer.enum is not None:
        raise ValueError("Mapping requires a compatible producer enum")
    if producer.type == "string":
        if (producer.min_length or 0) < (
            consumer.min_length or 0
        ) or producer.max_length > consumer.max_length:
            raise ValueError("Mapping string bounds are incompatible")
    elif producer.type in ("integer", "number"):
        if producer.minimum < consumer.minimum or producer.maximum > consumer.maximum:
            raise ValueError("Mapping numeric bounds are incompatible")


class CapabilityReference(ContractModel):
    id: Identifier
    version: ContractVersion


class HttpBinding(ContractModel):
    kind: Literal["http"]
    integration_revision: Identifier
    method: Literal["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]
    path: StrictStr = Field(min_length=1, max_length=2048)

    @model_validator(mode="after")
    def safe_relative_path(self):
        decoded = self.path
        # Inspect encoded traversal/separators too; no integration is looked up.
        for _ in range(8):
            expanded = unquote(decoded, errors="strict")
            if expanded == decoded:
                break
            decoded = expanded
        else:
            raise ValueError("Path encoding is excessively nested")
        if (
            not decoded.startswith("/")
            or decoded.startswith("//")
            or any(char in decoded for char in "\\?#")
            or any(ord(char) < 32 or ord(char) == 127 for char in decoded)
            or any(part in (".", "..") for part in decoded.split("/"))
        ):
            raise ValueError("HTTP path must be relative and free of traversal")
        literal = re.sub(r"\{[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\}", "", decoded)
        if "{" in literal or "}" in literal:
            raise ValueError("Path templates must be identifiers, never secrets")
        return self


class GenericOperationBinding(ContractModel):
    kind: Literal["generic_operation"]
    operation_id: Identifier
    operation_version: ContractVersion


ExecutionBinding = Annotated[
    HttpBinding | GenericOperationBinding, Field(discriminator="kind")
]


class CapabilityPolicy(ContractModel):
    effect: Literal["read", "write"]
    risk: Literal["R0", "R1", "R2", "R3"]
    confirmation_required: StrictBool

    @model_validator(mode="after")
    def consistent_policy(self):
        if self.risk == "R0" and self.effect != "read":
            raise ValueError("R0 must be read-only")
        if (
            self.effect == "write" or self.risk != "R0"
        ) and not self.confirmation_required:
            raise ValueError("Writes and R1-R3 require confirmation")
        return self


class CapabilityVersion(ContractDocument):
    id: Identifier
    contract_version: ContractVersion
    inputs: ObjectSchema
    outputs: ObjectSchema
    execution: ExecutionBinding
    policy: CapabilityPolicy
    description: StrictStr | None = Field(default=None, max_length=500)

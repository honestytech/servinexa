"""Typed mock execution boundary; signatures do not authorize live business effects."""

import hmac
import json
from hashlib import sha256
from typing import Annotated, Literal, Protocol

from pydantic import Field, StrictBool, StrictInt, StrictStr, model_validator

from ussd_app.domain.capabilities import (
    CapabilityPolicy,
    CapabilityReference,
    ContractDocument,
    ContractModel,
    Identifier,
    Scalar,
)

Digest = Annotated[StrictStr, Field(pattern=r"^[a-f0-9]{64}$", max_length=64)]


def digest(value: object) -> str:
    return sha256(
        json.dumps(
            value,
            sort_keys=True,
            separators=(",", ":"),
            ensure_ascii=False,
            allow_nan=False,
        ).encode()
    ).hexdigest()


class InvocationRequest(ContractDocument):
    invocation_id: Digest
    execution_id: Identifier
    definition_digest: Digest
    node_id: Identifier
    ordinal: int = Field(ge=0, le=1024)
    capability: CapabilityReference
    capability_digest: Digest
    inputs: dict[Identifier, Scalar] = Field(max_length=32, repr=False)
    input_digest: Digest
    permission: Identifier
    policy: CapabilityPolicy
    confirmed: StrictBool
    max_attempts: StrictInt = Field(default=1, ge=1, le=1)

    def safe_summary(self) -> dict:
        result = self.model_dump(mode="json")
        result["inputs"] = {key: "[redacted]" for key in self.inputs}
        return result


class InvocationResult(ContractDocument):
    invocation_id: Digest
    input_digest: Digest
    capability_digest: Digest
    status: Literal["succeeded", "failed", "pending", "unknown"]
    outputs: dict[Identifier, Scalar] = Field(
        default_factory=dict, max_length=32, repr=False
    )
    error_code: Identifier | None = None
    signature: Digest

    @model_validator(mode="after")
    def outcome_shape(self):
        if self.status != "succeeded" and self.outputs:
            raise ValueError("Only success may contain business outputs")
        if self.status == "succeeded" and self.error_code is not None:
            raise ValueError("Successful result cannot contain an error")
        return self

    def unsigned(self) -> dict:
        data = self.model_dump(mode="json")
        data.pop("signature")
        return data

    def safe_summary(self) -> dict:
        data = self.model_dump(mode="json")
        data["outputs"] = {key: "[redacted]" for key in self.outputs}
        return data


class PendingInvocation(ContractModel):
    request: InvocationRequest
    uncertain: StrictBool = False


class CapabilityExecutor(Protocol):
    def execute(self, request: InvocationRequest) -> InvocationResult: ...


def sign_result(data: dict, key: bytes) -> InvocationResult:
    if len(key) < 32:
        raise ValueError("Mock result verification key must be at least 32 bytes")
    result = InvocationResult.model_validate({**data, "signature": "0" * 64})
    signature = hmac.new(key, digest(result.unsigned()).encode(), "sha256").hexdigest()
    return result.model_copy(update={"signature": signature})


def verify_result(result: InvocationResult, key: bytes) -> bool:
    expected = hmac.new(key, digest(result.unsigned()).encode(), "sha256").hexdigest()
    return hmac.compare_digest(result.signature, expected)

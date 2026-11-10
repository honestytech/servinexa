"""Configuration-only local mock executor. Never performs HTTP or real operations."""

from typing import Literal

from pydantic import Field

from ussd_app.domain.capabilities import (
    CapabilityVersion,
    ContractModel,
    Identifier,
    Scalar,
)
from ussd_app.domain.invocations import (
    InvocationRequest,
    InvocationResult,
    digest,
    sign_result,
)


class MockResponse(ContractModel):
    status: Literal["succeeded", "failed", "pending", "unknown"]
    outputs: dict[Identifier, Scalar] = Field(
        default_factory=dict, max_length=32, repr=False
    )
    error_code: Identifier | None = None


class MockCapabilityExecutor:
    def __init__(
        self,
        capabilities: tuple[CapabilityVersion, ...],
        responses: dict[tuple[str, str], MockResponse],
        *,
        permissions: frozenset[str],
        result_key: bytes,
    ):
        if len(result_key) < 32 or len(capabilities) > 64 or len(responses) > 64:
            raise ValueError("Mock configuration exceeds its bounds")
        self._key = result_key
        self._permissions = frozenset(permissions)
        self._catalog = {}
        for capability in capabilities:
            snapshot = CapabilityVersion.model_validate(capability.model_dump())
            key = (snapshot.id, snapshot.contract_version)
            if key in self._catalog:
                raise ValueError("Duplicate mock capability")
            self._catalog[key] = snapshot
        if set(responses) - self._catalog.keys():
            raise ValueError("Mock response needs an exact registered capability")
        self._responses = {
            key: MockResponse.model_validate(value.model_dump())
            for key, value in responses.items()
        }
        self._cache: dict[str, tuple[str, InvocationResult]] = {}
        self.executions = 0

    def execute(self, request: InvocationRequest) -> InvocationResult:
        request = InvocationRequest.model_validate(request.model_dump(warnings=False))
        capability = self._catalog.get(
            (request.capability.id, request.capability.version)
        )
        if capability is None or request.capability_digest != digest(
            capability.model_dump(mode="json")
        ):
            raise ValueError("Mock capability identity does not match")
        capability.inputs.validate_payload(request.inputs)
        identity = {
            "execution": request.execution_id,
            "definition": request.definition_digest,
            "node": request.node_id,
            "ordinal": request.ordinal,
            "capability": request.capability_digest,
            "input": request.input_digest,
        }
        if (
            request.input_digest != digest(request.inputs)
            or request.invocation_id != digest(identity)
            or request.policy != capability.policy
        ):
            raise ValueError("Invocation identity, payload or policy changed")
        if request.permission not in self._permissions or (
            capability.policy.confirmation_required and not request.confirmed
        ):
            return sign_result(
                {
                    "invocation_id": request.invocation_id,
                    "input_digest": request.input_digest,
                    "capability_digest": request.capability_digest,
                    "status": "failed",
                    "error_code": "FORBIDDEN",
                },
                self._key,
            )
        fingerprint = digest(request.model_dump(mode="json"))
        cached = self._cache.get(request.invocation_id)
        if cached is not None:
            if cached[0] != fingerprint:
                raise ValueError("Invocation ID reused for a different request")
            return cached[1].model_copy(deep=True)
        if len(self._cache) >= 1024:
            raise ValueError("Mock idempotency cache is full")
        response = self._responses.get(
            (capability.id, capability.contract_version),
            MockResponse(status="failed", error_code="NOT_SUPPORTED"),
        )
        if response.status == "succeeded":
            capability.outputs.validate_payload(response.outputs)
        self.executions += 1
        result = sign_result(
            {
                "invocation_id": request.invocation_id,
                "input_digest": request.input_digest,
                "capability_digest": request.capability_digest,
                **response.model_dump(mode="json"),
            },
            self._key,
        )
        self._cache[request.invocation_id] = (fingerprint, result.model_copy(deep=True))
        return result

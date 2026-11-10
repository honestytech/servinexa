"""Approved non-production capability adapter over the existing REST request helpers."""

import copy
import json
import os
import re
from contextlib import closing
from dataclasses import dataclass, field
from threading import Event
from typing import Protocol
from urllib.parse import urlsplit

import httpcore
import httpx

from ussd_app.application.connectors import ConnectorClient, ConnectorError
from ussd_app.domain.capabilities import CapabilityVersion, HttpBinding
from ussd_app.domain.invocations import InvocationRequest, digest, sign_result
from ussd_app.domain.menu import SAFE_METHODS, Connector, validate_parameters
from ussd_app.infrastructure.http_egress import EgressPolicy, PinnedTransport

PATH_SLOT = re.compile(r"\{([A-Za-z0-9][A-Za-z0-9_.-]{0,63})\}")


class SecretProvider(Protocol):
    def resolve(
        self, tenant_id: str, integration_revision: str, reference: str
    ) -> str: ...


class EnvironmentSecrets:
    """Operator-approved scope-to-environment aliases; resolve afresh for rotation."""

    def __init__(self, references):
        self.references = dict(references)
        if any(
            not re.fullmatch(r"[A-Z][A-Z0-9_]{0,127}", name)
            for name in self.references.values()
        ):
            raise ValueError("Invalid environment alias")

    def resolve(self, tenant_id, integration_revision, reference):
        variable = self.references.get((tenant_id, integration_revision, reference))
        value = os.environ.get(variable, "") if variable else ""
        if not value:
            raise ConnectorError("UnavailableScopedSecret")
        return value


@dataclass(frozen=True)
class HttpIntegration:
    tenant_id: str
    capability_id: str
    version: str
    integration_revision: str
    capability_digest: str
    connector: Connector = field(repr=False)
    egress: EgressPolicy
    success_contract: str
    path_parameters: dict[str, str] = field(default_factory=dict)
    query_parameters: dict[str, str] = field(default_factory=dict)
    body_parameters: dict[str, str] = field(default_factory=dict)
    output_parameters: dict[str, str] = field(default_factory=dict)
    success_statuses: frozenset[int] = frozenset({200, 201, 204})
    definitive_failure_statuses: frozenset[int] = frozenset()
    failure_contract: str = ""
    provider_idempotency: bool = False
    idempotency_contract: str = ""
    request_limit: int = 65536
    response_limit: int = 65536

    def fingerprint(self):
        return digest(
            {
                "tenant": self.tenant_id,
                "capability": self.capability_id,
                "version": self.version,
                "revision": self.integration_revision,
                "capability_digest": self.capability_digest,
                "connector": self.connector.model_dump(mode="json"),
                "egress": {
                    "origin": self.egress.origin,
                    "addresses": sorted(self.egress.addresses),
                    "local_fixture": self.egress.local_fixture,
                },
                "success_contract": self.success_contract,
                "path": self.path_parameters,
                "query": self.query_parameters,
                "body": self.body_parameters,
                "outputs": self.output_parameters,
                "success": sorted(self.success_statuses),
                "failure": sorted(self.definitive_failure_statuses),
                "failure_contract": self.failure_contract,
                "idempotency": self.provider_idempotency,
                "idempotency_contract": self.idempotency_contract,
                "request_limit": self.request_limit,
                "response_limit": self.response_limit,
            }
        )


@dataclass
class MappedRequest:
    """The typed subset of REST fields consumed by ConnectorClient.prepare_request."""

    method: str
    path: str
    query_params: dict
    body: dict
    body_type: str
    headers: dict = field(default_factory=dict)
    header_secrets: dict = field(default_factory=dict)
    content_type: str | None = None
    form_fields: dict = field(default_factory=dict)
    raw_body: str = ""


class ScopedConnectorClient(ConnectorClient):
    def __init__(self, integration, secrets):
        super().__init__(
            [urlsplit(integration.connector.base_url).hostname],
            allowed_secrets=integration.connector.secret_references(),
        )
        self.integration = integration
        self.secrets = secrets
        self.sensitive_values = []

    def secret(self, reference):
        if reference not in self.allowed_secrets:
            raise ConnectorError("UnapprovedSecretReference")
        value = self.secrets.resolve(
            self.integration.tenant_id,
            self.integration.integration_revision,
            reference,
        )
        if type(value) is not str or not value or len(value) > 4096:
            raise ConnectorError("InvalidScopedSecret")
        self.sensitive_values.append(value)
        return value


def strict_json(data):
    def unique(pairs):
        result = dict(pairs)
        if len(result) != len(pairs):
            raise ValueError("DuplicateResponseFields")
        return result

    def nonfinite(value):
        raise ValueError("NonfiniteResponse")

    return json.loads(data, object_pairs_hook=unique, parse_constant=nonfinite)


class HttpCapabilityExecutor:
    def __init__(
        self,
        capabilities,
        integrations,
        secrets,
        *,
        result_key,
        enable_nonproduction=False,
        cancellation=None,
        ssl_context=None,
    ):
        if type(result_key) is not bytes or len(result_key) < 32:
            raise ValueError("Explicit result verification key required")
        if len(capabilities) > 64 or len(integrations) > 64:
            raise ValueError("HTTP registry bound exceeded")
        self.catalog = {}
        for capability in capabilities:
            cap = CapabilityVersion.model_validate(capability.model_dump())
            key = (cap.id, cap.contract_version)
            if key in self.catalog:
                raise ValueError("Duplicate capability")
            self.catalog[key] = cap
        self.integrations = {}
        for candidate in integrations:
            integration = copy.deepcopy(candidate)
            cap = self.catalog.get((integration.capability_id, integration.version))
            if cap is None or not isinstance(cap.execution, HttpBinding):
                raise ValueError("HTTP capability registration required")
            self._validate_integration(integration, cap)
            key = (integration.tenant_id, cap.id, cap.contract_version)
            if key in self.integrations:
                raise ValueError("Duplicate scoped integration")
            self.integrations[key] = (integration, integration.fingerprint())
        self.secrets = secrets
        self.key = result_key
        self.enabled = enable_nonproduction is True
        self.cancellation = cancellation if cancellation is not None else Event()
        self.ssl_context = ssl_context
        self.context = None

    @staticmethod
    def _validate_integration(integration, cap):
        Connector.model_validate(integration.connector.model_dump())
        if (
            integration.capability_digest != digest(cap.model_dump(mode="json"))
            or integration.integration_revision != cap.execution.integration_revision
        ):
            raise ValueError("Exact capability and integration revision required")
        integration.egress.approve(integration.connector.base_url)
        if integration.connector.auth_location == "query":
            raise ValueError("Credentials in query parameters are disabled")
        if any(
            "{secret:" in str(value)
            for value in integration.connector.query_params.values()
        ):
            raise ValueError("Secret query templates are disabled")
        managed = {"x-servinexa-invocation-id", "accept-encoding"}
        if any(
            name.lower() in managed
            for name in (
                *integration.connector.headers,
                *integration.connector.header_secrets,
                integration.connector.auth_header,
            )
        ):
            raise ValueError("Correlation and encoding headers are managed")
        if not integration.success_contract or len(integration.success_contract) > 2048:
            raise ValueError("Explicit provider success contract required")
        if integration.definitive_failure_statuses and not integration.failure_contract:
            raise ValueError("Definitive failure requires a provider contract")
        if integration.provider_idempotency and not integration.idempotency_contract:
            raise ValueError("Idempotency forwarding requires a provider contract")
        if not integration.success_statuses or any(
            type(code) is not int or code not in {200, 201, 203, 204, 205, 206}
            for code in integration.success_statuses
        ):
            raise ValueError("Success statuses must represent terminal completion")
        if any(
            type(code) is not int or not 400 <= code <= 599
            for code in integration.definitive_failure_statuses
        ):
            raise ValueError("Invalid definitive failure statuses")
        if any(
            type(size) is not int or not 1 <= size <= 65536
            for size in (integration.request_limit, integration.response_limit)
        ):
            raise ValueError("Invalid request/response bounds")
        if (
            len(integration.query_parameters) > 32
            or len(integration.body_parameters) > 32
            or len(integration.output_parameters) > 32
        ):
            raise ValueError("Mapping bound exceeded")
        validate_parameters({name: "mapped" for name in integration.query_parameters})
        if any(
            type(name) is not str
            or not name
            or len(name) > 128
            or any(ord(char) < 32 or ord(char) == 127 for char in name)
            for name in integration.body_parameters
        ):
            raise ValueError("Invalid JSON body field name")
        if (
            set(PATH_SLOT.findall(cap.execution.path))
            != integration.path_parameters.keys()
        ):
            raise ValueError("Path mappings must match the pinned path")
        inputs = set(
            (
                *integration.path_parameters.values(),
                *integration.query_parameters.values(),
                *integration.body_parameters.values(),
            )
        )
        if (
            inputs - cap.inputs.properties.keys()
            or not set(cap.inputs.required) <= inputs
        ):
            raise ValueError("Input mappings must satisfy capability inputs")
        if (
            set(integration.output_parameters) - cap.outputs.properties.keys()
            or not set(cap.outputs.required) <= integration.output_parameters.keys()
        ):
            raise ValueError("Output mappings must satisfy capability outputs")
        if any(
            type(path) is not str
            or len(path) > 1024
            or (path and not path.startswith("/"))
            for path in integration.output_parameters.values()
        ):
            raise ValueError("Output mappings require JSON pointers")
        if cap.execution.method in SAFE_METHODS and integration.body_parameters:
            raise ValueError("Safe methods do not carry JSON bodies in this subset")
        if (
            cap.execution.method not in SAFE_METHODS
            and not cap.policy.confirmation_required
        ):
            raise ValueError("Unsafe HTTP methods require confirmation policy")

    def for_claim(self, service, worker_token, claim):
        from ussd_app.application.execution import TrustedExecutionService

        if type(service) is not TrustedExecutionService:
            raise ConnectorError("TrustedExecutionServiceRequired")
        bound = copy.copy(self)
        bound.context = (service, worker_token, claim)
        return bound

    def _result(self, request, status, *, outputs=None, error_code=None):
        data = {
            "invocation_id": request.invocation_id,
            "input_digest": request.input_digest,
            "capability_digest": request.capability_digest,
            "status": status,
        }
        if outputs is not None:
            data["outputs"] = outputs
        if error_code is not None:
            data["error_code"] = error_code
        return sign_result(data, self.key)

    def execute(self, request):
        if not self.enabled or self.context is None:
            raise ConnectorError("TrustedNonproductionClaimRequired")
        service, worker_token, claim = self.context
        request = InvocationRequest.model_validate(request.model_dump(warnings=False))
        if request != claim.request:
            raise ConnectorError("ClaimRequestChanged")
        principal = service.auth.verify(worker_token, "executor", service.clock())
        cap = self.catalog.get((request.capability.id, request.capability.version))
        registered = self.integrations.get(
            (principal.tenant_id, request.capability.id, request.capability.version)
        )
        if cap is None or registered is None:
            return self._result(request, "failed", error_code="NOT_SUPPORTED")
        integration, fingerprint = registered
        dispatched = False
        try:
            if (
                fingerprint != integration.fingerprint()
                or request.capability_digest != digest(cap.model_dump(mode="json"))
                or request.policy != cap.policy
            ):
                raise ConnectorError("PinnedIntegrationChanged")
            cap.inputs.validate_payload(request.inputs)
            service.authorize_http_dispatch(
                worker_token,
                claim.conversation_id,
                claim.invocation_id,
                claim.token,
                request,
                fingerprint,
                consume=False,
            )
            client = ScopedConnectorClient(integration, self.secrets)
            variables = {
                f"arg_{index}": value
                for index, (_, value) in enumerate(sorted(request.inputs.items()))
            }
            aliases = {
                name: f"arg_{index}"
                for index, name in enumerate(sorted(request.inputs))
            }
            for source in integration.path_parameters.values():
                value = str(request.inputs[source])
                if value in {".", ".."} or not re.fullmatch(r"[A-Za-z0-9_.~-]+", value):
                    raise ConnectorError("InvalidPathParameter")
            action = MappedRequest(
                cap.execution.method,
                PATH_SLOT.sub(
                    lambda slot: (
                        "{" + aliases[integration.path_parameters[slot.group(1)]] + "}"
                    ),
                    cap.execution.path,
                ),
                {
                    name: "{" + aliases[source] + "}"
                    for name, source in integration.query_parameters.items()
                    if source in aliases
                },
                {
                    name: "{" + aliases[source] + "}"
                    for name, source in integration.body_parameters.items()
                    if source in aliases
                },
                "json" if integration.body_parameters else "none",
            )
            url, headers, kwargs = client.prepare_request(
                integration.connector,
                action,
                variables,
                request.invocation_id,
            )
            if not integration.provider_idempotency:
                headers.pop("idempotency-key", None)
            headers["x-servinexa-invocation-id"] = request.invocation_id
            headers["accept-encoding"] = "identity"
            wire = httpx.Request(action.method, url, headers=headers, **kwargs)
            integration.egress.approve(wire.url)
            if (
                sum(len(k) + len(v) for k, v in wire.headers.raw)
                + len(str(wire.url).encode())
                + len(wire.content)
                > integration.request_limit
            ):
                raise ConnectorError("RequestTooLarge")
            if self.cancellation.is_set():
                return self._result(request, "failed", error_code="DEADLINE_EXCEEDED")
            with PinnedTransport(
                integration.egress,
                integration.connector.timeout_seconds,
                cancellation=self.cancellation,
                ssl_context=self.ssl_context,
            ) as transport:
                service.authorize_http_dispatch(
                    worker_token,
                    claim.conversation_id,
                    claim.invocation_id,
                    claim.token,
                    request,
                    fingerprint,
                )
                dispatched = True
                with closing(transport.handle_request(wire)) as reply:
                    if sum(len(k) + len(v) for k, v in reply.headers.raw) > 8192:
                        raise ConnectorError("ResponseHeadersTooLarge")
                    if reply.status_code == 202:
                        return self._result(request, "pending")
                    if reply.status_code in integration.definitive_failure_statuses:
                        return self._result(
                            request, "failed", error_code="PROVIDER_FAILED"
                        )
                    if reply.status_code not in integration.success_statuses:
                        return self._result(
                            request,
                            "failed"
                            if cap.policy.effect == "read"
                            and action.method in SAFE_METHODS
                            else "unknown",
                            error_code="PROVIDER_UNAVAILABLE",
                        )
                    if (
                        reply.headers.get("content-encoding", "identity").lower()
                        != "identity"
                    ):
                        raise ConnectorError("EncodedResponseForbidden")
                    payload = bytearray()
                    for chunk in reply.iter_raw():
                        if len(payload) + len(chunk) > integration.response_limit:
                            raise ConnectorError("ResponseTooLarge")
                        payload.extend(chunk)
                    sensitive = [
                        *client.sensitive_values,
                        *(
                            value
                            for name, value in headers.items()
                            if name
                            in {
                                "authorization",
                                *integration.connector.header_secrets.keys(),
                            }
                        ),
                    ]
                    if "authorization" in headers:
                        sensitive.append(headers["authorization"].split(" ", 1)[-1])
                    if any(
                        value.encode() in payload
                        for value in sensitive
                        if len(value) >= 8
                    ):
                        raise ConnectorError("CredentialEchoForbidden")
                    if integration.output_parameters and not (
                        reply.headers.get("content-type", "").split(";")[0].lower()
                        == "application/json"
                        or reply.headers.get("content-type", "")
                        .split(";")[0]
                        .lower()
                        .endswith("+json")
                    ):
                        raise ConnectorError("JSONResponseRequired")
                    data = (
                        strict_json(payload)
                        if payload and integration.output_parameters
                        else {}
                    )
                    outputs = {}
                    for name, pointer in integration.output_parameters.items():
                        try:
                            outputs[name] = ConnectorClient.pointer(
                                data, pointer, max_length=4096, strict_indexes=True
                            )
                        except (KeyError, IndexError):
                            if name in cap.outputs.required:
                                raise
                    cap.outputs.validate_payload(outputs)
                    if any(
                        isinstance(value, str)
                        and any(
                            value == secret or (len(secret) >= 8 and secret in value)
                            for secret in sensitive
                        )
                        for value in outputs.values()
                    ):
                        raise ConnectorError("CredentialEchoForbidden")
                    return self._result(request, "succeeded", outputs=outputs)
        except (
            ConnectorError,
            ValueError,
            TypeError,
            KeyError,
            IndexError,
            UnicodeError,
            RecursionError,
            httpx.HTTPError,
            httpcore.NetworkError,
            httpcore.ProtocolError,
            httpcore.TimeoutException,
            OSError,
        ):
            return self._result(
                request,
                "unknown"
                if dispatched
                and (
                    cap.policy.effect == "write"
                    or cap.execution.method not in SAFE_METHODS
                )
                else "failed",
                error_code="OUTCOME_UNKNOWN"
                if dispatched
                and (
                    cap.policy.effect == "write"
                    or cap.execution.method not in SAFE_METHODS
                )
                else "VALIDATION_FAILED",
            )

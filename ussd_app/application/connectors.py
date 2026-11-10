"""Bounded HTTP application calls using deployment-approved hosts and secret references."""

import base64
import json
import math
import os
import re
import time
from urllib.parse import quote, urlencode, urlsplit

import httpx
from opentelemetry import trace

from ussd_app.domain.menu import PLACEHOLDER, REQUEST_TEMPLATE, SAFE_METHODS


class ConnectorError(Exception):
    pass


class ConnectorClient:
    def __init__(self, allowed_hosts=(), transport=None, allowed_secrets=None):
        self.allowed_hosts = {host.lower() for host in allowed_hosts}
        self.transport = transport
        self.allowed_secrets = None if allowed_secrets is None else set(allowed_secrets)

    def validate_config(self, menu):
        for connector in menu.connectors.values():
            self.validate_request(connector)
        for action in menu.actions.values():
            if (
                self.allowed_secrets is not None
                and not action.secret_references() <= self.allowed_secrets
            ):
                raise ValueError("Action secret is not approved for this customer")

    def validate_request(self, connector, action=None):
        if urlsplit(connector.base_url).hostname.lower() not in self.allowed_hosts:
            raise ValueError("Connector host is not deployment-approved")
        if self.allowed_secrets is not None:
            if not connector.secret_references() <= self.allowed_secrets:
                raise ValueError("Connector secret is not approved for this customer")
            if action and not action.secret_references() <= self.allowed_secrets:
                raise ValueError("Action secret is not approved for this customer")

    def test(self, connector, action, variables):
        started = time.monotonic()
        diagnostics = {"http_status": None, "response_bytes": 0}
        try:
            mapped = self.execute(
                connector,
                action,
                variables,
                "test_" + variables["session_id"],
                diagnostics=diagnostics,
            )
            result = {
                "success": True,
                "mapping_types": {
                    name: "Null"
                    if value is None
                    else "Boolean"
                    if isinstance(value, bool)
                    else "Number"
                    if isinstance(value, (int, float))
                    else "String"
                    for name, value in mapped.items()
                },
            }
        except ConnectorError as exc:
            result = {"success": False, "error": str(exc), "mapping_types": {}}
        return {
            **result,
            **diagnostics,
            "elapsed_ms": round((time.monotonic() - started) * 1000),
        }

    def secret(self, reference):
        if self.allowed_secrets is not None and reference not in self.allowed_secrets:
            raise ConnectorError("UnapprovedSecretReference")
        value = os.environ.get(reference)
        if not value:
            raise ConnectorError("MissingSecretReference")
        return value

    def substitute_text(self, value, variables):
        return REQUEST_TEMPLATE.sub(
            lambda match: (
                self.secret(match.group(2))
                if match.group(2)
                else str(variables[match.group(1)])
            ),
            value,
        )

    def request_headers(self, connector, action, variables, request_key):
        fields = {}
        for config in (connector, action):
            fields.update(
                {name.lower(): (value, False) for name, value in config.headers.items()}
            )
            fields.update(
                {
                    name.lower(): (value, True)
                    for name, value in config.header_secrets.items()
                }
            )
        headers = {
            name: self.secret(value)
            if secret
            else self.substitute_text(value, variables)
            for name, (value, secret) in fields.items()
        }
        auth_query = {}
        if connector.auth_type != "none" and connector.auth_secret:
            secret = self.secret(connector.auth_secret)
            if connector.auth_type == "bearer":
                headers["authorization"] = "Bearer " + secret
            elif connector.auth_type == "basic":
                username = self.secret(connector.auth_username_secret)
                if ":" in username:
                    raise ConnectorError("InvalidAuthenticationReference")
                encoded = base64.b64encode((username + ":" + secret).encode()).decode()
                headers["authorization"] = "Basic " + encoded
            elif (
                connector.auth_type == "api_key" and connector.auth_location == "query"
            ):
                auth_query[connector.auth_header] = secret
            else:
                headers[connector.auth_header.lower()] = secret
        headers["idempotency-key"] = request_key
        if (
            any(any(char in value for char in "\r\n\0") for value in headers.values())
            or sum(len(name) + len(value) for name, value in headers.items()) > 8192
        ):
            raise ConnectorError("InvalidRequestHeaders")
        return headers, auth_query

    def substitute(self, value, variables):
        if isinstance(value, dict):
            return {
                key: self.substitute(item, variables) for key, item in value.items()
            }
        if isinstance(value, list):
            return [self.substitute(item, variables) for item in value]
        if isinstance(value, str):
            exact = PLACEHOLDER.fullmatch(value)
            if exact:
                return variables[exact.group(1)]
            return self.substitute_text(value, variables)
        return value

    @staticmethod
    def pointer(data, path, *, max_length=2048, strict_indexes=False):
        for part in path.split("/")[1:] if path else []:
            part = part.replace("~1", "/").replace("~0", "~")
            if isinstance(data, list):
                if strict_indexes and not re.fullmatch(r"0|[1-9][0-9]*", part):
                    raise ValueError("Invalid JSON pointer index")
                data = data[int(part)]
            else:
                data = data[part]
        if not isinstance(data, (str, int, float, bool, type(None))):
            raise TypeError("Response mappings must resolve to scalar values")
        if isinstance(data, float) and not math.isfinite(data):
            raise ValueError("Mapped numbers must be finite")
        if len(str(data)) > max_length:
            raise ValueError("Mapped variable is too long")
        return data

    def prepare_request(self, connector, action, variables, request_key):
        """Shared REST encoding, independent of transport and outcome classification."""
        if urlsplit(connector.base_url).hostname.lower() not in self.allowed_hosts:
            raise ConnectorError("UnapprovedHost")
        try:
            headers, auth_query = self.request_headers(
                connector, action, variables, request_key
            )
            path = PLACEHOLDER.sub(
                lambda match: quote(str(variables[match.group(1)]), safe=""),
                action.path,
            )
            url = httpx.URL(connector.base_url.rstrip("/") + "/" + path.lstrip("/"))
            params = self.substitute(connector.query_params, variables)
            kwargs = {}
            if action.body_type == "legacy":
                body = self.substitute(action.body, variables)
                if action.method in SAFE_METHODS:
                    params.update(body)
                else:
                    kwargs["content"] = json.dumps(
                        body, ensure_ascii=False, allow_nan=False, separators=(",", ":")
                    ).encode()
                    headers.setdefault("content-type", "application/json")
            elif action.body_type == "json":
                body = self.substitute(action.body, variables)
                kwargs["content"] = json.dumps(
                    body, ensure_ascii=False, allow_nan=False, separators=(",", ":")
                ).encode()
                headers.setdefault("content-type", "application/json")
            elif action.body_type in ("form", "multipart"):
                fields = {
                    name: [self.substitute_text(item, variables) for item in value]
                    if isinstance(value, list)
                    else self.substitute_text(value, variables)
                    for name, value in action.form_fields.items()
                }
                if action.body_type == "form":
                    kwargs["content"] = urlencode(fields, doseq=True).encode()
                    headers.setdefault(
                        "content-type", "application/x-www-form-urlencoded"
                    )
                else:
                    if "content-type" in headers:
                        raise ConnectorError("InvalidMultipartContentType")
                    kwargs["files"] = [
                        (name, (None, item))
                        for name, value in fields.items()
                        for item in (value if isinstance(value, list) else [value])
                    ]
            elif action.body_type == "raw":
                kwargs["content"] = self.substitute_text(
                    action.raw_body, variables
                ).encode()
                headers.setdefault("content-type", "text/plain; charset=utf-8")
            if action.content_type and action.body_type != "none":
                headers["content-type"] = action.content_type
            params.update(self.substitute(action.query_params, variables))
            params.update(auth_query)
            url = url.copy_merge_params(params)
            size = len(str(url)) + len(kwargs.get("content", b""))
            size += sum(
                len(name) + len(value[1].encode()) + 512
                for name, value in kwargs.get("files", [])
            )
            if size > 65536:
                raise ConnectorError("RequestTooLarge")
            return url, headers, kwargs
        except ConnectorError:
            raise
        except (ValueError, KeyError, TypeError, UnicodeError):
            raise ConnectorError("ApplicationCallFailed") from None

    @trace.get_tracer(__name__).start_as_current_span("application.call")
    def execute(self, connector, action, variables, request_key, *, diagnostics=None):
        host = urlsplit(connector.base_url).hostname.lower()
        span = trace.get_current_span()
        span.set_attribute("application.host", host)
        span.set_attribute("application.method", action.method)
        try:
            url, headers, kwargs = self.prepare_request(
                connector, action, variables, request_key
            )
            with httpx.Client(
                transport=self.transport,
                timeout=connector.timeout_seconds,
                follow_redirects=False,
                trust_env=False,
            ) as client:
                deadline = time.monotonic() + connector.timeout_seconds
                with client.stream(
                    action.method, url, headers=headers, **kwargs
                ) as reply:
                    if diagnostics is not None:
                        diagnostics["http_status"] = reply.status_code
                    if not 200 <= reply.status_code < 300:
                        raise ConnectorError("HTTP" + str(reply.status_code))
                    result = bytearray()
                    for chunk in reply.iter_bytes():
                        if time.monotonic() > deadline:
                            raise ConnectorError("ApplicationDeadlineExceeded")
                        if len(result) + len(chunk) > 65536:
                            raise ConnectorError("ResponseTooLarge")
                        result.extend(chunk)
                    if diagnostics is not None:
                        diagnostics["response_bytes"] = len(result)
            if not action.result_variables:
                return {}
            data = json.loads(result) if result else {}
            return {
                variable: self.pointer(data, pointer)
                for variable, pointer in action.result_variables.items()
            }
        except ConnectorError:
            raise
        except (
            httpx.HTTPError,
            ValueError,
            KeyError,
            IndexError,
            TypeError,
            UnicodeError,
        ):
            raise ConnectorError("ApplicationCallFailed") from None

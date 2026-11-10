import base64
import json
import socket
import ssl
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpcore
import pytest
from sqlalchemy import select

from tests import test_durable_execution as durable_cases
from tests.test_durable_execution import (
    KEY,
    TOKENS,
    row_for,
    setup_system,
    start,
)
from ussd_app.application.connectors import ConnectorError
from ussd_app.application.execution import ExecutionRejected, conversations
from ussd_app.domain.capabilities import CapabilityVersion
from ussd_app.domain.invocations import digest
from ussd_app.domain.menu import Connector
from ussd_app.infrastructure.http_capabilities import (
    EnvironmentSecrets,
    HttpCapabilityExecutor,
    HttpIntegration,
)
from ussd_app.infrastructure.http_egress import Deadline, EgressPolicy, PinnedBackend

SECRET = "synthetic-http-password-0000000001"
durable_system = durable_cases.system


@pytest.fixture
def server():
    class Handler(BaseHTTPRequestHandler):
        def handle_call(self):
            size = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(size)
            self.server.requests.append(
                {
                    "method": self.command,
                    "path": self.path,
                    "headers": {
                        name.lower(): value for name, value in self.headers.items()
                    },
                    "body": body,
                }
            )
            self.server.seen.set()
            mode = self.server.mode
            if mode == "slow":
                time.sleep(0.4)
            payload = json.dumps(
                {"result": {"state": "available"}, "reference": "http-reference-001"}
            ).encode()
            status = 200
            headers = {}
            if mode == "redirect":
                status = 302
                headers["Location"] = "http://169.254.169.254/computeMetadata/v1/"
            elif mode == "large":
                payload = b'{"result":{"state":"' + b"x" * 70000 + b'"}}'
            elif mode == "invalid":
                payload = b'{"result":{"state":42}}'
            elif mode == "duplicate":
                payload = b'{"result":{"state":"available","state":"available"}}'
            elif mode == "compressed":
                headers["Content-Encoding"] = "gzip"
            elif mode == "failure":
                status = 422
            elif mode == "pending":
                status = 202
            elif mode == "error":
                status = 500
            elif mode == "echo":
                payload = json.dumps({"reference": SECRET}).encode()
            elif mode == "header_secret":
                headers["Set-Cookie"] = "provider-auth=" + SECRET
            elif mode == "array":
                payload = b'{"result":[{"state":"available"}]}'
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            for name, value in headers.items():
                self.send_header(name, value)
            self.end_headers()
            if self.command != "HEAD":
                try:
                    self.wfile.write(payload)
                except (BrokenPipeError, ConnectionResetError):
                    pass

        do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = do_OPTIONS = (
            handle_call
        )

        def log_message(self, *args):
            pass

    instance = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    instance.requests = []
    instance.mode = "normal"
    instance.seen = threading.Event()
    thread = threading.Thread(
        target=instance.serve_forever, kwargs={"poll_interval": 0.01}
    )
    thread.start()
    try:
        yield instance
    finally:
        instance.shutdown()
        instance.server_close()
        thread.join()


def http_system(
    store,
    server,
    monkeypatch,
    *,
    method="GET",
    auth="bearer",
    scheme="http",
    context=None,
):
    service, _, bundles, clock = setup_system(store)
    source = json.loads(json.dumps(bundles))
    lookup = source["status-inquiry"]["capabilities"][0]
    lookup["execution"] = {
        "kind": "http",
        "integration_revision": "fixture.lookup",
        "method": method,
        "path": "/status/{identifier}",
    }
    if method not in {"GET", "HEAD", "OPTIONS"}:
        lookup["policy"] = {
            "effect": "write",
            "risk": "R1",
            "confirmation_required": True,
        }
        source["status-inquiry"]["experience"]["nodes"]["lookup"][
            "confirmation_required"
        ] = True
        source["status-inquiry"]["experience"]["nodes"]["lookup"]["authorization"][
            "permission"
        ] = "request.submit"
        # The configured principal needs an exact grant for this revised operation.
        from ussd_app.application.execution import (
            CapabilityGrant,
            DevelopmentAuthenticator,
            TrustedPrincipal,
        )

        grants = (
            CapabilityGrant("demo.lookup", "1.0", "request.submit", frozenset({"R1"})),
            CapabilityGrant("demo.submit", "1.0", "request.submit", frozenset({"R1"})),
        )
        service.auth = DevelopmentAuthenticator(
            {
                TOKENS["customer"]: TrustedPrincipal(
                    "default", "customer", frozenset({"customer"}), grants
                ),
                TOKENS["worker"]: TrustedPrincipal(
                    "default", "worker", frozenset({"executor"}), grants
                ),
                TOKENS["reconciler"]: TrustedPrincipal(
                    "default", "reconciler", frozenset({"reconciler"}), grants
                ),
            }
        )
    if method == "HEAD":
        lookup["outputs"] = {
            "type": "object",
            "properties": {},
            "required": [],
            "additionalProperties": False,
        }
        source["status-inquiry"]["experience"]["nodes"]["lookup"]["outputs"] = {}
        source["status-inquiry"]["experience"]["nodes"]["done"].pop("display")
    submit = source["service-request"]["capabilities"][0]
    submit["execution"] = {
        "kind": "http",
        "integration_revision": "fixture.submit",
        "method": "POST",
        "path": "/requests",
    }
    catalog = tuple(
        CapabilityVersion.model_validate(c)
        for bundle in source.values()
        for c in bundle["capabilities"]
    )
    service.catalog = catalog
    origin = f"{scheme}://127.0.0.1:{server.server_port}"
    policy = EgressPolicy(origin, frozenset({"127.0.0.1"}), local_fixture=True)
    connector = Connector(
        base_url=origin,
        auth_type=auth,
        **({"auth_secret": "CONNECTOR_FIXTURE_HTTP"} if auth != "none" else {}),
        **(
            {"auth_username_secret": "CONNECTOR_FIXTURE_USERNAME"}
            if auth == "basic"
            else {}
        ),
        auth_header="X-API-Key" if auth in {"api_key", "header"} else "Authorization",
        headers={"X-Fixture": "approved"},
        query_params={"locale": "en"},
        timeout_seconds=1,
    )
    integrations = [
        HttpIntegration(
            "default",
            c.id,
            c.contract_version,
            c.execution.integration_revision,
            digest(c.model_dump(mode="json")),
            connector,
            policy,
            "Fixture 200 and typed output fields indicate completed execution.",
            path_parameters={"identifier": "identifier"}
            if c.id == "demo.lookup"
            else {},
            query_parameters={"key": "identifier"}
            if c.id == "demo.lookup" and method in {"GET", "HEAD", "OPTIONS"}
            else {},
            body_parameters=(
                {"identifier": "identifier"}
                if method not in {"GET", "HEAD", "OPTIONS"}
                else {}
            )
            if c.id == "demo.lookup"
            else {"category": "category", "description": "description"},
            output_parameters=({"status": "/result/state"} if method != "HEAD" else {})
            if c.id == "demo.lookup"
            else {"reference": "/reference"},
        )
        for c in catalog
    ]
    monkeypatch.setenv("SERVINEXA_FIXTURE_HTTP_SECRET", SECRET)
    monkeypatch.setenv("SERVINEXA_FIXTURE_HTTP_USERNAME", "fixture-user")
    secrets = EnvironmentSecrets(
        {
            ("default", c.execution.integration_revision, ref): variable
            for c in catalog
            for ref, variable in (
                ("CONNECTOR_FIXTURE_HTTP", "SERVINEXA_FIXTURE_HTTP_SECRET"),
                ("CONNECTOR_FIXTURE_USERNAME", "SERVINEXA_FIXTURE_HTTP_USERNAME"),
            )
        }
    )
    executor = HttpCapabilityExecutor(
        catalog,
        integrations,
        secrets,
        result_key=KEY,
        enable_nonproduction=True,
        ssl_context=context,
    )
    return (service, executor, source, clock), integrations, secrets


def confirm(system, view, *, ttl=120):
    service = system[0]
    request = view.outcome.state.pending.request
    evidence = service.issue_confirmation(
        TOKENS["customer"],
        view.conversation_id,
        request.invocation_id,
        input_digest=request.input_digest,
        ttl=ttl,
    )
    return service.authorize(
        TOKENS["customer"],
        view.conversation_id,
        request.invocation_id,
        evidence_id=evidence,
    )


@pytest.mark.parametrize(
    "method", ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]
)
def test_supported_methods_use_shared_rest_encoding_and_durable_result(
    store, server, monkeypatch, method
):
    system, _, _ = http_system(store, server, monkeypatch, method=method)
    service, executor, _, _ = system
    view = start(system)
    if view.outcome.status == "waiting":
        view = confirm(system, view)
    iid = view.outcome.invocation.invocation_id
    done = service.execute_http(TOKENS["worker"], "conversation", iid, executor)
    assert done.outcome.status == "completed"
    assert row_for(service, iid)["status"] == "succeeded"
    assert row_for(service, iid)["dispatch_started_at"] is not None
    assert row_for(service, iid)["integration_digest"]
    (request,) = server.requests
    assert request["method"] == method
    assert request["headers"]["authorization"] == "Bearer " + SECRET
    assert request["headers"]["x-fixture"] == "approved"
    assert request["headers"]["x-servinexa-invocation-id"] == iid
    assert "idempotency-key" not in request["headers"]
    assert "/status/synthetic" in request["path"]
    assert "locale=en" in request["path"]
    if method in {"POST", "PUT", "PATCH", "DELETE"}:
        assert json.loads(request["body"]) == {"identifier": "synthetic"}
    else:
        assert request["body"] == b""


def test_confirmed_write_unknown_lost_response_and_no_redispatch(
    store, server, monkeypatch
):
    system, integrations, secrets = http_system(store, server, monkeypatch)
    service, executor, _, _ = system
    view = start(system, "service-request")
    request = view.outcome.state.pending.request
    with pytest.raises(ExecutionRejected, match="INVOCATION_CONFLICT"):
        service.execute_http(
            TOKENS["worker"], "conversation", request.invocation_id, executor
        )
    assert not server.requests
    view = confirm(system, view)
    server.mode = "slow"
    revised = [
        replace(i, connector=i.connector.model_copy(update={"timeout_seconds": 0.1}))
        for i in integrations
    ]
    executor = HttpCapabilityExecutor(
        service.catalog, revised, secrets, result_key=KEY, enable_nonproduction=True
    )
    unknown = service.execute_http(
        TOKENS["worker"], "conversation", request.invocation_id, executor
    )
    assert unknown.invocation_status == "unknown"
    assert unknown.outcome.state.pending.uncertain
    with pytest.raises(ExecutionRejected, match="INVOCATION_CONFLICT"):
        service.execute_http(
            TOKENS["worker"], "conversation", request.invocation_id, executor
        )
    assert len(server.requests) == 1


@pytest.mark.parametrize(
    "mode", ["redirect", "large", "invalid", "duplicate", "compressed", "error", "echo"]
)
def test_ambiguous_write_responses_never_mean_definitive_failure(
    store, server, monkeypatch, mode, caplog
):
    system, _, _ = http_system(store, server, monkeypatch)
    service, executor, _, _ = system
    ready = confirm(system, start(system, "service-request"))
    server.mode = mode
    unknown = service.execute_http(
        TOKENS["worker"],
        "conversation",
        ready.outcome.invocation.invocation_id,
        executor,
    )
    assert unknown.invocation_status == "unknown"
    assert SECRET not in caplog.text
    assert len(server.requests) == 1
    assert (
        SECRET not in row_for(service, ready.outcome.invocation.invocation_id)["result"]
    )


def test_provider_failure_pending_and_idempotency_require_explicit_contracts(
    store, server, monkeypatch
):
    system, integrations, secrets = http_system(store, server, monkeypatch)
    service = system[0]
    revised = [
        replace(
            i,
            definitive_failure_statuses=frozenset({422}),
            failure_contract="Fixture rejection occurs before effects.",
            provider_idempotency=True,
            idempotency_contract="Fixture forwards this key; real receiver guarantees are not inferred.",
        )
        for i in integrations
    ]
    executor = HttpCapabilityExecutor(
        service.catalog, revised, secrets, result_key=KEY, enable_nonproduction=True
    )
    view = confirm(system, start(system, "service-request"))
    server.mode = "failure"
    done = service.execute_http(
        TOKENS["worker"],
        "conversation",
        view.outcome.invocation.invocation_id,
        executor,
    )
    assert done.outcome.state.current_node == "failed"
    assert row_for(service, view.outcome.invocation.invocation_id)["status"] == "failed"
    assert (
        server.requests[0]["headers"]["idempotency-key"]
        == view.outcome.invocation.invocation_id
    )
    view = confirm(system, start(system, "service-request", cid="pending"))
    server.mode = "pending"
    pending = service.execute_http(
        TOKENS["worker"], "pending", view.outcome.invocation.invocation_id, executor
    )
    assert pending.invocation_status == "claimed"
    assert pending.outcome.status == "pending"


@pytest.mark.parametrize("auth", ["basic", "api_key", "header", "none"])
def test_existing_authentication_configuration_is_reused(
    store, server, monkeypatch, auth
):
    system, _, _ = http_system(store, server, monkeypatch, auth=auth)
    service, executor, _, _ = system
    view = start(system)
    assert (
        service.execute_http(
            TOKENS["worker"],
            "conversation",
            view.outcome.invocation.invocation_id,
            executor,
        ).outcome.status
        == "completed"
    )
    headers = server.requests[0]["headers"]
    if auth == "basic":
        assert (
            headers["authorization"]
            == "Basic " + base64.b64encode(("fixture-user:" + SECRET).encode()).decode()
        )
    elif auth in {"api_key", "header"}:
        assert headers["x-api-key"] == SECRET
    else:
        assert "authorization" not in headers


def test_secret_rotation_and_scope_denial(store, server, monkeypatch):
    system, _, secrets = http_system(store, server, monkeypatch)
    service, executor, _, _ = system
    first = start(system)
    service.execute_http(
        TOKENS["worker"],
        "conversation",
        first.outcome.invocation.invocation_id,
        executor,
    )
    replacement = "rotated-synthetic-http-secret-0001"
    monkeypatch.setenv("SERVINEXA_FIXTURE_HTTP_SECRET", replacement)
    second = start(system, cid="rotated")
    service.execute_http(
        TOKENS["worker"], "rotated", second.outcome.invocation.invocation_id, executor
    )
    assert server.requests[-1]["headers"]["authorization"] == "Bearer " + replacement
    with pytest.raises(ConnectorError, match="UnavailableScopedSecret"):
        secrets.resolve("other", "fixture.lookup", "CONNECTOR_FIXTURE_HTTP")


def test_duplicate_direct_dispatch_and_untrusted_executor_are_blocked(
    store, server, monkeypatch
):
    system, _, _ = http_system(store, server, monkeypatch)
    service, executor, _, _ = system
    view = start(system)
    request = view.outcome.invocation
    with pytest.raises(ConnectorError, match="TrustedNonproductionClaimRequired"):
        executor.execute(request)
    claim = service.claim(TOKENS["worker"], "conversation", request.invocation_id)
    with pytest.raises(ConnectorError, match="TrustedExecutionServiceRequired"):
        executor.for_claim(object(), TOKENS["worker"], claim)
    bound = executor.for_claim(service, TOKENS["worker"], claim)
    result = bound.execute(request)
    assert result.status == "succeeded"
    with pytest.raises(ExecutionRejected, match="DISPATCH_CONFLICT"):
        bound.execute(request)
    assert len(server.requests) == 1
    service.submit_result(
        TOKENS["worker"], "conversation", request.invocation_id, claim.token, result
    )


def test_debug_transport_logs_do_not_leak_provider_credentials(
    store, server, monkeypatch, caplog
):
    import logging

    system, _, _ = http_system(store, server, monkeypatch)
    service, executor, _, _ = system
    view = start(system)
    server.mode = "header_secret"
    caplog.set_level(logging.DEBUG)
    done = service.execute_http(
        TOKENS["worker"],
        "conversation",
        view.outcome.invocation.invocation_id,
        executor,
    )
    assert done.outcome.status == "completed"
    assert SECRET not in caplog.text
    assert not any(record.name.startswith("httpcore.") for record in caplog.records)
    logging.getLogger("httpcore.http11").debug("unrelated legacy trace")
    assert "unrelated legacy trace" in caplog.text


@pytest.mark.parametrize("host", ["*.example.com", "approved", "evil;.example.com"])
def test_egress_requires_exact_canonical_endpoint_names(host):
    with pytest.raises(ValueError, match="Noncanonical endpoint"):
        EgressPolicy("https://" + host, frozenset({"8.8.8.8"}))


def test_authority_is_rechecked_before_secret_resolution_and_dispatch(
    store, server, monkeypatch
):
    system, _, secrets = http_system(store, server, monkeypatch)
    service, executor, _, _ = system
    view = start(system)
    claim = service.claim(
        TOKENS["worker"], "conversation", view.outcome.invocation.invocation_id
    )
    service.auth.revoke(TOKENS["customer"])
    seen = []
    original = secrets.resolve

    def resolve(*args):
        seen.append(args)
        return original(*args)

    monkeypatch.setattr(secrets, "resolve", resolve)
    with pytest.raises(ExecutionRejected, match="AUTH_REQUIRED"):
        executor.for_claim(service, TOKENS["worker"], claim).execute(claim.request)
    assert not seen and not server.requests


def test_cancellation_and_preflight_bounds(store, server, monkeypatch):
    system, integrations, secrets = http_system(store, server, monkeypatch)
    service, executor, _, _ = system
    view = start(system)
    executor.cancellation.set()
    result = service.execute_http(
        TOKENS["worker"],
        "conversation",
        view.outcome.invocation.invocation_id,
        executor,
    )
    assert result.outcome.state.current_node == "failed"
    assert not server.requests
    executor = HttpCapabilityExecutor(
        service.catalog,
        [replace(i, request_limit=32) for i in integrations],
        secrets,
        result_key=KEY,
        enable_nonproduction=True,
    )
    view = start(system, cid="bounded")
    result = service.execute_http(
        TOKENS["worker"], "bounded", view.outcome.invocation.invocation_id, executor
    )
    assert result.outcome.state.current_node == "failed"
    assert (
        row_for(service, view.outcome.invocation.invocation_id)["dispatch_started_at"]
        is None
    )
    assert not server.requests


def test_inflight_cancellation_becomes_unknown_for_write(store, server, monkeypatch):
    system, _, _ = http_system(store, server, monkeypatch)
    service, executor, _, _ = system
    view = confirm(system, start(system, "service-request"))
    server.mode = "slow"

    def cancel():
        assert server.seen.wait(2)
        executor.cancellation.set()

    thread = threading.Thread(target=cancel)
    thread.start()
    try:
        result = service.execute_http(
            TOKENS["worker"],
            "conversation",
            view.outcome.invocation.invocation_id,
            executor,
        )
        assert result.invocation_status == "unknown"
    finally:
        thread.join()


@pytest.mark.parametrize(
    "address",
    [
        "127.0.0.1",
        "10.0.0.1",
        "172.16.0.1",
        "192.168.1.1",
        "169.254.169.254",
        "100.64.0.1",
        "0.0.0.0",
        "224.0.0.1",
        "::1",
        "fc00::1",
        "fe80::1",
        "::ffff:8.8.8.8",
        "2002:0808:0808::1",
        "64:ff9b::a9fe:a9fe",
    ],
)
def test_default_egress_rejects_nonpublic_and_tunneled_addresses(address):
    with pytest.raises(ValueError):
        EgressPolicy("https://approved.example", frozenset({address}))


@pytest.mark.parametrize(
    "origin",
    [
        "http://approved.example",
        "https://metadata.google.internal",
        "https://service.internal",
        "https://localhost",
        "https://user:pass@approved.example",
        "https://approved.example/path",
        "https://approved.example?secret=x",
    ],
)
def test_origin_policy_is_explicit_default_deny(origin):
    with pytest.raises(ValueError):
        EgressPolicy(origin, frozenset({"8.8.8.8"}))


def test_transport_pins_literal_addresses_without_dns_and_checks_peer(monkeypatch):
    calls = []

    class FakeSocket:
        peer = "8.8.8.8"
        closed = False

        def setblocking(self, value):
            pass

        def connect_ex(self, target):
            calls.append(target)
            return 0

        def getpeername(self):
            return self.peer, 443

        def close(self):
            self.closed = True

    fake = FakeSocket()
    monkeypatch.setattr(socket, "socket", lambda *args: fake)

    def forbidden_dns(*args):
        raise AssertionError("DNS re-resolution forbidden")

    monkeypatch.setattr(socket, "getaddrinfo", forbidden_dns)
    backend = PinnedBackend(
        EgressPolicy("https://approved.example", frozenset({"8.8.8.8"})),
        Deadline(1, threading.Event()),
    )
    stream = backend.connect_tcp("approved.example", 443)
    assert calls == [("8.8.8.8", 443)]
    stream.close()
    fake.peer = "169.254.169.254"
    with pytest.raises(httpcore.ConnectError, match="PeerAddressChanged"):
        backend.connect_tcp("approved.example", 443)
    assert fake.closed
    with pytest.raises(httpcore.ConnectError, match="UnapprovedDestination"):
        backend.connect_tcp("metadata.google.internal", 443)


def test_https_fixture_checks_certificate_and_original_identity(
    store, server, monkeypatch, tmp_path
):
    cert = tmp_path / "fixture.crt"
    key = tmp_path / "fixture.key"
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-keyout",
            str(key),
            "-out",
            str(cert),
            "-days",
            "1",
            "-subj",
            "/CN=localhost",
            "-addext",
            "subjectAltName=IP:127.0.0.1",
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    server_context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    server_context.load_cert_chain(cert, key)
    server.socket = server_context.wrap_socket(server.socket, server_side=True)
    client_context = ssl.create_default_context(cafile=str(cert))
    system, _, _ = http_system(
        store, server, monkeypatch, scheme="https", context=client_context
    )
    service, executor, _, _ = system
    view = start(system)
    completed = service.execute_http(
        TOKENS["worker"],
        "conversation",
        view.outcome.invocation.invocation_id,
        executor,
    )
    assert (
        row_for(service, view.outcome.invocation.invocation_id)["status"] == "succeeded"
    )
    assert completed.outcome.interaction.data == {"status": "available"}


def test_definitions_and_persisted_state_contain_no_http_credentials(
    store, server, monkeypatch
):
    system, _, _ = http_system(store, server, monkeypatch)
    service, executor, _, _ = system
    view = start(system)
    service.execute_http(
        TOKENS["worker"],
        "conversation",
        view.outcome.invocation.invocation_id,
        executor,
    )
    with store.engine.connect() as db:
        stored = str(db.execute(select(conversations)).mappings().all())
    assert SECRET not in stored
    assert "CONNECTOR_FIXTURE_HTTP" not in stored


def test_concurrent_same_claim_has_one_durable_http_dispatch(
    durable_system, server, monkeypatch
):
    system, _, _ = http_system(durable_system[0].store, server, monkeypatch)
    service, executor, _, _ = system
    view = start(system)
    claim = service.claim(
        TOKENS["worker"], "conversation", view.outcome.invocation.invocation_id
    )
    bound = executor.for_claim(service, TOKENS["worker"], claim)

    def attempt(_):
        try:
            return bound.execute(claim.request)
        except ExecutionRejected as exc:
            assert str(exc) == "DISPATCH_CONFLICT"
            return None

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(attempt, range(16)))
    receipts = [result for result in results if result is not None]
    assert len(receipts) == 1
    assert receipts[0].status == "succeeded"
    assert len(server.requests) == 1
    service.submit_result(
        TOKENS["worker"], "conversation", claim.invocation_id, claim.token, receipts[0]
    )


def test_typed_json_preserves_numbers_booleans_and_unicode(store, server, monkeypatch):
    system, integrations, secrets = http_system(store, server, monkeypatch)
    service, _, source, _ = system
    bundle = source["service-request"]
    for name, value, schema in [
        ("count", 3, {"type": "integer", "minimum": 0, "maximum": 10}),
        ("flag", True, {"type": "boolean"}),
        ("note", "caf\u00e9", {"type": "string", "maxLength": 32}),
    ]:
        bundle["experience"]["variables"][name] = {
            **schema,
            "default": value,
            "sensitivity": "internal",
            "persistence": "conversation",
        }
        if name == "note":
            bundle["experience"]["variables"][name]["max_length"] = bundle[
                "experience"
            ]["variables"][name].pop("maxLength")
        bundle["experience"]["nodes"]["submit"]["inputs"][name] = name
        bundle["capabilities"][0]["inputs"]["properties"][name] = schema
        bundle["capabilities"][0]["inputs"]["required"].append(name)
    revised = CapabilityVersion.model_validate(bundle["capabilities"][0])
    service.catalog = (service.catalog[0], revised)
    integrations = [
        replace(
            i,
            capability_digest=digest(revised.model_dump(mode="json")),
            body_parameters={
                **i.body_parameters,
                "count": "count",
                "flag": "flag",
                "note": "note",
            },
        )
        if i.capability_id == revised.id
        else i
        for i in integrations
    ]
    executor = HttpCapabilityExecutor(
        service.catalog,
        integrations,
        secrets,
        result_key=KEY,
        enable_nonproduction=True,
    )
    view = confirm(system, start(system, "service-request"))
    result = service.execute_http(
        TOKENS["worker"],
        "conversation",
        view.outcome.invocation.invocation_id,
        executor,
    )
    assert result.outcome.status == "completed"
    payload = json.loads(server.requests[0]["body"])
    assert payload["count"] == 3 and type(payload["count"]) is int
    assert payload["flag"] is True
    assert payload["note"] == "caf\u00e9"


@pytest.mark.parametrize(
    "value",
    [".", "..", "../metadata", "%2fmetadata", "back\\slash", "query?x", "line\r\n"],
)
def test_path_parameter_policy_rejects_traversal_before_dispatch(
    store, server, monkeypatch, value
):
    from ussd_app.application.execution import DevelopmentAuthenticator

    system, _, _ = http_system(store, server, monkeypatch)
    service, executor, source, _ = system
    credentials = {}
    for role, required in (
        ("customer", "customer"),
        ("worker", "executor"),
        ("reconciler", "reconciler"),
    ):
        principal = service.auth.verify(TOKENS[role], required, service.clock())
        credentials[TOKENS[role]] = replace(
            principal,
            grants=tuple(
                replace(grant, resource_field=None) for grant in principal.grants
            ),
        )
    service.auth = DevelopmentAuthenticator(credentials)
    from ussd_app.domain.experience import ExperienceDefinition

    initial = service.create(
        TOKENS["customer"],
        "path",
        ExperienceDefinition.model_validate(source["status-inquiry"]["experience"]),
    )
    from ussd_app.domain.runtime import ValueInput

    view = service.advance(
        TOKENS["customer"],
        "path",
        ValueInput(value=value),
        revision=initial.revision,
        turn_id="input",
    )
    result = service.execute_http(
        TOKENS["worker"], "path", view.outcome.invocation.invocation_id, executor
    )
    assert result.outcome.state.current_node == "failed"
    assert (
        row_for(service, view.outcome.invocation.invocation_id)["dispatch_started_at"]
        is None
    )
    assert not server.requests


def test_missing_credentials_and_mutated_approved_endpoint_do_not_send(
    store, server, monkeypatch
):
    system, _, _ = http_system(store, server, monkeypatch)
    service, executor, _, _ = system
    view = start(system)
    monkeypatch.delenv("SERVINEXA_FIXTURE_HTTP_SECRET")
    result = service.execute_http(
        TOKENS["worker"],
        "conversation",
        view.outcome.invocation.invocation_id,
        executor,
    )
    assert result.outcome.state.current_node == "failed"
    assert not server.requests
    second = start(system, cid="tamper")
    integration, _ = executor.integrations[("default", "demo.lookup", "1.0")]
    integration.connector.base_url = "http://169.254.169.254"
    result = service.execute_http(
        TOKENS["worker"], "tamper", second.outcome.invocation.invocation_id, executor
    )
    assert result.outcome.state.current_node == "failed"
    assert not server.requests


def test_configuration_rejects_query_credentials_and_missing_provider_contracts(
    store, server, monkeypatch
):
    system, integrations, secrets = http_system(store, server, monkeypatch)
    service = system[0]
    first = integrations[0]
    for candidate in [
        replace(
            first,
            connector=Connector(
                base_url=first.connector.base_url,
                auth_type="api_key",
                auth_secret="CONNECTOR_FIXTURE_HTTP",
                auth_location="query",
            ),
        ),
        replace(first, definitive_failure_statuses=frozenset({422})),
        replace(first, provider_idempotency=True),
        replace(first, success_statuses=frozenset({202})),
    ]:
        with pytest.raises(ValueError):
            HttpCapabilityExecutor(
                service.catalog,
                [candidate],
                secrets,
                result_key=KEY,
                enable_nonproduction=True,
            )


def test_environment_proxies_are_ignored_and_url_payloads_not_logged(
    store, server, monkeypatch, caplog
):
    monkeypatch.setenv("HTTP_PROXY", "http://169.254.169.254:80")
    monkeypatch.setenv("HTTPS_PROXY", "http://169.254.169.254:80")
    caplog.set_level("DEBUG")
    system, _, _ = http_system(store, server, monkeypatch)
    service, executor, _, _ = system
    view = start(system)
    result = service.execute_http(
        TOKENS["worker"],
        "conversation",
        view.outcome.invocation.invocation_id,
        executor,
    )
    assert result.outcome.status == "completed"
    assert SECRET not in caplog.text
    assert "locale=en" not in caplog.text


@pytest.mark.parametrize("index", ["0", "-1", "01"])
def test_http_output_array_indexes_are_canonical(store, server, monkeypatch, index):
    system, integrations, secrets = http_system(store, server, monkeypatch)
    service = system[0]
    executor = HttpCapabilityExecutor(
        service.catalog,
        [
            replace(i, output_parameters={"status": f"/result/{index}/state"})
            if i.capability_id == "demo.lookup"
            else i
            for i in integrations
        ],
        secrets,
        result_key=KEY,
        enable_nonproduction=True,
    )
    server.mode = "array"
    view = start(system)
    result = service.execute_http(
        TOKENS["worker"],
        "conversation",
        view.outcome.invocation.invocation_id,
        executor,
    )
    assert result.outcome.state.current_node == ("done" if index == "0" else "failed")


def test_confirmation_expiring_during_secret_resolution_prevents_dispatch(
    store, server, monkeypatch, caplog
):
    system, _, secrets = http_system(store, server, monkeypatch)
    service, executor, _, clock = system
    view = confirm(system, start(system, "service-request"), ttl=1)
    resolve = secrets.resolve

    def expire(*args):
        value = resolve(*args)
        clock.now += 2
        return value

    monkeypatch.setattr(secrets, "resolve", expire)
    result = service.execute_http(
        TOKENS["worker"],
        "conversation",
        view.outcome.invocation.invocation_id,
        executor,
    )
    assert result.outcome.state.current_node == "failed"
    assert row_for(service, view.outcome.invocation.invocation_id)["status"] == "failed"
    assert (
        row_for(service, view.outcome.invocation.invocation_id)["dispatch_started_at"]
        is None
    )
    assert not server.requests
    assert any(
        getattr(record, "code", None) == "CONFIRMATION_EXPIRED"
        for record in caplog.records
    )


def test_result_commit_failure_after_http_dispatch_becomes_unknown(
    store, server, monkeypatch, caplog
):
    system, _, _ = http_system(store, server, monkeypatch)
    service, executor, _, _ = system
    view = confirm(system, start(system, "service-request"))
    iid = view.outcome.invocation.invocation_id
    apply_result = service._apply_result
    calls = []

    def fail_first(*args):
        calls.append(args[-1].status)
        result = apply_result(*args)
        if len(calls) == 1:
            raise RuntimeError(SECRET)
        return result

    monkeypatch.setattr(service, "_apply_result", fail_first)
    result = service.execute_http(TOKENS["worker"], "conversation", iid, executor)
    assert result.invocation_status == "unknown"
    assert result.outcome.state.pending.uncertain
    assert calls == ["succeeded", "unknown"]
    assert len(server.requests) == 1
    assert SECRET not in caplog.text
    with pytest.raises(ExecutionRejected, match="INVOCATION_CONFLICT"):
        service.execute_http(TOKENS["worker"], "conversation", iid, executor)

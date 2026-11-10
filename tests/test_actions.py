import json
import time
from urllib.parse import parse_qs

import httpx
import pytest

from tests.conftest import request_fields
from ussd_app.application.connectors import ConnectorClient, ConnectorError
from ussd_app.application.delivery import DeliveryWorker
from ussd_app.application.ussd import ProtocolError, SessionService
from ussd_app.domain.menu import Action, Condition, Connector, MenuConfig


def connected_menu(menu):
    config = menu.model_copy(deep=True)
    config.connectors["apps"] = Connector(base_url="http://apps.test")
    return config


def test_automatic_return_skips_enter_actions_preserves_values_and_hides_history(
    store, return_menu, monkeypatch
):
    config = connected_menu(return_menu)
    config.actions["lookup"] = Action(
        connector="apps",
        path="/lookup",
        result_variables={"price": "/price"},
        on_error_target="right",
    )
    config.nodes["left"].on_enter = ["lookup"]
    config.nodes["deep"].on_enter = ["lookup"]
    config.on_session_end = ["lookup"]
    store.publish(config, 1)
    calls = []

    def application(request):
        calls.append(request)
        return httpx.Response(503 if len(calls) == 2 else 200, json={"price": "100"})

    client = ConnectorClient(["apps.test"], httpx.MockTransport(application))
    original_execute = client.execute

    def execute(connector, action, variables, key):
        assert "__return_history" not in variables
        return original_execute(connector, action, variables, key)

    monkeypatch.setattr(client, "execute", execute)
    service = SessionService(store, connectors=client)
    for sequence, value in enumerate(["", "1", "1", "1"]):
        reply = service.process(request_fields(sequence, value))
    assert reply == config.render("right", {"price": "100"})
    assert service.process(request_fields(4, "0")) == config.render(
        "shared", {"price": "100"}
    )
    assert service.process(request_fields(5, "0")) == config.render(
        "left", {"price": "100"}
    )
    assert len(calls) == 2
    service.process(request_fields(6, "0"))
    service.process(request_fields(7, "9"))
    assert DeliveryWorker(store, client).once(time.time() + 1)
    assert len(calls) == 3


def test_during_session_call_maps_data_and_routes_conditionally(store, menu):
    config = connected_menu(menu)
    config.variables["eligible"] = ""
    config.actions["lookup"] = Action(
        connector="apps",
        path="/eligibility",
        body={"phone": "{mobile_number}"},
        result_variables={"eligible": "/eligible"},
    )
    config.nodes["welcome"].choices[0].actions = ["lookup"]
    config.nodes["welcome"].choices[0].branches = [
        Condition(variable="eligible", equals=False, target="goodbye"),
    ]
    config = MenuConfig.model_validate(config.model_dump())
    store.publish(config, 1)
    calls = []

    def application(request):
        calls.append(request)
        return httpx.Response(200, json={"eligible": False})

    client = ConnectorClient(["apps.test"], httpx.MockTransport(application))
    service = SessionService(store, connectors=client)
    service.process(request_fields())
    reply = service.process(request_fields(1, "1"))
    assert reply["END_OF_SESSION"] == "TRUE"
    assert len(calls) == 1
    assert calls[0].url.params["phone"] == "243000000001"
    assert calls[0].headers["Idempotency-Key"]
    assert service.process(request_fields(1, "1")) == reply
    assert len(calls) == 1


def test_end_action_is_durable_and_terminal_replay_does_not_enqueue_again(store, menu):
    config = connected_menu(menu)
    config.actions["notify"] = Action(
        connector="apps",
        method="POST",
        path="/completed",
        idempotent=True,
        body={"session": "{session_id}", "phone": "{mobile_number}"},
    )
    config.on_session_end = ["notify"]
    store.publish(config, 1)
    calls = []

    def application(request):
        calls.append(request)
        return httpx.Response(204)

    client = ConnectorClient(["apps.test"], httpx.MockTransport(application))
    service = SessionService(store, connectors=client)
    for sequence, value in enumerate(["", "1", "1", "1", "1"]):
        service.process(request_fields(sequence, value))
    assert not calls
    service.process(request_fields(4, "1"))
    assert len(store.delivery_history()) == 1
    assert store.delivery_history()[0]["status"] == "pending"
    assert DeliveryWorker(store, client).once(time.time() + 1)
    assert len(calls) == 1
    assert json.loads(calls[0].content)["session"] == "TEST_SESSION"
    assert store.delivery_history()[0]["status"] == "succeeded"


def test_completion_delivery_retries_dead_letters_and_reuses_idempotency_key(
    store, menu
):
    config = connected_menu(menu)
    config.actions["notify"] = Action(
        connector="apps",
        method="POST",
        path="/completed",
        idempotent=True,
    )
    config.on_session_end = ["notify"]
    store.publish(config, 1)
    keys = []

    def unavailable(request):
        keys.append(request.headers["Idempotency-Key"])
        return httpx.Response(503)

    client = ConnectorClient(["apps.test"], httpx.MockTransport(unavailable))
    service = SessionService(store, connectors=client)
    service.process(request_fields())
    service.process(request_fields(1, "3"))
    worker = DeliveryWorker(store, client)
    now = time.time() + 1
    for attempt in range(5):
        assert worker.once(now + attempt * 1000)
    event = store.delivery_history()[0]
    assert event["status"] == "dead"
    assert event["attempts"] == 5
    assert len(set(keys)) == 1
    store.retry_delivery(event["id"])
    assert store.delivery_history()[0]["status"] == "pending"


def test_application_failures_use_configured_fallback_and_unapproved_hosts_fail(
    store, menu
):
    config = connected_menu(menu)
    config.actions["lookup"] = Action(
        connector="apps",
        path="/lookup",
        on_error_target="goodbye",
    )
    config.nodes["welcome"].choices[0].actions = ["lookup"]
    store.publish(config, 1)
    service = SessionService(store, connectors=ConnectorClient())
    service.process(request_fields())
    assert service.process(request_fields(1, "1"))["END_OF_SESSION"] == "TRUE"
    with pytest.raises(ValueError, match="deployment-approved"):
        ConnectorClient().validate_config(config)


def test_non_idempotent_mutating_actions_are_rejected():
    with pytest.raises(ValueError, match="idempotent"):
        Action(connector="apps", method="POST", path="/charge")


def test_failed_application_request_cannot_be_replaced_with_different_input(
    store, menu
):
    config = connected_menu(menu)
    config.actions["lookup"] = Action(connector="apps", path="/lookup")
    config.nodes["welcome"].choices[0].actions = ["lookup"]
    store.publish(config, 1)
    client = ConnectorClient(
        ["apps.test"],
        httpx.MockTransport(lambda request: httpx.Response(503)),
    )
    service = SessionService(store, connectors=client)
    service.process(request_fields())
    with pytest.raises(ProtocolError, match="Connected application"):
        service.process(request_fields(1, "1"))
    with pytest.raises(ProtocolError, match="different request"):
        service.process(request_fields(1, "3"))


def test_rest_request_merges_defaults_encodes_parameters_and_preserves_json_types(
    monkeypatch,
):
    monkeypatch.setenv("CONNECTOR_TEST_TOKEN", "dummy-token")
    monkeypatch.setenv("CONNECTOR_TEST_HEADER", "dummy-header")
    connector = Connector(
        base_url="https://apps.test/api",
        auth_type="bearer",
        auth_secret="CONNECTOR_TEST_TOKEN",
        headers={"X-Tenant": "default", "X-Session": "{session_id}"},
        header_secrets={"X-Custom": "CONNECTOR_TEST_HEADER"},
        query_params={"region": "default", "page": "1"},
    )
    action = Action(
        connector="apps",
        method="POST",
        idempotent=True,
        path="/customers/{input}?existing=yes",
        headers={"x-tenant": "action"},
        query_params={"region": "{input}", "tag": ["first", "second"]},
        body_type="json",
        body={"eligible": "{eligible}", "nested": ["{count}"]},
        content_type="application/vnd.test+json",
        result_variables={"balance": "/balance"},
    )
    calls = []

    def receiver(request):
        calls.append(request)
        return httpx.Response(200, json={"balance": 3})

    client = ConnectorClient(
        ["apps.test"],
        httpx.MockTransport(receiver),
        allowed_secrets={"CONNECTOR_TEST_TOKEN", "CONNECTOR_TEST_HEADER"},
    )
    assert client.execute(
        connector,
        action,
        {
            "session_id": "test-session",
            "input": "a/b & c",
            "eligible": False,
            "count": 4,
        },
        "stable-key",
    ) == {"balance": 3}
    request = calls[0]
    assert b"/customers/a%2Fb%20%26%20c?" in request.url.raw_path
    assert request.url.params["existing"] == "yes"
    assert request.url.params["region"] == "a/b & c"
    assert request.url.params["page"] == "1"
    assert request.url.params.get_list("tag") == ["first", "second"]
    assert request.headers["x-tenant"] == "action"
    assert request.headers["x-session"] == "test-session"
    assert request.headers["x-custom"] == "dummy-header"
    assert request.headers["authorization"] == "Bearer dummy-token"
    assert request.headers["idempotency-key"] == "stable-key"
    assert request.headers["content-type"] == "application/vnd.test+json"
    assert json.loads(request.content) == {"eligible": False, "nested": [4]}


@pytest.mark.parametrize(
    ("auth_type", "location", "expected"),
    [
        ("header", "header", "dummy-token"),
        ("bearer", "header", "Bearer dummy-token"),
        ("basic", "header", "Basic dXNlcjpkdW1teS10b2tlbg=="),
        ("api_key", "header", "dummy-token"),
        ("api_key", "query", "dummy-token"),
    ],
)
def test_rest_authentication_uses_customer_approved_environment_references(
    monkeypatch, auth_type, location, expected
):
    monkeypatch.setenv("CONNECTOR_TEST_TOKEN", "dummy-token")
    monkeypatch.setenv("CONNECTOR_TEST_USER", "user")
    connector = Connector(
        base_url="https://apps.test",
        auth_type=auth_type,
        auth_secret="CONNECTOR_TEST_TOKEN",
        auth_location=location,
        auth_username_secret="CONNECTOR_TEST_USER" if auth_type == "basic" else None,
        auth_header="api_key" if auth_type == "api_key" else "Authorization",
    )
    calls = []
    client = ConnectorClient(
        ["apps.test"],
        httpx.MockTransport(
            lambda request: calls.append(request) or httpx.Response(204)
        ),
        allowed_secrets={"CONNECTOR_TEST_TOKEN", "CONNECTOR_TEST_USER"},
    )
    client.execute(connector, Action(connector="apps", body_type="none"), {}, "key")
    if location == "query":
        assert calls[0].url.params["api_key"] == expected
    else:
        assert calls[0].headers[connector.auth_header] == expected


@pytest.mark.parametrize(
    ("body_type", "options"),
    [
        ("none", {}),
        ("json", {"body": None}),
        ("json", {"body": ["{input}", {"enabled": True}]}),
        ("form", {"form_fields": {"message": "{input}", "tag": ["one", "two"]}}),
        ("multipart", {"form_fields": {"message": "{input}", "tag": ["one", "two"]}}),
        (
            "raw",
            {
                "raw_body": "<request>{input}</request>",
                "content_type": "application/xml",
            },
        ),
    ],
)
def test_rest_body_formats_accept_successful_non_json_responses(body_type, options):
    calls = []
    client = ConnectorClient(
        ["apps.test"],
        httpx.MockTransport(
            lambda request: (
                calls.append(request) or httpx.Response(200, text="Accepted")
            )
        ),
    )
    action = Action(
        connector="apps", method="POST", idempotent=True, body_type=body_type, **options
    )
    assert (
        client.execute(
            Connector(base_url="https://apps.test"), action, {"input": "a & b"}, "key"
        )
        == {}
    )
    request = calls[0]
    if body_type == "none":
        assert request.content == b""
    elif body_type == "json":
        assert json.loads(request.content) == (
            None if options["body"] is None else ["a & b", {"enabled": True}]
        )
    elif body_type == "form":
        assert parse_qs(request.content.decode()) == {
            "message": ["a & b"],
            "tag": ["one", "two"],
        }
        assert request.headers["content-type"] == "application/x-www-form-urlencoded"
    elif body_type == "multipart":
        assert request.headers["content-type"].startswith(
            "multipart/form-data; boundary="
        )
        assert b'name="message"' in request.content and b"a & b" in request.content
        assert request.content.count(b'name="tag"') == 2
    else:
        assert request.content == b"<request>a & b</request>"
        assert request.headers["content-type"] == "application/xml"


@pytest.mark.parametrize("method", ["GET", "HEAD", "OPTIONS"])
def test_safe_rest_methods_do_not_require_mutating_receiver_contract(method):
    calls = []
    client = ConnectorClient(
        ["apps.test"],
        httpx.MockTransport(
            lambda request: calls.append(request) or httpx.Response(204)
        ),
    )
    client.execute(
        Connector(base_url="https://apps.test"),
        Action(
            connector="apps",
            method=method,
            body_type="none",
            query_params={"page": "2"},
        ),
        {},
        "key",
    )
    assert calls[0].content == b""
    assert calls[0].url.params["page"] == "2"


@pytest.mark.parametrize(
    "fields",
    [
        {"headers": {"Idempotency-Key": "override"}},
        {"headers": {"Host": "other.test"}},
        {"headers": {"X-Unsafe": "value\r\nInjected: true"}},
        {"headers": {"Authorization": "literal-credential"}},
        {"headers": {"X-Tenant": "one", "x-tenant": "two"}},
        {"header_secrets": {"X-Custom": "literal-credential"}},
        {"query_params": {"": "unnamed"}},
        {"body_type": "json", "body": float("nan")},
        {
            "body_type": "multipart",
            "form_fields": {"field": "value"},
            "content_type": "multipart/form-data",
        },
    ],
)
def test_invalid_rest_request_configuration_is_rejected(fields):
    with pytest.raises(ValueError):
        Action(connector="apps", **fields)


def test_header_and_username_secrets_are_customer_scoped_and_missing_values_fail(
    menu, monkeypatch
):
    config = connected_menu(menu)
    config.connectors["apps"].header_secrets = {"X-Custom": "CONNECTOR_OTHER_CUSTOMER"}
    config.actions["lookup"] = Action(
        connector="apps", header_secrets={"X-Action": "CONNECTOR_ACTION"}
    )
    with pytest.raises(ValueError, match="approved for this customer"):
        ConnectorClient(["apps.test"], allowed_secrets=set()).validate_config(config)
    client = ConnectorClient(
        ["apps.test"], allowed_secrets={"CONNECTOR_OTHER_CUSTOMER"}
    )
    with pytest.raises(ValueError, match="Action secret"):
        client.validate_config(config)
    monkeypatch.delenv("CONNECTOR_OTHER_CUSTOMER", raising=False)
    with pytest.raises(ConnectorError, match="MissingSecretReference"):
        client.execute(config.connectors["apps"], Action(connector="apps"), {}, "key")


def test_resolved_headers_cannot_inject_lines_and_large_request_templates_are_bounded():
    client = ConnectorClient(
        ["apps.test"],
        httpx.MockTransport(lambda request: pytest.fail("Unsafe request was sent")),
    )
    connector = Connector(base_url="https://apps.test")
    with pytest.raises(ConnectorError, match="InvalidRequestHeaders"):
        client.execute(
            connector,
            Action(connector="apps", headers={"X-Input": "{input}"}),
            {"input": "a\r\nBad: b"},
            "key",
        )
    action = Action(
        connector="apps",
        method="POST",
        idempotent=True,
        body_type="raw",
        raw_body="{input}" * 40,
    )
    with pytest.raises(ConnectorError, match="RequestTooLarge"):
        client.execute(connector, action, {"input": "a" * 2048}, "key")


@pytest.mark.parametrize(
    "field", ["headers", "query_params", "form_fields", "raw_body", "path"]
)
def test_request_templates_must_reference_declared_variables(menu, field):
    config = connected_menu(menu)
    value = (
        "/{missing}"
        if field == "path"
        else "{missing}"
        if field == "raw_body"
        else {"field": "{missing}"}
    )
    config.actions["lookup"] = Action(connector="apps", **{field: value})
    with pytest.raises(ValueError, match="undeclared variable"):
        MenuConfig.model_validate(config.model_dump())


def test_completion_delivery_preserves_rest_fields_and_resolves_secrets_at_delivery(
    store, menu, monkeypatch
):
    config = connected_menu(menu)
    config.connectors["apps"].header_secrets = {"X-Custom": "CONNECTOR_COMPLETION"}
    config.actions["notify"] = Action(
        connector="apps",
        method="POST",
        path="/completed",
        idempotent=True,
        body_type="form",
        form_fields={"session": "{session_id}"},
        query_params={"delivery": "completion"},
        headers={"X-Source": "studio"},
    )
    config.on_session_end = ["notify"]
    store.publish(config, 1)
    calls = []
    client = ConnectorClient(
        ["apps.test"],
        httpx.MockTransport(
            lambda request: calls.append(request) or httpx.Response(204)
        ),
        allowed_secrets={"CONNECTOR_COMPLETION"},
    )
    service = SessionService(store, connectors=client)
    service.process(request_fields())
    service.process(request_fields(1, "3"))
    assert not calls
    monkeypatch.setenv("CONNECTOR_COMPLETION", "dummy-delivery-value")
    assert DeliveryWorker(store, client).once(time.time() + 1)
    assert parse_qs(calls[0].content.decode()) == {"session": ["TEST_SESSION"]}
    assert calls[0].url.params["delivery"] == "completion"
    assert calls[0].headers["x-source"] == "studio"
    assert calls[0].headers["x-custom"] == "dummy-delivery-value"
    service.process(request_fields(1, "3"))
    assert len(store.delivery_history()) == 1


def test_body_and_parameter_secret_templates_are_scoped_and_never_recursively_expanded(
    menu, monkeypatch
):
    monkeypatch.setenv("CONNECTOR_BODY_TOKEN", "dummy-{input}")
    config = connected_menu(menu)
    config.actions["notify"] = Action(
        connector="apps",
        method="POST",
        idempotent=True,
        body_type="json",
        body={"token": "{secret:CONNECTOR_BODY_TOKEN}", "input": "{input}"},
        query_params={"key": "{secret:CONNECTOR_BODY_TOKEN}"},
    )
    config = MenuConfig.model_validate(config.model_dump())
    with pytest.raises(ValueError, match="Action secret"):
        ConnectorClient(["apps.test"], allowed_secrets=set()).validate_config(config)
    calls = []
    client = ConnectorClient(
        ["apps.test"],
        httpx.MockTransport(
            lambda request: calls.append(request) or httpx.Response(204)
        ),
        allowed_secrets={"CONNECTOR_BODY_TOKEN"},
    )
    client.validate_config(config)
    client.execute(
        config.connectors["apps"],
        config.actions["notify"],
        {
            "input": "{secret:CONNECTOR_OTHER_CUSTOMER}",
        },
        "key",
    )
    assert json.loads(calls[0].content) == {
        "token": "dummy-{input}",
        "input": "{secret:CONNECTOR_OTHER_CUSTOMER}",
    }
    assert calls[0].url.params["key"] == "dummy-{input}"
    with pytest.raises(ConnectorError, match="UnapprovedSecretReference"):
        ConnectorClient(["apps.test"], allowed_secrets=set()).execute(
            config.connectors["apps"],
            config.actions["notify"],
            {"input": ""},
            "key",
        )


def test_invalid_secret_templates_and_secret_paths_are_rejected():
    with pytest.raises(ValueError, match="CONNECTOR_"):
        Action(connector="apps", query_params={"token": "{secret:OTHER_SECRET}"})
    with pytest.raises(ValueError, match="request paths"):
        Action(connector="apps", path="/{secret:CONNECTOR_TOKEN}")

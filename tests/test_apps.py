import hashlib
import json
import subprocess
import sys
import time
import xmlrpc.client
from pathlib import Path

import httpx
import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

from tests.conftest import request_fields
from tests.test_api import headers, send
from ussd_app.application.ussd import SessionService
from ussd_app.infrastructure.store import RelationalStore, metadata
from ussd_app.main import create_app


def test_generated_customer_id_is_usable_and_stable_across_restarts(
    tmp_path, monkeypatch
):
    result = subprocess.run(
        [sys.executable, "-m", "ussd_app.ids", "customer"],
        check=True,
        capture_output=True,
        text=True,
    )
    customer_id = result.stdout.strip()
    monkeypatch.setenv("CS_NEW_ADMIN_TOKEN", "generated-customer-test-token")
    account = {
        "id": customer_id,
        "name": "Generated customer",
        "tokens": {"admin": "CS_NEW_ADMIN_TOKEN"},
    }
    for _ in range(2):
        with TestClient(
            create_app(
                tmp_path / "generated-customer.sqlite3",
                admin_token="test-admin",
                redis_url="",
                ai_url="",
                enable_worker=False,
                customer_accounts=[account],
            )
        ) as client:
            response = client.get(
                "/admin/api/me",
                headers={"Authorization": "Bearer generated-customer-test-token"},
            )
            assert response.status_code == 200
            assert response.json()["customer"] == {
                "id": customer_id,
                "name": "Generated customer",
            }


def app_headers(application_id=None, other=False, role="admin"):
    result = headers(role)
    if other:
        result["Authorization"] = "Bearer other-test-admin"
    if application_id is not None:
        result["X-USSD-Application-ID"] = application_id
    return result


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("CS_ACME_ADMIN_TOKEN", "other-test-admin")
    monkeypatch.setenv("CONNECTOR_ACME_AUTH", "acme-test-secret")
    with TestClient(
        create_app(
            tmp_path / "apps.sqlite3",
            admin_token="test-admin",
            editor_token="test-editor",
            viewer_token="test-viewer",
            ussd_token="test-ussd",
            redis_url="",
            ai_url="",
            enable_worker=False,
            connector_hosts=["apps.test"],
            customer_accounts=[
                {
                    "id": "acme",
                    "name": "Acme",
                    "tokens": {"admin": "CS_ACME_ADMIN_TOKEN"},
                    "connector_hosts": ["acme.test"],
                    "connector_secrets": ["CONNECTOR_ACME_AUTH"],
                }
            ],
        )
    ) as result:
        yield result


def create(client, code="4309", menu=None, other=False):
    body = {"name": "Customer application", "short_code": code}
    if menu is None:
        body["template_application_id"] = "default"
    else:
        body["menu"] = menu
    return client.post("/admin/api/apps", json=body, headers=app_headers(other=other))


def activate(client, app, other=False):
    return client.patch(
        "/admin/api/apps/" + app["id"],
        json={"status": "active"},
        headers=app_headers(other=other),
    )


def integration_test_payload():
    return {
        "connector": {
            "base_url": "http://apps.test",
            "auth_type": "none",
            "headers": {"X-Source": "studio"},
            "query_params": {"tag": ["a", "b"]},
        },
        "action": {
            "connector": "apps",
            "method": "POST",
            "path": "/lookup",
            "body_type": "json",
            "body": {"input": "{input}"},
            "result_variables": {"balance": "/balance"},
            "idempotent": True,
        },
        "variables": {"balance": "", "input": "dummy", "mobile_number": "243000000000"},
        "confirmed": True,
    }


def test_unsaved_integration_requests_are_isolated_and_return_only_safe_diagnostics(
    client,
):
    payload = integration_test_payload()
    calls = []

    def receive(request):
        calls.append(request)
        return httpx.Response(201, json={"balance": "private-provider-value"})

    client.app.state.connectors.transport = httpx.MockTransport(receive)
    paths = ["/menu", "/drafts", "/versions", "/outbox"]
    before = {
        path: client.get("/admin/api" + path, headers=app_headers()).json()
        for path in paths
    }
    response = client.post(
        "/admin/api/integrations/test", headers=app_headers(role="editor"), json=payload
    )
    assert response.status_code == 200
    result = response.json()
    assert result["success"] is True
    assert result["http_status"] == 201
    assert result["mapping_types"] == {"balance": "String"}
    assert result["elapsed_ms"] >= 0 and result["response_bytes"] > 0
    assert "private-provider-value" not in response.text
    assert len(calls) == 1
    assert json.loads(calls[0].content) == {"input": "dummy"}
    assert calls[0].url.params.get_list("tag") == ["a", "b"]
    assert calls[0].headers["X-Source"] == "studio"
    assert calls[0].headers["Idempotency-Key"].startswith("test_")
    assert {
        path: client.get("/admin/api" + path, headers=app_headers()).json()
        for path in paths
    } == before


@pytest.mark.parametrize(
    "problem, expected",
    [
        ("viewer", 403),
        ("unconfirmed", 422),
        ("host", 422),
        ("secret", 422),
        ("missing_sample", 422),
        ("non_idempotent", 422),
        ("live_session_id", 422),
        ("foreign_app", 404),
    ],
)
def test_integration_tests_validate_scope_and_configuration_before_any_call(
    client, problem, expected
):
    payload = integration_test_payload()
    calls = []
    client.app.state.connectors.transport = httpx.MockTransport(
        lambda request: calls.append(request) or httpx.Response(200)
    )
    request_headers = app_headers(role="viewer" if problem == "viewer" else "admin")
    if problem == "unconfirmed":
        payload["confirmed"] = False
    elif problem == "host":
        payload["connector"]["base_url"] = "http://unapproved.test"
    elif problem == "secret":
        payload["action"]["body"] = {"token": "{secret:CONNECTOR_ACME_AUTH}"}
    elif problem == "missing_sample":
        payload["action"]["path"] = "/{missing}"
    elif problem == "non_idempotent":
        payload["action"]["idempotent"] = False
    elif problem == "live_session_id":
        payload["variables"]["session_id"] = "live-session"
    elif problem == "foreign_app":
        request_headers = app_headers("default", other=True)
    response = client.post(
        "/admin/api/integrations/test", headers=request_headers, json=payload
    )
    assert response.status_code == expected
    assert calls == []


@pytest.mark.parametrize(
    "status, body, success, error",
    [
        (204, None, True, None),
        (503, None, False, "HTTP503"),
        (200, "not-json", False, "ApplicationCallFailed"),
    ],
)
def test_probe_and_mapping_failures_have_bounded_safe_results(
    client, status, body, success, error
):
    payload = integration_test_payload()
    if status != 200:
        payload["action"] = {"connector": "apps", "method": "GET", "body_type": "none"}
    client.app.state.connectors.transport = httpx.MockTransport(
        lambda request: httpx.Response(status, text=body or "")
    )
    response = client.post(
        "/admin/api/integrations/test", headers=app_headers(), json=payload
    )
    assert response.status_code == 200
    assert response.json()["success"] is success
    assert response.json()["http_status"] == status
    assert response.json().get("error") == error


def test_customer_test_uses_only_approved_credentials_without_returning_them(
    client, menu
):
    application = create(client, menu=menu.model_dump(), other=True).json()
    payload = integration_test_payload()
    payload["connector"].update(
        base_url="http://acme.test",
        auth_type="bearer",
        auth_secret="CONNECTOR_ACME_AUTH",
    )
    calls = []

    def receive(request):
        calls.append(request)
        return httpx.Response(200, json={"balance": request.headers["Authorization"]})

    client.app.state.connector_clients["acme"].transport = httpx.MockTransport(receive)
    response = client.post(
        "/admin/api/integrations/test",
        headers=app_headers(application["id"], other=True),
        json=payload,
    )
    assert response.status_code == 200 and response.json()["success"]
    assert calls[0].headers["Authorization"].endswith("acme-test-secret")
    assert "acme-test-secret" not in response.text
    assert response.json()["mapping_types"] == {"balance": "String"}


def test_catalogue_creation_permissions_and_immutable_globally_unique_codes(
    client, menu
):
    own = client.get("/admin/api/apps", headers=app_headers()).json()["items"]
    assert [(app["short_code"], app["status"]) for app in own] == [("4308", "active")]
    assert (
        client.get("/admin/api/apps", headers=app_headers(other=True)).json()["items"]
        == []
    )
    assert (
        client.get("/admin/api/me", headers=app_headers(other=True)).json()["customer"][
            "id"
        ]
        == "acme"
    )
    assert client.get("/admin/api/apps").status_code == 401
    for role in ("editor", "viewer"):
        assert (
            client.post(
                "/admin/api/apps",
                json={
                    "name": "Restricted",
                    "short_code": "4400",
                    "template_application_id": "default",
                },
                headers=app_headers(role=role),
            ).status_code
            == 403
        )
    response = create(client)
    assert response.status_code == 201
    app = response.json()
    assert app["customer_id"] == "default" and app["status"] == "draft"
    assert create(client).status_code == 409
    assert create(client, menu=menu.model_dump(), other=True).status_code == 409
    assert create(client, code="4310", other=True).status_code == 404
    assert (
        client.patch(
            "/admin/api/apps/" + app["id"],
            json={"short_code": "9999"},
            headers=app_headers(),
        ).status_code
        == 422
    )
    assert activate(client, app).status_code == 200


def test_customer_and_application_isolation_for_configuration_history_and_drafts(
    client, menu
):
    second = create(client).json()
    foreign = create(client, code="4310", menu=menu.model_dump(), other=True).json()
    assert (
        client.get("/admin/api/apps", headers=app_headers(other=True)).json()["items"][
            0
        ]["id"]
        == foreign["id"]
    )
    for path in ("menu", "versions", "drafts", "audit", "outbox", "overview"):
        assert (
            client.get(
                "/admin/api/" + path, headers=app_headers(foreign["id"])
            ).status_code
            == 404
        )
        assert (
            client.get(
                "/admin/api/" + path, headers=app_headers("default", other=True)
            ).status_code
            == 404
        )
    assert activate(client, foreign).status_code == 404
    publication = client.get(
        "/admin/api/menu", headers=app_headers(second["id"])
    ).json()
    assert publication["menu"]["name"] == "Customer application"
    draft = client.post(
        "/admin/api/drafts",
        json={**publication, "title": "Second app draft"},
        headers=app_headers(second["id"], role="editor"),
    ).json()
    assert client.get("/admin/api/drafts", headers=app_headers()).json()["items"] == []
    assert (
        client.post(
            "/admin/api/drafts/" + draft["id"] + "/publish", headers=app_headers()
        ).status_code
        == 404
    )
    assert (
        client.get(
            "/admin/api/versions/1", headers=app_headers(second["id"])
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/admin/api/preview",
            headers=app_headers(foreign["id"]),
            json={"menu": menu.model_dump(), "node": "welcome"},
        ).status_code
        == 404
    )
    deletion = "/admin/api/drafts/" + draft["id"]
    assert client.delete(deletion, headers=app_headers()).status_code == 404
    assert (
        client.delete(
            deletion, headers=app_headers(second["id"], other=True)
        ).status_code
        == 404
    )
    assert (
        client.delete(
            deletion, headers=app_headers(second["id"], role="editor")
        ).status_code
        == 200
    )
    assert (
        client.get("/admin/api/drafts", headers=app_headers(second["id"])).json()[
            "items"
        ]
        == []
    )
    assert (
        client.get("/admin/api/menu", headers=app_headers(second["id"])).json()
        == publication
    )


def test_service_key_routing_namespaces_sessions_and_pause_preserves_active_flows(
    client,
):
    second = create(client).json()
    scoped = app_headers(second["id"])
    publication = client.get("/admin/api/menu", headers=scoped).json()
    publication["menu"]["nodes"]["welcome"]["title"] = "Customer-defined second app"
    published = client.put("/admin/api/menu", headers=scoped, json=publication).json()
    assert activate(client, second).status_code == 200
    fields = request_fields()
    first = xmlrpc.client.loads(send(client, fields).content)[0][0]
    fields["SERVICE_KEY"] = "4309"
    second_reply = xmlrpc.client.loads(send(client, fields).content)[0][0]
    assert first["USSD_BODY"].startswith("Bienvenue")
    assert second_reply["USSD_BODY"].startswith("Customer-defined second app")
    assert xmlrpc.client.loads(send(client, fields).content)[0][0] == second_reply
    published["menu"]["nodes"]["welcome"]["title"] = "Updated second app"
    client.put("/admin/api/menu", headers=scoped, json=published).raise_for_status()
    client.patch(
        "/admin/api/apps/" + second["id"],
        headers=app_headers(),
        json={"status": "paused"},
    ).raise_for_status()
    fields["SESSION_ID"] = "NEW_PAUSED_SESSION"
    with pytest.raises(xmlrpc.client.Fault) as failure:
        xmlrpc.client.loads(send(client, fields).content)
    assert failure.value.faultCode == 503
    fields.update(SESSION_ID="TEST_SESSION", SEQUENCE="1", USSD_BODY="3")
    assert (
        xmlrpc.client.loads(send(client, fields).content)[0][0]["END_OF_SESSION"]
        == "TRUE"
    )
    assert (
        xmlrpc.client.loads(send(client, request_fields(1, "1")).content)[0][0][
            "END_OF_SESSION"
        ]
        == "FALSE"
    )
    fields.update(SESSION_ID="UNKNOWN", SEQUENCE="0", USSD_BODY="", SERVICE_KEY="9999")
    with pytest.raises(xmlrpc.client.Fault) as failure:
        xmlrpc.client.loads(send(client, fields).content)
    assert failure.value.faultCode == 404


def test_completion_deliveries_and_connector_credentials_are_customer_scoped(client):
    second = create(client).json()
    scoped = app_headers(second["id"])
    publication = client.get("/admin/api/menu", headers=scoped).json()
    publication["menu"]["connectors"] = {"apps": {"base_url": "http://apps.test"}}
    publication["menu"]["actions"] = {
        "notify": {
            "connector": "apps",
            "method": "POST",
            "path": "/notify",
            "body": {"session": "{session_id}"},
            "idempotent": True,
        }
    }
    publication["menu"]["on_session_end"] = ["notify"]
    publication["menu"]["connectors"]["apps"]["auth_secret"] = "CONNECTOR_ACME_AUTH"
    assert (
        client.put("/admin/api/menu", headers=scoped, json=publication).status_code
        == 422
    )
    publication["menu"]["connectors"]["apps"].pop("auth_secret")
    publication["menu"]["connectors"]["apps"]["header_secrets"] = {
        "X-Api-Key": "CONNECTOR_ACME_AUTH"
    }
    assert (
        client.put("/admin/api/menu", headers=scoped, json=publication).status_code
        == 422
    )
    publication["menu"]["connectors"]["apps"].pop("header_secrets")
    publication["menu"]["actions"]["notify"]["body_type"] = "json"
    publication["menu"]["actions"]["notify"]["body"] = {
        "token": "{secret:CONNECTOR_ACME_AUTH}"
    }
    assert (
        client.put("/admin/api/menu", headers=scoped, json=publication).status_code
        == 422
    )
    publication["menu"]["actions"]["notify"]["body"] = {"session": "{session_id}"}
    publication["menu"]["actions"]["notify"]["query_params"] = {"source": "studio"}
    publication["menu"]["actions"]["notify"]["headers"] = {"X-Source": "studio"}
    client.put("/admin/api/menu", headers=scoped, json=publication).raise_for_status()
    activate(client, second).raise_for_status()
    for sequence, value in enumerate(["", "3"]):
        fields = request_fields(sequence, value)
        fields["SERVICE_KEY"] = "4309"
        xmlrpc.client.loads(send(client, fields).content)
    assert client.get("/admin/api/outbox", headers=app_headers()).json()["items"] == []
    assert len(client.get("/admin/api/outbox", headers=scoped).json()["items"]) == 1
    calls = []

    def receiver(request):
        calls.append(request)
        return httpx.Response(204)

    client.app.state.connectors.transport = httpx.MockTransport(receiver)
    assert client.app.state.delivery.once()
    assert json.loads(calls[0].content)["session"] == "TEST_SESSION"
    assert (
        client.get("/admin/api/outbox", headers=scoped).json()["items"][0]["status"]
        == "succeeded"
    )


def test_migration_preserves_existing_publication_sessions_and_schema(
    tmp_path, monkeypatch, menu
):
    url = "sqlite+pysqlite:///" + str(tmp_path / "legacy.sqlite3")
    monkeypatch.setenv("DATABASE_URL", url)
    root = Path(__file__).resolve().parents[1]
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("script_location", str(root / "migrations"))
    command.upgrade(config, "0001")
    engine = create_engine(url)
    fields = request_fields(session_id="LIVE_SESSION")
    digest = hashlib.sha256(json.dumps(fields, sort_keys=True).encode()).hexdigest()
    with engine.begin() as connection:
        connection.execute(
            text("INSERT INTO menu_versions VALUES (1,:config,100,'legacy')"),
            {"config": menu.model_dump_json()},
        )
        connection.execute(
            text(
                "INSERT INTO sessions VALUES ('LIVE_SESSION','243000000001',1,'welcome',0,0,'{}',:now)"
            ),
            {"now": time.time()},
        )
        connection.execute(
            text("INSERT INTO responses VALUES ('LIVE_SESSION',0,:digest,:response)"),
            {"digest": digest, "response": json.dumps(menu.render("welcome"))},
        )
    command.upgrade(config, "head")
    with engine.connect() as connection:
        assert compare_metadata(MigrationContext.configure(connection), metadata) == []
    store = RelationalStore(url, menu)
    try:
        assert store.current_menu()["version"] == 1
        service = SessionService(store)
        assert service.process(fields) == menu.render("welcome")
        assert service.process(request_fields(1, "1", "LIVE_SESSION"))[
            "USSD_BODY"
        ].startswith("Choisissez")
    finally:
        store.close()
        engine.dispose()

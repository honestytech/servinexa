import json
import time
import xmlrpc.client

import httpx
import pytest
from fastapi.testclient import TestClient

from tests.conftest import request_fields
from ussd_app.application.ai import MenuAssistant
from ussd_app.infrastructure.ai_models import create_model_client
from ussd_app.main import create_app


@pytest.fixture
def client(tmp_path):
    with TestClient(
        create_app(
            tmp_path / "sessions.sqlite3",
            ussd_token="test-ussd",
            admin_token="test-admin",
            editor_token="test-editor",
            viewer_token="test-viewer",
            redis_url="",
            ai_url="",
            enable_worker=False,
        )
    ) as result:
        yield result


def headers(role="admin"):
    return {"Authorization": "Bearer test-" + role, "Content-Type": "application/json"}


def send(client, fields, method="USSD_MESSAGE"):
    payload = xmlrpc.client.dumps((fields,), methodname=method, encoding="UTF-8")
    return client.post(
        "/api/v1/ussd/endpoint",
        content=payload.encode(),
        headers={
            "Content-Type": "application/xml",
            "Authorization": "Bearer test-ussd",
        },
    )


def test_xml_gateway_authentication_limits_faults_and_observability(client):
    assert client.get("/health").status_code == 200
    assert client.get("/admin/api/menu").status_code == 401
    reply = send(client, request_fields())
    assert reply.status_code == 200
    assert reply.headers["X-Request-ID"]
    assert xmlrpc.client.loads(reply.content)[0][0]["USSD_BODY"].startswith("Bienvenue")
    with pytest.raises(xmlrpc.client.Fault):
        xmlrpc.client.loads(send(client, request_fields(1, "2")).content)
    overview = client.get("/admin/api/overview", headers=headers()).json()
    assert overview["requests_total"] == 2
    assert overview["errors_total"] == 1
    assert b"ussd_protocol_requests_total" in client.get("/metrics").content
    for payload, expected in (
        (b"<bad", 400),
        (b'<!DOCTYPE x [<!ENTITY a "hello">]><x>&a;</x>', 400),
        (b"x" * 16385, 413),
    ):
        assert (
            client.post(
                "/api/v1/ussd/endpoint",
                content=payload,
                headers={
                    "Content-Type": "application/xml",
                    "Authorization": "Bearer test-ussd",
                },
            ).status_code
            == expected
        )


def test_role_permissions_validation_drafts_and_stale_publish(client):
    publication = client.get("/admin/api/menu", headers=headers()).json()
    assert (
        client.put(
            "/admin/api/menu", json=publication, headers=headers("viewer")
        ).status_code
        == 403
    )
    assert (
        client.put(
            "/admin/api/menu", json=publication, headers=headers("editor")
        ).status_code
        == 403
    )
    publication["menu"]["nodes"]["welcome"]["title"] = "Customer-defined welcome"
    draft = client.post(
        "/admin/api/drafts",
        json={**publication, "title": "New greeting"},
        headers=headers("editor"),
    )
    assert draft.status_code == 201
    assert client.get("/admin/api/menu", headers=headers()).json()["version"] == 1
    publish = client.post(
        "/admin/api/drafts/" + draft.json()["id"] + "/publish", headers=headers()
    )
    assert publish.status_code == 200
    assert publish.json()["version"] == 2
    assert (
        client.put("/admin/api/menu", json=publication, headers=headers()).status_code
        == 409
    )
    assert (
        len(client.get("/admin/api/versions", headers=headers()).json()["items"]) == 2
    )
    assert client.get("/admin/api/versions/1", headers=headers()).status_code == 200
    assert client.get("/admin/api/audit", headers=headers()).json()["items"]
    broken = publish.json()
    broken["menu"]["nodes"]["welcome"]["choices"][0]["target"] = "missing"
    assert (
        client.put("/admin/api/menu", json=broken, headers=headers()).status_code == 422
    )


def test_record_pages_reach_older_history_and_keep_application_scope(client):
    from sqlalchemy import insert

    from ussd_app.domain.apps import DEFAULT_APPLICATION, DEFAULT_CUSTOMER
    from ussd_app.infrastructure.store import (
        applications,
        audit,
        drafts,
        outbox,
        versions,
    )

    config = json.dumps(client.get("/admin/api/menu", headers=headers()).json()["menu"])
    original = {
        name: client.get(f"/admin/api/{name}", headers=headers()).json()["total"]
        for name in ("versions", "drafts", "audit", "outbox")
    }
    with client.app.state.store.engine.begin() as connection:
        connection.execute(
            insert(applications),
            {
                "id": "other-test-app",
                "customer_id": DEFAULT_CUSTOMER,
                "name": "Other test app",
                "short_code": "9997",
                "description": "",
                "status": "draft",
                "created_at": 0,
                "updated_at": 0,
            },
        )
        connection.execute(
            insert(versions),
            [
                {
                    "version": 1000 + index,
                    "config": config,
                    "published_at": index,
                    "actor": "foreign" if index == 120 else "Test actor",
                    "application_id": "other-test-app"
                    if index == 120
                    else DEFAULT_APPLICATION,
                }
                for index in range(121)
            ],
        )
        connection.execute(
            insert(drafts),
            [
                {
                    "id": f"{index:032x}",
                    "base_version": 1000 + index,
                    "config": config,
                    "title": {0: "alpha", 1: "Beta", 2: "Zulu"}.get(
                        index, f"Draft {index:03}"
                    ),
                    "created_by": "Test actor",
                    "created_at": 42,
                    "status": "draft",
                }
                for index in range(121)
            ],
        )
        connection.execute(
            insert(audit),
            [
                {
                    "action": "test.record",
                    "actor": "Test actor",
                    "version": 1000 + index,
                    "created_at": 42,
                    "application_id": "other-test-app"
                    if index == 120
                    else DEFAULT_APPLICATION,
                }
                for index in range(121)
            ],
        )
        connection.execute(
            insert(outbox),
            [
                {
                    "id": f"{index:032x}",
                    "request_key": f"test-record-{index}",
                    "payload": "{}",
                    "status": "dead" if index == 119 else "pending",
                    "attempts": index,
                    "next_attempt_at": index,
                    "lease_until": 0,
                    "last_error": None,
                    "application_id": "other-test-app"
                    if index == 120
                    else DEFAULT_APPLICATION,
                }
                for index in range(121)
            ],
        )

    for name in original:
        page = client.get(
            f"/admin/api/{name}?limit=10&offset=110", headers=headers("viewer")
        ).json()
        assert page["total"] == original[name] + 120
        assert page["limit"] == 10 and page["offset"] == 110
        assert len(page["items"]) == 10
        assert all(item.get("actor") != "foreign" for item in page["items"])
        empty = client.get(f"/admin/api/{name}?offset=10000", headers=headers()).json()
        assert empty["items"] == [] and empty["total"] == page["total"]
    first = client.get("/admin/api/drafts?limit=10", headers=headers()).json()["items"]
    second = client.get(
        "/admin/api/drafts?limit=10&offset=10", headers=headers()
    ).json()["items"]
    assert {row["id"] for row in first}.isdisjoint(row["id"] for row in second)
    titles = client.get(
        "/admin/api/drafts?sort=title&order=asc", headers=headers()
    ).json()["items"]
    assert [row["title"] for row in titles[:2]] == ["alpha", "Beta"]
    assert "menu" in titles[0] and "config" not in titles[0]
    numeric = client.get(
        "/admin/api/outbox?sort=attempts&order=asc&limit=25", headers=headers()
    ).json()["items"]
    assert [row["attempts"] for row in numeric] == list(range(25))
    pending = client.get(
        "/admin/api/outbox?sort=next_attempt_at&order=asc&offset=110", headers=headers()
    ).json()["items"]
    assert pending[-1]["status"] == "dead"


@pytest.mark.parametrize("name", ["versions", "drafts", "audit", "outbox"])
def test_record_pages_validate_query_parameters(client, name):
    for query in (
        "limit=0",
        "limit=101",
        "offset=-1",
        "offset=9999999999999999999999",
        "order=sideways",
        "sort=config",
    ):
        assert (
            client.get(f"/admin/api/{name}?{query}", headers=headers()).status_code
            == 422
        )


def test_automatic_return_drafts_preview_and_xml_rpc_navigation(client, return_menu):
    before = client.get("/admin/api/menu", headers=headers()).json()
    draft = client.post(
        "/admin/api/drafts",
        json={"version": 1, "menu": return_menu.model_dump(), "title": "Return"},
        headers=headers("editor"),
    )
    assert draft.status_code == 201
    assert draft.json()["menu"] == return_menu.model_dump()
    assert client.get("/admin/api/menu", headers=headers()).json() == before
    preview = client.post(
        "/admin/api/preview",
        json={
            "menu": return_menu.model_dump(),
            "node": "shared",
            "variables": {"price": "42"},
        },
        headers=headers("viewer"),
    )
    assert preview.status_code == 200
    assert preview.json() == return_menu.render("shared", {"price": "42"})
    assert preview.json()["USSD_BODY"].endswith("0. Retour")
    published = client.post(
        "/admin/api/drafts/" + draft.json()["id"] + "/publish", headers=headers()
    )
    assert published.status_code == 200
    for sequence, value in enumerate(["", "2", "1", "0"]):
        response = send(client, request_fields(sequence, value))
        reply = xmlrpc.client.loads(response.content)[0][0]
    assert reply == return_menu.render("right")


def test_unconfigured_ai_is_explicit_and_valid_ai_proposal_only_creates_draft(client):
    publication = client.get("/admin/api/menu", headers=headers()).json()
    body = {**publication, "instruction": "Update the service name"}
    assert (
        client.post("/admin/api/ai/propose", json=body, headers=headers()).status_code
        == 503
    )
    changed = json.loads(json.dumps(publication["menu"]))
    changed["name"] = "Customer-approved service name"

    def model(request):
        return httpx.Response(
            200,
            json={
                "message": {
                    "content": json.dumps(
                        {"menu": changed, "explanation": "Proposed a name change."}
                    )
                },
                "prompt_eval_count": 100,
                "eval_count": 200,
            },
        )

    client.app.state.assistant = MenuAssistant(
        create_model_client(
            "http://model.test",
            transport=httpx.MockTransport(model),
        )
    )
    client.app.state.store.grant_credits(
        "default", "legacy:default:editor", 1000, "test-operator", "Test funding"
    )
    reply = client.post("/admin/api/ai/propose", json=body, headers=headers("editor"))
    assert reply.status_code == 200
    assert reply.json()["draft_id"]
    assert client.get("/admin/api/menu", headers=headers()).json()["version"] == 1


def test_assistant_accepts_an_injected_model_without_provider_specific_changes(client):
    publication = client.get("/admin/api/menu", headers=headers()).json()
    calls = []

    class Model:
        provider = "test"
        model = "injected"
        configured = True

        async def chat(self, system, instruction, schema=None, on_usage=None):
            calls.append(json.loads(instruction))
            if on_usage:
                on_usage({"input_tokens": 100, "output_tokens": 50, "cached_tokens": 0})
            return "Explanation from the injected model."

    client.app.state.assistant = MenuAssistant(Model())
    client.app.state.store.grant_credits(
        "default", "legacy:default:admin", 1000, "test-operator", "Test funding"
    )
    response = client.post(
        "/admin/api/ai/explain",
        headers=headers(),
        json={"question": "Explain this menu", "menu": publication["menu"]},
    )
    assert response.status_code == 200
    assert calls == [{"question": "Explain this menu", "menu": publication["menu"]}]
    assert response.json()["answer"] == "Explanation from the injected model."


def test_delete_draft_permissions_audit_and_published_history(client):
    publication = client.get("/admin/api/menu", headers=headers()).json()
    created = client.post(
        "/admin/api/drafts",
        json={**publication, "title": "Removable draft"},
        headers=headers("editor"),
    ).json()
    path = f"/admin/api/drafts/{created['id']}"
    assert client.delete(path).status_code == 401
    assert client.delete(path, headers=headers("viewer")).status_code == 403
    assert client.delete(path, headers=headers("editor")).status_code == 200
    assert client.delete(path, headers=headers()).status_code == 404
    assert client.get("/admin/api/drafts", headers=headers()).json()["items"] == []
    assert client.get("/admin/api/menu", headers=headers()).json() == publication
    events = client.get("/admin/api/audit", headers=headers()).json()["items"]
    assert any(event["action"] == "draft.deleted" for event in events)
    preserved = client.post(
        "/admin/api/drafts",
        json={**publication, "title": "Published draft"},
        headers=headers(),
    ).json()
    preserved_path = f"/admin/api/drafts/{preserved['id']}"
    assert (
        client.post(preserved_path + "/publish", headers=headers()).status_code == 200
    )
    assert client.delete(preserved_path, headers=headers()).status_code == 409
    history = client.get("/admin/api/drafts", headers=headers()).json()["items"]
    assert history[0]["id"] == preserved["id"] and history[0]["status"] == "published"
    assert client.get("/admin/api/versions/2", headers=headers()).status_code == 200


def test_integration_names_survive_drafts_publication_and_renaming(client):
    client.app.state.connector_clients["default"].allowed_hosts.add("apps.test")
    publication = client.get("/admin/api/menu", headers=headers()).json()
    menu = publication["menu"]
    menu["connectors"] = {
        "billing": {"name": "Billing API", "base_url": "http://apps.test"}
    }
    menu["actions"] = {
        "lookup": {"name": "Check balance", "connector": "billing", "path": "/balance"}
    }
    menu["nodes"]["welcome"]["choices"][0]["actions"] = ["lookup"]
    draft = client.post(
        "/admin/api/drafts",
        json={**publication, "title": "Named integrations"},
        headers=headers("editor"),
    )
    assert draft.status_code == 201
    assert draft.json()["menu"]["connectors"]["billing"]["name"] == "Billing API"
    assert draft.json()["menu"]["actions"]["lookup"]["name"] == "Check balance"
    published = client.post(
        f"/admin/api/drafts/{draft.json()['id']}/publish", headers=headers()
    )
    assert published.status_code == 200
    current = client.get("/admin/api/menu", headers=headers()).json()
    assert current["menu"]["connectors"]["billing"]["name"] == "Billing API"
    assert current["menu"]["actions"]["lookup"]["name"] == "Check balance"
    current["menu"]["connectors"]["billing"]["name"] = "Customer billing"
    current["menu"]["actions"]["lookup"]["name"] = "View balance"
    renamed = client.put("/admin/api/menu", json=current, headers=headers())
    assert renamed.status_code == 200
    saved = client.get("/admin/api/menu", headers=headers()).json()
    assert saved["menu"]["connectors"]["billing"]["name"] == "Customer billing"
    assert saved["menu"]["actions"]["lookup"]["name"] == "View balance"
    assert saved["menu"]["actions"]["lookup"]["connector"] == "billing"
    assert saved["menu"]["nodes"]["welcome"]["choices"][0]["actions"] == ["lookup"]
    historical = client.get("/admin/api/versions/2", headers=headers()).json()
    assert historical["menu"]["actions"]["lookup"]["name"] == "Check balance"
    for collection, key in (("connectors", "billing"), ("actions", "lookup")):
        original = saved["menu"][collection][key]["name"]
        saved["menu"][collection][key]["name"] = "x" * 121
        assert (
            client.put("/admin/api/menu", json=saved, headers=headers()).status_code
            == 422
        )
        saved["menu"][collection][key]["name"] = original


def test_invalid_ai_proposals_cannot_enable_unverified_branch(client):
    publication = client.get("/admin/api/menu", headers=headers()).json()
    changed = json.loads(json.dumps(publication["menu"]))
    choice = changed["nodes"]["welcome"]["choices"][1]
    choice.update(enabled=True, target="goodbye")

    def model(request):
        return httpx.Response(
            200,
            json={
                "message": {
                    "content": json.dumps(
                        {"menu": changed, "explanation": "Unsafe change."}
                    )
                },
            },
        )

    client.app.state.assistant = MenuAssistant(
        create_model_client(
            "http://model.test",
            transport=httpx.MockTransport(model),
        )
    )
    client.app.state.store.grant_credits(
        "default", "legacy:default:admin", 1000, "test-operator", "Test funding"
    )
    reply = client.post(
        "/admin/api/ai/propose",
        json={**publication, "instruction": "Explain"},
        headers=headers(),
    )
    assert reply.status_code == 503
    assert not client.get("/admin/api/drafts", headers=headers()).json()["items"]


def test_delivery_worker_survives_idle_period_and_shuts_down_cleanly(tmp_path):
    with TestClient(
        create_app(
            tmp_path / "worker.sqlite3",
            ussd_token="test-ussd",
            admin_token="test-admin",
            editor_token="test-editor",
            viewer_token="test-viewer",
            redis_url="",
            ai_url="",
            connector_hosts=["apps.test"],
            enable_worker=True,
        )
    ) as client:
        time.sleep(0.65)
        calls = []

        def application(request):
            calls.append(request)
            return httpx.Response(204)

        client.app.state.connectors.transport = httpx.MockTransport(application)
        publication = client.get("/admin/api/menu", headers=headers()).json()
        menu = publication["menu"]
        menu["connectors"] = {"apps": {"base_url": "http://apps.test"}}
        menu["actions"] = {
            "notify": {
                "connector": "apps",
                "method": "POST",
                "path": "/notify",
                "idempotent": True,
            }
        }
        menu["on_session_end"] = ["notify"]
        assert (
            client.put(
                "/admin/api/menu", json=publication, headers=headers()
            ).status_code
            == 200
        )
        assert send(client, request_fields()).status_code == 200
        assert send(client, request_fields(1, "3")).status_code == 200
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            events = client.get("/admin/api/outbox", headers=headers()).json()["items"]
            if events and events[0]["status"] == "succeeded":
                break
            time.sleep(0.05)
        assert events[0]["status"] == "succeeded"
        assert len(calls) == 1

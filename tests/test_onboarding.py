import json
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient

from tests.conftest import request_fields
from ussd_app.application.ai import MenuAssistant
from ussd_app.application.ussd import ProtocolError
from ussd_app.infrastructure.ai_models import create_model_client
from ussd_app.infrastructure.credits import CreditConflict, InsufficientCredits
from ussd_app.infrastructure.identity import IdentityProvider
from ussd_app.infrastructure.store import RelationalStore
from ussd_app.main import create_app

OPERATOR = {"Authorization": "Bearer test-platform-operator"}
ADMIN = {"Authorization": "Bearer test-customer-admin"}
PROFILE = {
    "name": "Example business",
    "country": "CD",
    "registration_number": "TEST-123",
    "business_address": "Example office",
    "representative_name": "Example representative",
    "representative_email": "representative@example.test",
    "service_description": "An information-only demonstration service",
}


@pytest.fixture
def portals(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTH_MODE", "development")
    monkeypatch.delenv("ALLOW_LEGACY_OPERATOR", raising=False)
    shared = {
        "database": tmp_path / "onboarding.sqlite3",
        "admin_token": "test-customer-admin",
        "ussd_token": "test-ussd",
        "redis_url": "",
        "ai_url": "",
        "enable_worker": False,
        "document_directory": tmp_path / "documents",
        "customer_accounts": [],
        "operator_token": "test-platform-operator",
    }
    with TestClient(create_app(**shared)) as customer:
        with TestClient(create_app(**shared, surface="operator")) as operator:
            yield customer, operator


def create(operator, email=PROFILE["representative_email"]):
    response = operator.post(
        "/admin/api/customers",
        headers=OPERATOR,
        json={**PROFILE, "representative_email": email},
    )
    assert response.status_code == 201, response.text
    result = response.json()
    return result["customer"], {
        "Authorization": "Bearer " + result["invitation"]["token"]
    }


def submitted(customer, operator):
    record, auth = create(operator)
    for item in record["requirements"]:
        response = customer.post(
            f"/admin/api/onboarding/documents?category={item['id']}&revision={record['revision']}",
            headers={**auth, "Content-Type": "application/pdf"},
            content=b"%PDF-1.4\nLocal test fixture\n%%EOF",
        )
        assert response.status_code == 200, response.text
        record = response.json()
    response = customer.post(
        "/admin/api/onboarding/submit",
        headers=auth,
        json={"revision": record["revision"]},
    )
    assert response.status_code == 200, response.text
    return response.json(), auth


def decide(operator, record, status):
    response = operator.post(
        f"/admin/api/customers/{record['customer_id']}/review",
        headers=OPERATOR,
        json={
            "revision": record["revision"],
            "status": status,
            "reason": "Test reviewer decision",
            **({"review_due_at": time.time() + 86400} if status == "approved" else {}),
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_separate_services_and_new_customer_isolation(portals):
    customer, operator = portals
    assert customer.get("/admin/api/customers", headers=OPERATOR).status_code == 404
    assert operator.get("/admin/api/apps", headers=ADMIN).status_code == 404
    assert operator.post("/api/v1/ussd/endpoint").status_code == 404
    assert operator.get("/admin/api/customers", headers=ADMIN).status_code == 401
    assert customer.get("/admin/api/me", headers=OPERATOR).status_code == 401
    record, auth = create(operator)
    assert record["customer_id"].startswith("customer_")
    assert not record["production_allowed"]
    me = customer.get("/admin/api/me", headers=auth).json()
    assert me["customer"]["id"] == record["customer_id"]
    assert me["can_edit"] and not me["can_publish"] and me["ai_credits"] == 0
    assert customer.get("/admin/api/apps", headers=auth).json()["items"] == []
    assert customer.get("/admin/api/onboarding", headers=ADMIN).json()["legacy"]
    assert (
        customer.get("/admin/api/onboarding", headers=auth).json()["profile"] == PROFILE
    )
    other, other_auth = create(operator, "other@example.test")
    assert other["customer_id"] != record["customer_id"]
    assert (
        customer.get("/admin/api/onboarding", headers=other_auth).json()["customer_id"]
        == other["customer_id"]
    )


def test_private_documents_required_checklist_locked_review_and_stale_decisions(
    portals,
):
    customer, operator = portals
    record, auth = create(operator)
    assert (
        customer.post(
            "/admin/api/onboarding/submit",
            headers=auth,
            json={"revision": 1},
        ).status_code
        == 409
    )
    category = record["requirements"][0]["id"]
    path = f"/admin/api/onboarding/documents?category={category}&revision=1"
    assert (
        customer.post(path, headers=auth, content=b"<script>bad</script>").status_code
        == 415
    )
    uploaded = customer.post(path, headers=auth, content=b"%PDF-1.4\n%%EOF")
    assert uploaded.status_code == 200
    record = uploaded.json()
    document = record["documents"][0]
    assert "object_key" not in document
    download = customer.get(
        f"/admin/api/onboarding/documents/{document['id']}", headers=auth
    )
    assert download.status_code == 200
    assert download.headers["cache-control"] == "no-store"
    assert download.headers["x-content-type-options"] == "nosniff"
    assert "attachment" in download.headers["content-disposition"]
    assert (
        customer.get(
            f"/admin/api/onboarding/documents/{document['id']}", headers=ADMIN
        ).status_code
        == 404
    )
    assert (
        customer.post(path, headers=auth, content=b"%PDF-1.4\n%%EOF").status_code == 409
    )
    missing = record["requirements"][1]["id"]
    record = customer.post(
        f"/admin/api/onboarding/documents?category={missing}&revision={record['revision']}",
        headers=auth,
        content=b"%PDF-1.4\n%%EOF",
    ).json()
    record = customer.post(
        "/admin/api/onboarding/submit",
        headers=auth,
        json={"revision": record["revision"]},
    ).json()
    assert (
        customer.put(
            "/admin/api/onboarding",
            headers=auth,
            json={**PROFILE, "revision": record["revision"]},
        ).status_code
        == 409
    )
    reviewed = decide(operator, record, "under_review")
    stale = operator.post(
        f"/admin/api/customers/{record['customer_id']}/review",
        headers=OPERATOR,
        json={
            "revision": record["revision"],
            "status": "approved",
            "reason": "Stale",
            "review_due_at": time.time() + 86400,
        },
    )
    assert stale.status_code == 409
    result = decide(operator, reviewed, "needs_information")
    assert not result["production_allowed"]
    assert any(event["action"] == "document.downloaded" for event in result["events"])


def test_approval_publication_gateway_and_suspension_gates(portals, menu):
    customer, operator = portals
    record, auth = submitted(customer, operator)
    app = customer.post(
        "/admin/api/apps",
        headers=auth,
        json={
            "name": "Verified service",
            "short_code": "4991",
            "menu": menu.model_dump(),
        },
    ).json()
    app_auth = {**auth, "X-USSD-Application-ID": app["id"]}
    assert (
        customer.patch(
            "/admin/api/apps/" + app["id"],
            headers=auth,
            json={"status": "active"},
        ).status_code
        == 403
    )
    publication = customer.get("/admin/api/menu", headers=app_auth).json()
    assert (
        customer.put("/admin/api/menu", headers=app_auth, json=publication).status_code
        == 403
    )
    record = decide(operator, decide(operator, record, "under_review"), "approved")
    assert record["production_allowed"]
    assert (
        customer.patch(
            "/admin/api/apps/" + app["id"],
            headers=auth,
            json={"status": "active"},
        ).status_code
        == 200
    )
    assert (
        customer.put("/admin/api/menu", headers=app_auth, json=publication).status_code
        == 200
    )
    fields = {**request_fields(), "SERVICE_KEY": "4991"}
    customer.app.state.sessions.process(fields)
    record = decide(operator, record, "suspended")
    assert not customer.get("/admin/api/me", headers=auth).json()["can_publish"]
    with pytest.raises(ProtocolError, match="verification"):
        customer.app.state.sessions.process(fields)
    assert (
        customer.patch(
            "/admin/api/apps/" + app["id"],
            headers=auth,
            json={"status": "active"},
        ).status_code
        == 403
    )


def test_openai_charges_reported_usage_and_rejects_replayed_request(portals):
    customer, operator = portals
    publication = customer.get("/admin/api/menu", headers=ADMIN).json()
    calls = []

    def model(request):
        calls.append(request)
        payload = json.loads(request.content)
        assert request.url == "https://api.openai.com/v1/responses"
        assert payload["store"] is False
        return httpx.Response(
            200,
            json={
                "status": "completed",
                "usage": {"input_tokens": 1000, "output_tokens": 501},
                "output": [
                    {
                        "type": "message",
                        "content": [
                            {"type": "output_text", "text": "A factual explanation."}
                        ],
                    }
                ],
            },
        )

    customer.app.state.assistant = MenuAssistant(
        create_model_client(
            provider="openai",
            api_key="test-openai-key",
            transport=httpx.MockTransport(model),
        )
    )
    body = {"question": "Explain the menu", "menu": publication["menu"]}
    assert (
        customer.post("/admin/api/ai/explain", json=body, headers=ADMIN).status_code
        == 402
    )
    assert not calls
    grant = operator.post(
        "/admin/api/customers/default/credits",
        headers=OPERATOR,
        json={
            "actor": "legacy:default:admin",
            "credits": 1000,
            "reason": "Test payment reference",
        },
    )
    assert grant.status_code == 200
    auth = {**ADMIN, "Idempotency-Key": "request_fixture_123456"}
    result = customer.post("/admin/api/ai/explain", json=body, headers=auth)
    assert result.status_code == 200, result.text
    assert result.json()["credits_charged"] == 2
    assert customer.get("/admin/api/ai/credits", headers=ADMIN).json()["balance"] == 998
    assert (
        customer.post("/admin/api/ai/explain", json=body, headers=auth).status_code
        == 409
    )
    assert len(calls) == 1


def test_credit_reservations_are_atomic_and_refunds_cannot_repeat(portals):
    customer, _ = portals
    store, actor = customer.app.state.store, "legacy:default:admin"
    store.grant_credits("default", actor, 10, "operator", "Test grant")
    rates = {
        "tokens_per_credit": 1000,
        "input_weight": 1,
        "output_weight": 1,
        "cached_weight": 1,
    }

    def reserve(key):
        try:
            return store.reserve_credits("default", actor, 10, key, rates)
        except InsufficientCredits:
            return None

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(reserve, ["first_request", "second_request"]))
    assert len([result for result in results if result]) == 1
    assert store.credit_balance("default", actor) == 0
    request_id = next(result for result in results if result)
    store.settle_credits(actor, request_id, None)
    store.settle_credits(actor, request_id, None)
    assert store.credit_balance("default", actor) == 10
    with pytest.raises(CreditConflict):
        store.reserve_credits(
            "default",
            actor,
            10,
            "first_request" if results[0] else "second_request",
            rates,
        )


def test_uncertain_usage_stays_reserved_until_audited_reconciliation(portals):
    customer, operator = portals
    publication = customer.get("/admin/api/menu", headers=ADMIN).json()
    customer.app.state.store.grant_credits(
        "default", "legacy:default:admin", 1000, "operator", "Test funding"
    )

    def timeout(request):
        raise httpx.ReadTimeout("Test timeout", request=request)

    customer.app.state.assistant = MenuAssistant(
        create_model_client(
            provider="openai",
            api_key="test-key",
            transport=httpx.MockTransport(timeout),
        )
    )
    assert (
        customer.post(
            "/admin/api/ai/explain",
            headers=ADMIN,
            json={"question": "Explain", "menu": publication["menu"]},
        ).status_code
        == 503
    )
    accounting = operator.get(
        "/admin/api/customers/default/credits?actor=legacy:default:admin",
        headers=OPERATOR,
    ).json()
    assert (
        accounting["balance"] < 1000
        and accounting["pending"][0]["state"] == "usage_unknown"
    )
    path = f"/admin/api/customers/default/credits/{accounting['pending'][0]['id']}/reconcile"
    result = operator.post(
        path,
        headers=OPERATOR,
        json={
            "input_tokens": 1000,
            "output_tokens": 0,
            "reason": "Verified provider usage",
        },
    )
    assert result.status_code == 200, result.text
    assert result.json()["balance"] == 999
    assert (
        operator.post(
            path,
            headers=OPERATOR,
            json={
                "input_tokens": 1000,
                "output_tokens": 0,
                "reason": "Duplicate reconciliation",
            },
        ).json()["balance"]
        == 999
    )


def test_oidc_uses_verified_invited_roles_not_token_role_claims(portals, monkeypatch):
    from cryptography.hazmat.primitives.asymmetric import rsa

    customer, operator = portals
    record, development_auth = create(operator)
    monkeypatch.setenv("OIDC_ISSUER_URL", "https://identity.example.test")
    monkeypatch.setenv("OIDC_CLIENT_ID", "customer-portal")
    monkeypatch.setenv("OIDC_REDIRECT_URI", "https://portal.example.test/")
    monkeypatch.setenv("OIDC_OPERATOR_SUBJECTS", "platform-reviewer")
    monkeypatch.setenv("OIDC_OPERATOR_EMAIL_DOMAINS", " HONESTYTECH.CD ")
    provider = IdentityProvider()
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    provider._discovery = {"issuer": provider.issuer}
    provider._discovered_at = time.time()
    provider._keys = SimpleNamespace(
        get_signing_key_from_jwt=lambda token: SimpleNamespace(
            key=private_key.public_key()
        )
    )
    customer.app.state.identity_provider = provider
    operator.app.state.identity_provider = provider
    customer.app.state.development = False
    operator.app.state.development = False
    assert customer.get("/admin/api/me", headers=development_auth).status_code == 401

    def auth(**changes):
        claims = {
            "iss": provider.issuer,
            "aud": provider.client_id,
            "sub": "invited-user",
            "iat": time.time(),
            "exp": time.time() + 300,
            "email": PROFILE["representative_email"],
            "email_verified": True,
            "role": "operator",
            "customer_id": "default",
            **changes,
        }
        return {
            "Authorization": "Bearer "
            + jwt.encode(claims, private_key, algorithm="RS256")
        }

    response = customer.get("/admin/api/me", headers=auth())
    assert response.status_code == 200, response.text
    assert response.json()["role"] == "admin"
    assert response.json()["customer"]["id"] == record["customer_id"]
    assert operator.get("/admin/api/customers", headers=auth()).status_code == 403
    assert (
        operator.get(
            "/admin/api/customers",
            headers=auth(sub="platform-reviewer", email="reviewer@HONESTYTECH.CD"),
        ).status_code
        == 200
    )
    for changes in (
        {"email": "reviewer@example.test"},
        {"email": "reviewer@honestytech.cd.example.test"},
        {"email": "@honestytech.cd"},
        {"email": None},
        {"email": "reviewer@honestytech.cd", "email_verified": False},
        {"email": "reviewer@honestytech.cd", "email_verified": "true"},
    ):
        assert (
            operator.get(
                "/admin/api/customers",
                headers=auth(sub="platform-reviewer", **changes),
            ).status_code
            == 403
        )
    assert (
        operator.get(
            "/admin/api/customers",
            headers=auth(sub="unlisted-reviewer", email="reviewer@honestytech.cd"),
        ).status_code
        == 403
    )
    assert (
        customer.get("/admin/api/me", headers=auth(aud="other-portal")).status_code
        == 401
    )
    assert (
        customer.get("/admin/api/me", headers=auth(exp=time.time() - 120)).status_code
        == 401
    )
    assert (
        customer.get(
            "/admin/api/me", headers=auth(sub="uninvited", email="unknown@example.test")
        ).status_code
        == 403
    )
    assert (
        customer.get("/admin/api/me", headers=auth(email_verified=False)).status_code
        == 403
    )


def test_production_operator_requires_email_domain_policy(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTH_MODE", "production")
    monkeypatch.setenv("OIDC_ISSUER_URL", "https://identity.example.test")
    monkeypatch.setenv("OIDC_CLIENT_ID", "operator-portal")
    monkeypatch.setenv("OIDC_REDIRECT_URI", "https://admin.example.test/")
    monkeypatch.delenv("OIDC_OPERATOR_EMAIL_DOMAINS", raising=False)
    with pytest.raises(ValueError, match="email domain restrictions"):
        with TestClient(
            create_app(
                database=tmp_path / "operator.sqlite3",
                redis_url="",
                enable_worker=False,
                customer_accounts=[],
                surface="operator",
            )
        ):
            pass


def test_expired_documents_and_review_dates_block_production(portals):
    from sqlalchemy import update

    from ussd_app.infrastructure.onboarding import cases, documents

    customer, operator = portals
    record, _ = submitted(customer, operator)
    record = decide(operator, decide(operator, record, "under_review"), "approved")
    store = customer.app.state.store
    assert store.customer_is_approved(record["customer_id"])
    with store.engine.begin() as db:
        db.execute(
            update(cases)
            .where(cases.c.customer_id == record["customer_id"])
            .values(review_due_at=time.time() - 1)
        )
    assert not store.customer_is_approved(record["customer_id"])

    with store.engine.begin() as db:
        db.execute(
            update(cases)
            .where(cases.c.customer_id == record["customer_id"])
            .values(review_due_at=time.time() + 86400)
        )
        db.execute(
            update(documents)
            .where(documents.c.customer_id == record["customer_id"])
            .values(retention_until=time.time() - 1)
        )
    assert not store.customer_is_approved(record["customer_id"])


def test_customer_and_operator_storage_can_initialize_together(tmp_path, menu):
    def initialize(_):
        return RelationalStore(tmp_path / "shared.sqlite3", menu)

    with ThreadPoolExecutor(max_workers=2) as pool:
        stores = list(pool.map(initialize, range(2)))
    try:
        assert all(store.customer("default") is not None for store in stores)
    finally:
        for store in stores:
            store.close()

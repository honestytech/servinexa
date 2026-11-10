import json
import os
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote

import pytest
from sqlalchemy import create_engine, insert, select, update
from sqlalchemy.schema import CreateSchema, DropSchema

from ussd_app.application.execution import (
    CapabilityGrant,
    DevelopmentAuthenticator,
    ExecutionRejected,
    TrustedExecutionService,
    TrustedPrincipal,
    confirmations,
    conversations,
    invocations,
    turns,
)
from ussd_app.domain.capabilities import CapabilityVersion
from ussd_app.domain.experience import ExperienceDefinition
from ussd_app.domain.invocations import sign_result
from ussd_app.domain.runtime import ConfirmationInput, ValueInput
from ussd_app.infrastructure.mock_capabilities import (
    MockCapabilityExecutor,
    MockResponse,
)
from ussd_app.infrastructure.store import RelationalStore, customers

ROOT = Path(__file__).resolve().parents[1]
KEY = b"fixture-result-verification-key-0001"
TOKENS = {
    role: f"synthetic-{role}-credential-" + "x" * 32
    for role in (
        "customer",
        "worker",
        "reconciler",
        "outsider",
        "other_actor",
        "denied",
    )
}


class Clock:
    now = 1000.0

    def __call__(self):
        return self.now


def setup_system(store):
    bundles = {
        name: json.loads((ROOT / f"demos/{name}.mock.json").read_text())
        for name in ("status-inquiry", "service-request")
    }
    catalog = tuple(
        CapabilityVersion.model_validate(c)
        for bundle in bundles.values()
        for c in bundle["capabilities"]
    )
    grants = (
        CapabilityGrant(
            "demo.lookup",
            "1.0",
            "status.read",
            frozenset({"R0"}),
            "identifier",
            frozenset({"synthetic"}),
        ),
        CapabilityGrant("demo.submit", "1.0", "request.submit", frozenset({"R1"})),
    )
    credentials = {
        TOKENS["customer"]: TrustedPrincipal(
            "default", "customer", frozenset({"customer"}), grants
        ),
        TOKENS["worker"]: TrustedPrincipal(
            "default", "worker", frozenset({"executor"}), grants
        ),
        TOKENS["reconciler"]: TrustedPrincipal(
            "default", "reconciler", frozenset({"reconciler"}), grants
        ),
        TOKENS["outsider"]: TrustedPrincipal(
            "other",
            "outsider",
            frozenset({"customer", "executor", "reconciler"}),
            grants,
        ),
        TOKENS["other_actor"]: TrustedPrincipal(
            "default", "other_actor", frozenset({"customer"}), grants
        ),
        TOKENS["denied"]: TrustedPrincipal(
            "default", "denied", frozenset({"customer"})
        ),
    }
    clock = Clock()
    auth = DevelopmentAuthenticator(credentials)
    service = TrustedExecutionService(store, auth, catalog, result_key=KEY, clock=clock)
    responses = {}
    for bundle in bundles.values():
        for alias, response in bundle["responses"].items():
            reference = bundle["experience"]["capability_refs"][alias]
            responses[(reference["id"], reference["version"])] = (
                MockResponse.model_validate(response)
            )
    executor = MockCapabilityExecutor(
        catalog,
        responses,
        permissions=frozenset({"status.read", "request.submit"}),
        result_key=KEY,
    )
    return service, executor, bundles, clock


@pytest.fixture(params=["sqlite", "postgresql"])
def system(request, store, menu):
    if request.param == "sqlite":
        with store.transaction() as tx:
            tx.db.execute(insert(customers).values(id="other", name="Other tenant"))
        yield setup_system(store)
        return
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("Isolated PostgreSQL URL not configured")
    schema = "test_runtime_" + uuid.uuid4().hex
    administration = create_engine(url)
    with administration.begin() as db:
        db.execute(CreateSchema(schema))
    separator = "&" if "?" in url else "?"
    postgres_store = None
    try:
        postgres_store = RelationalStore(
            url + separator + "options=" + quote("-csearch_path=" + schema), menu
        )
        assert postgres_store.engine.dialect.name == "postgresql"
        with postgres_store.transaction() as tx:
            tx.db.execute(insert(customers).values(id="other", name="Other tenant"))
        yield setup_system(postgres_store)
    finally:
        if postgres_store is not None:
            postgres_store.close()
        with administration.begin() as db:
            db.execute(DropSchema(schema, cascade=True))
        administration.dispose()


def start(system, name="status-inquiry", cid="conversation", actor="customer"):
    service, _, bundles, _ = system
    token = TOKENS[actor]
    definition = ExperienceDefinition.model_validate(bundles[name]["experience"])
    view = service.create(token, cid, definition)
    view = service.advance(
        token,
        cid,
        ValueInput(value="synthetic"),
        revision=view.revision,
        turn_id="first",
    )
    if name == "service-request":
        view = service.advance(
            token,
            cid,
            ValueInput(value="Synthetic description"),
            revision=view.revision,
            turn_id="second",
        )
    assert view.outcome.state.pending is not None
    return view


def authorize_write(system, cid="conversation"):
    service = system[0]
    view = start(system, "service-request", cid)
    request = view.outcome.state.pending.request
    evidence = service.issue_confirmation(
        TOKENS["customer"],
        cid,
        request.invocation_id,
        input_digest=request.input_digest,
    )
    view = service.authorize(
        TOKENS["customer"], cid, request.invocation_id, evidence_id=evidence
    )
    return view, evidence


def row_for(service, iid):
    with service.store.engine.connect() as db:
        return (
            db.execute(select(invocations).where(invocations.c.id == iid))
            .mappings()
            .one()
        )


def test_durable_restart_and_terminal_duplicate_receipts(system, menu):
    service, executor, _, _ = system
    view = start(system)
    iid = view.outcome.invocation.invocation_id
    url = str(service.store.engine.url)
    service.store.close()
    restarted_store = RelationalStore(url, menu)
    try:
        restarted, fresh_executor, _, _ = setup_system(restarted_store)
        restored = restarted.get(TOKENS["customer"], "conversation")
        assert restored == view
        claim = restarted.claim(TOKENS["worker"], "conversation", iid)
        result = executor.execute(claim.request)
        done = restarted.submit_result(
            TOKENS["worker"], "conversation", iid, claim.token, result
        )
        assert done.outcome.interaction.data == {"status": "available"}
        assert (
            restarted.submit_result(
                TOKENS["worker"], "conversation", iid, claim.token, result
            )
            == done
        )
        assert row_for(restarted, iid)["attempts"] == 1
        assert restarted.get(TOKENS["customer"], "conversation") == done
        with pytest.raises(ExecutionRejected, match="STALE_INVOCATION"):
            restarted.execute_mock(
                TOKENS["worker"], "conversation", iid, fresh_executor
            )
        assert fresh_executor.executions == 0
    finally:
        restarted_store.close()


def test_repeated_turn_does_not_commit_another_invocation(system):
    service, _, bundles, _ = system
    definition = ExperienceDefinition.model_validate(
        bundles["status-inquiry"]["experience"]
    )
    initial = service.create(TOKENS["customer"], "conversation", definition)
    assert service.create(TOKENS["customer"], "conversation", definition) == initial
    view = service.advance(
        TOKENS["customer"],
        "conversation",
        ValueInput(value="synthetic"),
        revision=initial.revision,
        turn_id="first",
    )
    assert (
        service.advance(
            TOKENS["customer"],
            "conversation",
            ValueInput(value="synthetic"),
            revision=initial.revision,
            turn_id="first",
        )
        == view
    )
    with pytest.raises(ExecutionRejected, match="IDEMPOTENCY_CONFLICT"):
        service.advance(
            TOKENS["customer"],
            "conversation",
            ValueInput(value="changed"),
            revision=initial.revision,
            turn_id="first",
        )
    with service.store.engine.connect() as db:
        assert len(db.execute(select(invocations)).all()) == 1
        assert len(db.execute(select(turns)).all()) == 1


@pytest.mark.parametrize("actor", ["outsider", "other_actor"])
def test_tenant_and_actor_ownership_precede_reads_or_transitions(system, actor):
    service = system[0]
    view = start(system)
    with pytest.raises(ExecutionRejected, match="ACCESS_DENIED"):
        service.get(TOKENS[actor], "conversation")
    with pytest.raises(ExecutionRejected, match="ACCESS_DENIED"):
        service.advance(
            TOKENS[actor],
            "conversation",
            ValueInput(value="synthetic"),
            revision=view.revision,
            turn_id="attack",
        )
    assert service.get(TOKENS["customer"], "conversation") == view


def test_unauthorized_owner_and_resource_cannot_execute(system):
    service = system[0]
    denied = start(system, cid="denied", actor="denied")
    iid = denied.outcome.invocation.invocation_id
    assert denied.invocation_status == "awaiting_authorization"
    with pytest.raises(ExecutionRejected, match="FORBIDDEN"):
        service.claim(TOKENS["worker"], "denied", iid)
    with pytest.raises(ExecutionRejected, match="FORBIDDEN"):
        service.authorize(TOKENS["denied"], "denied", iid)
    assert row_for(service, iid)["attempts"] == 0
    _, _, bundles, _ = system
    initial = service.create(
        TOKENS["customer"],
        "resource",
        ExperienceDefinition.model_validate(bundles["status-inquiry"]["experience"]),
    )
    view = service.advance(
        TOKENS["customer"],
        "resource",
        ValueInput(value="not-owned"),
        revision=initial.revision,
        turn_id="input",
    )
    assert view.invocation_status == "awaiting_authorization"
    with pytest.raises(ExecutionRejected, match="FORBIDDEN"):
        service.claim(
            TOKENS["worker"], "resource", view.outcome.invocation.invocation_id
        )


def test_signed_receipt_is_not_authorization_or_execution_claim(system):
    service, executor, _, _ = system
    view = start(system)
    request = view.outcome.invocation
    receipt = executor.execute(request)
    with pytest.raises(ExecutionRejected, match="AUTH_REQUIRED"):
        service.submit_result(
            TOKENS["customer"], "conversation", request.invocation_id, "fake", receipt
        )
    with pytest.raises(ExecutionRejected, match="CLAIM_INVALID"):
        service.submit_result(
            TOKENS["worker"], "conversation", request.invocation_id, "fake", receipt
        )
    with pytest.raises(ExecutionRejected, match="ACCESS_DENIED"):
        service.submit_result(
            TOKENS["outsider"], "conversation", request.invocation_id, "fake", receipt
        )
    assert row_for(service, request.invocation_id)["status"] == "ready"


def test_confirmation_is_bound_expiring_single_use_and_required(system):
    service, executor, _, clock = system
    view = start(system, "service-request")
    request = view.outcome.state.pending.request
    iid = request.invocation_id
    assert view.invocation_status == "awaiting_confirmation"
    with pytest.raises(ExecutionRejected, match="CONFIRMATION_EVIDENCE_REQUIRED"):
        service.advance(
            TOKENS["customer"],
            "conversation",
            ConfirmationInput(confirmed=True),
            revision=view.revision,
            turn_id="bypass",
        )
    with pytest.raises(ExecutionRejected, match="CONFIRMATION_INVALID"):
        service.authorize(TOKENS["customer"], "conversation", iid)
    with pytest.raises(ExecutionRejected, match="REQUEST_CHANGED"):
        service.issue_confirmation(
            TOKENS["customer"], "conversation", iid, input_digest="0" * 64
        )
    evidence = service.issue_confirmation(
        TOKENS["customer"],
        "conversation",
        iid,
        input_digest=request.input_digest,
        ttl=10,
    )
    clock.now += 11
    with pytest.raises(ExecutionRejected, match="CONFIRMATION_EXPIRED"):
        service.authorize(TOKENS["customer"], "conversation", iid, evidence_id=evidence)
    evidence = service.issue_confirmation(
        TOKENS["customer"],
        "conversation",
        iid,
        input_digest=request.input_digest,
        ttl=10,
    )
    ready = service.authorize(
        TOKENS["customer"], "conversation", iid, evidence_id=evidence
    )
    with pytest.raises(ExecutionRejected, match="CONFIRMATION_REPLAY"):
        service.authorize(TOKENS["customer"], "conversation", iid, evidence_id=evidence)
    clock.now += 11
    with pytest.raises(ExecutionRejected, match="CONFIRMATION_EXPIRED"):
        service.claim(TOKENS["worker"], "conversation", iid)
    fresh = service.issue_confirmation(
        TOKENS["customer"], "conversation", iid, input_digest=request.input_digest
    )
    ready = service.authorize(
        TOKENS["customer"], "conversation", iid, evidence_id=fresh
    )
    assert ready.invocation_status == "ready"
    done = service.execute_mock(TOKENS["worker"], "conversation", iid, executor)
    assert done.outcome.interaction.data == {"reference": "mock-reference-001"}


def test_confirmation_cannot_transfer_between_invocations_or_actors(system):
    service = system[0]
    first = start(system, "service-request", cid="first")
    second = start(system, "service-request", cid="second")
    request = first.outcome.state.pending.request
    evidence = service.issue_confirmation(
        TOKENS["customer"],
        "first",
        request.invocation_id,
        input_digest=request.input_digest,
    )
    with pytest.raises(ExecutionRejected, match="CONFIRMATION_INVALID"):
        service.authorize(
            TOKENS["customer"],
            "second",
            second.outcome.state.pending.request.invocation_id,
            evidence_id=evidence,
        )
    with pytest.raises(ExecutionRejected, match="ACCESS_DENIED"):
        service.authorize(
            TOKENS["other_actor"], "first", request.invocation_id, evidence_id=evidence
        )


def test_modified_pending_payload_invalidates_evidence(system):
    service = system[0]
    view = start(system, "service-request")
    request = view.outcome.state.pending.request
    evidence = service.issue_confirmation(
        TOKENS["customer"],
        "conversation",
        request.invocation_id,
        input_digest=request.input_digest,
    )
    corrupted = request.model_dump(mode="json")
    corrupted["inputs"]["description"] = "Modified description"
    with service.store.transaction() as tx:
        tx.db.execute(
            update(invocations)
            .where(invocations.c.id == request.invocation_id)
            .values(request=json.dumps(corrupted))
        )
    with pytest.raises(ExecutionRejected, match="REQUEST_CHANGED"):
        service.authorize(
            TOKENS["customer"],
            "conversation",
            request.invocation_id,
            evidence_id=evidence,
        )
    with service.store.engine.connect() as db:
        assert (
            db.execute(
                select(confirmations.c.consumed_at).where(
                    confirmations.c.id == evidence
                )
            ).scalar_one()
            is None
        )


def test_lost_response_and_expired_claim_recover_without_retry(system):
    service, executor, _, clock = system
    view = start(system)
    iid = view.outcome.invocation.invocation_id
    unknown = service.execute_mock(
        TOKENS["worker"], "conversation", iid, executor, lose_response=True
    )
    assert unknown.invocation_status == "unknown"
    assert unknown.outcome.state.pending.uncertain
    assert executor.executions == 1
    with pytest.raises(ExecutionRejected, match="INVOCATION_CONFLICT"):
        service.execute_mock(TOKENS["worker"], "conversation", iid, executor)
    receipt = executor.execute(unknown.outcome.invocation)
    done = service.reconcile(TOKENS["reconciler"], "conversation", iid, receipt)
    assert done.outcome.status == "completed"
    assert executor.executions == 1
    second = start(system, cid="crashed")
    iid = second.outcome.invocation.invocation_id
    claim = service.claim(TOKENS["worker"], "crashed", iid, lease_seconds=5)
    clock.now += 6
    restarted = TrustedExecutionService(
        service.store, service.auth, service.catalog, result_key=KEY, clock=clock
    )
    assert (
        restarted.recover(TOKENS["reconciler"], "crashed").invocation_status
        == "unknown"
    )
    with pytest.raises(ExecutionRejected, match="INVOCATION_CONFLICT"):
        restarted.claim(TOKENS["worker"], "crashed", iid)
    assert (
        restarted.submit_result(
            TOKENS["worker"],
            "crashed",
            iid,
            claim.token,
            executor.execute(claim.request),
        ).outcome.status
        == "completed"
    )


def test_invalid_outputs_and_signature_are_atomic_and_stale_receipts_reject(system):
    service, executor, _, _ = system
    view = start(system)
    iid = view.outcome.invocation.invocation_id
    claim = service.claim(TOKENS["worker"], "conversation", iid)
    receipt = executor.execute(claim.request)
    invalid = sign_result({**receipt.unsigned(), "outputs": {"status": "invalid"}}, KEY)
    with pytest.raises(ExecutionRejected, match="INVALID_RESULT"):
        service.submit_result(
            TOKENS["worker"], "conversation", iid, claim.token, invalid
        )
    assert row_for(service, iid)["result"] is None
    assert service.get(TOKENS["customer"], "conversation").revision == view.revision
    forged = receipt.model_copy(update={"signature": "0" * 64})
    with pytest.raises(ExecutionRejected, match="UNAUTHENTICATED_RESULT"):
        service.submit_result(
            TOKENS["worker"], "conversation", iid, claim.token, forged
        )
    service.submit_result(TOKENS["worker"], "conversation", iid, claim.token, receipt)
    with pytest.raises(ExecutionRejected, match="STALE_RESULT"):
        service.submit_result(
            TOKENS["worker"], "conversation", iid, claim.token, invalid
        )


def test_transaction_failure_rolls_back_state_and_dispatch_intent(
    system, monkeypatch, caplog
):
    service, _, bundles, _ = system
    view = service.create(
        TOKENS["customer"],
        "conversation",
        ExperienceDefinition.model_validate(bundles["status-inquiry"]["experience"]),
    )
    original = service._save

    def partial(db, row, outcome):
        original(db, row, outcome)
        raise RuntimeError("private-customer-payload")

    with monkeypatch.context() as guard:
        guard.setattr(service, "_save", partial)
        with pytest.raises(ExecutionRejected, match="INTERNAL_ERROR"):
            service.advance(
                TOKENS["customer"],
                "conversation",
                ValueInput(value="synthetic"),
                revision=view.revision,
                turn_id="first",
            )
    assert service.get(TOKENS["customer"], "conversation") == view
    with service.store.engine.connect() as db:
        assert not db.execute(select(invocations)).all()
        assert not db.execute(select(turns)).all()
    assert "private-customer-payload" not in caplog.text


def test_secrets_and_credentials_never_enter_workflow_storage(system):
    service, _, bundles, _ = system
    view = service.create(
        TOKENS["customer"],
        "conversation",
        ExperienceDefinition.model_validate(bundles["status-inquiry"]["experience"]),
    )
    for value in [TOKENS["customer"], "Bearer private-credential"]:
        with pytest.raises(ExecutionRejected, match="SECRET_PAYLOAD"):
            service.advance(
                TOKENS["customer"],
                "conversation",
                ValueInput(value=value),
                revision=view.revision,
                turn_id="secret",
            )
    assert service.get(TOKENS["customer"], "conversation") == view
    with service.store.engine.connect() as db:
        persisted = str(db.execute(select(conversations)).mappings().all())
    assert TOKENS["customer"] not in persisted
    definition = bundles["service-request"]["experience"]
    definition = json.loads(json.dumps(definition))
    definition["variables"]["password"] = definition["variables"].pop("description")
    definition["nodes"]["description"]["variable"] = "password"
    definition["nodes"]["submit"]["inputs"]["description"] = "password"
    with pytest.raises(ExecutionRejected, match="SECRET_PAYLOAD"):
        service.create(
            TOKENS["customer"],
            "secret-schema",
            ExperienceDefinition.model_validate(definition),
        )


def test_schema10_remains_durable_without_actions(system):
    service = system[0]
    definition = ExperienceDefinition.model_validate_json(
        (ROOT / "demos/incident-intake.experience.json").read_text()
    )
    view = service.create(TOKENS["customer"], "legacy", definition)
    assert view.outcome.state.schema_version == "1.0"
    assert service.get(TOKENS["customer"], "legacy") == view


def exercise_concurrency(system):
    service, executor, _, _ = system
    view = start(system)
    iid = view.outcome.invocation.invocation_id

    def attempt(_):
        try:
            return service.claim(TOKENS["worker"], "conversation", iid)
        except ExecutionRejected as exc:
            assert str(exc) == "INVOCATION_CONFLICT"
            return None

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(attempt, range(16)))
    claims = [claim for claim in results if claim is not None]
    assert len(claims) == 1
    claim = claims[0]
    result = executor.execute(claim.request)
    with ThreadPoolExecutor(max_workers=8) as pool:
        completed = list(
            pool.map(
                lambda _: service.submit_result(
                    TOKENS["worker"], "conversation", iid, claim.token, result
                ),
                range(16),
            )
        )
    assert all(view == completed[0] for view in completed)
    assert completed[0].revision == view.revision + 1
    assert row_for(service, iid)["attempts"] == 1
    assert executor.executions == 1


def test_sqlite_serialization_concurrency(system):
    exercise_concurrency(system)


def test_confirmation_consumption_and_result_commit_roll_back_together(
    system, monkeypatch
):
    service, executor, _, _ = system
    view = start(system, "service-request")
    request = view.outcome.state.pending.request
    evidence = service.issue_confirmation(
        TOKENS["customer"],
        "conversation",
        request.invocation_id,
        input_digest=request.input_digest,
    )
    original = service._save

    def failing_save(db, row, outcome):
        original(db, row, outcome)
        raise RuntimeError("Injected partial transaction failure")

    with monkeypatch.context() as guard:
        guard.setattr(service, "_save", failing_save)
        with pytest.raises(ExecutionRejected, match="INTERNAL_ERROR"):
            service.authorize(
                TOKENS["customer"],
                "conversation",
                request.invocation_id,
                evidence_id=evidence,
            )
    with service.store.engine.connect() as db:
        assert (
            db.execute(
                select(confirmations.c.consumed_at).where(
                    confirmations.c.id == evidence
                )
            ).scalar_one()
            is None
        )
    ready = service.authorize(
        TOKENS["customer"], "conversation", request.invocation_id, evidence_id=evidence
    )
    claim = service.claim(TOKENS["worker"], "conversation", request.invocation_id)
    result = executor.execute(claim.request)
    with monkeypatch.context() as guard:
        guard.setattr(service, "_save", failing_save)
        with pytest.raises(ExecutionRejected, match="INTERNAL_ERROR"):
            service.submit_result(
                TOKENS["worker"],
                "conversation",
                request.invocation_id,
                claim.token,
                result,
            )
    assert service.get(TOKENS["customer"], "conversation").revision == ready.revision
    assert row_for(service, request.invocation_id)["status"] == "claimed"
    assert row_for(service, request.invocation_id)["result"] is None
    assert (
        service.submit_result(
            TOKENS["worker"], "conversation", request.invocation_id, claim.token, result
        ).outcome.status
        == "completed"
    )


def test_explicit_failure_unknown_and_cross_session_results(system):
    service, executor, _, _ = system
    view = start(system)
    first = service.claim(
        TOKENS["worker"], "conversation", view.outcome.invocation.invocation_id
    )
    another = start(system, cid="another")
    second = service.claim(
        TOKENS["worker"], "another", another.outcome.invocation.invocation_id
    )
    result = executor.execute(first.request)
    with pytest.raises(ExecutionRejected, match="STALE_RESULT"):
        service.submit_result(
            TOKENS["worker"], "another", second.invocation_id, second.token, result
        )
    failed = sign_result(
        {
            **result.unsigned(),
            "status": "failed",
            "outputs": {},
            "error_code": "PROVIDER_FAILED",
        },
        KEY,
    )
    completed = service.submit_result(
        TOKENS["worker"], "conversation", first.invocation_id, first.token, failed
    )
    assert completed.outcome.state.current_node == "failed"
    assert "status" not in completed.outcome.state.values
    pending = sign_result(
        {
            "invocation_id": second.invocation_id,
            "input_digest": second.request.input_digest,
            "capability_digest": second.request.capability_digest,
            "status": "pending",
        },
        KEY,
    )
    unresolved = service.submit_result(
        TOKENS["worker"], "another", second.invocation_id, second.token, pending
    )
    assert unresolved.invocation_status == "claimed"
    assert (
        service.submit_result(
            TOKENS["worker"], "another", second.invocation_id, second.token, pending
        )
        == unresolved
    )
    with pytest.raises(ExecutionRejected, match="INVOCATION_CONFLICT"):
        service.claim(TOKENS["worker"], "another", second.invocation_id)


def test_authority_and_catalog_are_rechecked_after_confirmation(system):
    service, _, _, _ = system
    ready, _ = authorize_write(system)
    iid = ready.outcome.invocation.invocation_id
    service.auth.revoke(TOKENS["customer"])
    with pytest.raises(ExecutionRejected, match="AUTH_REQUIRED"):
        service.claim(TOKENS["worker"], "conversation", iid)
    assert row_for(service, iid)["attempts"] == 0


def test_changed_capability_and_risk_mismatch_cannot_dispatch(system):
    service = system[0]
    ready = start(system)
    iid = ready.outcome.invocation.invocation_id
    replacement = service.catalog[0].model_copy(deep=True)
    replacement.description = "Changed registered capability"
    service.catalog = (replacement, *service.catalog[1:])
    with pytest.raises(ExecutionRejected, match="CAPABILITY_CHANGED"):
        service.claim(TOKENS["worker"], "conversation", iid)
    assert row_for(service, iid)["attempts"] == 0
    request = ready.outcome.invocation.model_copy(deep=True)
    request.policy.risk = "R3"
    with pytest.raises(ExecutionRejected, match="FORBIDDEN"):
        service._check_grant(service.auth.actor("default", "customer", 1000), request)


def test_concurrent_turns_commit_once_and_require_revision(system):
    service, _, bundles, _ = system
    initial = service.create(
        TOKENS["customer"],
        "turns",
        ExperienceDefinition.model_validate(bundles["status-inquiry"]["experience"]),
    )
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(
            pool.map(
                lambda _: service.advance(
                    TOKENS["customer"],
                    "turns",
                    ValueInput(value="synthetic"),
                    revision=initial.revision,
                    turn_id="same-turn",
                ),
                range(16),
            )
        )
    assert all(view == results[0] for view in results)
    assert results[0].revision == initial.revision + 1
    with pytest.raises(ExecutionRejected, match="REVISION_CONFLICT"):
        service.advance(
            TOKENS["customer"],
            "turns",
            ValueInput(value="synthetic"),
            revision=initial.revision,
            turn_id="other-turn",
        )


def test_expired_authentication_and_wrong_claim_owner_are_rejected(system):
    service, executor, _, clock = system
    view = start(system)
    iid = view.outcome.invocation.invocation_id
    claim = service.claim(TOKENS["worker"], "conversation", iid)
    receipt = executor.execute(claim.request)
    with pytest.raises(ExecutionRejected, match="CLAIM_INVALID"):
        service.submit_result(
            TOKENS["worker"], "conversation", iid, "wrong-claim", receipt
        )
    principal = service.auth.verify(TOKENS["worker"], "executor", clock.now)
    expired = TrustedPrincipal(
        "default",
        "worker",
        frozenset({"executor"}),
        principal.grants,
        expires_at=clock.now,
    )
    service.auth = DevelopmentAuthenticator({TOKENS["worker"]: expired})
    with pytest.raises(ExecutionRejected, match="AUTH_REQUIRED"):
        service.submit_result(
            TOKENS["worker"], "conversation", iid, claim.token, receipt
        )


def test_customer_decline_cancels_without_execution(system):
    service = system[0]
    view = start(system, "service-request")
    iid = view.outcome.state.pending.request.invocation_id
    declined = service.advance(
        TOKENS["customer"],
        "conversation",
        ConfirmationInput(confirmed=False),
        revision=view.revision,
        turn_id="decline",
    )
    assert declined.outcome.status == "completed"
    assert row_for(service, iid)["last_error"] == "DECLINED"
    assert row_for(service, iid)["attempts"] == 0


def test_intermediate_receipts_survive_progress_without_duplicate_commits(system):
    service = system[0]
    view = start(system)
    request = view.outcome.invocation
    claim = service.claim(TOKENS["worker"], "conversation", request.invocation_id)
    unknown = sign_result(
        {
            "invocation_id": request.invocation_id,
            "input_digest": request.input_digest,
            "capability_digest": request.capability_digest,
            "status": "unknown",
            "error_code": "OUTCOME_UNKNOWN",
        },
        KEY,
    )
    service.submit_result(
        TOKENS["worker"], "conversation", request.invocation_id, claim.token, unknown
    )
    pending = sign_result({**unknown.unsigned(), "status": "pending"}, KEY)
    progress = service.submit_result(
        TOKENS["worker"], "conversation", request.invocation_id, claim.token, pending
    )
    assert progress.invocation_status == "unknown"
    assert progress.outcome.state.pending.uncertain
    duplicate = service.submit_result(
        TOKENS["worker"], "conversation", request.invocation_id, claim.token, unknown
    )
    assert duplicate == progress
    receipts = json.loads(row_for(service, request.invocation_id)["receipts"])
    assert len(receipts) == 2
    assert {receipt["status"] for receipt in receipts.values()} == {
        "unknown",
        "pending",
    }


def test_executor_exception_is_redacted_and_never_retried(system, monkeypatch, caplog):
    service, executor, _, _ = system
    view = start(system)
    iid = view.outcome.invocation.invocation_id

    def lost(*args):
        raise RuntimeError("provider-private-secret-text")

    monkeypatch.setattr(executor, "execute", lost)
    unknown = service.execute_mock(TOKENS["worker"], "conversation", iid, executor)
    assert unknown.invocation_status == "unknown"
    assert unknown.outcome.state.pending.uncertain
    assert "provider-private-secret-text" not in caplog.text
    assert "provider-private-secret-text" not in row_for(service, iid)["result"]
    with pytest.raises(ExecutionRejected, match="INVOCATION_CONFLICT"):
        service.claim(TOKENS["worker"], "conversation", iid)


def test_temporary_durable_demo():
    from demos.durable_mock import run

    result = run()
    assert result["restart_restored"]
    assert result["duplicate_turn_suppressed"]
    assert result["lost_response"] == "unknown"
    assert result["unsafe_retry"] == "rejected"
    assert result["external_operations"] == 0

import json
import socket
from copy import deepcopy
from pathlib import Path

import pytest

from ussd_app.domain.capabilities import CapabilityVersion
from ussd_app.domain.experience import ExperienceDefinition
from ussd_app.domain.invocations import InvocationRequest, sign_result
from ussd_app.domain.runtime import (
    MAX_TRANSITIONS,
    ConfirmationInput,
    ExecutionState,
    TransitionEngine,
    ValueInput,
)
from ussd_app.infrastructure.mock_capabilities import (
    MockCapabilityExecutor,
    MockResponse,
)

DEMOS = Path(__file__).resolve().parents[1] / "demos"
KEY = b"synthetic-local-test-key-only-0001"


def fixture(name="status-inquiry", *, mutate=None, permissions=None):
    data = json.loads((DEMOS / f"{name}.mock.json").read_text())
    if mutate is not None:
        mutate(data)
    definition = ExperienceDefinition.model_validate(data["experience"])
    capabilities = tuple(
        CapabilityVersion.model_validate(value) for value in data["capabilities"]
    )
    responses = {
        (
            definition.capability_refs[key].id,
            definition.capability_refs[key].version,
        ): MockResponse.model_validate(value)
        for key, value in data["responses"].items()
    }
    executor = MockCapabilityExecutor(
        capabilities,
        responses,
        permissions=frozenset(
            data["permissions"] if permissions is None else permissions
        ),
        result_key=KEY,
    )
    engine = TransitionEngine(definition, capabilities=capabilities, result_key=KEY)
    return data, definition, capabilities, executor, engine


def pending(name="status-inquiry", *, execution_id="test-execution"):
    _, _, _, executor, engine = fixture(name)
    outcome = engine.initialize(execution_id=execution_id)
    outcome = engine.advance(outcome.state, ValueInput(value="synthetic"))
    if name == "service-request":
        outcome = engine.advance(
            outcome.state, ValueInput(value="Synthetic description")
        )
        outcome = engine.advance(outcome.state, ConfirmationInput(confirmed=True))
    assert outcome.status == "pending"
    return executor, engine, outcome


def result_for(request, status="succeeded", outputs=None, **changes):
    return sign_result(
        {
            "invocation_id": request.invocation_id,
            "input_digest": request.input_digest,
            "capability_digest": request.capability_digest,
            "status": status,
            "outputs": outputs or {},
            **changes,
        },
        KEY,
    )


@pytest.mark.parametrize(
    ("name", "display"),
    [
        ("status-inquiry", {"status": "available"}),
        ("service-request", {"reference": "mock-reference-001"}),
    ],
)
def test_both_workflows_use_same_invocation_boundary(name, display):
    executor, engine, outcome = pending(name)
    before = outcome.state.canonical_json()
    assert engine.resume(outcome.state) == outcome
    result = executor.execute(outcome.invocation)
    completed = engine.accept_result(outcome.state, result)
    assert completed.status == "completed"
    assert completed.interaction.data == display
    assert outcome.state.canonical_json() == before
    assert completed.state.pending is None
    assert engine.accept_result(completed.state, result) == completed
    assert executor.execute(outcome.invocation) == result
    assert executor.executions == 1


def test_stable_identity_varies_by_execution_and_is_serializable():
    _, engine, first = pending()
    _, _, second = pending(execution_id="different-execution")
    assert first.invocation.invocation_id != second.invocation.invocation_id
    restored = ExecutionState.model_validate_json(first.state.canonical_json())
    assert engine.resume(restored) == first
    assert first.invocation == engine.resume(first.state).invocation


def test_writes_pause_for_confirmation_and_decline_does_not_emit():
    _, _, _, executor, engine = fixture("service-request")
    result = engine.initialize(execution_id="confirmation")
    result = engine.advance(result.state, ValueInput(value="synthetic"))
    confirm = engine.advance(result.state, ValueInput(value="Synthetic description"))
    assert confirm.status == "waiting"
    assert confirm.state.expected_input == "confirmation"
    assert confirm.invocation is None
    denied = executor.execute(confirm.state.pending.request)
    assert denied.error_code == "FORBIDDEN"
    assert engine.accept_result(confirm.state, denied).error.code == "stale_result"
    declined = engine.advance(confirm.state, ConfirmationInput(confirmed=False))
    assert declined.status == "completed"
    assert declined.state.current_node == "failed"
    assert executor.executions == 0
    accepted = engine.advance(confirm.state, ConfirmationInput(confirmed=True))
    assert accepted.invocation.confirmed
    assert accepted.invocation.policy.effect == "write"
    assert accepted.invocation.policy.risk == "R1"
    assert (
        engine.accept_result(
            accepted.state, executor.execute(accepted.invocation)
        ).status
        == "completed"
    )


@pytest.mark.parametrize("confirmed", ["yes", 1, None])
def test_confirmation_must_be_explicit_boolean(confirmed):
    _, _, _, _, engine = fixture("service-request")
    outcome = engine.initialize(execution_id="confirm-invalid")
    outcome = engine.advance(outcome.state, ValueInput(value="synthetic"))
    outcome = engine.advance(outcome.state, ValueInput(value="Synthetic description"))
    rejected = engine.advance(
        outcome.state, {"type": "confirmation", "confirmed": confirmed}
    )
    assert rejected.error.code == "invalid_input"
    assert rejected.state == outcome.state


@pytest.mark.parametrize("status", ["pending", "unknown"])
def test_uncertain_results_never_mean_failure_and_late_success_resolves(status):
    _, engine, outcome = pending("service-request")
    result = result_for(outcome.invocation, status=status, error_code="OUTCOME_UNKNOWN")
    unresolved = engine.accept_result(outcome.state, result)
    assert unresolved.status == "pending"
    assert unresolved.invocation.invocation_id == outcome.invocation.invocation_id
    assert not unresolved.state.receipts
    assert unresolved.state.pending.uncertain == (status == "unknown")
    assert engine.accept_result(unresolved.state, result) == unresolved
    succeeded = result_for(
        outcome.invocation, outputs={"reference": "mock-late-reference"}
    )
    assert engine.accept_result(unresolved.state, succeeded).interaction.data == {
        "reference": "mock-late-reference"
    }


def test_explicit_failure_routes_without_mapping_outputs():
    _, engine, outcome = pending()
    failed = result_for(
        outcome.invocation, status="failed", error_code="PROVIDER_FAILED"
    )
    result = engine.accept_result(outcome.state, failed)
    assert result.status == "completed"
    assert result.state.current_node == "failed"
    assert "status" not in result.state.values
    assert engine.accept_result(result.state, failed) == result


def test_result_proof_and_correlation_are_checked_before_mapping():
    _, engine, outcome = pending()
    result = result_for(outcome.invocation, outputs={"status": "available"})
    forged = result.model_copy(update={"signature": "0" * 64})
    rejected = engine.accept_result(outcome.state, forged)
    assert rejected.error.code == "unauthenticated_result"
    assert rejected.state == outcome.state
    wrong = result_for(
        outcome.invocation, outputs={"status": "available"}, invocation_id="1" * 64
    )
    assert engine.accept_result(outcome.state, wrong).error.code == "stale_result"
    wrong = result_for(
        outcome.invocation, outputs={"status": "available"}, input_digest="1" * 64
    )
    assert engine.accept_result(outcome.state, wrong).error.code == "stale_result"
    completed = engine.accept_result(outcome.state, result)
    conflict = result_for(outcome.invocation, outputs={"status": "unknown"})
    assert engine.accept_result(completed.state, conflict).error.code == "stale_result"


@pytest.mark.parametrize(
    "outputs",
    [
        {},
        {"status": "malicious"},
        {"status": 1},
        {"status": "available", "extra": "secret"},
        {"status": "x" * 33},
    ],
)
def test_invalid_outputs_do_not_mutate_checkpoint(outputs):
    _, engine, outcome = pending()
    result = result_for(outcome.invocation, outputs=outputs)
    rejected = engine.accept_result(outcome.state, result)
    assert rejected.error.code == "invalid_result"
    assert rejected.state == outcome.state
    assert not rejected.state.receipts


def test_permission_metadata_is_not_a_business_authorization():
    _, _, _, executor, engine = fixture(permissions=[])
    outcome = engine.initialize(execution_id="denied")
    outcome = engine.advance(outcome.state, ValueInput(value="synthetic"))
    denied = executor.execute(outcome.invocation)
    assert denied.error_code == "FORBIDDEN"
    assert executor.executions == 0
    assert engine.accept_result(outcome.state, denied).state.current_node == "failed"


@pytest.mark.parametrize(
    "change",
    [
        lambda data: data["experience"].update(schema_version="1.0"),
        lambda data: data["experience"]["nodes"]["lookup"].update(capability="missing"),
        lambda data: data["experience"]["nodes"]["lookup"]["inputs"].update(
            identifier="missing"
        ),
        lambda data: data["experience"]["nodes"]["lookup"].update(success="missing"),
        lambda data: data["experience"]["nodes"]["lookup"].update(handler="eval"),
        lambda data: data["experience"]["nodes"]["lookup"].pop("authorization"),
        lambda data: data["experience"]["nodes"]["lookup"]["outputs"].update(
            other="status"
        ),
        lambda data: data["experience"]["variables"]["status"].update(
            sensitivity="sensitive"
        ),
    ],
)
def test_action_shape_and_references_are_validated(change):
    data = json.loads((DEMOS / "status-inquiry.mock.json").read_text())
    change(data)
    with pytest.raises(ValueError):
        ExperienceDefinition.model_validate(data["experience"])


@pytest.mark.parametrize(
    "change",
    [
        lambda data: data["experience"]["capability_refs"]["lookup"].update(
            version="2.0"
        ),
        lambda data: data["experience"]["nodes"]["lookup"].update(inputs={}),
        lambda data: data["experience"]["nodes"]["lookup"]["outputs"].update(
            extra="status"
        ),
        lambda data: data["experience"]["variables"]["identifier"].update(
            max_length=64
        ),
        lambda data: data["experience"]["variables"]["status"].update(max_length=8),
    ],
)
def test_catalog_and_assignable_mapping_validation(change):
    with pytest.raises(ValueError):
        fixture(mutate=change)


def test_write_policy_cannot_be_weakened():
    with pytest.raises(ValueError, match="confirmation"):
        fixture(
            "service-request",
            mutate=lambda data: data["experience"]["nodes"]["submit"].update(
                confirmation_required=False
            ),
        )


def test_pending_identity_and_definition_mismatch_are_rejected():
    _, engine, outcome = pending()
    modified = outcome.state.model_dump()
    modified["values"]["identifier"] = "different"
    assert engine.resume(modified).error.code == "invalid_state"
    modified = outcome.state.model_dump()
    modified["values"].pop("identifier")
    assert engine.resume(modified).error.code == "invalid_state"
    modified = outcome.state.model_dump()
    modified["definition_digest"] = "1" * 64
    assert engine.resume(modified).error.code == "definition_mismatch"
    assert (
        engine.advance(outcome.state, ValueInput(value="irrelevant")).error.code
        == "input_not_expected"
    )


def test_action_budget_and_retry_policy_are_bounded():
    _, _, _, _, engine = fixture()
    initial = engine.initialize(execution_id="bounded")
    initial.state.transition_count = MAX_TRANSITIONS - 1
    outcome = engine.advance(initial.state, ValueInput(value="synthetic"))
    assert outcome.error.code == "transition_limit"
    assert outcome.state == initial.state
    _, _, pending_result = pending()
    payload = pending_result.invocation.model_dump()
    for attempts in [2, 100, True]:
        with pytest.raises(ValueError):
            InvocationRequest.model_validate({**payload, "max_attempts": attempts})


def test_redacted_summaries_and_data_are_not_executable(monkeypatch):
    _, _, _, executor, engine = fixture()
    initial = engine.initialize(execution_id="no-io")

    def forbidden(*args, **kwargs):
        raise AssertionError("Network I/O forbidden")

    with monkeypatch.context() as guard:
        guard.setattr(socket, "create_connection", forbidden)
        guard.setattr(socket.socket, "connect", forbidden)
        outcome = engine.advance(initial.state, ValueInput(value="eval(1)"))
        result = executor.execute(outcome.invocation)
        completed = engine.accept_result(outcome.state, result)
    assert completed.status == "completed"
    assert "eval(1)" not in json.dumps(outcome.state.safe_summary())
    assert "eval(1)" not in repr(outcome.state)
    assert "eval(1)" not in json.dumps(outcome.invocation.safe_summary())
    assert "available" not in json.dumps(result.safe_summary())


def test_exact_capability_snapshot_changes_cannot_resume_old_intent():
    _, definition, capabilities, _, engine = fixture()
    outcome = engine.advance(
        engine.initialize(execution_id="pin").state, ValueInput(value="synthetic")
    )
    assert outcome.status == "pending"
    changed = deepcopy(capabilities[0].model_dump())
    changed["execution"]["integration_revision"] = "changed-integration"
    other = TransitionEngine(
        definition,
        capabilities=(CapabilityVersion.model_validate(changed),),
        result_key=KEY,
    )
    assert other.resume(outcome.state).error.code == "invalid_state"


def test_mock_cache_is_bounded_and_replays_cannot_change_permission():
    data, _, _, _, _ = fixture()
    _, _, _, executor, engine = fixture(
        permissions=[*data["permissions"], "other.permission"]
    )
    first = None
    for ordinal in range(1024):
        outcome = engine.advance(
            engine.initialize(execution_id=f"cache-{ordinal}").state,
            ValueInput(value="synthetic"),
        )
        assert outcome.status == "pending", (ordinal, outcome.error)
        executor.execute(outcome.invocation)
        if first is None:
            first = outcome.invocation
    assert executor.executions == 1024
    assert executor.execute(first).status == "succeeded"
    changed = first.model_copy(update={"permission": "other.permission"})
    with pytest.raises(ValueError, match="different request"):
        executor.execute(changed)
    overflow = engine.advance(
        engine.initialize(execution_id="cache-overflow").state,
        ValueInput(value="synthetic"),
    )
    with pytest.raises(ValueError, match="cache is full"):
        executor.execute(overflow.invocation)


def test_receipt_capacity_and_cross_execution_receipts_are_rejected_safely():
    executor, engine, outcome = pending()
    _, _, other = pending(execution_id="other-conversation")
    receipt = executor.execute(outcome.invocation)
    assert engine.accept_result(other.state, receipt).error.code == "stale_result"
    full = outcome.state.model_copy(deep=True)
    full.receipts = {f"{index:064x}": "0" * 64 for index in range(1024)}
    rejected = engine.accept_result(full, receipt)
    assert rejected.error.code == "state_limit"
    assert rejected.state == full


def test_missing_execution_id_and_duplicate_catalog_are_configuration_errors():
    _, definition, capabilities, _, engine = fixture()
    with pytest.raises(ValueError, match="execution ID"):
        engine.initialize()
    with pytest.raises(ValueError, match="Duplicate"):
        TransitionEngine(
            definition, capabilities=capabilities + capabilities, result_key=KEY
        )
    with pytest.raises(ValueError, match="verification key"):
        TransitionEngine(definition, capabilities=capabilities)


@pytest.mark.parametrize(
    "change",
    [
        {"inputs": {"identifier": "x" * 100}},
        {"inputs": {"identifier": 42}},
        {"input_digest": "0" * 64},
        {"capability_digest": "0" * 64},
        {"invocation_id": "0" * 64},
    ],
)
def test_mock_rejects_malformed_requests_before_execution(change):
    executor, _, outcome = pending()
    with pytest.raises(ValueError):
        executor.execute(outcome.invocation.model_copy(update=change))
    assert executor.executions == 0


def test_unknown_is_sticky_and_bad_result_shapes_do_not_escape_errors():
    _, engine, outcome = pending()
    unknown = engine.accept_result(
        outcome.state, result_for(outcome.invocation, status="unknown")
    )
    later_pending = engine.accept_result(
        unknown.state, result_for(outcome.invocation, status="pending")
    )
    assert later_pending.state.pending.uncertain
    for invalid in [None, [], {"signature": "bad", "outputs": {"secret": "hidden"}}]:
        rejected = engine.accept_result(outcome.state, invalid)
        assert rejected.error.code == "invalid_result"
        assert "hidden" not in rejected.error.message
        assert rejected.state == outcome.state

"""Run the existing mock workflows against temporary local durable storage."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

from ussd_app.application.execution import (
    CapabilityGrant,
    DevelopmentAuthenticator,
    ExecutionRejected,
    TrustedExecutionService,
    TrustedPrincipal,
)
from ussd_app.domain.capabilities import CapabilityVersion
from ussd_app.domain.experience import ExperienceDefinition
from ussd_app.domain.menu import MenuConfig
from ussd_app.domain.runtime import ValueInput
from ussd_app.infrastructure.mock_capabilities import (
    MockCapabilityExecutor,
    MockResponse,
)
from ussd_app.infrastructure.store import RelationalStore

ROOT = Path(__file__).resolve().parents[1]
KEY = b"synthetic-durable-demo-result-key-0001"
CUSTOMER = "synthetic-demo-customer-" + "x" * 32
WORKER = "synthetic-demo-worker-" + "x" * 32
RECONCILER = "synthetic-demo-reconciler-" + "x" * 32
DENIED = "synthetic-demo-denied-" + "x" * 32


def run():
    bundles = {
        name: json.loads((ROOT / f"demos/{name}.mock.json").read_text())
        for name in ("status-inquiry", "service-request")
    }
    catalog = tuple(
        CapabilityVersion.model_validate(c)
        for bundle in bundles.values()
        for c in bundle["capabilities"]
    )
    grants = tuple(
        CapabilityGrant(
            c.id, c.contract_version, permission, frozenset({c.policy.risk})
        )
        for c, permission in zip(
            catalog, ("status.read", "request.submit"), strict=True
        )
    )
    auth = DevelopmentAuthenticator(
        {
            CUSTOMER: TrustedPrincipal(
                "default", "customer", frozenset({"customer"}), grants
            ),
            WORKER: TrustedPrincipal(
                "default", "worker", frozenset({"executor"}), grants
            ),
            RECONCILER: TrustedPrincipal(
                "default", "reconciler", frozenset({"reconciler"}), grants
            ),
            DENIED: TrustedPrincipal("default", "denied", frozenset({"customer"})),
        }
    )
    responses = {}
    for bundle in bundles.values():
        for alias, response in bundle["responses"].items():
            ref = bundle["experience"]["capability_refs"][alias]
            responses[(ref["id"], ref["version"])] = MockResponse.model_validate(
                response
            )
    executor = MockCapabilityExecutor(
        catalog,
        responses,
        permissions=frozenset({"status.read", "request.submit"}),
        result_key=KEY,
    )
    menu = MenuConfig.model_validate_json((ROOT / "menus/default.json").read_text())
    with TemporaryDirectory(prefix="servinexa-durable-demo-") as directory:
        database = Path(directory) / "demo.sqlite3"
        store = RelationalStore(database, menu)
        try:
            service = TrustedExecutionService(store, auth, catalog, result_key=KEY)
            definition = ExperienceDefinition.model_validate(
                bundles["status-inquiry"]["experience"]
            )
            initial = service.create(CUSTOMER, "status", definition)
            pending = service.advance(
                CUSTOMER,
                "status",
                ValueInput(value="synthetic"),
                revision=initial.revision,
                turn_id="identifier",
            )
            store.close()
            store = RelationalStore(database, menu)
            service = TrustedExecutionService(store, auth, catalog, result_key=KEY)
            restored = service.get(CUSTOMER, "status")
            assert restored == pending
            replay = service.advance(
                CUSTOMER,
                "status",
                ValueInput(value="synthetic"),
                revision=initial.revision,
                turn_id="identifier",
            )
            assert replay == restored
            completed = service.execute_mock(
                WORKER, "status", restored.outcome.invocation.invocation_id, executor
            )
            assert completed.outcome.interaction.data == {"status": "available"}
            blocked = service.create(DENIED, "denied", definition)
            blocked = service.advance(
                DENIED,
                "denied",
                ValueInput(value="synthetic"),
                revision=blocked.revision,
                turn_id="identifier",
            )
            try:
                service.execute_mock(
                    WORKER, "denied", blocked.outcome.invocation.invocation_id, executor
                )
            except ExecutionRejected as exc:
                assert str(exc) == "FORBIDDEN"
            else:
                raise AssertionError("Unauthorized execution was not rejected")
            write = service.create(
                CUSTOMER,
                "write",
                ExperienceDefinition.model_validate(
                    bundles["service-request"]["experience"]
                ),
            )
            for index, value in enumerate(
                ("synthetic", "Synthetic request description")
            ):
                write = service.advance(
                    CUSTOMER,
                    "write",
                    ValueInput(value=value),
                    revision=write.revision,
                    turn_id=f"input-{index}",
                )
            request = write.outcome.state.pending.request
            assert write.invocation_status == "awaiting_confirmation"
            evidence = service.issue_confirmation(
                CUSTOMER,
                "write",
                request.invocation_id,
                input_digest=request.input_digest,
            )
            ready = service.authorize(
                CUSTOMER, "write", request.invocation_id, evidence_id=evidence
            )
            assert ready.invocation_status == "ready"
            unknown = service.execute_mock(
                WORKER, "write", request.invocation_id, executor, lose_response=True
            )
            assert unknown.invocation_status == "unknown"
            try:
                service.execute_mock(WORKER, "write", request.invocation_id, executor)
            except ExecutionRejected as exc:
                assert str(exc) == "INVOCATION_CONFLICT"
            else:
                raise AssertionError("Unknown operation was retried")
            receipt = executor.execute(unknown.outcome.invocation)
            recovered = service.reconcile(
                RECONCILER, "write", request.invocation_id, receipt
            )
            assert recovered.outcome.interaction.data == {
                "reference": "mock-reference-001"
            }
            assert executor.executions == 2
            return {
                "restart_restored": True,
                "duplicate_turn_suppressed": True,
                "unauthorized_execution": "rejected",
                "write_confirmation": "required_and_verified",
                "lost_response": "unknown",
                "unsafe_retry": "rejected",
                "reconciliation": "completed",
                "mock_operations": executor.executions,
                "external_operations": 0,
            }
        finally:
            store.close()


if __name__ == "__main__":
    print(json.dumps(run(), indent=2))

"""Frozen REST and HTTP execution oracle; only guarded local fixtures are permitted."""

import json
import sys
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

import pytest  # noqa: E402

from tests import test_http_capabilities as cases  # noqa: E402
from tests.postgres.reference import encoded, snapshot, store_for  # noqa: E402
from ussd_app.application import execution  # noqa: E402
from ussd_app.application.connectors import ConnectorClient  # noqa: E402
from ussd_app.domain.menu import Action, Connector  # noqa: E402
from ussd_app.infrastructure.http_capabilities import (  # noqa: E402
    HttpCapabilityExecutor,
)
from ussd_app.infrastructure.http_egress import EgressPolicy  # noqa: E402


def request(data):
    connector = Connector.model_validate(data["connector"])
    action = Action.model_validate({"connector": "fixture", **data["action"]})
    client = ConnectorClient(
        [urlparse(connector.base_url).hostname],
        allowed_secrets=set(data.get("secrets", {})),
    )
    with pytest.MonkeyPatch.context() as patch:
        for name, value in data.get("secrets", {}).items():
            patch.setenv(name, value)
        url, headers, arguments = client.prepare_request(
            connector, action, data["variables"], "fixture-idem-key"
        )
    return {
        "url": str(url),
        "headers": headers,
        "body": arguments.get("content", b"").decode(),
        "fields": [[name, value[1]] for name, value in arguments.get("files", [])],
    }


def flow(data):
    parsed = urlparse(data["origin"])
    if parsed.scheme != "http" or parsed.hostname != "127.0.0.1":
        raise ValueError("Non-fixture HTTP server refused")
    store = store_for(data["schema"])
    try:
        with pytest.MonkeyPatch.context() as patch:
            system, integrations, secrets = cases.http_system(
                store,
                SimpleNamespace(server_port=parsed.port),
                patch,
                method=data.get("method", "GET"),
                auth=data.get("auth", "bearer"),
            )
            service = system[0]
            counter = 0

            def new_id():
                nonlocal counter
                counter += 1
                return SimpleNamespace(hex=f"{counter:032x}")

            patch.setattr(execution.uuid, "uuid4", new_id)
            if data.get("provider"):
                integrations = [
                    replace(
                        item,
                        provider_idempotency=True,
                        idempotency_contract="Fixture forwards this key.",
                        definitive_failure_statuses=frozenset({422}),
                        failure_contract="Fixture rejects before effects.",
                    )
                    for item in integrations
                ]
            executor = HttpCapabilityExecutor(
                service.catalog,
                integrations,
                secrets,
                result_key=cases.KEY,
                enable_nonproduction=True,
            )
            name = data.get("workflow", "status-inquiry")
            view = cases.start(system, name)
            if view.outcome.status == "waiting":
                view = cases.confirm(system, view)
            iid = view.outcome.state.pending.request.invocation_id
            view = service.execute_http(
                cases.TOKENS["worker"], "conversation", iid, executor
            )
            return {
                "view": {
                    "conversation_id": view.conversation_id,
                    "revision": view.revision,
                    "outcome": view.outcome.model_dump(mode="json"),
                    "invocation_status": view.invocation_status,
                },
                "snapshot": snapshot(store),
            }
    finally:
        store.close()


def main():
    data = json.load(sys.stdin)
    mode = sys.argv[1]
    if mode == "request":
        result = request(data)
    elif mode == "flow":
        result = flow(data)
    elif mode == "egress":
        result = []
        for source in data:
            try:
                EgressPolicy(
                    source["origin"],
                    frozenset(source["addresses"]),
                    local_fixture=source.get("local_fixture", False),
                )
                result.append(True)
            except ValueError:
                result.append(False)
    else:
        raise ValueError("Unknown oracle mode")
    print(encoded(result))


if __name__ == "__main__":
    main()

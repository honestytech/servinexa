"""Disposable PostgreSQL oracle over frozen application services and Alembic history."""

import hashlib
import json
import os
import re
import runpy
import sys
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import quote, urlparse

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from alembic import command  # noqa: E402
from alembic.autogenerate import compare_metadata  # noqa: E402
from alembic.config import Config  # noqa: E402
from alembic.migration import MigrationContext  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402

from ussd_app.application import execution  # noqa: E402
from ussd_app.domain.experience import ExperienceDefinition  # noqa: E402
from ussd_app.domain.invocations import sign_result  # noqa: E402
from ussd_app.domain.menu import MenuConfig  # noqa: E402
from ussd_app.domain.runtime import ConfirmationInput, ValueInput  # noqa: E402
from ussd_app.infrastructure.store import RelationalStore, metadata  # noqa: E402


def encoded(value):
    return json.dumps(
        value,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    )


def database_url(schema):
    url = os.environ["SERVINEXA_TEST_DATABASE_URL"]
    parsed = urlparse(url)
    if (
        parsed.scheme != "postgresql"
        or parsed.hostname != "127.0.0.1"
        or parsed.username != "servinexa_fixture"
        or parsed.password
        or parsed.query
        or parsed.path != "/servinexa_phase2"
    ):
        raise ValueError("Non-fixture database refused")
    if not re.fullmatch(r"test_phase2_[a-f0-9]{32}", schema):
        raise ValueError("Non-fixture schema refused")
    return (
        url.replace("postgresql://", "postgresql+psycopg://")
        + "?options="
        + quote("-csearch_path=" + schema)
    )


def store_for(schema):
    return RelationalStore(
        database_url(schema),
        MenuConfig.model_validate_json((ROOT / "menus/default.json").read_text()),
    )


def prepare(schema):
    base = database_url(schema).split("?")[0]
    admin = create_engine(base)
    with admin.begin() as db:
        db.execute(text(f'CREATE SCHEMA "{schema}"'))
    os.environ["DATABASE_URL"] = database_url(schema)
    config = Config(str(ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(ROOT / "migrations"))
    command.upgrade(config, "head")
    store = store_for(schema)
    with store.engine.begin() as db:
        db.execute(
            text("INSERT INTO customers(id,name) VALUES ('other','Other fixture')")
        )
        assert compare_metadata(MigrationContext.configure(db), metadata) == []
    store.close()
    admin.dispose()


def snapshot(store):
    result = {}
    documents = {
        "definition",
        "capabilities",
        "state",
        "request",
        "result",
        "receipts",
        "outcome",
    }
    with store.engine.connect() as db:
        for table in (
            "runtime_conversations",
            "runtime_invocations",
            "runtime_confirmations",
            "runtime_turns",
        ):
            rows = (
                db.execute(text(f"SELECT * FROM {table} ORDER BY id")).mappings().all()
            )
            result[table] = [
                {
                    key: json.loads(value)
                    if key in documents and value is not None
                    else value
                    for key, value in row.items()
                }
                for row in rows
            ]
    return encoded(result)


def run(schema, steps):
    fixtures = runpy.run_path(str(ROOT / "tests/test_durable_execution.py"))
    store = store_for(schema)
    service, executor, bundles, clock = fixtures["setup_system"](store)
    clock.now = 1000.0
    counter = 0

    def next_id():
        nonlocal counter
        counter += 1
        return SimpleNamespace(hex=f"{counter:032x}")

    original = execution.uuid.uuid4
    execution.uuid.uuid4 = next_id
    views, claims, evidence, results = {}, {}, {}, {}
    trace = []
    try:
        for step in steps:
            cid = step.get("cid", "conversation")
            actor = step.get("actor", "customer")
            token = fixtures["TOKENS"].get(actor, "not-a-credential")
            operation = step["op"]
            try:
                if operation == "create":
                    name = step.get("workflow", "status-inquiry")
                    source = (
                        json.loads(
                            (ROOT / "demos/incident-intake.experience.json").read_text()
                        )
                        if name == "incident-intake"
                        else bundles[name]["experience"]
                    )
                    definition = ExperienceDefinition.model_validate(source)
                    view = service.create(token, cid, definition)
                elif operation == "advance":
                    event = (
                        ConfirmationInput(confirmed=step["value"])
                        if step.get("type") == "confirmation"
                        else ValueInput(value=step.get("value", "synthetic"))
                    )
                    view = service.advance(
                        token,
                        cid,
                        event,
                        revision=step.get("revision", views[cid].revision),
                        turn_id=step.get("turn", "first"),
                    )
                elif operation == "get":
                    view = service.get(token, cid)
                elif operation == "issue":
                    request = views[cid].outcome.state.pending.request
                    evidence[step.get("save", cid)] = service.issue_confirmation(
                        token,
                        cid,
                        request.invocation_id,
                        input_digest=step.get("input_digest", request.input_digest),
                        ttl=step.get("ttl", 120),
                    )
                    trace.append({"evidence": evidence[step.get("save", cid)]})
                    continue
                elif operation == "authorize":
                    request = views[cid].outcome.state.pending.request
                    view = service.authorize(
                        token,
                        cid,
                        request.invocation_id,
                        evidence_id=evidence.get(step.get("evidence", cid)),
                    )
                elif operation == "claim":
                    request = views[cid].outcome.state.pending.request
                    claim = service.claim(
                        token,
                        cid,
                        request.invocation_id,
                        lease_seconds=step.get("lease", 30),
                    )
                    claims[cid] = claim
                    trace.append(
                        {
                            "claim": {
                                "conversation_id": cid,
                                "invocation_id": claim.invocation_id,
                                "token": claim.token,
                                "request": claim.request.model_dump(mode="json"),
                            }
                        }
                    )
                    continue
                elif operation in {"result", "reconcile"}:
                    claim = claims.get(step.get("source", cid))
                    request = (
                        claim.request
                        if claim
                        else views[cid].outcome.state.pending.request
                    )
                    if step.get("duplicate"):
                        result = results[cid].model_copy(deep=True)
                    else:
                        data = {
                            "invocation_id": request.invocation_id,
                            "input_digest": request.input_digest,
                            "capability_digest": request.capability_digest,
                            "status": step.get("status", "succeeded"),
                            "outputs": step.get("outputs", {"status": "available"}),
                        }
                        data.update(step.get("patch", {}))
                        result = sign_result(data, fixtures["KEY"])
                        results[cid] = result
                    if step.get("bad_signature"):
                        result.signature = "0" * 64
                    iid = (
                        claims[cid].invocation_id
                        if cid in claims
                        else request.invocation_id
                    )
                    view = (
                        service.reconcile(token, cid, iid, result)
                        if operation == "reconcile"
                        else service.submit_result(
                            token,
                            cid,
                            iid,
                            step.get("claim_token", claims[cid].token),
                            result,
                        )
                    )
                elif operation == "dispatch":
                    claim = claims[cid]
                    service.authorize_http_dispatch(
                        token,
                        cid,
                        claim.invocation_id,
                        step.get("claim_token", claim.token),
                        claim.request,
                        step.get("integration", "a" * 64),
                        consume=step.get("consume", True),
                    )
                    trace.append({"dispatch": True})
                    continue
                elif operation == "lost":
                    view = service.execute_mock(
                        token,
                        cid,
                        views[cid].outcome.state.pending.request.invocation_id,
                        executor,
                        lose_response=True,
                    )
                elif operation == "recover":
                    view = service.recover(token, cid)
                elif operation == "clock":
                    clock.now = float(step["value"])
                    trace.append({"clock": clock.now})
                    continue
                elif operation == "revoke":
                    service.auth.revoke(token)
                    trace.append({"revoked": True})
                    continue
                elif operation == "restart":
                    store.close()
                    store = store_for(schema)
                    service = execution.TrustedExecutionService(
                        store,
                        service.auth,
                        service.catalog,
                        result_key=fixtures["KEY"],
                        clock=clock,
                    )
                    trace.append({"restarted": True})
                    continue
                else:
                    raise ValueError("Unsupported fixture operation")
                views[cid] = view
                trace.append(
                    {
                        "conversation_id": view.conversation_id,
                        "revision": view.revision,
                        "outcome": view.outcome.model_dump(mode="json"),
                        "invocation_status": view.invocation_status,
                    }
                )
            except execution.ExecutionRejected as error:
                trace.append({"error": str(error)})
        return {
            "trace": encoded(trace),
            "snapshot": snapshot(store),
            "executions": executor.executions,
        }
    finally:
        execution.uuid.uuid4 = original
        store.close()


def main():
    mode, schema = sys.argv[1:3]
    if mode == "prepare":
        prepare(schema)
        print("{}")
    elif mode == "run":
        print(json.dumps(run(schema, json.loads(sys.stdin.read()))))
    elif mode == "hold":
        store = store_for(schema)
        try:
            with store.transaction("canonical:" + sys.argv[3]):
                print("locked", flush=True)
                sys.stdin.readline()
        finally:
            store.close()
    elif mode == "locks":
        print(
            json.dumps(
                [
                    str(
                        int.from_bytes(
                            hashlib.sha256(key.encode()).digest()[:8],
                            "big",
                            signed=True,
                        )
                    )
                    for key in json.loads(sys.stdin.read())
                ]
            )
        )
    else:
        raise ValueError("Unsupported mode")


if __name__ == "__main__":
    main()

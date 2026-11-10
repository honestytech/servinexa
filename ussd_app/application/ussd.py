"""Idempotent navigation, synchronous application actions and transactional outbox."""

import hashlib
import json
import re
import time
import uuid

from opentelemetry import propagate, trace

from ussd_app.application.connectors import ConnectorClient, ConnectorError
from ussd_app.domain.apps import DEFAULT_APPLICATION, DEFAULT_CUSTOMER

FIELDS = {
    "SEQUENCE",
    "END_OF_SESSION",
    "LANGUAGE",
    "SESSION_ID",
    "SERVICE_KEY",
    "USSD_BODY",
    "MOBILE_NUMBER",
}
RETURN_HISTORY_KEY = "__return_history"
RETURN_HISTORY_LIMIT = 256


class ProtocolError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def validate(fields):
    if not isinstance(fields, dict) or set(fields) != FIELDS:
        raise ProtocolError(400, "Exactly the seven USSD fields are required")
    if any(not isinstance(value, str) for value in fields.values()):
        raise ProtocolError(400, "All USSD fields must be XML-RPC strings")
    if not re.fullmatch(r"[0-9]{1,6}", fields["SEQUENCE"]):
        raise ProtocolError(400, "SEQUENCE must be a non-negative integer string")
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", fields["SESSION_ID"]):
        raise ProtocolError(400, "Invalid SESSION_ID")
    if not re.fullmatch(r"[0-9]{8,15}", fields["MOBILE_NUMBER"]):
        raise ProtocolError(400, "MOBILE_NUMBER must contain 8 to 15 digits")
    if fields["END_OF_SESSION"] not in ("TRUE", "FALSE"):
        raise ProtocolError(400, "END_OF_SESSION must be TRUE or FALSE")
    if (
        not re.fullmatch(r"[0-9]{1,16}", fields["SERVICE_KEY"])
        or fields["LANGUAGE"] != "ENG"
    ):
        raise ProtocolError(
            400, "SERVICE_KEY must be a digit string; supported LANGUAGE is ENG"
        )
    if len(fields["USSD_BODY"]) > 256:
        raise ProtocolError(400, "USSD_BODY exceeds 256 characters")


class SessionService:
    def __init__(
        self,
        store,
        ttl_seconds=3600,
        clock=time.time,
        connectors=None,
        connector_clients=None,
    ):
        self.store = store
        self.ttl_seconds = ttl_seconds
        self.clock = clock
        self.connectors = connectors or ConnectorClient()
        self.connector_clients = connector_clients or {}

    def prepare(self, fields, digest, owner, application_id=DEFAULT_APPLICATION):
        session_id = fields["SESSION_ID"]
        sequence = int(fields["SEQUENCE"])
        now = self.clock()
        with self.store.transaction("session:" + session_id, application_id) as tx:
            tx.expire(now - self.ttl_seconds)
            session = tx.session(session_id)
            if session and session["mobile_number"] != fields["MOBILE_NUMBER"]:
                raise ProtocolError(409, "Session belongs to a different mobile number")
            cached = tx.cached(session_id, sequence)
            if cached:
                if cached["request_digest"] != digest:
                    raise ProtocolError(
                        409, "SEQUENCE was already used for a different request"
                    )
                tx.touch(session_id, now)
                return {"cached": json.loads(cached["response"])}
            if session is None:
                application = tx.application()
                if application["status"] != "active":
                    raise ProtocolError(503, "This USSD application is not active")
                if sequence != 0 or fields["USSD_BODY"] != "":
                    raise ProtocolError(
                        409, "Start a new session with SEQUENCE=0 and empty USSD_BODY"
                    )
                version = tx.latest_menu()["version"]
                menu = tx.menu(version)
                tx.save_session(
                    session_id,
                    fields["MOBILE_NUMBER"],
                    version,
                    menu.start,
                    -1,
                    False,
                    now,
                    menu.variables,
                )
                session = tx.session(session_id)
            else:
                if sequence != session["last_sequence"] + 1:
                    raise ProtocolError(409, "SEQUENCE must increase by one")
                if session["ended"]:
                    raise ProtocolError(
                        409, "Session is already closed; start a new session"
                    )
            claim = tx.claim(session_id, sequence)
            if claim:
                if claim["digest"] != digest:
                    raise ProtocolError(
                        409, "This sequence is processing a different request"
                    )
                if claim["lease_until"] > now:
                    return None
            tx.replace_claim(session_id, sequence, digest, owner, now)
            variables = json.loads(session["variables"])
            history = variables.pop(RETURN_HISTORY_KEY, [])
            return {
                "version": session["menu_version"],
                "node": session["node"],
                "variables": variables,
                "history": history,
                "menu": tx.menu(session["menu_version"]),
            }

    def run_actions(self, action_ids, menu, variables, request_key, client=None):
        for action_id in action_ids:
            action = menu.actions[action_id]
            try:
                variables.update(
                    (client or self.connectors).execute(
                        menu.connectors[action.connector],
                        action,
                        variables,
                        request_key + ":" + action_id,
                    )
                )
            except ConnectorError:
                if action.on_error_target:
                    return action.on_error_target
                raise ProtocolError(
                    502, "Connected application unavailable; retry the same sequence"
                ) from None
        return None

    def navigate(self, fields, prepared, request_key):
        menu = prepared["menu"]
        client = self.connector_clients.get(
            prepared["customer_id"],
            self.connectors
            if prepared["customer_id"] == DEFAULT_CUSTOMER
            else ConnectorClient(),
        )
        variables = dict(prepared["variables"])
        variables.update(
            {
                "session_id": fields["SESSION_ID"],
                "mobile_number": fields["MOBILE_NUMBER"],
                "input": fields["USSD_BODY"],
            }
        )
        node = prepared["node"]
        history = list(prepared["history"])
        if fields["END_OF_SESSION"] == "TRUE":
            return (
                node,
                variables,
                {
                    "USSD_BODY": menu.substitute(menu.closing_text, variables),
                    "END_OF_SESSION": "TRUE",
                },
                [],
            )
        value = fields["USSD_BODY"]
        if value == "":
            target = menu.start
            history = []
        elif value == "0" and menu.has_automatic_return(node):
            target = history.pop() if history else menu.start
            return target, variables, menu.render(target, variables), history
        else:
            choice = next(
                (item for item in menu.nodes[node].choices if item.input == value), None
            )
            if choice is None:
                return node, variables, menu.advance(node, value, variables)[1], history
            if not choice.enabled:
                raise ProtocolError(
                    501, "This branch has not been verified or configured"
                )
            error_target = self.run_actions(
                choice.actions, menu, variables, request_key, client
            )
            target = error_target or next(
                (
                    branch.target
                    for branch in choice.branches
                    if variables.get(branch.variable) == branch.equals
                ),
                choice.target,
            )
        error_target = self.run_actions(
            menu.nodes[target].on_enter, menu, variables, request_key, client
        )
        target = error_target or target
        if menu.automatic_return and target != node:
            if target == menu.start:
                history = []
            elif value == "0" and target in history:
                history = history[: len(history) - 1 - history[::-1].index(target)]
            elif value != "":
                history = (history + [node])[-RETURN_HISTORY_LIMIT:]
        return target, variables, menu.render(target, variables), history

    @trace.get_tracer(__name__).start_as_current_span("ussd.process")
    def process(self, fields):
        validate(fields)
        application = self.store.application_for_code(fields["SERVICE_KEY"])
        if application is not None and not self.store.customer_is_approved(
            application["customer_id"], self.clock()
        ):
            raise ProtocolError(503, "Customer verification approval is required")
        if application is None:
            raise ProtocolError(404, "Unknown USSD short code")
        application_id = application["id"]
        session_id = (
            fields["SESSION_ID"]
            if application_id == DEFAULT_APPLICATION
            else (
                "@"
                + hashlib.sha256(
                    f"{application_id}:{fields['SESSION_ID']}".encode()
                ).hexdigest()
            )
        )
        storage_fields = {**fields, "SESSION_ID": session_id}
        sequence = int(fields["SEQUENCE"])
        digest = hashlib.sha256(
            json.dumps(fields, sort_keys=True).encode("utf-8")
        ).hexdigest()
        owner = uuid.uuid4().hex
        wait_until = time.monotonic() + 1
        while True:
            prepared = self.prepare(storage_fields, digest, owner, application_id)
            if prepared is not None:
                break
            if time.monotonic() >= wait_until:
                raise ProtocolError(
                    409, "This request is still processing; retry the same sequence"
                )
            time.sleep(0.01)
        if "cached" in prepared:
            return prepared["cached"]
        prepared["customer_id"] = application["customer_id"]
        request_key = hashlib.sha256(
            f"{session_id}:{sequence}:{prepared['version']}".encode(),
        ).hexdigest()
        try:
            node, variables, result, history = self.navigate(
                fields, prepared, request_key
            )
            if len(result["USSD_BODY"]) > 4096:
                raise ProtocolError(502, "Rendered menu exceeds the response limit")
            with self.store.transaction("session:" + session_id, application_id) as tx:
                claim = tx.claim(session_id, sequence)
                if claim is None or claim["owner"] != owner:
                    raise ProtocolError(
                        409, "Request lease changed; retry the same sequence"
                    )
                persisted = {
                    name: value
                    for name, value in variables.items()
                    if name in prepared["menu"].variables
                }
                if prepared["menu"].automatic_return:
                    # Private navigation state shares the existing session JSON column.
                    persisted[RETURN_HISTORY_KEY] = (
                        [] if result["END_OF_SESSION"] == "TRUE" else history
                    )
                tx.save_session(
                    session_id,
                    fields["MOBILE_NUMBER"],
                    prepared["version"],
                    node,
                    sequence,
                    result["END_OF_SESSION"] == "TRUE",
                    self.clock(),
                    persisted,
                )
                tx.save_response(session_id, sequence, digest, result)
                if result["END_OF_SESSION"] == "TRUE":
                    menu = prepared["menu"]
                    action_ids = list(
                        dict.fromkeys(menu.on_session_end + menu.nodes[node].on_end)
                    )
                    for action_id in action_ids:
                        action = menu.actions[action_id]
                        tx.enqueue(
                            request_key + ":end:" + action_id,
                            {
                                "connector": menu.connectors[
                                    action.connector
                                ].model_dump(),
                                "action": action.model_dump(),
                                "variables": variables,
                                "trace_context": self.trace_context(),
                            },
                        )
                tx.release_claim(session_id, sequence, owner)
            return result
        except Exception:
            with self.store.transaction("session:" + session_id, application_id) as tx:
                tx.fail_claim(session_id, sequence, owner)
            raise

    @staticmethod
    def trace_context():
        carrier = {}
        propagate.inject(carrier)
        return carrier

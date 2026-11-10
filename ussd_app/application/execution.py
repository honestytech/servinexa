"""Trusted local execution service. No transport authentication or live connector."""

import hashlib
import hmac
import json
import logging
import re
import time
import uuid
from dataclasses import dataclass, field
from functools import wraps

from sqlalchemy import insert, select, update

from ussd_app.domain.capabilities import CapabilityVersion
from ussd_app.domain.experience import ExperienceDefinition
from ussd_app.domain.invocations import (
    InvocationRequest,
    InvocationResult,
    digest,
    sign_result,
)
from ussd_app.domain.runtime import (
    ConfirmationInput,
    ExecutionState,
    TransitionEngine,
    TransitionOutcome,
)
from ussd_app.infrastructure.mock_capabilities import MockCapabilityExecutor
from ussd_app.infrastructure.store import invocation_tables

logger = logging.getLogger(__name__)
conversations, invocations, confirmations, turns = invocation_tables
TERMINAL = {"succeeded", "failed"}
ERROR_CODES = {
    "FORBIDDEN",
    "NOT_SUPPORTED",
    "PROVIDER_FAILED",
    "PROVIDER_UNAVAILABLE",
    "VALIDATION_FAILED",
    "OUTCOME_UNKNOWN",
    "DEADLINE_EXCEEDED",
    "RATE_LIMITED",
}


class ExecutionRejected(Exception):
    """Only symbolic, non-payload errors cross this application boundary."""


def safe_boundary(method):
    @wraps(method)
    def run(*args, **kwargs):
        try:
            return method(*args, **kwargs)
        except ExecutionRejected as exc:
            logger.warning("trusted_execution_rejected", extra={"code": str(exc)})
            raise
        except Exception:  # noqa: BLE001 - Never expose database or payload exceptions.
            logger.error("trusted_execution_failed", extra={"code": "INTERNAL_ERROR"})
            raise ExecutionRejected("INTERNAL_ERROR") from None

    return run


def token_digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def identifier(value):
    if type(value) is not str or not re.fullmatch(
        r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}", value
    ):
        raise ExecutionRejected("INVALID_IDENTIFIER")
    return value


@dataclass(frozen=True)
class CapabilityGrant:
    capability_id: str
    version: str
    permission: str
    risks: frozenset[str]
    resource_field: str | None = None
    resource_ids: frozenset[str] = frozenset()


@dataclass(frozen=True)
class TrustedPrincipal:
    tenant_id: str
    actor_id: str
    roles: frozenset[str]
    grants: tuple[CapabilityGrant, ...] = ()
    expires_at: float = float("inf")


class DevelopmentAuthenticator:
    """Explicit injected fixtures only. Credentials never enter workflow storage."""

    def __init__(self, credentials: dict[str, TrustedPrincipal]):
        self._credentials = {}
        self._actors = {}
        for token, principal in credentials.items():
            if type(token) is not str or len(token) < 32:
                raise ValueError(
                    "Development credentials require at least 32 characters"
                )
            identifier(principal.actor_id)
            identifier(principal.tenant_id)
            identity = (principal.tenant_id, principal.actor_id)
            if identity in self._actors and self._actors[identity] != principal:
                raise ValueError("Inconsistent actor grants")
            self._credentials[token_digest(token)] = principal
            self._actors[identity] = principal

    def verify(self, token, role, now):
        if type(token) is not str:
            raise ExecutionRejected("AUTH_REQUIRED")
        supplied = token_digest(token)
        principal = next(
            (
                p
                for key, p in self._credentials.items()
                if hmac.compare_digest(key, supplied)
            ),
            None,
        )
        if (
            principal is None
            or role not in principal.roles
            or principal.expires_at <= now
        ):
            raise ExecutionRejected("AUTH_REQUIRED")
        return principal

    def actor(self, tenant, actor, now):
        principal = self._actors.get((tenant, actor))
        if (
            principal is None
            or "customer" not in principal.roles
            or principal.expires_at <= now
        ):
            raise ExecutionRejected("AUTH_REQUIRED")
        return principal

    def is_credential(self, value):
        return type(value) is str and token_digest(value) in self._credentials

    def revoke(self, token):
        principal = self._credentials.pop(token_digest(token), None)
        if principal is not None and principal not in self._credentials.values():
            self._actors.pop((principal.tenant_id, principal.actor_id), None)


@dataclass(frozen=True)
class ConversationView:
    conversation_id: str
    revision: int
    outcome: TransitionOutcome = field(repr=False)
    invocation_status: str | None = None


@dataclass(frozen=True)
class ExecutionClaim:
    conversation_id: str
    invocation_id: str
    token: str = field(repr=False)
    request: InvocationRequest = field(repr=False)


class TrustedExecutionService:
    def __init__(
        self, store, authenticator, capabilities, *, result_key, clock=time.time
    ):
        if type(result_key) is not bytes or len(result_key) < 32:
            raise ValueError("Explicit local result key required")
        self.store = store
        self.auth = authenticator
        self.clock = clock
        self.key = result_key
        self.catalog = tuple(
            CapabilityVersion.model_validate(c.model_dump()) for c in capabilities
        )

    def _principal(self, token, role="customer"):
        return self.auth.verify(token, role, self.clock())

    def _clean(self, value):
        if isinstance(value, dict):
            for key, item in value.items():
                if any(
                    part
                    in {
                        "password",
                        "secret",
                        "credential",
                        "credentials",
                        "token",
                        "pin",
                        "api_key",
                    }
                    for part in (
                        *re.split(r"[_.-]", key.lower()),
                        key.lower().replace("-", "_"),
                    )
                ):
                    raise ExecutionRejected("SECRET_PAYLOAD")
                self._clean(item)
        elif isinstance(value, (tuple, list)):
            for item in value:
                self._clean(item)
        elif isinstance(value, str):
            if self.auth.is_credential(value) or re.search(
                r"(?i)(?:^Bearer\s|-----BEGIN .*PRIVATE KEY-----)", value
            ):
                raise ExecutionRejected("SECRET_PAYLOAD")

    def _engine(self, row):
        definition = ExperienceDefinition.model_validate_json(row["definition"])
        catalog = tuple(
            CapabilityVersion.model_validate(c) for c in json.loads(row["capabilities"])
        )
        engine = TransitionEngine(definition, capabilities=catalog, result_key=self.key)
        if digest(json.loads(row["definition"])) != row["definition_digest"]:
            raise ExecutionRejected("DEFINITION_MISMATCH")
        return engine

    def _load(self, db, principal, cid, *, customer=True):
        row = (
            db.execute(
                select(conversations)
                .where(
                    conversations.c.id == identifier(cid),
                    conversations.c.tenant_id == principal.tenant_id,
                )
                .with_for_update()
            )
            .mappings()
            .first()
        )
        if row is None or (customer and row["actor_id"] != principal.actor_id):
            raise ExecutionRejected("ACCESS_DENIED")
        return row

    def _invocation(self, db, row, iid):
        invocation = (
            db.execute(
                select(invocations)
                .where(
                    invocations.c.id == identifier(iid),
                    invocations.c.conversation_id == row["id"],
                    invocations.c.tenant_id == row["tenant_id"],
                )
                .with_for_update()
            )
            .mappings()
            .first()
        )
        if invocation is None:
            raise ExecutionRejected("ACCESS_DENIED")
        request = InvocationRequest.model_validate_json(invocation["request"])
        if self._fingerprint(row, request) != invocation["request_digest"]:
            raise ExecutionRejected("REQUEST_CHANGED")
        return invocation, request

    @staticmethod
    def _fingerprint(row, request):
        data = request.model_dump(mode="json")
        data.pop("confirmed")
        return digest(
            {
                "tenant": row["tenant_id"],
                "actor": row["actor_id"],
                "conversation": row["id"],
                "request": data,
            }
        )

    @staticmethod
    def _check_grant(principal, request):
        for grant in principal.grants:
            if (grant.capability_id, grant.version, grant.permission) != (
                request.capability.id,
                request.capability.version,
                request.permission,
            ) or request.policy.risk not in grant.risks:
                continue
            if grant.resource_field is not None and (
                request.inputs.get(grant.resource_field) not in grant.resource_ids
            ):
                continue
            return
        raise ExecutionRejected("FORBIDDEN")

    def _authorize_owner(self, row, request):
        owner = self.auth.actor(row["tenant_id"], row["actor_id"], self.clock())
        self._check_grant(owner, request)
        current = next(
            (
                c
                for c in self.catalog
                if (c.id, c.contract_version)
                == (request.capability.id, request.capability.version)
            ),
            None,
        )
        if (
            current is None
            or digest(current.model_dump(mode="json")) != request.capability_digest
        ):
            raise ExecutionRejected("CAPABILITY_CHANGED")

    @staticmethod
    def _valid(outcome):
        if outcome.status == "error":
            raise ExecutionRejected(outcome.error.code.upper())
        return outcome

    def _view(self, db, row, engine):
        outcome = self._valid(
            engine.resume(ExecutionState.model_validate_json(row["state"]))
        )
        status = None
        if outcome.state.pending is not None:
            invocation, request = self._invocation(
                db, row, outcome.state.pending.request.invocation_id
            )
            if request != outcome.state.pending.request:
                raise ExecutionRejected("REQUEST_CHANGED")
            status = invocation["status"]
        return ConversationView(row["id"], row["revision"], outcome, status)

    def _save(self, db, row, outcome):
        self._valid(outcome)
        self._clean(outcome.state.values)
        revision = row["revision"] + 1
        changed = db.execute(
            update(conversations)
            .where(
                conversations.c.id == row["id"],
                conversations.c.revision == row["revision"],
            )
            .values(
                state=outcome.state.canonical_json(),
                revision=revision,
                updated_at=self.clock(),
            )
        )
        if changed.rowcount != 1:
            raise ExecutionRejected("REVISION_CONFLICT")
        current = dict(row, state=outcome.state.canonical_json(), revision=revision)
        pending = outcome.state.pending
        if pending is not None:
            request = pending.request
            self._clean(request.inputs)
            previous = (
                db.execute(
                    select(invocations).where(invocations.c.id == request.invocation_id)
                )
                .mappings()
                .first()
            )
            if previous is None:
                try:
                    self._authorize_owner(row, request)
                    status = (
                        "awaiting_confirmation"
                        if outcome.state.expected_input == "confirmation"
                        else "ready"
                    )
                except ExecutionRejected:
                    status = "awaiting_authorization"
                now = self.clock()
                db.execute(
                    insert(invocations).values(
                        id=request.invocation_id,
                        tenant_id=row["tenant_id"],
                        conversation_id=row["id"],
                        idempotency_key=request.invocation_id,
                        request=request.canonical_json(),
                        request_digest=self._fingerprint(row, request),
                        status=status,
                        attempts=0,
                        receipts="{}",
                        created_at=now,
                        updated_at=now,
                    )
                )
            else:
                if previous["request_digest"] != self._fingerprint(row, request):
                    raise ExecutionRejected("REQUEST_CHANGED")
                db.execute(
                    update(invocations)
                    .where(invocations.c.id == request.invocation_id)
                    .values(
                        request=request.canonical_json(),
                        updated_at=self.clock(),
                    )
                )
        return current

    @safe_boundary
    def create(self, token, conversation_id, definition):
        principal = self._principal(token)
        cid = identifier(conversation_id)
        definition = ExperienceDefinition.model_validate(definition.model_dump())
        self._clean(definition.model_dump(mode="json"))
        # Check authored variable/property names, not arbitrary descriptive text.
        self._clean({name: None for name in definition.variables})
        for capability in self.catalog:
            self._clean(capability.model_dump(mode="json"))
            self._clean(
                {
                    name: None
                    for name in (
                        *capability.inputs.properties,
                        *capability.outputs.properties,
                    )
                }
            )
        engine = TransitionEngine(
            definition, capabilities=self.catalog, result_key=self.key
        )
        with self.store.transaction("canonical:" + cid) as tx:
            existing = (
                tx.db.execute(
                    select(conversations.c.id)
                    .where(conversations.c.id == cid)
                    .with_for_update()
                )
                .mappings()
                .first()
            )
            if existing is not None:
                row = self._load(tx.db, principal, cid)
                if row["definition"] != definition.canonical_json():
                    raise ExecutionRejected("IDEMPOTENCY_CONFLICT")
                return self._view(tx.db, row, self._engine(row))
            eid = uuid.uuid4().hex
            outcome = self._valid(
                engine.initialize(
                    **(
                        {"execution_id": eid}
                        if definition.schema_version == "1.1"
                        else {}
                    )
                )
            )
            now = self.clock()
            row = dict(
                id=cid,
                tenant_id=principal.tenant_id,
                actor_id=principal.actor_id,
                execution_id=eid,
                definition=definition.canonical_json(),
                definition_digest=digest(json.loads(definition.canonical_json())),
                capabilities=json.dumps(
                    [c.model_dump(mode="json") for c in self.catalog]
                ),
                state=outcome.state.canonical_json(),
                revision=0,
                created_at=now,
                updated_at=now,
            )
            tx.db.execute(insert(conversations).values(**row))
            row = self._save(tx.db, row, outcome)
            return self._view(tx.db, row, engine)

    @safe_boundary
    def get(self, token, conversation_id):
        principal = self._principal(token)
        with self.store.transaction("canonical:" + identifier(conversation_id)) as tx:
            row = self._load(tx.db, principal, conversation_id)
            return self._view(tx.db, row, self._engine(row))

    @safe_boundary
    def advance(self, token, conversation_id, event, *, revision, turn_id):
        principal = self._principal(token)
        event_data = event.model_dump(mode="json", warnings=False)
        if (
            event_data.get("type") == "confirmation"
            and event_data.get("confirmed") is not False
        ):
            raise ExecutionRejected("CONFIRMATION_EVIDENCE_REQUIRED")
        self._clean(event_data)
        tid = identifier(turn_id)
        event_digest = digest(
            {"actor": principal.actor_id, "event": event_data, "revision": revision}
        )
        with self.store.transaction("canonical:" + identifier(conversation_id)) as tx:
            row = self._load(tx.db, principal, conversation_id)
            previous = (
                tx.db.execute(
                    select(turns).where(
                        turns.c.conversation_id == row["id"], turns.c.id == tid
                    )
                )
                .mappings()
                .first()
            )
            if previous is not None:
                if previous["input_digest"] != event_digest:
                    raise ExecutionRejected("IDEMPOTENCY_CONFLICT")
                return self._view(tx.db, row, self._engine(row))
            if type(revision) is not int or row["revision"] != revision:
                raise ExecutionRejected("REVISION_CONFLICT")
            engine = self._engine(row)
            before = ExecutionState.model_validate_json(row["state"])
            outcome = self._valid(engine.advance(before, event))
            row = self._save(tx.db, row, outcome)
            if event_data.get("type") == "confirmation":
                tx.db.execute(
                    update(invocations)
                    .where(
                        invocations.c.id == before.pending.request.invocation_id,
                    )
                    .values(
                        status="failed", last_error="DECLINED", updated_at=self.clock()
                    )
                )
            tx.db.execute(
                insert(turns).values(
                    conversation_id=row["id"],
                    id=tid,
                    actor_id=principal.actor_id,
                    input_digest=event_digest,
                    outcome=outcome.model_dump_json(),
                    revision=row["revision"],
                    created_at=self.clock(),
                )
            )
            return self._view(tx.db, row, engine)

    @safe_boundary
    def issue_confirmation(
        self, token, conversation_id, invocation_id, *, input_digest, ttl=120
    ):
        principal = self._principal(token)
        if type(ttl) is not int or not 1 <= ttl <= 300:
            raise ExecutionRejected("INVALID_EXPIRATION")
        with self.store.transaction("canonical:" + identifier(conversation_id)) as tx:
            row = self._load(tx.db, principal, conversation_id)
            invocation, request = self._invocation(tx.db, row, invocation_id)
            self._authorize_owner(row, request)
            if invocation["status"] not in {
                "awaiting_authorization",
                "awaiting_confirmation",
                "ready",
            }:
                raise ExecutionRejected("INVOCATION_CONFLICT")
            if request.input_digest != input_digest:
                raise ExecutionRejected("REQUEST_CHANGED")
            if (
                not request.policy.confirmation_required
                and not self._valid(
                    self._engine(row).resume(
                        ExecutionState.model_validate_json(row["state"])
                    )
                ).state.expected_input
                == "confirmation"
            ):
                raise ExecutionRejected("CONFIRMATION_NOT_REQUIRED")
            evidence = uuid.uuid4().hex
            now = self.clock()
            tx.db.execute(
                insert(confirmations).values(
                    id=evidence,
                    invocation_id=request.invocation_id,
                    tenant_id=row["tenant_id"],
                    actor_id=principal.actor_id,
                    request_digest=self._fingerprint(row, request),
                    created_at=now,
                    expires_at=now + ttl,
                )
            )
            return evidence

    def _evidence(self, db, row, request, evidence_id, *, consumed):
        evidence = (
            db.execute(
                select(confirmations)
                .where(
                    confirmations.c.id == evidence_id,
                    confirmations.c.invocation_id == request.invocation_id,
                    confirmations.c.tenant_id == row["tenant_id"],
                    confirmations.c.actor_id == row["actor_id"],
                )
                .with_for_update()
            )
            .mappings()
            .first()
        )
        if evidence is None or evidence["request_digest"] != self._fingerprint(
            row, request
        ):
            raise ExecutionRejected("CONFIRMATION_INVALID")
        if evidence["expires_at"] <= self.clock():
            raise ExecutionRejected("CONFIRMATION_EXPIRED")
        if consumed != (evidence["consumed_at"] is not None):
            raise ExecutionRejected("CONFIRMATION_REPLAY")
        return evidence

    @safe_boundary
    def authorize(self, token, conversation_id, invocation_id, *, evidence_id=None):
        principal = self._principal(token)
        with self.store.transaction("canonical:" + identifier(conversation_id)) as tx:
            row = self._load(tx.db, principal, conversation_id)
            invocation, request = self._invocation(tx.db, row, invocation_id)
            if invocation["status"] not in {
                "awaiting_authorization",
                "awaiting_confirmation",
                "ready",
            }:
                raise ExecutionRejected("INVOCATION_CONFLICT")
            self._authorize_owner(row, request)
            engine = self._engine(row)
            outcome = self._valid(
                engine.resume(ExecutionState.model_validate_json(row["state"]))
            )
            requires_confirmation = (
                request.policy.confirmation_required
                or outcome.state.expected_input == "confirmation"
                or invocation["confirmation_id"] is not None
            )
            if requires_confirmation:
                evidence = self._evidence(
                    tx.db, row, request, evidence_id, consumed=False
                )
                tx.db.execute(
                    update(confirmations)
                    .where(confirmations.c.id == evidence["id"])
                    .values(consumed_at=self.clock())
                )
                if outcome.state.expected_input == "confirmation":
                    outcome = self._valid(
                        engine.advance(outcome.state, ConfirmationInput(confirmed=True))
                    )
            elif evidence_id is not None:
                raise ExecutionRejected("CONFIRMATION_INVALID")
            row = self._save(tx.db, row, outcome)
            tx.db.execute(
                update(invocations)
                .where(invocations.c.id == invocation_id)
                .values(
                    status="ready",
                    confirmation_id=evidence_id,
                    authorized_by=principal.actor_id,
                    authorized_at=self.clock(),
                    updated_at=self.clock(),
                )
            )
            return self._view(tx.db, row, engine)

    @safe_boundary
    def claim(self, token, conversation_id, invocation_id, *, lease_seconds=30):
        principal = self._principal(token, "executor")
        if type(lease_seconds) is not int or not 1 <= lease_seconds <= 300:
            raise ExecutionRejected("INVALID_EXPIRATION")
        with self.store.transaction("canonical:" + identifier(conversation_id)) as tx:
            row = self._load(tx.db, principal, conversation_id, customer=False)
            invocation, request = self._invocation(tx.db, row, invocation_id)
            outcome = self._view(tx.db, row, self._engine(row)).outcome
            if (
                outcome.state.pending is None
                or outcome.state.pending.request != request
            ):
                raise ExecutionRejected("STALE_INVOCATION")
            self._check_grant(principal, request)
            self._authorize_owner(row, request)
            if (
                invocation["status"] != "ready"
                or invocation["attempts"] >= request.max_attempts
            ):
                raise ExecutionRejected("INVOCATION_CONFLICT")
            if (
                request.policy.confirmation_required
                or invocation["confirmation_id"] is not None
            ):
                self._evidence(
                    tx.db, row, request, invocation["confirmation_id"], consumed=True
                )
            if outcome.state.expected_input != "pending":
                raise ExecutionRejected("CONFIRMATION_EVIDENCE_REQUIRED")
            lease_token = uuid.uuid4().hex
            now = self.clock()
            tx.db.execute(
                update(invocations)
                .where(invocations.c.id == invocation_id)
                .values(
                    status="claimed",
                    attempts=invocation["attempts"] + 1,
                    claim_digest=token_digest(lease_token),
                    claimed_by=principal.actor_id,
                    lease_until=now + lease_seconds,
                    authorized_by=row["actor_id"],
                    authorized_at=now,
                    updated_at=now,
                )
            )
            return ExecutionClaim(row["id"], invocation_id, lease_token, request)

    def _apply_result(self, db, row, invocation, result):
        result = InvocationResult.model_validate(result.model_dump(warnings=False))
        if result.error_code is not None and result.error_code not in ERROR_CODES:
            raise ExecutionRejected("INVALID_ERROR_CODE")
        self._clean(result.outputs)
        engine = self._engine(row)
        state = ExecutionState.model_validate_json(row["state"])
        result_digest = digest(result.unsigned())
        receipts = json.loads(invocation["receipts"])
        if (
            invocation["status"] in TERMINAL
            and invocation["result_digest"] != result_digest
        ):
            raise ExecutionRejected("STALE_RESULT")
        if result_digest in receipts:
            # Even duplicate receipts must still pass signature verification.
            outcome = self._valid(engine.accept_result(state, result))
            return self._view(db, row, engine)
        if len(receipts) >= 32:
            raise ExecutionRejected("RECEIPT_LIMIT")
        outcome = self._valid(engine.accept_result(state, result))
        row = self._save(db, row, outcome)
        receipts[result_digest] = {
            "status": result.status,
            "accepted_at": self.clock(),
            "error_code": result.error_code,
        }
        status = (
            result.status
            if result.status in TERMINAL
            else invocation["status"]
            if result.status == "pending"
            else "unknown"
        )
        db.execute(
            update(invocations)
            .where(invocations.c.id == invocation["id"])
            .values(
                status=status,
                result=result.canonical_json(),
                result_digest=result_digest,
                receipts=json.dumps(receipts),
                last_error=(result.error_code or "AWAITING_RECONCILIATION")
                if status == "unknown"
                else result.error_code,
                updated_at=self.clock(),
            )
        )
        return self._view(db, row, engine)

    @safe_boundary
    def submit_result(self, token, conversation_id, invocation_id, claim_token, result):
        principal = self._principal(token, "executor")
        with self.store.transaction("canonical:" + identifier(conversation_id)) as tx:
            row = self._load(tx.db, principal, conversation_id, customer=False)
            invocation, request = self._invocation(tx.db, row, invocation_id)
            self._check_grant(principal, request)
            if invocation["status"] not in {"claimed", "unknown", *TERMINAL} or (
                invocation["claimed_by"] != principal.actor_id
                or type(claim_token) is not str
                or not hmac.compare_digest(
                    invocation["claim_digest"] or "", token_digest(claim_token)
                )
            ):
                raise ExecutionRejected("CLAIM_INVALID")
            if result.invocation_id != invocation_id:
                raise ExecutionRejected("STALE_RESULT")
            return self._apply_result(tx.db, row, invocation, result)

    @safe_boundary
    def authorize_http_dispatch(
        self,
        token,
        conversation_id,
        invocation_id,
        claim_token,
        request,
        integration_digest,
        *,
        consume=True,
    ):
        principal = self._principal(token, "executor")
        if not re.fullmatch(r"[a-f0-9]{64}", integration_digest):
            raise ExecutionRejected("INTEGRATION_INVALID")
        with self.store.transaction("canonical:" + identifier(conversation_id)) as tx:
            row = self._load(tx.db, principal, conversation_id, customer=False)
            invocation, pinned = self._invocation(tx.db, row, invocation_id)
            self._check_grant(principal, pinned)
            self._authorize_owner(row, pinned)
            outcome = self._view(tx.db, row, self._engine(row)).outcome
            if (
                invocation["status"] != "claimed"
                or invocation["lease_until"] <= self.clock()
                or invocation["claimed_by"] != principal.actor_id
                or type(claim_token) is not str
                or not hmac.compare_digest(
                    invocation["claim_digest"], token_digest(claim_token)
                )
                or request != pinned
                or request != outcome.state.pending.request
            ):
                raise ExecutionRejected("CLAIM_INVALID")
            if invocation["dispatch_started_at"] is not None:
                raise ExecutionRejected("DISPATCH_CONFLICT")
            if (
                pinned.policy.confirmation_required
                or invocation["confirmation_id"] is not None
            ):
                self._evidence(
                    tx.db, row, pinned, invocation["confirmation_id"], consumed=True
                )
            if not consume:
                return
            tx.db.execute(
                update(invocations)
                .where(invocations.c.id == invocation_id)
                .values(
                    dispatch_started_at=self.clock(),
                    integration_digest=integration_digest,
                    updated_at=self.clock(),
                )
            )

    @safe_boundary
    def execute_http(self, token, conversation_id, invocation_id, executor):
        from ussd_app.infrastructure.http_capabilities import HttpCapabilityExecutor

        if type(executor) is not HttpCapabilityExecutor or not executor.enabled:
            raise ExecutionRejected("NONPRODUCTION_HTTP_REQUIRED")
        claim = self.claim(token, conversation_id, invocation_id)
        try:
            result = executor.for_claim(self, token, claim).execute(claim.request)
            return self.submit_result(
                token, conversation_id, invocation_id, claim.token, result
            )
        except Exception:  # noqa: BLE001 - Never infer failure after uncertain dispatch.
            logger.warning(
                "http_outcome_uncommitted", extra={"code": "OUTCOME_UNKNOWN"}
            )
        principal = self._principal(token, "executor")
        with self.store.transaction("canonical:" + identifier(conversation_id)) as tx:
            row = self._load(tx.db, principal, conversation_id, customer=False)
            invocation, request = self._invocation(tx.db, row, invocation_id)
            if invocation["status"] == "claimed" and invocation[
                "claim_digest"
            ] == token_digest(claim.token):
                result = self._unknown_result(request)
                if invocation["dispatch_started_at"] is None:
                    result = sign_result(
                        {
                            "invocation_id": request.invocation_id,
                            "input_digest": request.input_digest,
                            "capability_digest": request.capability_digest,
                            "status": "failed",
                            "error_code": "FORBIDDEN",
                        },
                        self.key,
                    )
                return self._apply_result(tx.db, row, invocation, result)
            return self._view(tx.db, row, self._engine(row))

    @safe_boundary
    def recover(self, token, conversation_id):
        principal = self._principal(token, "reconciler")
        with self.store.transaction("canonical:" + identifier(conversation_id)) as tx:
            row = self._load(tx.db, principal, conversation_id, customer=False)
            expired = (
                tx.db.execute(
                    select(invocations)
                    .where(
                        invocations.c.conversation_id == row["id"],
                        invocations.c.status == "claimed",
                        invocations.c.lease_until <= self.clock(),
                    )
                    .with_for_update()
                )
                .mappings()
                .all()
            )
            for invocation in expired:
                request = InvocationRequest.model_validate_json(invocation["request"])
                self._check_grant(principal, request)
                view = self._apply_result(
                    tx.db, row, invocation, self._unknown_result(request)
                )
                row = dict(
                    row,
                    state=view.outcome.state.canonical_json(),
                    revision=view.revision,
                )
                tx.db.execute(
                    update(invocations)
                    .where(invocations.c.id == invocation["id"])
                    .values(
                        status="unknown",
                        last_error="LEASE_EXPIRED",
                        updated_at=self.clock(),
                    )
                )
            return self._view(tx.db, row, self._engine(row))

    def _unknown_result(self, request):
        return sign_result(
            {
                "invocation_id": request.invocation_id,
                "input_digest": request.input_digest,
                "capability_digest": request.capability_digest,
                "status": "unknown",
                "error_code": "OUTCOME_UNKNOWN",
            },
            self.key,
        )

    @safe_boundary
    def reconcile(self, token, conversation_id, invocation_id, result):
        principal = self._principal(token, "reconciler")
        with self.store.transaction("canonical:" + identifier(conversation_id)) as tx:
            row = self._load(tx.db, principal, conversation_id, customer=False)
            invocation, request = self._invocation(tx.db, row, invocation_id)
            self._check_grant(principal, request)
            if invocation["status"] not in {"unknown", *TERMINAL}:
                raise ExecutionRejected("RECONCILIATION_REQUIRED")
            if result.invocation_id != invocation_id:
                raise ExecutionRejected("STALE_RESULT")
            return self._apply_result(tx.db, row, invocation, result)

    @safe_boundary
    def execute_mock(
        self, token, conversation_id, invocation_id, executor, *, lose_response=False
    ):
        if type(executor) is not MockCapabilityExecutor:
            raise ExecutionRejected("MOCK_ONLY")
        claim = self.claim(token, conversation_id, invocation_id)
        try:
            result = executor.execute(claim.request)
            if not lose_response:
                return self.submit_result(
                    token, conversation_id, invocation_id, claim.token, result
                )
        except Exception:  # noqa: BLE001 - Any post-claim failure may be ambiguous.
            logger.warning("mock_outcome_unknown", extra={"code": "OUTCOME_UNKNOWN"})
        # A dispatch/response failure never proves that the operation did not run.
        principal = self._principal(token, "executor")
        with self.store.transaction("canonical:" + identifier(conversation_id)) as tx:
            row = self._load(tx.db, principal, conversation_id, customer=False)
            invocation, request = self._invocation(tx.db, row, invocation_id)
            if invocation["status"] == "claimed" and invocation[
                "claim_digest"
            ] == token_digest(claim.token):
                return self._apply_result(
                    tx.db, row, invocation, self._unknown_result(request)
                )
            return self._view(tx.db, row, self._engine(row))

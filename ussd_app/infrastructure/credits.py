"""Atomic prepaid AI accounting with per-request rate snapshots."""

import json
import time
import uuid
from decimal import ROUND_CEILING, Decimal

from sqlalchemy import (
    Column,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Table,
    Text,
    insert,
    select,
    update,
)


class InsufficientCredits(ValueError):
    pass


class CreditConflict(ValueError):
    pass


def define_tables(metadata):
    global wallets, requests, ledger
    wallets = Table(
        "ai_credit_wallets",
        metadata,
        Column("actor", String(128), primary_key=True),
        Column("customer_id", ForeignKey("customers.id"), nullable=False),
        Column("balance", Integer, nullable=False),
    )
    requests = Table(
        "ai_credit_requests",
        metadata,
        Column("id", String(32), primary_key=True),
        Column("actor", ForeignKey("ai_credit_wallets.actor"), nullable=False),
        Column("request_key", String(128), nullable=False),
        Column("reserved", Integer, nullable=False),
        Column("charged", Integer),
        Column("state", String(24), nullable=False),
        Column("rates", Text, nullable=False),
        Column("usage", Text),
        Column("created_at", Float, nullable=False),
    )
    Index(
        "ai_credit_request_identity",
        requests.c.actor,
        requests.c.request_key,
        unique=True,
    )
    ledger = Table(
        "ai_credit_ledger",
        metadata,
        Column("id", String(32), primary_key=True),
        Column(
            "actor", ForeignKey("ai_credit_wallets.actor"), nullable=False, index=True
        ),
        Column("action", String(24), nullable=False),
        Column("delta", Integer, nullable=False),
        Column("request_id", ForeignKey("ai_credit_requests.id")),
        Column("performed_by", String(128), nullable=False),
        Column("reason", Text, nullable=False),
        Column("created_at", Float, nullable=False),
    )


def entry(db, actor, action, delta, performed_by, reason="", request_id=None):
    db.execute(
        insert(ledger).values(
            id=uuid.uuid4().hex,
            actor=actor,
            action=action,
            delta=delta,
            performed_by=performed_by[:128],
            reason=reason,
            request_id=request_id,
            created_at=time.time(),
        )
    )


class CreditStore:
    def pending_credit_requests(self, customer_id, actor):
        with self.engine.connect() as db:
            return [
                dict(row)
                for row in db.execute(
                    select(requests)
                    .join(wallets)
                    .where(
                        wallets.c.customer_id == customer_id,
                        wallets.c.actor == actor,
                        requests.c.state.in_(("reserved", "usage_unknown")),
                    )
                    .order_by(requests.c.created_at.desc())
                    .limit(100)
                ).mappings()
            ]

    def reconcile_credits(self, customer_id, request_id, usage, operator, reason):
        with self.engine.connect() as db:
            row = (
                db.execute(
                    select(requests)
                    .join(wallets)
                    .where(
                        requests.c.id == request_id,
                        wallets.c.customer_id == customer_id,
                    )
                )
                .mappings()
                .first()
            )
            if row is None:
                raise KeyError("AI reservation not found")
        if row["state"] == "reserved" and row["created_at"] > time.time() - 120:
            raise CreditConflict("This AI request may still be running")
        result = self.settle_credits(
            row["actor"],
            request_id,
            usage,
            resolve=True,
            performed_by=operator,
            reason=reason,
        )
        if result is None:
            raise CreditConflict(
                "Reported usage exceeds the reservation; investigate before settlement"
            )
        return {
            "charged": result,
            "balance": self.credit_balance(customer_id, row["actor"]),
        }

    def _wallet(self, db, customer_id, actor):
        row = (
            db.execute(select(wallets).where(wallets.c.actor == actor))
            .mappings()
            .first()
        )
        if row is None:
            db.execute(
                insert(wallets).values(
                    actor=actor,
                    customer_id=customer_id,
                    balance=0,
                )
            )
            return {"actor": actor, "customer_id": customer_id, "balance": 0}
        if row["customer_id"] != customer_id:
            raise KeyError("Wallet not found")
        return row

    def credit_balance(self, customer_id, actor):
        with self.engine.connect() as db:
            row = (
                db.execute(
                    select(wallets).where(
                        wallets.c.actor == actor,
                        wallets.c.customer_id == customer_id,
                    )
                )
                .mappings()
                .first()
            )
            return row["balance"] if row else 0

    def credit_history(self, customer_id, actor):
        with self.engine.connect() as db:
            rows = db.execute(
                select(ledger)
                .join(wallets)
                .where(
                    wallets.c.customer_id == customer_id,
                    wallets.c.actor == actor,
                )
                .order_by(ledger.c.created_at.desc())
                .limit(100)
            ).mappings()
            return [dict(row) for row in rows]

    def grant_credits(self, customer_id, actor, amount, performed_by, reason):
        from ussd_app.infrastructure.onboarding import members

        with self.transaction("wallet:" + actor) as tx:
            if actor.startswith("member:"):
                member = tx.db.execute(
                    select(members.c.id).where(
                        members.c.customer_id == customer_id,
                        members.c.id == actor.removeprefix("member:"),
                    )
                ).first()
                if member is None:
                    raise KeyError("Customer member not found")
            elif actor not in {
                "legacy:" + customer_id + ":" + role
                for role in ("admin", "editor", "viewer")
            }:
                raise KeyError("Customer member not found")
            wallet = self._wallet(tx.db, customer_id, actor)
            tx.db.execute(
                update(wallets)
                .where(wallets.c.actor == actor)
                .values(
                    balance=wallet["balance"] + amount,
                )
            )
            entry(tx.db, actor, "grant", amount, performed_by, reason)
        return self.credit_balance(customer_id, actor)

    def reserve_credits(self, customer_id, actor, amount, request_key, rates):
        with self.transaction("wallet:" + actor) as tx:
            wallet = self._wallet(tx.db, customer_id, actor)
            if tx.db.execute(
                select(requests.c.id).where(
                    requests.c.actor == actor,
                    requests.c.request_key == request_key,
                )
            ).first():
                raise CreditConflict(
                    "AI request already recorded; it will not be billed twice"
                )
            if wallet["balance"] < amount:
                raise InsufficientCredits(
                    f"This AI request requires a reservation of {amount} credits; "
                    f"{wallet['balance']} available"
                )
            request_id = uuid.uuid4().hex
            tx.db.execute(
                update(wallets)
                .where(wallets.c.actor == actor)
                .values(
                    balance=wallet["balance"] - amount,
                )
            )
            tx.db.execute(
                insert(requests).values(
                    id=request_id,
                    actor=actor,
                    request_key=request_key,
                    reserved=amount,
                    state="reserved",
                    rates=json.dumps(rates),
                    created_at=time.time(),
                )
            )
            entry(tx.db, actor, "reserve", -amount, actor, request_id=request_id)
            return request_id

    def settle_credits(
        self,
        actor,
        request_id,
        usage,
        uncertain=False,
        *,
        resolve=False,
        performed_by=None,
        reason="",
    ):
        with self.transaction("wallet:" + actor) as tx:
            row = (
                tx.db.execute(
                    select(requests).where(
                        requests.c.id == request_id,
                        requests.c.actor == actor,
                    )
                )
                .mappings()
                .one()
            )
            if row["state"] != "reserved" and not (
                resolve and row["state"] == "usage_unknown"
            ):
                return row["charged"]
            if usage is None and uncertain:
                tx.db.execute(
                    update(requests)
                    .where(requests.c.id == request_id)
                    .values(
                        state="usage_unknown",
                    )
                )
                return None
            rates = json.loads(row["rates"])
            usage = usage or {"input_tokens": 0, "output_tokens": 0, "cached_tokens": 0}
            weighted = (
                (usage["input_tokens"] - usage["cached_tokens"])
                * Decimal(str(rates["input_weight"]))
                + usage["cached_tokens"] * Decimal(str(rates["cached_weight"]))
                + usage["output_tokens"] * Decimal(str(rates["output_weight"]))
            )
            charged = int(
                (weighted / rates["tokens_per_credit"]).to_integral_value(
                    rounding=ROUND_CEILING
                )
            )
            if charged > row["reserved"]:
                tx.db.execute(
                    update(requests)
                    .where(requests.c.id == request_id)
                    .values(
                        state="usage_unknown",
                        usage=json.dumps(usage),
                    )
                )
                return None
            returned = row["reserved"] - charged
            tx.db.execute(
                update(wallets)
                .where(wallets.c.actor == actor)
                .values(
                    balance=wallets.c.balance + returned,
                )
            )
            tx.db.execute(
                update(requests)
                .where(requests.c.id == request_id)
                .values(
                    state="charged" if charged else "refunded",
                    charged=charged,
                    usage=json.dumps(usage),
                )
            )
            entry(
                tx.db,
                actor,
                "settle" if charged else "refund",
                returned,
                performed_by or actor,
                reason=f"{charged} credits charged. {reason}".strip(),
                request_id=request_id,
            )
            return charged

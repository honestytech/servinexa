"""Canonical execution tables, separate from the inherited USSD session tables."""

from sqlalchemy import (
    CheckConstraint,
    Column,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Table,
    Text,
    UniqueConstraint,
)

STATUSES = (
    "awaiting_authorization",
    "awaiting_confirmation",
    "ready",
    "claimed",
    "succeeded",
    "failed",
    "unknown",
)


def define_tables(metadata):
    conversations = Table(
        "runtime_conversations",
        metadata,
        Column("id", String(64), primary_key=True),
        Column("tenant_id", ForeignKey("customers.id"), nullable=False),
        Column("actor_id", String(64), nullable=False),
        Column("execution_id", String(64), nullable=False, unique=True),
        Column("definition", Text, nullable=False),
        Column("definition_digest", String(64), nullable=False),
        Column("capabilities", Text, nullable=False),
        Column("state", Text, nullable=False),
        Column("revision", Integer, nullable=False),
        Column("created_at", Float, nullable=False),
        Column("updated_at", Float, nullable=False),
        UniqueConstraint("id", "tenant_id"),
        CheckConstraint("revision >= 0"),
    )
    invocations = Table(
        "runtime_invocations",
        metadata,
        Column("id", String(64), primary_key=True),
        Column("tenant_id", ForeignKey("customers.id"), nullable=False),
        Column("conversation_id", String(64), nullable=False),
        Column("idempotency_key", String(64), nullable=False, unique=True),
        Column("request", Text, nullable=False),
        Column("request_digest", String(64), nullable=False),
        Column("status", String(32), nullable=False),
        Column("attempts", Integer, nullable=False),
        Column("claim_digest", String(64)),
        Column("dispatch_started_at", Float),
        Column("integration_digest", String(64)),
        Column("claimed_by", String(64)),
        Column("lease_until", Float),
        Column("confirmation_id", String(32)),
        Column("authorized_by", String(64)),
        Column("authorized_at", Float),
        Column("result", Text),
        Column("result_digest", String(64)),
        Column("receipts", Text, nullable=False),
        Column("last_error", String(32)),
        Column("created_at", Float, nullable=False),
        Column("updated_at", Float, nullable=False),
        ForeignKeyConstraint(
            ["conversation_id", "tenant_id"],
            ["runtime_conversations.id", "runtime_conversations.tenant_id"],
        ),
        UniqueConstraint("id", "tenant_id"),
        CheckConstraint("attempts >= 0 AND attempts <= 1"),
        CheckConstraint("status IN (" + ",".join(repr(s) for s in STATUSES) + ")"),
    )
    confirmations = Table(
        "runtime_confirmations",
        metadata,
        Column("id", String(32), primary_key=True),
        Column("invocation_id", String(64), nullable=False),
        Column("tenant_id", ForeignKey("customers.id"), nullable=False),
        Column("actor_id", String(64), nullable=False),
        Column("request_digest", String(64), nullable=False),
        Column("created_at", Float, nullable=False),
        Column("expires_at", Float, nullable=False),
        Column("consumed_at", Float),
        ForeignKeyConstraint(
            ["invocation_id", "tenant_id"],
            ["runtime_invocations.id", "runtime_invocations.tenant_id"],
        ),
    )
    turns = Table(
        "runtime_turns",
        metadata,
        Column(
            "conversation_id", ForeignKey("runtime_conversations.id"), primary_key=True
        ),
        Column("id", String(64), primary_key=True),
        Column("actor_id", String(64), nullable=False),
        Column("input_digest", String(64), nullable=False),
        Column("outcome", Text, nullable=False),
        Column("revision", Integer, nullable=False),
        Column("created_at", Float, nullable=False),
    )
    Index("runtime_conversation_tenant", conversations.c.tenant_id)
    Index(
        "runtime_invocation_dispatch", invocations.c.status, invocations.c.lease_until
    )
    return conversations, invocations, confirmations, turns

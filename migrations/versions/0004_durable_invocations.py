"""Add canonical conversations, invocation journal, confirmations and turn receipts."""

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "runtime_conversations",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column(
            "tenant_id", sa.String(64), sa.ForeignKey("customers.id"), nullable=False
        ),
        sa.Column("actor_id", sa.String(64), nullable=False),
        sa.Column("execution_id", sa.String(64), nullable=False, unique=True),
        sa.Column("definition", sa.Text(), nullable=False),
        sa.Column("definition_digest", sa.String(64), nullable=False),
        sa.Column("capabilities", sa.Text(), nullable=False),
        sa.Column("state", sa.Text(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.Float(), nullable=False),
        sa.Column("updated_at", sa.Float(), nullable=False),
        sa.UniqueConstraint("id", "tenant_id"),
        sa.CheckConstraint("revision >= 0"),
    )
    op.create_table(
        "runtime_invocations",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column(
            "tenant_id", sa.String(64), sa.ForeignKey("customers.id"), nullable=False
        ),
        sa.Column("conversation_id", sa.String(64), nullable=False),
        sa.Column("idempotency_key", sa.String(64), nullable=False, unique=True),
        sa.Column("request", sa.Text(), nullable=False),
        sa.Column("request_digest", sa.String(64), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("claim_digest", sa.String(64)),
        sa.Column("claimed_by", sa.String(64)),
        sa.Column("lease_until", sa.Float()),
        sa.Column("confirmation_id", sa.String(32)),
        sa.Column("authorized_by", sa.String(64)),
        sa.Column("authorized_at", sa.Float()),
        sa.Column("result", sa.Text()),
        sa.Column("result_digest", sa.String(64)),
        sa.Column("receipts", sa.Text(), nullable=False),
        sa.Column("last_error", sa.String(32)),
        sa.Column("created_at", sa.Float(), nullable=False),
        sa.Column("updated_at", sa.Float(), nullable=False),
        sa.ForeignKeyConstraint(
            ["conversation_id", "tenant_id"],
            ["runtime_conversations.id", "runtime_conversations.tenant_id"],
        ),
        sa.UniqueConstraint("id", "tenant_id"),
        sa.CheckConstraint("attempts >= 0 AND attempts <= 1"),
        sa.CheckConstraint(
            "status IN ('awaiting_authorization','awaiting_confirmation','ready',"
            "'claimed','succeeded','failed','unknown')"
        ),
    )
    op.create_table(
        "runtime_confirmations",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("invocation_id", sa.String(64), nullable=False),
        sa.Column(
            "tenant_id", sa.String(64), sa.ForeignKey("customers.id"), nullable=False
        ),
        sa.Column("actor_id", sa.String(64), nullable=False),
        sa.Column("request_digest", sa.String(64), nullable=False),
        sa.Column("created_at", sa.Float(), nullable=False),
        sa.Column("expires_at", sa.Float(), nullable=False),
        sa.Column("consumed_at", sa.Float()),
        sa.ForeignKeyConstraint(
            ["invocation_id", "tenant_id"],
            ["runtime_invocations.id", "runtime_invocations.tenant_id"],
        ),
    )
    op.create_table(
        "runtime_turns",
        sa.Column(
            "conversation_id",
            sa.String(64),
            sa.ForeignKey("runtime_conversations.id"),
            primary_key=True,
        ),
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("actor_id", sa.String(64), nullable=False),
        sa.Column("input_digest", sa.String(64), nullable=False),
        sa.Column("outcome", sa.Text(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.Float(), nullable=False),
    )
    op.create_index(
        "runtime_conversation_tenant", "runtime_conversations", ["tenant_id"]
    )
    op.create_index(
        "runtime_invocation_dispatch", "runtime_invocations", ["status", "lease_until"]
    )


def downgrade():
    for name in (
        "runtime_turns",
        "runtime_confirmations",
        "runtime_invocations",
        "runtime_conversations",
    ):
        op.drop_table(name)

"""Private customer verification and prepaid AI accounting."""

import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "customer_onboarding",
        sa.Column(
            "customer_id",
            sa.String(64),
            sa.ForeignKey("customers.id"),
            primary_key=True,
        ),
        sa.Column("profile", sa.Text(), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("review_due_at", sa.Float()),
        sa.Column("updated_at", sa.Float(), nullable=False),
    )
    op.create_table(
        "customer_documents",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column(
            "customer_id", sa.String(64), sa.ForeignKey("customers.id"), nullable=False
        ),
        sa.Column("category", sa.String(64), nullable=False),
        sa.Column("content_type", sa.String(64), nullable=False),
        sa.Column("object_key", sa.String(128), nullable=False, unique=True),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("expires_at", sa.Float()),
        sa.Column("retention_until", sa.Float(), nullable=False),
        sa.Column("uploaded_by", sa.String(128), nullable=False),
        sa.Column("created_at", sa.Float(), nullable=False),
    )
    op.create_index(
        "ix_customer_documents_customer_id", "customer_documents", ["customer_id"]
    )
    op.create_table(
        "customer_review_events",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column(
            "customer_id", sa.String(64), sa.ForeignKey("customers.id"), nullable=False
        ),
        sa.Column("action", sa.String(64), nullable=False),
        sa.Column("actor", sa.String(128), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("created_at", sa.Float(), nullable=False),
    )
    op.create_index(
        "ix_customer_review_events_customer_id",
        "customer_review_events",
        ["customer_id"],
    )
    op.create_table(
        "customer_members",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column(
            "customer_id", sa.String(64), sa.ForeignKey("customers.id"), nullable=False
        ),
        sa.Column("email", sa.String(254), nullable=False, unique=True),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("identity", sa.String(512), unique=True),
        sa.Column("token_hash", sa.String(64), unique=True),
        sa.Column("created_at", sa.Float(), nullable=False),
    )
    op.create_index(
        "ix_customer_members_customer_id", "customer_members", ["customer_id"]
    )
    op.create_table(
        "ai_credit_wallets",
        sa.Column("actor", sa.String(128), primary_key=True),
        sa.Column(
            "customer_id", sa.String(64), sa.ForeignKey("customers.id"), nullable=False
        ),
        sa.Column("balance", sa.Integer(), nullable=False),
    )
    op.create_table(
        "ai_credit_requests",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column(
            "actor",
            sa.String(128),
            sa.ForeignKey("ai_credit_wallets.actor"),
            nullable=False,
        ),
        sa.Column("request_key", sa.String(128), nullable=False),
        sa.Column("reserved", sa.Integer(), nullable=False),
        sa.Column("charged", sa.Integer()),
        sa.Column("state", sa.String(24), nullable=False),
        sa.Column("rates", sa.Text(), nullable=False),
        sa.Column("usage", sa.Text()),
        sa.Column("created_at", sa.Float(), nullable=False),
    )
    op.create_index(
        "ai_credit_request_identity",
        "ai_credit_requests",
        ["actor", "request_key"],
        unique=True,
    )
    op.create_table(
        "ai_credit_ledger",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column(
            "actor",
            sa.String(128),
            sa.ForeignKey("ai_credit_wallets.actor"),
            nullable=False,
        ),
        sa.Column("action", sa.String(24), nullable=False),
        sa.Column("delta", sa.Integer(), nullable=False),
        sa.Column("request_id", sa.String(32), sa.ForeignKey("ai_credit_requests.id")),
        sa.Column("performed_by", sa.String(128), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("created_at", sa.Float(), nullable=False),
    )
    op.create_index("ix_ai_credit_ledger_actor", "ai_credit_ledger", ["actor"])


def downgrade():
    for name in (
        "ai_credit_ledger",
        "ai_credit_requests",
        "ai_credit_wallets",
        "customer_members",
        "customer_review_events",
        "customer_documents",
        "customer_onboarding",
    ):
        op.drop_table(name)

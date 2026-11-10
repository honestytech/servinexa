"""Add a durable one-use HTTP dispatch marker and approved integration fingerprint."""

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("runtime_invocations", sa.Column("dispatch_started_at", sa.Float()))
    op.add_column("runtime_invocations", sa.Column("integration_digest", sa.String(64)))


def downgrade():
    op.drop_column("runtime_invocations", "integration_digest")
    op.drop_column("runtime_invocations", "dispatch_started_at")

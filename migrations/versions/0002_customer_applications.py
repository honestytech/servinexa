"""Customer-owned applications; preserve the existing 4308 menu and sessions."""

import json
import time

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "customers",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("name", sa.String(120), nullable=False),
    )
    op.create_table(
        "ussd_applications",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column(
            "customer_id", sa.String(64), sa.ForeignKey("customers.id"), nullable=False
        ),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("short_code", sa.String(16), nullable=False, unique=True),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("created_at", sa.Float(), nullable=False),
        sa.Column("updated_at", sa.Float(), nullable=False),
    )
    connection = op.get_bind()
    config = connection.execute(
        sa.text("SELECT config FROM menu_versions ORDER BY version DESC LIMIT 1")
    ).scalar()
    name = json.loads(config)["name"] if config else "JobAlert"
    connection.execute(
        sa.text("INSERT INTO customers (id,name) VALUES ('default','My workspace')")
    )
    connection.execute(
        sa.text(
            "INSERT INTO ussd_applications "
            "(id,customer_id,name,short_code,description,status,created_at,updated_at) "
            "VALUES ('default','default',:name,'4308','','active',:now,:now)"
        ),
        {"name": name, "now": time.time()},
    )
    for table in ("menu_versions", "audit_events", "outbox_events"):
        with op.batch_alter_table(table) as batch:
            batch.add_column(
                sa.Column(
                    "application_id",
                    sa.String(32),
                    nullable=False,
                    server_default="default",
                )
            )
            batch.create_foreign_key(
                "fk_" + table + "_application",
                "ussd_applications",
                ["application_id"],
                ["id"],
            )


def downgrade():
    connection = op.get_bind()
    if connection.execute(
        sa.text("SELECT id FROM ussd_applications WHERE id <> 'default' LIMIT 1")
    ).first():
        raise RuntimeError("Cannot downgrade while additional USSD applications exist")
    for table in ("outbox_events", "audit_events", "menu_versions"):
        with op.batch_alter_table(table) as batch:
            batch.drop_constraint("fk_" + table + "_application", type_="foreignkey")
            batch.drop_column("application_id")
    op.drop_table("ussd_applications")
    op.drop_table("customers")

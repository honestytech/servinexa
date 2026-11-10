import os
import uuid
from pathlib import Path
from urllib.parse import quote

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.schema import CreateSchema, DropSchema

from ussd_app.infrastructure.store import metadata


@pytest.fixture(params=["sqlite", "postgresql"])
def migration_database(request, tmp_path, monkeypatch):
    administration = None
    schema = None
    if request.param == "sqlite":
        url = "sqlite+pysqlite:///" + str(tmp_path / "migration.sqlite3")
    else:
        base = os.environ.get("TEST_DATABASE_URL")
        if not base:
            pytest.skip("Isolated PostgreSQL URL not configured")
        administration = create_engine(base)
        schema = "test_migration_" + uuid.uuid4().hex
        with administration.begin() as db:
            db.execute(CreateSchema(schema))
        url = (
            base
            + ("&" if "?" in base else "?")
            + "options="
            + quote("-csearch_path=" + schema)
        )
    monkeypatch.setenv("DATABASE_URL", url)
    engine = create_engine(url)
    try:
        yield engine
    finally:
        engine.dispose()
        if administration is not None:
            with administration.begin() as db:
                db.execute(DropSchema(schema, cascade=True))
            administration.dispose()


def test_additive_upgrade_schema_parity_and_empty_local_downgrade(migration_database):
    root = Path(__file__).resolve().parents[1]
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("script_location", str(root / "migrations"))
    command.upgrade(config, "0003")
    with migration_database.begin() as db:
        db.execute(
            text(
                "INSERT INTO customers (id,name) VALUES ('retained','Retained fixture')"
            )
        )
    command.upgrade(config, "head")
    with migration_database.connect() as db:
        assert compare_metadata(MigrationContext.configure(db), metadata) == []
        assert (
            db.execute(
                text("SELECT name FROM customers WHERE id='retained'")
            ).scalar_one()
            == "Retained fixture"
        )
    command.downgrade(config, "0003")
    assert "runtime_invocations" not in inspect(migration_database).get_table_names()
    with migration_database.connect() as db:
        assert (
            db.execute(
                text("SELECT name FROM customers WHERE id='retained'")
            ).scalar_one()
            == "Retained fixture"
        )
    command.upgrade(config, "head")
    with migration_database.connect() as db:
        assert compare_metadata(MigrationContext.configure(db), metadata) == []

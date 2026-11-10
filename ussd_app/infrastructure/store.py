"""Relational storage: PostgreSQL for deployments, SQLite for local development."""

import hashlib
import json
import sqlite3
import time
import uuid
from contextlib import contextmanager
from functools import lru_cache
from pathlib import Path

from sqlalchemy import (
    Boolean,
    Column,
    Float,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    Text,
    case,
    create_engine,
    delete,
    event,
    func,
    insert,
    select,
    text,
    update,
)
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError

from ussd_app.domain.apps import DEFAULT_APPLICATION, DEFAULT_CUSTOMER
from ussd_app.domain.menu import MenuConfig
from ussd_app.infrastructure.credits import CreditStore
from ussd_app.infrastructure.credits import define_tables as define_credit_tables
from ussd_app.infrastructure.invocation_journal import (
    define_tables as define_invocation_tables,
)
from ussd_app.infrastructure.onboarding import (
    OnboardingStore,
    define_tables,
    require_approved,
)

metadata = MetaData()
customers = Table(
    "customers",
    metadata,
    Column("id", String(64), primary_key=True),
    Column("name", String(120), nullable=False),
)
invocation_tables = define_invocation_tables(metadata)
define_tables(metadata)
define_credit_tables(metadata)
applications = Table(
    "ussd_applications",
    metadata,
    Column("id", String(32), primary_key=True),
    Column("customer_id", ForeignKey("customers.id"), nullable=False),
    Column("name", String(120), nullable=False),
    Column("short_code", String(16), nullable=False, unique=True),
    Column("description", Text, nullable=False),
    Column("status", String(16), nullable=False),
    Column("created_at", Float, nullable=False),
    Column("updated_at", Float, nullable=False),
)
versions = Table(
    "menu_versions",
    metadata,
    Column("version", Integer, primary_key=True, autoincrement=True),
    Column("config", Text, nullable=False),
    Column("published_at", Float, nullable=False),
    Column("actor", String(128), nullable=False),
    Column(
        "application_id",
        ForeignKey("ussd_applications.id"),
        nullable=False,
        server_default=DEFAULT_APPLICATION,
    ),
)
sessions = Table(
    "sessions",
    metadata,
    Column("session_id", String(128), primary_key=True),
    Column("mobile_number", String(15), nullable=False),
    Column("menu_version", ForeignKey("menu_versions.version"), nullable=False),
    Column("node", String(64), nullable=False),
    Column("last_sequence", Integer, nullable=False),
    Column("ended", Boolean, nullable=False),
    Column("variables", Text, nullable=False),
    Column("updated_at", Float, nullable=False),
)
Index("sessions_expiration", sessions.c.updated_at)
responses = Table(
    "responses",
    metadata,
    Column(
        "session_id",
        ForeignKey("sessions.session_id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("sequence", Integer, primary_key=True),
    Column("request_digest", String(64), nullable=False),
    Column("response", Text, nullable=False),
)
drafts = Table(
    "menu_drafts",
    metadata,
    Column("id", String(32), primary_key=True),
    Column("base_version", ForeignKey("menu_versions.version"), nullable=False),
    Column("config", Text, nullable=False),
    Column("title", String(200), nullable=False),
    Column("created_by", String(128), nullable=False),
    Column("created_at", Float, nullable=False),
    Column("status", String(20), nullable=False),
)
audit = Table(
    "audit_events",
    metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("action", String(64), nullable=False),
    Column("actor", String(128), nullable=False),
    Column("version", ForeignKey("menu_versions.version"), nullable=True),
    Column("created_at", Float, nullable=False),
    Column(
        "application_id",
        ForeignKey("ussd_applications.id"),
        nullable=False,
        server_default=DEFAULT_APPLICATION,
    ),
)
claims = Table(
    "request_claims",
    metadata,
    Column(
        "session_id",
        ForeignKey("sessions.session_id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("sequence", Integer, primary_key=True),
    Column("digest", String(64), nullable=False),
    Column("owner", String(32), nullable=False),
    Column("lease_until", Float, nullable=False),
)
outbox = Table(
    "outbox_events",
    metadata,
    Column("id", String(32), primary_key=True),
    Column("request_key", String(128), nullable=False, unique=True),
    Column("payload", Text, nullable=False),
    Column("status", String(20), nullable=False),
    Column("attempts", Integer, nullable=False),
    Column("next_attempt_at", Float, nullable=False),
    Column("lease_until", Float, nullable=False),
    Column("last_error", String(128), nullable=True),
    Column(
        "application_id",
        ForeignKey("ussd_applications.id"),
        nullable=False,
        server_default=DEFAULT_APPLICATION,
    ),
)


class VersionConflict(Exception):
    pass


@lru_cache(maxsize=128)
def parsed_menu(serialized):
    return MenuConfig.model_validate_json(serialized)


class Transaction:
    def __init__(self, connection, cache=None, application_id=DEFAULT_APPLICATION):
        self.db = connection
        self.cache = cache
        self.application_id = application_id

    def application(self):
        return (
            self.db.execute(
                select(applications)
                .where(applications.c.id == self.application_id)
                .with_for_update(read=True)
            )
            .mappings()
            .one()
        )

    def latest_menu(self):
        return (
            self.db.execute(
                select(versions)
                .where(versions.c.application_id == self.application_id)
                .order_by(versions.c.version.desc())
                .limit(1),
            )
            .mappings()
            .first()
        )

    def menu(self, version):
        key = f"menu:{version}"
        serialized = self.cache.get(key) if self.cache else None
        if serialized is None:
            serialized = self.db.execute(
                select(versions.c.config).where(versions.c.version == version),
            ).scalar_one()
            if self.cache:
                self.cache.set(key, serialized)
        return parsed_menu(serialized)

    def record_audit(self, action, actor, version=None):
        self.db.execute(
            insert(audit).values(
                action=action,
                actor=actor,
                version=version,
                created_at=time.time(),
                application_id=self.application_id,
            )
        )

    def fail_claim(self, session_id, sequence, owner):
        self.db.execute(
            update(claims)
            .where(
                claims.c.session_id == session_id,
                claims.c.sequence == sequence,
                claims.c.owner == owner,
            )
            .values(lease_until=0)
        )

    def publish(self, config, expected_version, actor="admin"):
        current = self.latest_menu()
        if current and current["version"] != expected_version:
            raise VersionConflict(
                "Menu changed since you loaded it; reload before publishing"
            )
        if not current and expected_version != 0:
            raise VersionConflict("No published menu exists")
        if current:
            require_approved(self.db, self.application()["customer_id"])
        version = self.db.execute(
            insert(versions).values(
                config=config.model_dump_json(),
                published_at=time.time(),
                actor=actor,
                application_id=self.application_id,
            )
        ).inserted_primary_key[0]
        self.record_audit("menu.published", actor, version)
        return version

    def expire(self, cutoff):
        self.db.execute(delete(sessions).where(sessions.c.updated_at < cutoff))

    def session(self, session_id):
        return (
            self.db.execute(
                select(sessions).where(sessions.c.session_id == session_id),
            )
            .mappings()
            .first()
        )

    def cached(self, session_id, sequence):
        return (
            self.db.execute(
                select(responses).where(
                    responses.c.session_id == session_id,
                    responses.c.sequence == sequence,
                )
            )
            .mappings()
            .first()
        )

    def touch(self, session_id, now):
        self.db.execute(
            update(sessions)
            .where(sessions.c.session_id == session_id)
            .values(updated_at=now),
        )

    def save_session(
        self,
        session_id,
        phone,
        menu_version,
        node,
        sequence,
        ended,
        now,
        variables=None,
    ):
        values = {
            "node": node,
            "last_sequence": sequence,
            "ended": ended,
            "updated_at": now,
            "variables": json.dumps(variables or {}),
        }
        if self.session(session_id):
            self.db.execute(
                update(sessions)
                .where(
                    sessions.c.session_id == session_id,
                )
                .values(**values)
            )
        else:
            self.db.execute(
                insert(sessions).values(
                    session_id=session_id,
                    mobile_number=phone,
                    menu_version=menu_version,
                    **values,
                )
            )

    def save_response(self, session_id, sequence, digest, result):
        self.db.execute(
            insert(responses).values(
                session_id=session_id,
                sequence=sequence,
                request_digest=digest,
                response=json.dumps(result),
            )
        )

    def claim(self, session_id, sequence):
        return (
            self.db.execute(
                select(claims).where(
                    claims.c.session_id == session_id,
                    claims.c.sequence == sequence,
                )
            )
            .mappings()
            .first()
        )

    def replace_claim(self, session_id, sequence, digest, owner, now):
        self.db.execute(
            delete(claims).where(
                claims.c.session_id == session_id,
                claims.c.sequence == sequence,
            )
        )
        self.db.execute(
            insert(claims).values(
                session_id=session_id,
                sequence=sequence,
                digest=digest,
                owner=owner,
                lease_until=now + 300,
            )
        )

    def release_claim(self, session_id, sequence, owner):
        self.db.execute(
            delete(claims).where(
                claims.c.session_id == session_id,
                claims.c.sequence == sequence,
                claims.c.owner == owner,
            )
        )

    def enqueue(self, request_key, payload):
        self.db.execute(
            insert(outbox).values(
                id=uuid.uuid4().hex,
                request_key=request_key,
                payload=json.dumps(payload),
                status="pending",
                attempts=0,
                next_attempt_at=time.time(),
                lease_until=0,
                last_error=None,
                application_id=self.application_id,
            )
        )


class RelationalStore(OnboardingStore, CreditStore):
    def __init__(self, database, seed_menu, cache=None):
        value = str(database)
        if "://" not in value:
            path = Path(value).resolve()
            path.parent.mkdir(parents=True, exist_ok=True)
            value = "sqlite+pysqlite:///" + str(path)
        self.kind = "postgresql" if value.startswith("postgresql") else "sqlite"
        if self.kind == "sqlite":
            Path(make_url(value).database).resolve().parent.mkdir(
                parents=True, exist_ok=True
            )
        self.cache = cache
        options = {"pool_pre_ping": True}
        if self.kind == "sqlite":
            options["connect_args"] = {"check_same_thread": False, "timeout": 10}
        else:
            options.update(pool_size=20, max_overflow=20, pool_timeout=10)
        self.engine = create_engine(value, **options)
        if self.kind == "sqlite":

            @event.listens_for(self.engine, "connect")
            def sqlite_pragmas(connection, record):
                connection.execute("PRAGMA foreign_keys=ON")
                deadline = time.monotonic() + 10
                while True:
                    try:
                        if (
                            connection.execute("PRAGMA journal_mode").fetchone()[0]
                            != "wal"
                        ):
                            connection.execute("PRAGMA journal_mode=WAL")
                        break
                    except sqlite3.OperationalError as exc:
                        if "locked" not in str(exc) or time.monotonic() >= deadline:
                            raise
                        time.sleep(0.05)

        with self.engine.connect() as connection:
            if self.kind == "sqlite":
                connection.exec_driver_sql("BEGIN IMMEDIATE")
            else:
                connection.begin()
                connection.execute(
                    text("SELECT pg_advisory_xact_lock(:key)"), {"key": 873451902}
                )
            metadata.create_all(connection)
            connection.commit()
        with self.transaction("publication:" + DEFAULT_APPLICATION) as tx:
            if (
                tx.db.execute(
                    select(customers.c.id).where(customers.c.id == DEFAULT_CUSTOMER)
                ).first()
                is None
            ):
                tx.db.execute(
                    insert(customers).values(id=DEFAULT_CUSTOMER, name="My workspace")
                )
            if (
                tx.db.execute(
                    select(applications.c.id).where(
                        applications.c.id == DEFAULT_APPLICATION
                    )
                ).first()
                is None
            ):
                tx.db.execute(
                    insert(applications).values(
                        id=DEFAULT_APPLICATION,
                        customer_id=DEFAULT_CUSTOMER,
                        name=seed_menu.name,
                        short_code="4308",
                        description="",
                        status="active",
                        created_at=time.time(),
                        updated_at=time.time(),
                    )
                )
            if tx.latest_menu() is None:
                tx.publish(seed_menu, 0, "bootstrap")

    @contextmanager
    def transaction(self, lock_key=None, application_id=DEFAULT_APPLICATION):
        with self.engine.connect() as connection:
            if self.kind == "sqlite":
                connection.exec_driver_sql("BEGIN IMMEDIATE")
            else:
                connection.begin()
                if lock_key is not None:
                    lock_id = int.from_bytes(
                        hashlib.sha256(lock_key.encode()).digest()[:8],
                        "big",
                        signed=True,
                    )
                    connection.execute(
                        text("SELECT pg_advisory_xact_lock(:key)"), {"key": lock_id}
                    )
            try:
                yield Transaction(connection, self.cache, application_id)
                connection.commit()
            except Exception:
                connection.rollback()
                raise

    def current_menu(self, application_id=DEFAULT_APPLICATION):
        with self.engine.connect() as connection:
            row = Transaction(connection, application_id=application_id).latest_menu()
            if row is None:
                raise KeyError("Publication not found")
            return {"version": row["version"], "menu": json.loads(row["config"])}

    def menu_version(self, version, application_id=DEFAULT_APPLICATION):
        with self.engine.connect() as connection:
            row = (
                connection.execute(
                    select(versions).where(
                        versions.c.version == version,
                        versions.c.application_id == application_id,
                    ),
                )
                .mappings()
                .first()
            )
            return (
                {"version": version, "menu": json.loads(row["config"])} if row else None
            )

    def publish(
        self,
        config,
        expected_version,
        actor="admin",
        application_id=DEFAULT_APPLICATION,
    ):
        with self.transaction("publication:" + application_id, application_id) as tx:
            return tx.publish(config, expected_version, actor)

    def record_page(
        self, kind, limit, offset, sort, order, application_id=DEFAULT_APPLICATION
    ):
        if kind == "drafts":
            query = (
                select(drafts)
                .join(versions, drafts.c.base_version == versions.c.version)
                .where(versions.c.application_id == application_id)
            )
            columns = {
                key: drafts.c[key]
                for key in (
                    "title",
                    "base_version",
                    "created_by",
                    "created_at",
                    "status",
                )
            }
            identifier = drafts.c.id
        elif kind == "versions":
            query = select(
                versions.c.version, versions.c.published_at, versions.c.actor
            ).where(versions.c.application_id == application_id)
            columns = {
                key: versions.c[key] for key in ("version", "published_at", "actor")
            }
            identifier = versions.c.version
        elif kind == "audit":
            query = select(audit).where(audit.c.application_id == application_id)
            columns = {
                key: audit.c[key]
                for key in ("id", "action", "actor", "version", "created_at")
            }
            identifier = audit.c.id
        elif kind == "outbox":
            columns = {
                key: outbox.c[key]
                for key in ("id", "status", "attempts", "next_attempt_at", "last_error")
            }
            query = select(*columns.values()).where(
                outbox.c.application_id == application_id
            )
            columns["next_attempt_at"] = case(
                (outbox.c.status == "pending", outbox.c.next_attempt_at),
                else_=None,
            )
            identifier = outbox.c.id
        else:
            raise ValueError("Unsupported record table")
        if sort not in columns or order not in ("asc", "desc"):
            raise ValueError("Unsupported sort column or direction")
        column = columns[sort]
        if isinstance(column.type, (String, Text)):
            column = func.lower(column)
        ordering = column.asc() if order == "asc" else column.desc()
        tie = identifier.asc() if order == "asc" else identifier.desc()
        with self.engine.connect() as connection:
            total = connection.execute(
                select(func.count()).select_from(query.subquery())
            ).scalar_one()
            rows = (
                connection.execute(
                    query.order_by(ordering.nulls_last(), tie)
                    .limit(limit)
                    .offset(offset)
                )
                .mappings()
                .all()
            )
            return {
                "items": [
                    self._draft_record(row) if kind == "drafts" else dict(row)
                    for row in rows
                ],
                "total": total,
                "limit": limit,
                "offset": offset,
            }

    def history(self, application_id=DEFAULT_APPLICATION):
        with self.engine.connect() as connection:
            rows = (
                connection.execute(
                    select(
                        versions.c.version,
                        versions.c.published_at,
                        versions.c.actor,
                    )
                    .where(versions.c.application_id == application_id)
                    .order_by(versions.c.version.desc())
                    .limit(50)
                )
                .mappings()
                .all()
            )
            return [dict(row) for row in rows]

    def audit_history(self, application_id=DEFAULT_APPLICATION):
        with self.engine.connect() as connection:
            return [
                dict(row)
                for row in connection.execute(
                    select(audit)
                    .where(audit.c.application_id == application_id)
                    .order_by(audit.c.id.desc())
                    .limit(100),
                ).mappings()
            ]

    def create_draft(
        self,
        config,
        version,
        title,
        actor,
        source="editor",
        application_id=DEFAULT_APPLICATION,
    ):
        draft_id = uuid.uuid4().hex
        with self.transaction("publication:" + application_id, application_id) as tx:
            if tx.latest_menu()["version"] != version:
                raise VersionConflict(
                    "Draft is based on an outdated publication; reload first"
                )
            tx.db.execute(
                insert(drafts).values(
                    id=draft_id,
                    base_version=version,
                    config=config.model_dump_json(),
                    title=title,
                    created_by=actor,
                    created_at=time.time(),
                    status="draft",
                )
            )
            tx.record_audit("draft.created." + source, actor, version)
        return self.draft(draft_id, application_id)

    def draft(self, draft_id, application_id=DEFAULT_APPLICATION):
        with self.engine.connect() as connection:
            row = (
                connection.execute(
                    select(drafts)
                    .join(versions, drafts.c.base_version == versions.c.version)
                    .where(
                        drafts.c.id == draft_id,
                        versions.c.application_id == application_id,
                    ),
                )
                .mappings()
                .first()
            )
            return self._draft_record(row) if row else None

    @staticmethod
    def _draft_record(row):
        result = dict(row)
        result["menu"] = json.loads(result.pop("config"))
        return result

    def draft_history(self, application_id=DEFAULT_APPLICATION):
        with self.engine.connect() as connection:
            return [
                self._draft_record(row)
                for row in connection.execute(
                    select(drafts)
                    .join(versions, drafts.c.base_version == versions.c.version)
                    .where(versions.c.application_id == application_id)
                    .order_by(drafts.c.created_at.desc())
                    .limit(50),
                ).mappings()
            ]

    def publish_draft(self, draft_id, actor, application_id=DEFAULT_APPLICATION):
        with self.transaction("publication:" + application_id, application_id) as tx:
            row = (
                tx.db.execute(
                    select(drafts)
                    .join(versions, drafts.c.base_version == versions.c.version)
                    .where(
                        drafts.c.id == draft_id,
                        versions.c.application_id == application_id,
                    ),
                )
                .mappings()
                .first()
            )
            if row is None:
                raise KeyError("Draft not found")
            if row["status"] != "draft":
                raise VersionConflict("Draft is already published")
            menu = MenuConfig.model_validate_json(row["config"])
            version = tx.publish(menu, row["base_version"], actor)
            tx.db.execute(
                update(drafts).where(drafts.c.id == draft_id).values(status="published")
            )
            return {"version": version, "menu": menu.model_dump()}

    def delete_draft(self, draft_id, actor, application_id=DEFAULT_APPLICATION):
        with self.transaction("publication:" + application_id, application_id) as tx:
            row = (
                tx.db.execute(
                    select(drafts)
                    .join(versions, drafts.c.base_version == versions.c.version)
                    .where(
                        drafts.c.id == draft_id,
                        versions.c.application_id == application_id,
                    )
                )
                .mappings()
                .first()
            )
            if row is None:
                raise KeyError("Draft not found")
            if row["status"] != "draft":
                raise VersionConflict("Published drafts cannot be deleted")
            tx.db.execute(delete(drafts).where(drafts.c.id == draft_id))
            tx.record_audit("draft.deleted", actor, row["base_version"])
            return {"deleted": draft_id}

    def active_sessions(self, cutoff, application_id=DEFAULT_APPLICATION):
        with self.engine.connect() as connection:
            return connection.execute(
                select(func.count())
                .select_from(
                    sessions.join(
                        versions, sessions.c.menu_version == versions.c.version
                    )
                )
                .where(
                    sessions.c.ended.is_(False),
                    sessions.c.updated_at >= cutoff,
                    versions.c.application_id == application_id,
                )
            ).scalar_one()

    def ready(self):
        with self.engine.connect() as connection:
            connection.execute(select(versions.c.version).limit(1)).first()

    def claim_delivery(self, now):
        with self.transaction("outbox-claim") as tx:
            row = (
                tx.db.execute(
                    select(outbox)
                    .where(
                        outbox.c.status.in_(("pending", "running")),
                        outbox.c.next_attempt_at <= now,
                        outbox.c.lease_until < now,
                    )
                    .order_by(outbox.c.next_attempt_at)
                    .limit(1)
                )
                .mappings()
                .first()
            )
            if row is None:
                return None
            application = (
                tx.db.execute(
                    select(applications).where(
                        applications.c.id == row["application_id"]
                    )
                )
                .mappings()
                .one()
            )
            if not self.customer_is_approved(application["customer_id"], now):
                tx.db.execute(
                    update(outbox)
                    .where(outbox.c.id == row["id"])
                    .values(
                        next_attempt_at=now + 60,
                        lease_until=0,
                    )
                )
                return None
            values = dict(row)
            values.update(
                status="running", attempts=row["attempts"] + 1, lease_until=now + 120
            )
            tx.db.execute(
                update(outbox)
                .where(outbox.c.id == row["id"])
                .values(
                    status=values["status"],
                    attempts=values["attempts"],
                    lease_until=values["lease_until"],
                )
            )
            return values

    def finish_delivery(self, event_id, error=None, now=None):
        now = time.time() if now is None else now
        with self.transaction("outbox:" + event_id) as tx:
            row = (
                tx.db.execute(
                    select(outbox).where(outbox.c.id == event_id),
                )
                .mappings()
                .one()
            )
            status = (
                "succeeded"
                if error is None
                else ("dead" if row["attempts"] >= 5 else "pending")
            )
            tx.db.execute(
                update(outbox)
                .where(outbox.c.id == event_id)
                .values(
                    status=status,
                    lease_until=0,
                    last_error=error,
                    next_attempt_at=now + min(60, 2 ** row["attempts"]),
                )
            )

    def delivery_history(self, application_id=DEFAULT_APPLICATION):
        with self.engine.connect() as connection:
            return [
                dict(row)
                for row in connection.execute(
                    select(
                        outbox.c.id,
                        outbox.c.status,
                        outbox.c.attempts,
                        outbox.c.next_attempt_at,
                        outbox.c.last_error,
                    )
                    .where(outbox.c.application_id == application_id)
                    .order_by(outbox.c.next_attempt_at.desc())
                    .limit(100)
                ).mappings()
            ]

    def retry_delivery(self, event_id, application_id=DEFAULT_APPLICATION):
        with self.transaction("outbox:" + event_id) as tx:
            row = (
                tx.db.execute(
                    select(outbox).where(
                        outbox.c.id == event_id,
                        outbox.c.application_id == application_id,
                    )
                )
                .mappings()
                .first()
            )
            if row is None:
                raise KeyError("Delivery not found")
            if row["status"] != "dead":
                raise VersionConflict("Only dead-letter deliveries can be retried")
            tx.db.execute(
                update(outbox)
                .where(outbox.c.id == event_id)
                .values(
                    status="pending",
                    attempts=0,
                    next_attempt_at=time.time(),
                    lease_until=0,
                )
            )

    def register_customer(self, customer_id, name):
        with self.transaction("customer:" + customer_id) as tx:
            row = tx.db.execute(
                select(customers).where(customers.c.id == customer_id)
            ).first()
            if row is None:
                tx.db.execute(insert(customers).values(id=customer_id, name=name))
            elif (
                tx.db.execute(
                    select(metadata.tables["customer_onboarding"].c.customer_id).where(
                        metadata.tables["customer_onboarding"].c.customer_id
                        == customer_id
                    )
                ).first()
                is None
            ):
                tx.db.execute(
                    update(customers)
                    .where(customers.c.id == customer_id)
                    .values(name=name)
                )

    def customer(self, customer_id):
        with self.engine.connect() as connection:
            row = (
                connection.execute(
                    select(customers).where(customers.c.id == customer_id)
                )
                .mappings()
                .first()
            )
            return dict(row) if row else None

    def application(self, application_id, customer_id=None):
        with self.engine.connect() as connection:
            query = select(applications).where(applications.c.id == application_id)
            if customer_id is not None:
                query = query.where(applications.c.customer_id == customer_id)
            row = connection.execute(query).mappings().first()
            return dict(row) if row else None

    def application_for_code(self, short_code):
        with self.engine.connect() as connection:
            row = (
                connection.execute(
                    select(applications).where(applications.c.short_code == short_code)
                )
                .mappings()
                .first()
            )
            return dict(row) if row else None

    def application_history(self, customer_id):
        with self.engine.connect() as connection:
            rows = connection.execute(
                select(
                    applications,
                    func.max(versions.c.version).label("published_version"),
                )
                .outerjoin(versions, applications.c.id == versions.c.application_id)
                .where(applications.c.customer_id == customer_id)
                .group_by(*applications.c)
                .order_by(applications.c.created_at)
            ).mappings()
            return [dict(row) for row in rows]

    def create_application(self, customer_id, values, actor):
        application_id = uuid.uuid4().hex
        try:
            with self.transaction("customer:" + customer_id, application_id) as tx:
                menu = values.menu
                if values.template_application_id is not None:
                    source = tx.db.execute(
                        select(applications.c.id).where(
                            applications.c.id == values.template_application_id,
                            applications.c.customer_id == customer_id,
                        )
                    ).first()
                    if source is None:
                        raise KeyError("Template not found")
                    menu = (
                        Transaction(
                            tx.db, application_id=values.template_application_id
                        )
                        .menu(
                            Transaction(
                                tx.db, application_id=values.template_application_id
                            ).latest_menu()["version"]
                        )
                        .model_copy(deep=True)
                    )
                menu = menu.model_copy(update={"name": values.name}, deep=True)
                tx.db.execute(
                    insert(applications).values(
                        id=application_id,
                        customer_id=customer_id,
                        name=values.name,
                        short_code=values.short_code,
                        description=values.description,
                        status="draft",
                        created_at=time.time(),
                        updated_at=time.time(),
                    )
                )
                tx.publish(menu, 0, actor)
        except IntegrityError:
            raise VersionConflict("Short code is already assigned") from None
        result = self.application(application_id, customer_id)
        result["published_version"] = self.current_menu(application_id)["version"]
        return result

    def update_application(self, application_id, customer_id, values, actor):
        with self.transaction("publication:" + application_id, application_id) as tx:
            row = tx.db.execute(
                select(applications).where(
                    applications.c.id == application_id,
                    applications.c.customer_id == customer_id,
                )
            ).first()
            if row is None:
                raise KeyError("Application not found")
            if values.status == "active" and tx.latest_menu() is None:
                raise VersionConflict("Publish a valid menu before activating")
            if values.status == "active":
                require_approved(tx.db, customer_id)
            tx.db.execute(
                update(applications)
                .where(applications.c.id == application_id)
                .values(
                    **values.model_dump(exclude_unset=True),
                    updated_at=time.time(),
                )
            )
            tx.record_audit("application.updated", actor, tx.latest_menu()["version"])
        result = self.application(application_id, customer_id)
        result["published_version"] = self.current_menu(application_id)["version"]
        return result

    def close(self):
        self.engine.dispose()

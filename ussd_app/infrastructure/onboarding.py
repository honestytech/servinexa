"""Tenant-scoped verification, memberships and decision history."""

import hashlib
import json
import os
import secrets
import time
import uuid

from sqlalchemy import (
    Column,
    Float,
    ForeignKey,
    Integer,
    String,
    Table,
    Text,
    delete,
    func,
    insert,
    or_,
    select,
    update,
)

from ussd_app.domain.onboarding import Profile


class OnboardingConflict(ValueError):
    pass


class ApprovalRequired(PermissionError):
    pass


def define_tables(metadata):
    global cases, documents, events, members
    cases = Table(
        "customer_onboarding",
        metadata,
        Column("customer_id", ForeignKey("customers.id"), primary_key=True),
        Column("profile", Text, nullable=False),
        Column("status", String(24), nullable=False),
        Column("revision", Integer, nullable=False),
        Column("review_due_at", Float),
        Column("updated_at", Float, nullable=False),
    )
    documents = Table(
        "customer_documents",
        metadata,
        Column("id", String(32), primary_key=True),
        Column("customer_id", ForeignKey("customers.id"), nullable=False, index=True),
        Column("category", String(64), nullable=False),
        Column("content_type", String(64), nullable=False),
        Column("object_key", String(128), nullable=False, unique=True),
        Column("size", Integer, nullable=False),
        Column("sha256", String(64), nullable=False),
        Column("expires_at", Float),
        Column("retention_until", Float, nullable=False),
        Column("uploaded_by", String(128), nullable=False),
        Column("created_at", Float, nullable=False),
    )
    events = Table(
        "customer_review_events",
        metadata,
        Column("id", String(32), primary_key=True),
        Column("customer_id", ForeignKey("customers.id"), nullable=False, index=True),
        Column("action", String(64), nullable=False),
        Column("actor", String(128), nullable=False),
        Column("reason", Text, nullable=False),
        Column("created_at", Float, nullable=False),
    )
    members = Table(
        "customer_members",
        metadata,
        Column("id", String(32), primary_key=True),
        Column("customer_id", ForeignKey("customers.id"), nullable=False, index=True),
        Column("email", String(254), nullable=False, unique=True),
        Column("role", String(16), nullable=False),
        Column("identity", String(512), unique=True),
        Column("token_hash", String(64), unique=True),
        Column("created_at", Float, nullable=False),
    )


def approved(db, customer_id, now=None):
    record = (
        db.execute(select(cases).where(cases.c.customer_id == customer_id))
        .mappings()
        .first()
    )
    if record is None:
        # Pre-onboarding deployment-managed customers retain their existing access.
        return True
    now = time.time() if now is None else now
    if record["status"] != "approved" or not record["review_due_at"]:
        return False
    if record["review_due_at"] <= now:
        return False
    return (
        db.execute(
            select(documents.c.id)
            .where(
                documents.c.customer_id == customer_id,
                or_(documents.c.expires_at <= now, documents.c.retention_until <= now),
            )
            .limit(1)
        ).first()
        is None
    )


def require_approved(db, customer_id):
    if not approved(db, customer_id):
        raise ApprovalRequired("Customer verification approval is required")


def record_event(db, customer_id, action, actor, reason=""):
    db.execute(
        insert(events).values(
            id=uuid.uuid4().hex,
            customer_id=customer_id,
            action=action,
            actor=actor[:128],
            reason=reason,
            created_at=time.time(),
        )
    )


def checked_case(db, customer_id, revision=None, editable=False):
    record = (
        db.execute(select(cases).where(cases.c.customer_id == customer_id))
        .mappings()
        .first()
    )
    if record is None:
        raise KeyError("Onboarding not found")
    if revision is not None and record["revision"] != revision:
        raise OnboardingConflict("Onboarding changed. Refresh before continuing.")
    if editable and record["status"] not in (
        "draft",
        "needs_information",
        "approved",
        "rejected",
        "suspended",
    ):
        raise OnboardingConflict("The submission is locked while being reviewed")
    return record


def change_case(db, customer_id, record, **values):
    db.execute(
        update(cases)
        .where(cases.c.customer_id == customer_id)
        .values(
            revision=record["revision"] + 1,
            updated_at=time.time(),
            **values,
        )
    )


class OnboardingStore:
    def audit_document_access(self, customer_id, actor):
        with self.transaction("customer:" + customer_id) as tx:
            record_event(tx.db, customer_id, "document.downloaded", actor)

    def customer_is_approved(self, customer_id, now=None):
        with self.engine.connect() as db:
            return approved(db, customer_id, now)

    def onboarding(self, customer_id):
        with self.engine.connect() as db:
            row = (
                db.execute(select(cases).where(cases.c.customer_id == customer_id))
                .mappings()
                .first()
            )
            if row is None:
                return None
            result = dict(row)
            result["profile"] = json.loads(row["profile"])
            result["production_allowed"] = approved(db, customer_id)
            result["documents"] = [
                {key: value for key, value in dict(doc).items() if key != "object_key"}
                for doc in db.execute(
                    select(documents)
                    .where(documents.c.customer_id == customer_id)
                    .order_by(documents.c.created_at.desc())
                ).mappings()
            ]
            result["events"] = [
                dict(event)
                for event in db.execute(
                    select(events)
                    .where(events.c.customer_id == customer_id)
                    .order_by(events.c.created_at.desc())
                ).mappings()
            ]
            result["members"] = [
                {key: row[key] for key in ("id", "email", "role")}
                for row in db.execute(
                    select(members).where(members.c.customer_id == customer_id)
                ).mappings()
            ]
            return result

    def onboarding_list(self, limit=50, offset=0):
        with self.engine.connect() as db:
            customers = cases.metadata.tables["customers"]
            return [
                {
                    "customer_id": row["customer_id"],
                    "name": row["name"],
                    "country": json.loads(row["profile"])["country"]
                    if row["profile"]
                    else "",
                    "status": row["status"] or "approved",
                    "revision": row["revision"],
                    "legacy": row["status"] is None,
                    "review_due_at": row["review_due_at"],
                    "updated_at": row["updated_at"],
                }
                for row in db.execute(
                    select(
                        customers.c.id.label("customer_id"),
                        customers.c.name,
                        cases.c.profile,
                        cases.c.status,
                        cases.c.revision,
                        cases.c.review_due_at,
                        cases.c.updated_at,
                    )
                    .select_from(customers.outerjoin(cases))
                    .order_by(cases.c.updated_at.desc(), customers.c.id)
                    .limit(limit)
                    .offset(offset)
                ).mappings()
            ]

    def create_customer(self, profile, actor, development=False):
        customer_id = "customer_" + uuid.uuid4().hex
        with self.transaction("customer:" + customer_id) as tx:
            customer_table = cases.metadata.tables["customers"]
            tx.db.execute(
                insert(customer_table).values(
                    id=customer_id,
                    name=profile.name,
                )
            )
            tx.db.execute(
                insert(cases).values(
                    customer_id=customer_id,
                    profile=profile.model_dump_json(),
                    status="draft",
                    revision=1,
                    updated_at=time.time(),
                )
            )
            invitation = self._invite(
                tx.db,
                customer_id,
                profile.representative_email,
                "admin",
                development,
            )
            record_event(tx.db, customer_id, "customer.created", actor)
        return {"customer": self.onboarding(customer_id), "invitation": invitation}

    def _invite(self, db, customer_id, email, role, development):
        email = email.lower()
        if db.execute(select(members.c.id).where(members.c.email == email)).first():
            raise OnboardingConflict("This email already belongs to a customer")
        token = secrets.token_urlsafe(32) if development else None
        member_id = uuid.uuid4().hex
        db.execute(
            insert(members).values(
                id=member_id,
                customer_id=customer_id,
                email=email,
                role=role,
                token_hash=hashlib.sha256(token.encode()).hexdigest()
                if token
                else None,
                created_at=time.time(),
            )
        )
        return {"id": member_id, "email": email, "role": role, "token": token}

    def invite_member(self, customer_id, email, role, actor, development=False):
        with self.transaction("customer:" + customer_id) as tx:
            if (
                tx.db.execute(
                    select(cases.metadata.tables["customers"].c.id).where(
                        cases.metadata.tables["customers"].c.id == customer_id
                    )
                ).first()
                is None
            ):
                raise KeyError("Customer not found")
            require_approved(tx.db, customer_id)
            result = self._invite(tx.db, customer_id, email, role, development)
            record_event(tx.db, customer_id, "member.invited", actor)
        return result

    def customer_members(self, customer_id):
        with self.engine.connect() as db:
            return [
                {"id": row["id"], "email": row["email"], "role": row["role"]}
                for row in db.execute(
                    select(members).where(members.c.customer_id == customer_id)
                ).mappings()
            ]

    def expired_documents(self, now):
        with self.engine.connect() as db:
            return [
                dict(row)
                for row in db.execute(
                    select(documents)
                    .where(documents.c.retention_until <= now)
                    .limit(100)
                ).mappings()
            ]

    def purge_document(self, customer_id, document_id):
        with self.transaction("customer:" + customer_id) as tx:
            row = checked_case(tx.db, customer_id)
            tx.db.execute(
                delete(documents).where(
                    documents.c.customer_id == customer_id,
                    documents.c.id == document_id,
                    documents.c.retention_until <= time.time(),
                )
            )
            change_case(
                tx.db,
                customer_id,
                row,
                status="needs_information",
                review_due_at=None,
            )
            record_event(
                tx.db, customer_id, "document.retention_deleted", "retention-worker"
            )

    def member_for_token(self, token):
        with self.engine.connect() as db:
            row = (
                db.execute(
                    select(members).where(
                        members.c.token_hash
                        == hashlib.sha256(token.encode()).hexdigest()
                    )
                )
                .mappings()
                .first()
            )
            return dict(row) if row else None

    def member_for_identity(self, issuer, subject, email):
        identity = issuer + "|" + subject
        with self.transaction(
            "identity:" + hashlib.sha256(identity.encode()).hexdigest()
        ) as tx:
            row = (
                tx.db.execute(select(members).where(members.c.identity == identity))
                .mappings()
                .first()
            )
            if row:
                return dict(row)
            row = (
                tx.db.execute(
                    select(members).where(
                        members.c.email == email.lower(),
                        members.c.identity.is_(None),
                    )
                )
                .mappings()
                .first()
            )
            if row is None:
                return None
            tx.db.execute(
                update(members)
                .where(members.c.id == row["id"])
                .values(
                    identity=identity,
                    token_hash=None,
                )
            )
            return dict(row)

    def save_profile(self, customer_id, values, actor):
        with self.transaction("customer:" + customer_id) as tx:
            row = checked_case(tx.db, customer_id, values.revision, editable=True)
            profile = Profile.model_validate(values.model_dump(exclude={"revision"}))
            change_case(
                tx.db,
                customer_id,
                row,
                profile=profile.model_dump_json(),
                status="draft",
                review_due_at=None,
            )
            tx.db.execute(
                update(cases.metadata.tables["customers"])
                .where(cases.metadata.tables["customers"].c.id == customer_id)
                .values(name=profile.name)
            )
            record_event(tx.db, customer_id, "profile.updated", actor)
        return self.onboarding(customer_id)

    def add_document(self, customer_id, revision, metadata, actor):
        with self.transaction("customer:" + customer_id) as tx:
            row = checked_case(tx.db, customer_id, revision, editable=True)
            count = tx.db.execute(
                select(func.count())
                .select_from(documents)
                .where(documents.c.customer_id == customer_id)
            ).scalar_one()
            if count >= int(os.environ.get("MAX_DOCUMENTS_PER_CUSTOMER", "20")):
                raise OnboardingConflict(
                    "Document limit reached. Delete an old document first."
                )
            tx.db.execute(
                insert(documents).values(
                    **metadata,
                    customer_id=customer_id,
                    uploaded_by=actor[:128],
                    created_at=time.time(),
                )
            )
            change_case(tx.db, customer_id, row, status="draft", review_due_at=None)
            record_event(tx.db, customer_id, "document.uploaded", actor)
        return self.onboarding(customer_id)

    def document(self, customer_id, document_id):
        with self.engine.connect() as db:
            row = (
                db.execute(
                    select(documents).where(
                        documents.c.customer_id == customer_id,
                        documents.c.id == document_id,
                    )
                )
                .mappings()
                .first()
            )
            if row is None:
                raise KeyError("Document not found")
            return dict(row)

    def delete_document(self, customer_id, document_id, revision, actor):
        with self.transaction("customer:" + customer_id) as tx:
            row = checked_case(tx.db, customer_id, revision, editable=True)
            document = (
                tx.db.execute(
                    select(documents).where(
                        documents.c.customer_id == customer_id,
                        documents.c.id == document_id,
                    )
                )
                .mappings()
                .first()
            )
            if document is None:
                raise KeyError("Document not found")
            tx.db.execute(delete(documents).where(documents.c.id == document_id))
            change_case(
                tx.db,
                customer_id,
                row,
                status="needs_information",
                review_due_at=None,
            )
            record_event(tx.db, customer_id, "document.deleted", actor)
            return dict(document)

    def submit_onboarding(self, customer_id, revision, requirements, actor):
        with self.transaction("customer:" + customer_id) as tx:
            row = checked_case(tx.db, customer_id, revision, editable=True)
            self._validate_submission(tx.db, customer_id, row, requirements)
            change_case(tx.db, customer_id, row, status="submitted", review_due_at=None)
            record_event(tx.db, customer_id, "onboarding.submitted", actor)
        return self.onboarding(customer_id)

    def _validate_submission(self, db, customer_id, row, requirements):
        profile = json.loads(row["profile"])
        if any(
            not profile.get(key, "").strip()
            for key in (
                "registration_number",
                "business_address",
                "representative_name",
                "service_description",
            )
        ):
            raise OnboardingConflict("Complete all business profile fields")
        available = {
            doc["category"]
            for doc in db.execute(
                select(documents).where(documents.c.customer_id == customer_id)
            ).mappings()
            if (doc["expires_at"] is None or doc["expires_at"] > time.time())
            and doc["retention_until"] > time.time()
        }
        missing = [
            item["label"]
            for item in requirements
            if item["required"] and item["id"] not in available
        ]
        if missing:
            raise OnboardingConflict(
                "Required documents missing: " + ", ".join(missing)
            )

    def review_onboarding(self, customer_id, decision, requirements, actor):
        transitions = {
            "under_review": {"submitted"},
            "approved": {"under_review"},
            "needs_information": {"submitted", "under_review", "approved"},
            "rejected": {"under_review"},
            "suspended": {"approved"},
        }
        with self.transaction("customer:" + customer_id) as tx:
            row = checked_case(tx.db, customer_id, decision.revision)
            if row["status"] not in transitions[decision.status]:
                raise OnboardingConflict("Invalid verification status transition")
            due = None
            if decision.status == "approved":
                self._validate_submission(tx.db, customer_id, row, requirements)
                due = decision.review_due_at
                if due is None or due <= time.time():
                    raise OnboardingConflict("Approval requires a future review date")
                limits = [due, time.time() + 365 * 86400]
                for document in tx.db.execute(
                    select(documents).where(documents.c.customer_id == customer_id)
                ).mappings():
                    limits.append(document["retention_until"])
                    if document["expires_at"] is not None:
                        limits.append(document["expires_at"])
                due = min(limits)
                if due <= time.time():
                    raise OnboardingConflict("Remove expired documents before approval")
            change_case(
                tx.db,
                customer_id,
                row,
                status=decision.status,
                review_due_at=due,
            )
            record_event(
                tx.db,
                customer_id,
                "onboarding." + decision.status,
                actor,
                decision.reason.strip(),
            )
        return self.onboarding(customer_id)

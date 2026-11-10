"""Separate customer submission and platform-operator review route collections."""

import hashlib
import json
import math
import os
import time
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from ussd_app.api.admin import (
    AuthorizedRole,
    EditorRole,
    PublisherRole,
    body_as,
    storage_call,
)
from ussd_app.domain.onboarding import (
    CustomerCreate,
    Decision,
    Invitation,
    ProfileUpdate,
    Revision,
)
from ussd_app.infrastructure.documents import content_type

customer_router = APIRouter(prefix="/admin/api/onboarding")
operator_router = APIRouter(prefix="/admin/api/customers")


class Requirement(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=r"^[a-z][a-z0-9_]{0,63}$")
    label: str = Field(min_length=1, max_length=120)
    required: bool = True


class CreditGrant(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    actor: str = Field(min_length=1, max_length=128)
    credits: int = Field(ge=1, le=1000000, strict=True)
    reason: str = Field(min_length=1, max_length=2000)


def load_requirements():
    policy = json.loads(
        os.environ.get("ONBOARDING_DOCUMENT_REQUIREMENTS")
        or json.dumps(
            {
                "default": [
                    {"id": "business_registration", "label": "Business registration"},
                    {
                        "id": "representative_authorization",
                        "label": "Representative authorization",
                    },
                ],
            }
        )
    )
    if not isinstance(policy, dict) or "default" not in policy:
        raise ValueError("Document policy requires a default checklist")
    result = {}
    for country, items in policy.items():
        validated = [Requirement.model_validate(item).model_dump() for item in items]
        if len({item["id"] for item in validated}) != len(validated):
            raise ValueError("Document categories must be unique")
        result[country] = validated
    return result


def operator(role: AuthorizedRole):
    if role != "operator":
        raise HTTPException(403, "Platform operator permission required")
    return role


OperatorRole = Annotated[str, Depends(operator)]


async def case(request, customer_id):
    record = await storage_call(request.app.state.store.onboarding, customer_id)
    if record is None:
        customer = await storage_call(request.app.state.store.customer, customer_id)
        if customer is None:
            raise HTTPException(404, "Customer not found")
        return {
            "legacy": True,
            "customer_id": customer_id,
            "profile": {"name": customer["name"], "country": ""},
            "status": "approved",
            "production_allowed": True,
            "documents": [],
            "events": [],
            "requirements": [],
            "members": await storage_call(
                request.app.state.store.customer_members, customer_id
            )
            + [
                {
                    "id": "legacy:" + customer_id + ":" + role,
                    "email": "Deployment " + role,
                    "role": role,
                }
                for role in ("admin", "editor", "viewer")
            ],
        }
    record["requirements"] = request.app.state.document_requirements.get(
        record["profile"]["country"], request.app.state.document_requirements["default"]
    )
    return record


@customer_router.get("")
async def own_case(request: Request, role: AuthorizedRole):
    record = await storage_call(
        request.app.state.store.onboarding, request.state.customer_id
    )
    if record is None:
        return {"legacy": True, "status": "approved", "production_allowed": True}
    return await case(request, request.state.customer_id)


@customer_router.put("")
async def update_profile(request: Request, role: PublisherRole):
    values = await body_as(request, ProfileUpdate)
    await storage_call(
        request.app.state.store.save_profile,
        request.state.customer_id,
        values,
        request.state.actor,
    )
    return await case(request, request.state.customer_id)


@customer_router.post("/submit")
async def submit(request: Request, role: PublisherRole):
    values = await body_as(request, Revision)
    current = await case(request, request.state.customer_id)
    await storage_call(
        request.app.state.store.submit_onboarding,
        request.state.customer_id,
        values.revision,
        current["requirements"],
        request.state.actor,
    )
    return await case(request, request.state.customer_id)


@customer_router.post("/documents")
async def upload(
    request: Request,
    role: EditorRole,
    category: str,
    revision: int,
    expires_at: float | None = None,
):
    current = await case(request, request.state.customer_id)
    if category not in {item["id"] for item in current["requirements"]}:
        raise HTTPException(422, "Choose a configured document category")
    if expires_at is not None and (
        not math.isfinite(expires_at) or expires_at <= time.time()
    ):
        raise HTTPException(422, "Document expiry must be in the future")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 5 * 1024 * 1024:
            raise HTTPException(413, "Document exceeds 5 MB")
        body.extend(chunk)
    try:
        media_type = content_type(body)
    except ValueError as exc:
        raise HTTPException(415, str(exc)) from None
    document_id = uuid.uuid4().hex
    key = request.state.customer_id + "/" + document_id
    data = {
        "id": document_id,
        "category": category,
        "content_type": media_type,
        "size": len(body),
        "sha256": hashlib.sha256(body).hexdigest(),
        "object_key": key,
        "expires_at": expires_at,
        "retention_until": time.time()
        + request.app.state.document_retention_days * 86400,
    }
    await storage_call(request.app.state.documents.put, key, bytes(body))
    try:
        await storage_call(
            request.app.state.store.add_document,
            request.state.customer_id,
            revision,
            data,
            request.state.actor,
        )
    except HTTPException:
        await storage_call(request.app.state.documents.delete, key)
        raise
    return await case(request, request.state.customer_id)


async def download(request, customer_id, document_id):
    document = await storage_call(
        request.app.state.store.document, customer_id, document_id
    )
    if document["retention_until"] <= time.time():
        raise HTTPException(410, "Document retention period has ended")
    data = await storage_call(request.app.state.documents.get, document["object_key"])
    await storage_call(
        request.app.state.store.audit_document_access, customer_id, request.state.actor
    )
    extension = {"application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg"}[
        document["content_type"]
    ]
    return Response(
        data,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f'attachment; filename="{document_id}.{extension}"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@customer_router.get("/documents/{document_id}")
async def own_document(request: Request, document_id: str, role: AuthorizedRole):
    return await download(request, request.state.customer_id, document_id)


@customer_router.delete("/documents/{document_id}")
async def remove(
    request: Request,
    document_id: str,
    role: EditorRole,
    revision: int,
):
    document = await storage_call(
        request.app.state.store.delete_document,
        request.state.customer_id,
        document_id,
        revision,
        request.state.actor,
    )
    await storage_call(request.app.state.documents.delete, document["object_key"])
    return await case(request, request.state.customer_id)


@operator_router.get("")
async def customers(
    request: Request,
    role: OperatorRole,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    return {
        "items": await storage_call(
            request.app.state.store.onboarding_list, limit, offset
        )
    }


@operator_router.post("", status_code=201)
async def create(request: Request, role: OperatorRole):
    values = await body_as(request, CustomerCreate)
    result = await storage_call(
        request.app.state.store.create_customer,
        values,
        request.state.actor,
        request.app.state.development,
    )
    result["customer"] = await case(request, result["customer"]["customer_id"])
    return result


@operator_router.get("/{customer_id}")
async def customer(request: Request, customer_id: str, role: OperatorRole):
    return await case(request, customer_id)


@operator_router.post("/{customer_id}/review")
async def review(request: Request, customer_id: str, role: OperatorRole):
    values = await body_as(request, Decision)
    current = await case(request, customer_id)
    await storage_call(
        request.app.state.store.review_onboarding,
        customer_id,
        values,
        current["requirements"],
        request.state.actor,
    )
    return await case(request, customer_id)


@operator_router.get("/{customer_id}/documents/{document_id}")
async def reviewed_document(
    request: Request,
    customer_id: str,
    document_id: str,
    role: OperatorRole,
):
    return await download(request, customer_id, document_id)


@operator_router.post("/{customer_id}/members", status_code=201)
async def invite(request: Request, customer_id: str, role: OperatorRole):
    values = await body_as(request, Invitation)
    return await storage_call(
        request.app.state.store.invite_member,
        customer_id,
        values.email,
        values.role,
        request.state.actor,
        request.app.state.development,
    )


@operator_router.post("/{customer_id}/credits")
async def grant_credits(request: Request, customer_id: str, role: OperatorRole):
    values = await body_as(request, CreditGrant)
    if await storage_call(request.app.state.store.customer, customer_id) is None:
        raise HTTPException(404, "Customer not found")
    return {
        "balance": await storage_call(
            request.app.state.store.grant_credits,
            customer_id,
            values.actor,
            values.credits,
            request.state.actor,
            values.reason,
        )
    }


@operator_router.get("/{customer_id}/credits")
async def user_credits(
    request: Request,
    customer_id: str,
    actor: str,
    role: OperatorRole,
):
    return {
        "balance": await storage_call(
            request.app.state.store.credit_balance,
            customer_id,
            actor,
        ),
        "items": await storage_call(
            request.app.state.store.credit_history,
            customer_id,
            actor,
        ),
        "pending": await storage_call(
            request.app.state.store.pending_credit_requests,
            customer_id,
            actor,
        ),
    }


class Reconciliation(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    input_tokens: int = Field(ge=0, strict=True)
    output_tokens: int = Field(ge=0, strict=True)
    cached_tokens: int = Field(default=0, ge=0, strict=True)
    reason: str = Field(min_length=1, max_length=2000)


@operator_router.post("/{customer_id}/credits/{request_id}/reconcile")
async def reconcile(
    request: Request,
    customer_id: str,
    request_id: str,
    role: OperatorRole,
):
    values = await body_as(request, Reconciliation)
    if values.cached_tokens > values.input_tokens:
        raise HTTPException(422, "Cached tokens cannot exceed input tokens")
    return await storage_call(
        request.app.state.store.reconcile_credits,
        customer_id,
        request_id,
        values.model_dump(exclude={"reason"}),
        request.state.actor,
        values.reason,
    )

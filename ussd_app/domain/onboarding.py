"""Business verification inputs; requirements are deployment policy, not legal advice."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Status = Literal[
    "draft",
    "submitted",
    "under_review",
    "needs_information",
    "approved",
    "rejected",
    "suspended",
]


class Profile(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=120)
    country: str = Field(pattern=r"^[A-Z]{2}$")
    registration_number: str = Field(default="", max_length=120)
    business_address: str = Field(default="", max_length=500)
    representative_name: str = Field(default="", max_length=120)
    representative_email: str = Field(
        pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=254
    )
    service_description: str = Field(default="", max_length=2000)


class CustomerCreate(Profile):
    pass


class ProfileUpdate(Profile):
    revision: int = Field(ge=1, strict=True)


class Revision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=1, strict=True)


class Decision(Revision):
    status: Literal[
        "under_review", "needs_information", "approved", "rejected", "suspended"
    ]
    reason: str = Field(min_length=1, max_length=2000)
    review_due_at: float | None = Field(default=None, gt=0)


class Invitation(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=254)
    role: Literal["admin", "editor", "viewer"]

"""Customer-owned USSD applications and their lifecycle."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from ussd_app.domain.menu import MenuConfig

DEFAULT_CUSTOMER = "default"
DEFAULT_APPLICATION = "default"


class Customer(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,63}$")
    name: str = Field(min_length=1, max_length=120)


class UssdApplication(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    customer_id: str
    name: str
    short_code: str
    description: str
    status: Literal["draft", "active", "paused"]
    created_at: float
    updated_at: float
    published_version: int | None = None


class ApplicationList(BaseModel):
    items: list[UssdApplication]


class CustomerDeployment(Customer):
    tokens: dict[
        Literal["admin", "editor", "viewer"],
        Annotated[str, Field(pattern=r"^CS_[A-Z0-9_]+$")],
    ] = Field(default_factory=dict)
    connector_hosts: list[str] = Field(default_factory=list)
    connector_secrets: list[
        Annotated[str, Field(pattern=r"^CONNECTOR_[A-Z0-9_]+$")]
    ] = Field(default_factory=list)


class ApplicationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=120)
    short_code: str = Field(pattern=r"^[0-9]{1,16}$")
    description: str = Field(default="", max_length=1000)
    template_application_id: str | None = None
    menu: MenuConfig | None = None

    @model_validator(mode="after")
    def menu_source(self):
        if (self.template_application_id is None) == (self.menu is None):
            raise ValueError("Supply either an owned template application or a menu")
        return self


class ApplicationUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    status: Literal["draft", "active", "paused"] | None = None

    @model_validator(mode="after")
    def nonempty(self):
        if not self.model_fields_set or any(
            getattr(self, field) is None for field in self.model_fields_set
        ):
            raise ValueError("Supply at least one non-null application setting")
        return self

"""Validated menu graphs, independent of HTTP and persistence."""

import json
import re
from typing import Any, Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, model_validator

IDENTIFIER = r"^[a-z][a-z0-9_]{0,63}$"
PLACEHOLDER = re.compile(r"\{([a-z][a-z0-9_]*)\}")
RESERVED_VARIABLES = {"session_id", "mobile_number", "input"}
SECRET_REFERENCE = r"^CONNECTOR_[A-Z0-9_]+$"
SECRET_TEMPLATE = re.compile(r"\{secret:([^{}]+)\}")
REQUEST_TEMPLATE = re.compile(
    r"\{([a-z][a-z0-9_]*)\}|\{secret:(CONNECTOR_[A-Z0-9_]+)\}"
)
HEADER_NAME = re.compile(r"^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$")
MANAGED_HEADERS = {
    "host",
    "content-length",
    "transfer-encoding",
    "connection",
    "upgrade",
    "te",
    "trailer",
    "idempotency-key",
}
SECRET_HEADERS = {
    "authorization",
    "proxy-authorization",
    "cookie",
    "x-api-key",
    "api-key",
    "x-auth-token",
}
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def request_secret_references(*values):
    references = set(SECRET_TEMPLATE.findall(json.dumps(values)))
    if any(not re.fullmatch(SECRET_REFERENCE, name) for name in references):
        raise ValueError("Secret templates require CONNECTOR_ environment references")
    return references


def validate_headers(headers, secrets):
    names = set()
    for fields, secret in ((headers, False), (secrets, True)):
        for name, value in fields.items():
            lowered = name.lower()
            if (
                not HEADER_NAME.fullmatch(name)
                or len(name) > 128
                or lowered in MANAGED_HEADERS
                or lowered.startswith("proxy-")
                or lowered in names
            ):
                raise ValueError(
                    "Use unique, valid headers; transport headers are managed"
                )
            names.add(lowered)
            if secret:
                if not re.fullmatch(SECRET_REFERENCE, value):
                    raise ValueError(
                        "Header secrets must be CONNECTOR_ environment references"
                    )
            elif (
                lowered in SECRET_HEADERS
                or "\r" in value
                or "\n" in value
                or "\0" in value
                or len(value) > 2048
            ):
                raise ValueError(
                    "Use safe header values and secret references for credentials"
                )


def validate_parameters(parameters):
    for name, value in parameters.items():
        values = value if isinstance(value, list) else [value]
        if (
            not name
            or len(name) > 128
            or any(char in name for char in "\r\n\0")
            or len(values) > 10
            or any(len(item) > 2048 for item in values)
        ):
            raise ValueError("Request parameters need names and bounded text values")
    if len(json.dumps(parameters)) > 8192:
        raise ValueError("Request parameters exceed configuration limit")


class Connector(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(default="", max_length=120)
    base_url: str = Field(min_length=1, max_length=2048)
    auth_secret: str | None = Field(default=None, pattern=SECRET_REFERENCE)
    auth_type: Literal["none", "header", "bearer", "basic", "api_key"] = "header"
    auth_username_secret: str | None = Field(default=None, pattern=SECRET_REFERENCE)
    auth_header: str = Field(default="Authorization", min_length=1, max_length=128)
    auth_location: Literal["header", "query"] = "header"
    headers: dict[str, str] = Field(default_factory=dict, max_length=30)
    header_secrets: dict[str, str] = Field(default_factory=dict, max_length=30)
    query_params: dict[str, str | list[str]] = Field(
        default_factory=dict, max_length=50
    )
    timeout_seconds: float = Field(default=5, gt=0, le=10)

    @model_validator(mode="after")
    def safe_url(self):
        value = urlsplit(self.base_url)
        if (
            value.scheme not in ("http", "https")
            or not value.hostname
            or value.username
            or value.password
            or value.query
            or value.fragment
        ):
            raise ValueError(
                "Connector requires an HTTP(S) base URL without credentials, query or fragment"
            )
        validate_headers(self.headers, self.header_secrets)
        validate_parameters(self.query_params)
        request_secret_references(self.headers, self.query_params)
        if self.auth_type in ("bearer", "basic", "api_key") and not self.auth_secret:
            raise ValueError("Authentication requires a secret environment reference")
        if self.auth_type == "basic" and not self.auth_username_secret:
            raise ValueError(
                "Basic authentication requires a username environment reference"
            )
        if self.auth_type in ("header", "api_key"):
            if self.auth_location == "header":
                validate_headers({}, {self.auth_header: "CONNECTOR_VALID_REFERENCE"})
            elif self.auth_type != "api_key":
                raise ValueError(
                    "Only API-key authentication supports query parameters"
                )
            else:
                validate_parameters({self.auth_header: ""})
        return self

    def secret_references(self):
        return {
            value
            for value in (
                self.auth_secret,
                self.auth_username_secret,
                *self.header_secrets.values(),
            )
            if value
        } | request_secret_references(self.headers, self.query_params)


class Action(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(default="", max_length=120)
    connector: str = Field(pattern=IDENTIFIER)
    method: Literal["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] = "GET"
    path: str = Field(default="/", max_length=1024)
    headers: dict[str, str] = Field(default_factory=dict, max_length=30)
    header_secrets: dict[str, str] = Field(default_factory=dict, max_length=30)
    query_params: dict[str, str | list[str]] = Field(
        default_factory=dict, max_length=50
    )
    body_type: Literal["legacy", "none", "json", "form", "multipart", "raw"] = "legacy"
    body: Any = Field(default_factory=dict)
    form_fields: dict[str, str | list[str]] = Field(default_factory=dict, max_length=50)
    raw_body: str = Field(default="", max_length=8192)
    content_type: str | None = Field(default=None, min_length=1, max_length=128)
    result_variables: dict[str, str] = Field(default_factory=dict, max_length=20)
    on_error_target: str | None = Field(default=None, pattern=IDENTIFIER)
    idempotent: bool = False

    @model_validator(mode="after")
    def safe_request(self):
        value = urlsplit(self.path)
        if value.scheme or value.netloc or self.path.startswith("//") or value.fragment:
            raise ValueError("Action path must be relative to its connector")
        if any(segment == ".." for segment in value.path.split("/")):
            raise ValueError("Action path cannot escape its connector base path")
        if SECRET_TEMPLATE.search(self.path):
            raise ValueError("Secret templates cannot be used in request paths")
        if self.method not in SAFE_METHODS and not self.idempotent:
            raise ValueError(
                "Mutating actions require an idempotent receiving application"
            )
        if len(json.dumps(self.body, allow_nan=False)) > 8192:
            raise ValueError("Action body exceeds configuration limit")
        if self.body_type == "legacy" and not isinstance(self.body, dict):
            raise ValueError("Legacy request bodies must be JSON objects")
        validate_headers(self.headers, self.header_secrets)
        validate_parameters(self.query_params)
        validate_parameters(self.form_fields)
        request_secret_references(
            self.headers, self.query_params, self.body, self.form_fields, self.raw_body
        )
        if self.content_type and any(char in self.content_type for char in "\r\n\0"):
            raise ValueError("Content type must be a safe header value")
        if self.body_type == "multipart" and (
            self.content_type or not self.form_fields
        ):
            raise ValueError(
                "Multipart requires text fields and an automatically generated content type"
            )
        for pointer in self.result_variables.values():
            if pointer and not pointer.startswith("/"):
                raise ValueError("Response mappings must be JSON pointers")
        return self

    def secret_references(self):
        return set(self.header_secrets.values()) | request_secret_references(
            self.headers, self.query_params, self.body, self.form_fields, self.raw_body
        )


class Condition(BaseModel):
    model_config = ConfigDict(extra="forbid")
    variable: str = Field(pattern=IDENTIFIER)
    equals: str | int | float | bool | None
    target: str = Field(pattern=IDENTIFIER)


class Choice(BaseModel):
    model_config = ConfigDict(extra="forbid")
    input: str = Field(min_length=1, max_length=4, pattern=r"^[0-9*#]+$")
    label: str = Field(min_length=1, max_length=256)
    target: str | None = Field(default=None, pattern=IDENTIFIER)
    enabled: bool = True
    actions: list[str] = Field(default_factory=list, max_length=5)
    branches: list[Condition] = Field(default_factory=list, max_length=10)

    @model_validator(mode="after")
    def valid_target(self):
        if self.enabled and self.target is None:
            raise ValueError("An enabled choice needs a destination")
        if not self.enabled and self.target is not None:
            raise ValueError("An unconfigured choice must not have a destination")
        if not self.enabled and (self.actions or self.branches):
            raise ValueError("An unconfigured choice cannot execute actions")
        return self


class Node(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(default="", max_length=120)
    title: str = Field(min_length=1, max_length=2048)
    end_of_session: bool = False
    choices: list[Choice] = Field(default_factory=list, max_length=20)
    on_enter: list[str] = Field(default_factory=list, max_length=5)
    on_end: list[str] = Field(default_factory=list, max_length=5)

    @model_validator(mode="after")
    def valid_choices(self):
        if self.end_of_session and self.choices:
            raise ValueError("An end-of-session menu cannot have choices")
        if not self.end_of_session and not self.choices:
            raise ValueError("A non-terminal menu must have at least one choice")
        if self.on_end and not self.end_of_session:
            raise ValueError("on_end actions belong only to terminal menus")
        inputs = [choice.input for choice in self.choices]
        if len(inputs) != len(set(inputs)):
            raise ValueError("Choice inputs must be unique within each menu")
        return self


class MenuConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=120)
    start: str = Field(pattern=IDENTIFIER)
    invalid_choice_text: str = Field(default="", max_length=256)
    closing_text: str = Field(min_length=1, max_length=2048)
    automatic_return: bool = False
    return_label: str = Field(default="Return", min_length=1, max_length=256)
    variables: dict[str, str] = Field(default_factory=dict, max_length=100)
    nodes: dict[str, Node] = Field(min_length=1, max_length=100)
    connectors: dict[str, Connector] = Field(default_factory=dict, max_length=20)
    actions: dict[str, Action] = Field(default_factory=dict, max_length=50)
    on_session_end: list[str] = Field(default_factory=list, max_length=5)

    @model_validator(mode="after")
    def valid_graph(self):
        if self.start not in self.nodes or self.nodes[self.start].end_of_session:
            raise ValueError("Start must reference a non-terminal menu")
        for name, value in self.variables.items():
            if (
                name in RESERVED_VARIABLES
                or not re.fullmatch(IDENTIFIER, name)
                or len(value) > 2048
            ):
                raise ValueError(
                    "Shared value names must be identifiers; values are limited to 2048 characters"
                )
        for name in (*self.connectors, *self.actions):
            if not re.fullmatch(IDENTIFIER, name):
                raise ValueError("Connector and action IDs must be identifiers")
        for connector in self.connectors.values():
            templates = json.dumps([connector.headers, connector.query_params])
            if any(
                variable not in self.variables and variable not in RESERVED_VARIABLES
                for variable in PLACEHOLDER.findall(templates)
            ):
                raise ValueError("Connector uses an undeclared request variable")
        for name, action in self.actions.items():
            if action.connector not in self.connectors:
                raise ValueError(f"Action {name} references an unknown connector")
            if action.on_error_target and action.on_error_target not in self.nodes:
                raise ValueError(f"Action {name} references an unknown error menu")
            if any(
                variable not in self.variables for variable in action.result_variables
            ):
                raise ValueError(
                    f"Action {name} outputs must reference declared variables"
                )
            action_templates = action.path + json.dumps(
                [
                    action.body,
                    action.headers,
                    action.query_params,
                    action.form_fields,
                    action.raw_body,
                ]
            )
            if any(
                variable not in self.variables and variable not in RESERVED_VARIABLES
                for variable in PLACEHOLDER.findall(action_templates)
            ):
                raise ValueError(f"Action {name} uses an undeclared variable")
            connector = self.connectors[action.connector]
            if action.body_type == "multipart" and any(
                header.lower() == "content-type"
                for header in (
                    *connector.headers,
                    *connector.header_secrets,
                    *action.headers,
                    *action.header_secrets,
                )
            ):
                raise ValueError(
                    "Multipart content type is generated with its boundary"
                )
        referenced_actions = list(self.on_session_end)
        texts = [self.invalid_choice_text, self.closing_text, self.return_label]
        for name, node in self.nodes.items():
            if not re.fullmatch(IDENTIFIER, name):
                raise ValueError(f"Invalid menu ID: {name}")
            texts.append(node.title)
            referenced_actions.extend(node.on_enter + node.on_end)
            for choice in node.choices:
                if choice.enabled and choice.target not in self.nodes:
                    raise ValueError(
                        f"Menu {name} references missing menu {choice.target}"
                    )
                texts.append(choice.label)
                referenced_actions.extend(choice.actions)
                for branch in choice.branches:
                    if (
                        branch.variable not in self.variables
                        or branch.target not in self.nodes
                    ):
                        raise ValueError(
                            f"Menu {name} has an invalid conditional route"
                        )
        if any(action not in self.actions for action in referenced_actions):
            raise ValueError("Menu references an undefined action")
        for text in texts:
            for variable in PLACEHOLDER.findall(text):
                if variable not in self.variables:
                    raise ValueError(f"Unknown shared value: {variable}")
        reachable = {self.start}
        pending = [self.start]
        while pending:
            for target in self.targets(pending.pop()):
                if target not in reachable:
                    reachable.add(target)
                    pending.append(target)
        if reachable != set(self.nodes):
            raise ValueError("Every menu must be reachable from the start menu")
        exit_targets = {name: self.targets(name) for name in self.nodes}
        for source in self.nodes:
            for target in self.targets(source):
                if self.has_automatic_return(target) and source != target:
                    exit_targets[target].append(source)
        can_end = {name for name, node in self.nodes.items() if node.end_of_session}
        while True:
            expanded = can_end | {
                name
                for name, node in self.nodes.items()
                if any(target in can_end for target in exit_targets[name])
            }
            if expanded == can_end:
                break
            can_end = expanded
        if can_end != set(self.nodes):
            raise ValueError("Every menu must have a path to an end-of-session menu")
        for name in self.nodes:
            if len(self.render(name)["USSD_BODY"]) > 4096:
                raise ValueError(f"Rendered menu {name} exceeds 4096 characters")
        return self

    def targets(self, node_id):
        node = self.nodes[node_id]
        result = []
        actions = list(node.on_enter)
        for choice in node.choices:
            if choice.enabled:
                result.append(choice.target)
                result.extend(branch.target for branch in choice.branches)
                actions.extend(choice.actions)
        result.extend(
            self.actions[action].on_error_target
            for action in actions
            if action in self.actions and self.actions[action].on_error_target
        )
        return result

    def substitute(self, text, variables=None):
        values = {**self.variables, **(variables or {})}
        return PLACEHOLDER.sub(lambda match: str(values[match.group(1)]), text)

    def render(self, node_id, variables=None):
        node = self.nodes[node_id]
        body = self.substitute(node.title, variables)
        if node.choices:
            body += "\n\n" + "\n".join(
                f"{choice.input}. {self.substitute(choice.label, variables)}"
                for choice in node.choices
            )
        if self.has_automatic_return(node_id):
            body += "\n0. " + self.substitute(self.return_label, variables)
        return {
            "USSD_BODY": body,
            "END_OF_SESSION": "TRUE" if node.end_of_session else "FALSE",
        }

    def has_automatic_return(self, node_id):
        node = self.nodes[node_id]
        return (
            self.automatic_return
            and node_id != self.start
            and not node.end_of_session
            and not any(choice.input == "0" for choice in node.choices)
        )

    def advance(self, node_id, value, variables=None):
        if value == "":
            return self.start, self.render(self.start, variables)
        for choice in self.nodes[node_id].choices:
            if choice.input == value:
                if not choice.enabled:
                    raise UnconfiguredBranch(
                        "This branch has not been verified or configured"
                    )
                target = next(
                    (
                        branch.target
                        for branch in choice.branches
                        if (variables or {}).get(branch.variable) == branch.equals
                    ),
                    choice.target,
                )
                return target, self.render(target, variables)
        result = self.render(node_id, variables)
        if self.invalid_choice_text:
            result["USSD_BODY"] = (
                self.substitute(self.invalid_choice_text, variables)
                + "\n\n"
                + result["USSD_BODY"]
            )
        return node_id, result


class UnconfiguredBranch(Exception):
    pass

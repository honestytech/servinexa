"""Composition root for the independent configurable USSD platform."""

import asyncio
import hashlib
import json
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from ussd_app.api import admin, gateway, identity, onboarding
from ussd_app.application.ai import MenuAssistant
from ussd_app.application.connectors import ConnectorClient
from ussd_app.application.delivery import DeliveryWorker
from ussd_app.application.ussd import SessionService
from ussd_app.domain.apps import DEFAULT_CUSTOMER, CustomerDeployment
from ussd_app.domain.menu import MenuConfig
from ussd_app.infrastructure.ai_models import create_model_client
from ussd_app.infrastructure.cache import MenuCache
from ussd_app.infrastructure.documents import DocumentStorage
from ussd_app.infrastructure.identity import IdentityProvider
from ussd_app.infrastructure.store import RelationalStore
from ussd_app.observability import RuntimeStats, install_observability, registry
from ussd_app.settings import database_url

ROOT = Path(__file__).resolve().parents[1]
logger = logging.getLogger(__name__)


def create_app(
    database=None,
    ussd_token=None,
    admin_token=None,
    editor_token=None,
    viewer_token=None,
    ttl_seconds=3600,
    redis_url=None,
    ai_url=None,
    connector_hosts=None,
    enable_worker=True,
    customer_accounts=None,
    surface="customer",
    operator_token=None,
    document_directory=None,
):
    if surface not in ("customer", "operator"):
        raise ValueError("Unknown deployment surface")
    database = database or database_url()
    ussd_token = os.environ.get("USSD_API_TOKEN") if ussd_token is None else ussd_token
    tokens = {
        "admin": os.environ.get("CS_ADMIN_TOKEN")
        if admin_token is None
        else admin_token,
        "editor": os.environ.get("CS_EDITOR_TOKEN")
        if editor_token is None
        else editor_token,
        "viewer": os.environ.get("CS_VIEWER_TOKEN")
        if viewer_token is None
        else viewer_token,
    }
    present = [token for token in tokens.values() if token]
    configured_customers = [
        CustomerDeployment.model_validate(value)
        for value in (
            json.loads(os.environ.get("CUSTOMER_ACCOUNTS") or "[]")
            if customer_accounts is None
            else customer_accounts
        )
    ]
    customer_ids = [DEFAULT_CUSTOMER] + [value.id for value in configured_customers]
    if len(customer_ids) != len(set(customer_ids)):
        raise ValueError("Customer identifiers must be distinct")
    role_accounts = [
        (role, token, DEFAULT_CUSTOMER) for role, token in tokens.items() if token
    ]
    for customer in configured_customers:
        for role, reference in customer.tokens.items():
            token = os.environ.get(reference)
            if not token:
                raise ValueError("Configured customer role secret is missing")
            role_accounts.append((role, token, customer.id))
            present.append(token)
    if len(present) != len(set(present)):
        raise ValueError("Customer-service role tokens must be distinct")
    redis_url = os.environ.get("REDIS_URL") if redis_url is None else redis_url
    ai_url = os.environ.get("OLLAMA_URL") if ai_url is None else ai_url
    connector_hosts = (
        os.environ.get("CONNECTOR_ALLOWED_HOSTS", "").split(",")
        if connector_hosts is None
        else connector_hosts
    )

    @asynccontextmanager
    async def lifespan(application):
        seed = MenuConfig.model_validate_json(
            (ROOT / "menus" / "default.json").read_text(encoding="utf-8")
        )
        cache = (
            MenuCache(
                redis_url,
                "ussd:" + hashlib.sha256(str(database).encode()).hexdigest()[:12],
            )
            if redis_url
            else None
        )
        store = await run_in_threadpool(RelationalStore, database, seed, cache)
        connectors = ConnectorClient(
            [host.strip() for host in connector_hosts if host.strip()],
            allowed_secrets=(
                {name for name in os.environ if name.startswith("CONNECTOR_")}
                - {
                    reference
                    for customer in configured_customers
                    for reference in customer.connector_secrets
                }
                if configured_customers
                else None
            ),
        )
        connector_clients = {DEFAULT_CUSTOMER: connectors}
        await run_in_threadpool(
            store.register_customer,
            DEFAULT_CUSTOMER,
            os.environ.get("CUSTOMER_NAME", "My workspace"),
        )
        for customer in configured_customers:
            await run_in_threadpool(store.register_customer, customer.id, customer.name)
            connector_clients[customer.id] = ConnectorClient(
                customer.connector_hosts,
                allowed_secrets=customer.connector_secrets,
            )
        application.state.store = store
        application.state.surface = surface
        application.state.development = (
            os.environ.get("AUTH_MODE", "development") == "development"
        )
        if os.environ.get("AUTH_MODE", "development") not in (
            "development",
            "production",
        ):
            raise ValueError("AUTH_MODE must be development or production")
        application.state.identity_provider = IdentityProvider()
        if (
            not application.state.development
            and not application.state.identity_provider.configured
        ):
            raise ValueError("Production authentication requires configured OIDC")
        if (
            surface == "operator"
            and not application.state.development
            and not application.state.identity_provider.operator_email_domains
        ):
            raise ValueError(
                "Production operator authentication requires email domain restrictions"
            )
        application.state.operator_token = operator_token or os.environ.get(
            "CS_OPERATOR_TOKEN"
        )
        if (
            surface == "operator"
            and application.state.development
            and os.environ.get("ALLOW_LEGACY_OPERATOR") == "true"
        ):
            application.state.operator_token = tokens["admin"]
        application.state.document_requirements = onboarding.load_requirements()
        application.state.document_retention_days = int(
            os.environ.get("DOCUMENT_RETENTION_DAYS", "365")
        )
        if not 1 <= application.state.document_retention_days <= 3650:
            raise ValueError("DOCUMENT_RETENTION_DAYS must be between 1 and 3650")
        application.state.documents = DocumentStorage(
            document_directory
            or os.environ.get("DOCUMENT_STORAGE_DIR")
            or ROOT / "data" / "customer-documents",
            os.environ.get("DOCUMENT_GCS_BUCKET"),
        )
        if not application.state.development and not os.environ.get(
            "DOCUMENT_GCS_BUCKET"
        ):
            raise ValueError(
                "Production verification requires private GCS document storage"
            )
        application.state.cache = cache
        application.state.sessions = SessionService(
            store,
            ttl_seconds,
            connectors=connectors,
            connector_clients=connector_clients,
        )
        application.state.connectors = connectors
        application.state.connector_clients = connector_clients
        application.state.delivery = DeliveryWorker(
            store, connectors, connector_clients
        )
        application.state.ussd_token = ussd_token
        application.state.admin_tokens = tokens
        application.state.role_accounts = role_accounts
        application.state.stats = RuntimeStats()
        application.state.assistant = MenuAssistant(
            create_model_client(
                ai_url,
                os.environ.get("OPENAI_MODEL")
                if os.environ.get("AI_PROVIDER", "ollama") == "openai"
                else os.environ.get("OLLAMA_MODEL"),
                provider=os.environ.get("AI_PROVIDER", "ollama"),
                api_key=os.environ.get("OPENAI_API_KEY"),
            )
        )
        admin.credit_rates(application.state.assistant)
        stopped = asyncio.Event()

        async def deliveries():
            while not stopped.is_set():
                try:
                    handled = await run_in_threadpool(application.state.delivery.once)
                    if handled:
                        continue
                except Exception:  # noqa: BLE001 - Keep the worker alive without logging payloads.
                    logger.error("Delivery worker failed; retrying")
                try:
                    await asyncio.wait_for(stopped.wait(), timeout=0.5)
                except asyncio.TimeoutError:
                    pass

        worker = (
            asyncio.create_task(deliveries())
            if enable_worker and surface == "customer"
            else None
        )
        try:
            yield
        finally:
            stopped.set()
            if worker:
                await worker
            await run_in_threadpool(store.close)
            if cache:
                cache.close()

    application = FastAPI(
        title="Configurable USSD orchestration platform",
        description="XML-RPC sessions, customer-service configuration, application actions and private AI.",
        lifespan=lifespan,
    )
    application.include_router(identity.router)
    if surface == "customer":
        application.include_router(gateway.router)
        application.include_router(admin.router)
        application.include_router(onboarding.customer_router)
    else:
        application.include_router(identity.operator_router)
        application.include_router(onboarding.operator_router)
    install_observability(application)

    @application.get("/health")
    async def health(request: Request):
        try:
            await run_in_threadpool(request.app.state.store.ready)
        except SQLAlchemyError:
            return JSONResponse({"status": "unavailable"}, status_code=503)
        return {"status": "ok", "mode": "simulation"}

    @application.get("/metrics", include_in_schema=False)
    def metrics():
        return Response(
            generate_latest(registry), headers={"Content-Type": CONTENT_TYPE_LATEST}
        )

    return application


app = create_app()

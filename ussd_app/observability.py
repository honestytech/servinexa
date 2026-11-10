"""Privacy-conscious logs, Prometheus metrics, and optional OpenTelemetry traces."""

import json
import logging
import os
import threading
import time
import uuid

from fastapi import Request
from prometheus_client import CollectorRegistry, Counter, Histogram

registry = CollectorRegistry()
http_requests = Counter(
    "ussd_http_requests_total",
    "HTTP requests",
    ["route", "method", "status"],
    registry=registry,
)
http_latency = Histogram(
    "ussd_http_request_duration_seconds",
    "HTTP response latency",
    ["route"],
    buckets=(0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10),
    registry=registry,
)
protocol_requests = Counter(
    "ussd_protocol_requests_total",
    "USSD outcomes including XML-RPC faults",
    ["outcome"],
    registry=registry,
)


class JSONFormatter(logging.Formatter):
    def format(self, record):
        result = {
            "timestamp": time.time(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        for field in ("request_id", "route", "status", "duration_ms"):
            if hasattr(record, field):
                result[field] = getattr(record, field)
        return json.dumps(result)


def configure_logging():
    logger = logging.getLogger("ussd_app")
    if not logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(JSONFormatter())
        logger.addHandler(handler)
        logger.setLevel(logging.INFO)
        logger.propagate = False


class RuntimeStats:
    def __init__(self):
        self.lock = threading.Lock()
        self.requests = 0
        self.errors = 0

    def record(self, success):
        with self.lock:
            self.requests += 1
            self.errors += not success
        protocol_requests.labels("success" if success else "fault").inc()

    def snapshot(self):
        with self.lock:
            return {"requests_total": self.requests, "errors_total": self.errors}


def install_observability(application):
    configure_logging()
    logger = logging.getLogger("ussd_app.http")

    @application.middleware("http")
    async def measure(request: Request, call_next):
        request_id = uuid.uuid4().hex
        started = time.monotonic()
        response = await call_next(request)
        route = request.scope.get("route")
        label = route.path if route else "unmatched"
        duration = time.monotonic() - started
        http_requests.labels(label, request.method, str(response.status_code)).inc()
        http_latency.labels(label).observe(duration)
        response.headers["X-Request-ID"] = request_id
        logger.info(
            "request.completed",
            extra={
                "request_id": request_id,
                "route": label,
                "status": response.status_code,
                "duration_ms": round(duration * 1000, 3),
            },
        )
        return response

    endpoint = os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT")
    if endpoint:
        from opentelemetry import trace
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import (
            OTLPSpanExporter,
        )
        from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
        from opentelemetry.sdk.resources import Resource
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export import BatchSpanProcessor

        provider = TracerProvider(
            resource=Resource.create({"service.name": "ussd-service"})
        )
        provider.add_span_processor(
            BatchSpanProcessor(
                OTLPSpanExporter(
                    endpoint=endpoint.rstrip("/") + "/v1/traces",
                )
            )
        )
        trace.set_tracer_provider(provider)
        FastAPIInstrumentor.instrument_app(
            application,
            tracer_provider=provider,
            excluded_urls="health,metrics",
        )

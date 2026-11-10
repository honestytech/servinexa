"""Durable end-of-session delivery; receiving applications must deduplicate keys."""

import json
import time

from opentelemetry import propagate, trace

from ussd_app.application.connectors import ConnectorClient, ConnectorError
from ussd_app.domain.apps import DEFAULT_CUSTOMER
from ussd_app.domain.menu import Action, Connector


class DeliveryWorker:
    def __init__(self, store, connectors, connector_clients=None):
        self.store = store
        self.connectors = connectors
        self.connector_clients = connector_clients or {}

    def once(self, now=None):
        now = time.time() if now is None else now
        event = self.store.claim_delivery(now)
        if event is None:
            return False
        payload = json.loads(event["payload"])
        error = None
        try:
            application = self.store.application(event["application_id"])
            client = self.connector_clients.get(
                application["customer_id"],
                self.connectors
                if application["customer_id"] == DEFAULT_CUSTOMER
                else ConnectorClient(),
            )
            context = propagate.extract(payload.get("trace_context", {}))
            with trace.get_tracer(__name__).start_as_current_span(
                "completion.delivery", context=context
            ):
                client.execute(
                    Connector.model_validate(payload["connector"]),
                    Action.model_validate(payload["action"]),
                    payload["variables"],
                    event["request_key"],
                )
        except ConnectorError as exc:
            error = str(exc)[:128]
        except (ValueError, TypeError, KeyError):
            error = "DeliveryFailed"
        self.store.finish_delivery(event["id"], error, now)
        return True

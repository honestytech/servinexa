"""Frozen gateway oracle only; never used by TypeScript request execution."""

import base64
import json
import sys
import xmlrpc.client
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from ussd_app.api.gateway import router
from ussd_app.application.ussd import validate

app = FastAPI()
app.include_router(router)


def process(fields):
    validate(fields)
    return {"USSD_BODY": "Fixture response", "END_OF_SESSION": "FALSE"}


app.state.ussd_token = "fixture-protocol-token-" + "p" * 40
app.state.sessions = SimpleNamespace(process=process)
app.state.stats = SimpleNamespace(record=lambda _: None)
results = []
with TestClient(app) as client:
    for case in json.load(sys.stdin):
        response = client.post(
            "/api/v1/ussd/endpoint",
            content=base64.b64decode(case["body"]),
            headers=case["headers"],
        )
        try:
            values, _ = xmlrpc.client.loads(response.content)
            result = {"result": values[0]}
        except xmlrpc.client.Fault as fault:
            result = {"fault": [fault.faultCode, fault.faultString]}
        results.append({"status": response.status_code, **result})
print(json.dumps(results))

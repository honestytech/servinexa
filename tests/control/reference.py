"""Frozen Python HTTP behavior oracle, using an owned temporary SQLite database."""

import json
import os
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

from ussd_app.main import create_app

os.environ["AUTH_MODE"] = "development"
os.environ["CUSTOMER_ACCOUNTS"] = "[]"
for name in ("OIDC_ISSUER_URL", "OIDC_CLIENT_ID", "OIDC_REDIRECT_URI"):
    os.environ.pop(name, None)

with tempfile.TemporaryDirectory(prefix="servinexa-control-reference-") as directory:
    application = create_app(
        Path(directory) / "reference.sqlite3",
        admin_token="synthetic-reference-admin",
        editor_token="synthetic-reference-editor",
        viewer_token="synthetic-reference-viewer",
        ussd_token="synthetic-reference-carrier",
        redis_url="",
        ai_url="",
        customer_accounts=[],
        enable_worker=False,
    )
    with TestClient(application) as client:
        headers = {
            role: {"Authorization": "Bearer synthetic-reference-" + role}
            for role in ("admin", "editor", "viewer")
        }
        publication = client.get("/admin/api/menu", headers=headers["admin"]).json()
        result = {
            "unauthenticated": client.get("/admin/api/apps").status_code,
            "viewer_create": client.post(
                "/admin/api/apps",
                headers=headers["viewer"],
                json={"name": "Denied", "short_code": "900"},
            ).status_code,
        }
        saved = client.post(
            "/admin/api/drafts",
            headers=headers["editor"],
            json={**publication, "title": "Synthetic draft"},
        )
        result["draft_saved"] = saved.status_code
        draft_id = saved.json()["id"]
        route = "/admin/api/drafts/" + draft_id
        result["editor_publish"] = client.post(
            route + "/publish", headers=headers["editor"]
        ).status_code
        result["published"] = client.post(
            route + "/publish", headers=headers["admin"]
        ).status_code
        result["published_delete"] = client.delete(
            route, headers=headers["editor"]
        ).status_code
        print(json.dumps(result))

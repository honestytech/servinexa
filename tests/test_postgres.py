import os
import uuid
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote

import pytest
from sqlalchemy import create_engine
from sqlalchemy.schema import CreateSchema, DropSchema

from tests.conftest import request_fields
from ussd_app.application.ussd import SessionService
from ussd_app.domain.apps import ApplicationCreate, ApplicationUpdate
from ussd_app.infrastructure.store import RelationalStore, VersionConflict


@pytest.mark.skipif(
    not os.environ.get("TEST_DATABASE_URL"),
    reason="Isolated PostgreSQL URL not configured",
)
def test_postgres_concurrency_and_versioned_publication(menu):
    url = os.environ["TEST_DATABASE_URL"]
    schema = "test_" + uuid.uuid4().hex
    administration = create_engine(url)
    with administration.begin() as connection:
        connection.execute(CreateSchema(schema))
    store = None
    try:
        separator = "&" if "?" in url else "?"
        store = RelationalStore(
            url + separator + "options=" + quote("-csearch_path=" + schema), menu
        )
        service = SessionService(store)
        service.process(request_fields())
        with ThreadPoolExecutor(max_workers=12) as executor:
            result = list(
                executor.map(
                    lambda _: service.process(request_fields(1, "1")), range(24)
                )
            )
        assert all(reply == result[0] for reply in result)
        assert store.publish(menu, 1) == 2
        with pytest.raises(VersionConflict):
            store.publish(menu, 1)
        application = store.create_application(
            "default",
            ApplicationCreate(
                name="Second app",
                short_code="4309",
                template_application_id="default",
            ),
            "admin",
        )
        store.update_application(
            application["id"],
            "default",
            ApplicationUpdate(status="active"),
            "admin",
        )
        fields = {**request_fields(), "SERVICE_KEY": "4309"}
        service.process(fields)
        fields.update(SEQUENCE="1", USSD_BODY="1")
        with ThreadPoolExecutor(max_workers=8) as executor:
            other_results = list(
                executor.map(lambda _: service.process(fields), range(16))
            )
        assert all(reply == other_results[0] for reply in other_results)
        assert store.current_menu()["version"] == 2
        assert store.current_menu(application["id"])["version"] == 3
    finally:
        if store:
            store.close()
        with administration.begin() as connection:
            connection.execute(DropSchema(schema, cascade=True))
        administration.dispose()

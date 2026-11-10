import json
import os
from contextlib import asynccontextmanager
from pathlib import Path

import httpx

from ussd_app.application.ai import MenuAssistant
from ussd_app.infrastructure.ai_models import create_model_client
from ussd_app.main import create_app

ROOT = Path(os.environ["ONBOARDING_TEST_DIRECTORY"])


def build(surface):
    application = create_app(
        ROOT / "test.sqlite3",
        admin_token="onboarding-customer-test",
        operator_token="onboarding-operator-test",
        ussd_token="onboarding-ussd-test",
        redis_url="",
        ai_url="",
        enable_worker=False,
        customer_accounts=[],
        document_directory=ROOT / "documents",
        surface=surface,
    )
    original = application.router.lifespan_context

    def model(request):
        data = json.loads(request.content)
        assert data["store"] is False
        return httpx.Response(
            200,
            json={
                "status": "completed",
                "usage": {"input_tokens": 1200, "output_tokens": 300},
                "output": [
                    {
                        "type": "message",
                        "content": [
                            {
                                "type": "output_text",
                                "text": "Test-only menu explanation. No external AI call was made.",
                            }
                        ],
                    }
                ],
            },
        )

    @asynccontextmanager
    async def lifespan(app):
        async with original(app):
            app.state.assistant = MenuAssistant(
                create_model_client(
                    provider="openai",
                    api_key="test-only-key",
                    transport=httpx.MockTransport(model),
                )
            )
            yield

    application.router.lifespan_context = lifespan
    return application


customer_app = build("customer")
operator_app = build("operator")

"""Operator-only deployment: no USSD gateway or customer menu administration."""

from ussd_app.main import create_app

app = create_app(surface="operator", enable_worker=False)

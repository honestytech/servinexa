import os
from pathlib import Path

from sqlalchemy.engine import URL

ROOT = Path(__file__).resolve().parents[1]


def database_url():
    configured = os.environ.get("DATABASE_URL") or os.environ.get("USSD_DATABASE")
    if configured:
        return configured
    if os.environ.get("POSTGRES_HOST"):
        return URL.create(
            "postgresql+psycopg",
            username=os.environ.get("POSTGRES_USER", "ussd"),
            password=os.environ.get("POSTGRES_PASSWORD"),
            host=os.environ["POSTGRES_HOST"],
            port=int(os.environ.get("POSTGRES_PORT", "5432")),
            database=os.environ.get("POSTGRES_DB", "ussd"),
        ).render_as_string(hide_password=False)
    return str(ROOT / "data" / "sessions.sqlite3")

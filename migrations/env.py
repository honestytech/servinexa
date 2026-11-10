from pathlib import Path

from alembic import context
from sqlalchemy import create_engine

from ussd_app.infrastructure.store import metadata
from ussd_app.settings import database_url

url = database_url()
if "://" not in url:
    url = "sqlite+pysqlite:///" + url
Path("data").mkdir(exist_ok=True)
if context.is_offline_mode():
    context.configure(url=url, target_metadata=metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
else:
    engine = create_engine(url)
    with engine.connect() as connection:
        context.configure(connection=connection, target_metadata=metadata)
        with context.begin_transaction():
            context.run_migrations()
    engine.dispose()

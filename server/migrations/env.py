"""Alembic environment. Migrations run from rosette.db.migrate() at server start (with a connection
passed in), or from the command line:  uv run alembic -c migrations/alembic.ini revision -m "..." """

from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

from rosette import models  # noqa: F401  (registers the tables on Base.metadata)
from rosette.config import get_settings
from rosette.db import Base

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)
target_metadata = Base.metadata


def run(connection) -> None:
    context.configure(connection=connection, target_metadata=target_metadata, render_as_batch=True)
    with context.begin_transaction():
        context.run_migrations()


conn = config.attributes.get("connection")
if conn is not None:
    run(conn)
else:
    engine = engine_from_config(
        {"sqlalchemy.url": get_settings().sqlalchemy_url}, prefix="sqlalchemy.", poolclass=pool.NullPool
    )
    with engine.connect() as c:
        run(c)
        c.commit()

import os
from contextlib import contextmanager

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, make_url, text

from rosette.config import Settings
from rosette.main import create_app

ADMIN_PASSWORD = "admin-test-pass"


@pytest.fixture
def settings(tmp_path):
    common = dict(data_dir=tmp_path / "data", web_dist=tmp_path / "no-web",
                  audiveris_path="",
                  admin_password=ADMIN_PASSWORD, _env_file=None)  # fmt: skip
    test_db_url = os.environ.get("ROSETTE_TEST_DATABASE_URL")
    if test_db_url is None:
        return Settings(**common)  # SQLite file in tmp_path, as earlier
    db_name = make_url(test_db_url).database or ""
    if not db_name.endswith("_test"):
        raise RuntimeError(f"ROSETTE_TEST_DATABASE_URL must name a *_test dataabse, not {db_name!r}")

    # Empty schema for each test. Migration is run after this
    engine = create_engine(test_db_url)
    with engine.begin() as conn:
        conn.execute(text("SET lock_timeout = '5s'"))
        conn.execute(text("DROP SCHEMA public CASCADE"))
        conn.execute(text("CREATE SCHEMA public"))
    engine.dispose()
    return Settings(**common, database_url=test_db_url)


@pytest.fixture
def app(settings):
    return create_app(settings)


@pytest.fixture
def anon(app):
    """A client nobody has signed in on."""
    with TestClient(app) as c:
        yield c


@pytest.fixture
def client(app):
    """Signed in as the master admin (who owns the data stored under "local")."""
    with TestClient(app) as c:
        assert c.post("/api/auth/login", json={"username": "admin", "password": ADMIN_PASSWORD}).status_code == 200
        yield c


@contextmanager
def signed_up(app, username="bob", password="bob-password", **extra):
    """`with signed_up(app) as bob:` a second browser with a new account signed in."""
    with TestClient(app) as c:
        r = c.post("/api/auth/register", json={"username": username, "password": password, **extra})
        assert r.status_code == 200, r.text
        yield c


class admin_client(TestClient):
    """`with admin_client(settings) as c:` a fresh app, signed in as the master admin."""

    def __init__(self, settings):
        super().__init__(create_app(settings))

    def __enter__(self):
        super().__enter__()
        assert self.post("/api/auth/login", json={"username": "admin", "password": ADMIN_PASSWORD}).status_code == 200
        return self

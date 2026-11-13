import pytest
from fastapi.testclient import TestClient

from rosette.config import Settings
from rosette.main import create_app


@pytest.fixture
def settings(tmp_path):
    return Settings(data_dir=tmp_path / "data", web_dist=tmp_path / "no-web", audiveris_path="", _env_file=None)


@pytest.fixture
def client(settings):
    with TestClient(create_app(settings)) as c:
        yield c

"""Settings, read from environment variables (prefix ROSETTE_) or a .env file at the repository root.

Nothing machine-specific lives in the code: where data goes, which database, where Audiveris is installed
are all settings, so the same code runs on a laptop, in Docker or on a server.
"""

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ROSETTE_", env_file=REPO_ROOT / ".env", extra="ignore")

    # Where local data lives (database file, uploaded files when blob_backend is "local")
    data_dir: Path = REPO_ROOT / "data"
    # SQLAlchemy URL. Empty means a SQLite file in data_dir. Later: postgresql+psycopg://...
    database_url: str = ""
    # Where uploaded and generated files go: "local" (a folder) today; "s3" when hosted
    blob_backend: str = "local"

    # Audiveris (optical music recognition). Empty: look in tools/ and the usual install places.
    audiveris_path: str = ""
    # A PDF is read once per resolution; the best version of each bar is kept (see packages/core)
    omr_dpis: tuple[int, ...] = (400, 350, 300)
    omr_timeout_seconds: int = 600
    # How many pieces are recognised at the same time (each runs one Audiveris per resolution)
    omr_workers: int = 1

    max_upload_mb: int = 60
    # Built web app to serve (apps/web/dist). The dev setup uses Vite's own server instead.
    web_dist: Path = REPO_ROOT / "apps" / "web" / "dist"

    @property
    def sqlalchemy_url(self) -> str:
        return self.database_url or f"sqlite:///{self.data_dir / 'rosette.sqlite3'}"


@lru_cache
def get_settings() -> Settings:
    return Settings()

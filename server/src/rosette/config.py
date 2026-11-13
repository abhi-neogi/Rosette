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

    # ---- accounts ----
    # The master admin's password on first start. Empty: a random one is written to data_dir/admin-password.txt.
    admin_password: str = ""
    # Anyone may create an account (turn off to keep a private site)
    allow_signup: bool = True
    session_days: int = 30
    # The address people use (https://… when hosted). Empty: taken from each request. Used for Google's
    # redirect address and for marking the login cookie Secure.
    public_url: str = ""
    # Google sign-in (OAuth client of type "Web application"). Or put the JSON file Google gives you at
    # data_dir/google-oauth.json. Its redirect address must be <public url>/api/auth/google/callback.
    # Signs media links for the phone apps. Empty: a random one is kept in data_dir/secret-key.
    secret_key: str = ""
    # Pages allowed to call the API from another origin with a token (never cookies): the phone apps' WebViews
    # (Capacitor serves the app from https://localhost on Android and capacitor://localhost on iOS).
    app_origins: tuple[str, ...] = ("capacitor://localhost", "https://localhost", "http://localhost")
    google_client_id: str = ""
    google_client_secret: str = ""

    # ---- finding music ----
    # IMSLP's full list of composers for spelling-tolerant composer search. Downloading it accepts IMSLP's
    # disclaimer as the site's operator, so it's off unless you turn it on. Off: IMSLP's own search is used.
    imslp_people_index: bool = False
    # YouTube Data API v3 key for searching videos inside the app (or put it in data_dir/youtube-key.txt).
    # Without one, people paste links.
    youtube_api_key: str = ""
    # Built web app to serve (apps/web/dist). The dev setup uses Vite's own server instead.
    web_dist: Path = REPO_ROOT / "apps" / "web" / "dist"

    @property
    def sqlalchemy_url(self) -> str:
        return self.database_url or f"sqlite:///{self.data_dir / 'rosette.sqlite3'}"


@lru_cache
def get_settings() -> Settings:
    return Settings()

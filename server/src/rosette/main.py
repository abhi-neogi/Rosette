"""The FastAPI application.

    uv run uvicorn --app-dir src rosette.main:create_app --factory --reload --port 8787   (or `pnpm dev` at the root)

create_app() builds a fresh app from settings, which is how the tests get an app with a temporary database.
"""

from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import __version__
from .api import books, health, me, pieces, practice, recordings
from .config import Settings, get_settings
from .db import Database, migrate
from .services.recognition import Recognizer
from .storage import open_blob_store


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        migrate(app.state.db.engine)
        app.state.recognizer.resume_unfinished()
        yield
        app.state.recognizer.shutdown()
        app.state.db.engine.dispose()

    app = FastAPI(title="Rosette API", version=__version__, lifespan=lifespan)
    app.state.settings = settings
    app.state.db = Database(settings)
    app.state.blobs = open_blob_store(settings)
    app.state.recognizer = Recognizer(settings, app.state.db.sessions, app.state.blobs)

    app.include_router(health.router)
    app.include_router(pieces.router)
    app.include_router(practice.router)
    app.include_router(books.router)
    app.include_router(recordings.router)
    app.include_router(me.router)

    # The built web app (production-like runs). In development Vite serves it and forwards /api here.
    dist = settings.web_dist
    if (dist / "index.html").is_file():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        def spa(path: str):
            if path == "api" or path.startswith("api/"):
                raise HTTPException(404, "Not found")  # unknown API addresses stay JSON errors
            f = (dist / path).resolve()
            if path and f.is_file() and dist.resolve() in f.parents:
                return FileResponse(f)
            return FileResponse(dist / "index.html")  # client-side routes

    return app

"""The FastAPI application.

    uv run uvicorn --app-dir src rosette.main:create_app --factory --reload --port 8787   (or `pnpm dev` at the root)

create_app() builds a fresh app from settings, which is how the tests get an app with a temporary database.
"""

import logging
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import __version__, accounts
from .api import admin, books, find, health, learning, lists, me, options, pieces, practice, recordings
from .config import Settings, get_settings
from .db import Database, migrate
from .services.imslp import open_sources
from .services.recognition import Recognizer
from .services.youtube import YouTube
from .storage import open_blob_store


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        migrate(app.state.db.engine)
        with app.state.db.sessions() as db:
            note = accounts.ensure_admin(db, settings)
        if note:
            logging.getLogger("uvicorn.error").warning(note)
        app.state.recognizer.resume_unfinished()
        yield
        app.state.recognizer.shutdown()
        app.state.db.engine.dispose()

    app = FastAPI(title="Rosette API", version=__version__, lifespan=lifespan)
    app.state.settings = settings
    app.state.db = Database(settings)
    app.state.blobs = open_blob_store(settings)
    app.state.recognizer = Recognizer(settings, app.state.db.sessions, app.state.blobs)
    app.state.throttle = accounts.Throttle()
    app.state.sources = open_sources(settings.data_dir, settings.imslp_people_index)
    app.state.youtube = YouTube(settings.data_dir, settings.youtube_api_key)
    app.state.google_pending = accounts.PendingSignIns()
    app.state.secret = accounts.load_secret(settings)

    @app.middleware("http")
    async def same_site_only(request: Request, call_next):
        """Changes (POST, PUT, PATCH, DELETE) sent by a page on another site are refused (CSRF), on top of the
        SameSite=Lax cookie. Requests without an Origin (apps, scripts) carry a token instead of a cookie."""
        origin = request.headers.get("origin")
        if request.method not in ("GET", "HEAD", "OPTIONS") and origin and origin != "null":
            if origin in settings.app_origins:
                return await call_next(request)  # the phone apps: token in a header, never a cookie
            allowed = {request.headers.get("host", "")}
            if settings.public_url:
                allowed.add(urlsplit(settings.public_url).netloc)
            if urlsplit(origin).netloc not in allowed:
                return JSONResponse({"detail": "Request from another site"}, status_code=403)
        response = await call_next(request)
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
            response.headers["X-Content-Type-Options"] = "nosniff"
            response.headers["Referrer-Policy"] = "same-origin"
        return response

    # The phone apps' pages are on another origin: they may call the API with a token. No cookies are allowed
    # (allow_credentials stays off), so no other site can act as someone signed in on the web app.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.app_origins),
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "Range", "X-Rosette-Client"],
        expose_headers=["Content-Range", "Content-Length", "Content-Disposition", "Accept-Ranges"],
        max_age=600,
    )

    app.include_router(health.router)
    app.include_router(pieces.router)
    app.include_router(lists.router)
    app.include_router(practice.router)
    app.include_router(learning.router)
    app.include_router(books.router)
    app.include_router(books.shared_router)
    app.include_router(admin.router)
    app.include_router(find.router)
    app.include_router(recordings.router)
    app.include_router(me.router)
    app.include_router(options.router)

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

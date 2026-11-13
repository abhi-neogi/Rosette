"""Shared FastAPI dependencies: the app's services live on app.state and are handed to endpoints from here."""

from collections.abc import Iterator

from fastapi import Request
from sqlalchemy.orm import Session

from ..config import Settings
from ..storage import BlobStore


def settings(request: Request) -> Settings:
    return request.app.state.settings


def blobs(request: Request) -> BlobStore:
    return request.app.state.blobs


def db(request: Request) -> Iterator[Session]:
    yield from request.app.state.db.session()

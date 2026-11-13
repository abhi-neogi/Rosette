from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

from .. import __version__
from ..config import Settings
from ..services.audiveris import find_audiveris
from ..storage import BlobStore
from . import deps

router = APIRouter(tags=["health"])


class Health(BaseModel):
    ok: bool
    version: str
    database: bool
    storage: bool
    audiveris: bool  # can PDFs and images be read? (MusicXML works without it)


@router.get("/api/health", response_model=Health)
def health(
    settings: Annotated[Settings, Depends(deps.settings)],
    blobs: Annotated[BlobStore, Depends(deps.blobs)],
    db: Annotated[Session, Depends(deps.db)],
) -> Health:
    try:
        db.execute(text("SELECT 1"))
        db_ok = True
    except Exception:
        db_ok = False
    storage_ok = blobs.healthy()
    return Health(
        ok=db_ok and storage_ok,
        version=__version__,
        database=db_ok,
        storage=storage_ok,
        audiveris=find_audiveris(settings) is not None,
    )

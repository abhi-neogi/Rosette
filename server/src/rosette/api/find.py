"""Finding music online: IMSLP scores and YouTube performances.

    GET  /api/find/options                          { youtubeSearch }: what this server can do
    GET  /api/search?title=&artist=&guitar=1        composers and/or works (nothing is downloaded)
    GET  /api/search/composer?id=&title=&guitar=1   one composer's works
    GET  /api/search/work?id=                       the files on one work's page, and whether I accepted the terms
    POST /api/search/import  {source, work, file, accept}   download the chosen file into my library
    GET  /api/youtube/info?url=                     a pasted link's title and channel (no key needed)
    GET  /api/youtube/search?q=                     search inside the app (with an API key on the server)

Downloading from IMSLP needs the person's own acceptance of IMSLP's disclaimer, given in the app and recorded on
their account. The download is read in the background like an upload.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..auth import current_row
from ..models import UserRow, now_ms
from ..services.imslp import SCORE_EXTS, Source, SourceError
from ..services.youtube import YouTube, YouTubeError
from ..storage import BlobStore
from . import deps
from .pieces import PieceOut, User, create_piece

router = APIRouter(tags=["find"])

Db = Annotated[Session, Depends(deps.db)]
Row = Annotated[UserRow, Depends(current_row)]
Text = Annotated[str, Query(max_length=120)]


def sources(request: Request) -> dict[str, Source]:
    return request.app.state.sources


def youtube(request: Request) -> YouTube:
    return request.app.state.youtube


def _source(request: Request, sid: str) -> Source:
    src = sources(request).get(sid or "imslp")
    if not src:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown source")
    return src


def _bad_gateway(e: Exception) -> HTTPException:
    return HTTPException(status.HTTP_502_BAD_GATEWAY, str(e))


@router.get("/api/find/options")
def options(request: Request, _: Row) -> dict:
    return {"youtubeSearch": youtube(request).key() is not None}


@router.get("/api/search")
def search(
    request: Request, _: Row, title: Text = "", artist: Text = "", guitar: str = "1", source: str = "imslp"
) -> dict:
    src = _source(request, source)
    title, artist, only = title.strip(), artist.strip(), guitar != "0"
    if not title and not artist:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Type a piece, a composer, or both.")
    try:
        composers, works, composer = [], [], None
        if artist:
            composers = src.find_composers(artist)
            if composers:
                composer = composers[0]
                works = src.composer_works(composer["id"], only, title)
        if title and not works:
            works = src.find_works(" ".join(x for x in (title, artist) if x), only)
            if not works and artist:
                works = src.find_works(title, only)
            composer = None if not artist or not works else composer
        if artist and not title and not composers:
            works = src.find_works(artist, only)  # one box filled: maybe it was a piece, not a composer
    except SourceError as e:
        raise _bad_gateway(e) from None
    return {"composers": composers, "composer": composer, "works": works, "source": {"id": src.id, "name": src.name}}


@router.get("/api/search/composer")
def composer_works(
    request: Request, _: Row, id: Annotated[str, Query(max_length=200)], title: Text = "", guitar: str = "1"
) -> dict:
    try:
        return {"works": _source(request, "imslp").composer_works(id, guitar != "0", title.strip())}
    except SourceError as e:
        raise _bad_gateway(e) from None


@router.get("/api/search/work")
def work(request: Request, u: Row, id: Annotated[str, Query(max_length=300)]) -> dict:
    src = _source(request, "imslp")
    try:
        data = src.work_files(id)
    except SourceError as e:
        raise _bad_gateway(e) from None
    return {**data, "accepted": bool((u.terms or {}).get(src.id))}


class ImportIn(BaseModel):
    source: str = Field("imslp", max_length=20)
    work: str = Field(max_length=300)
    file: str = Field(max_length=300)
    accept: bool = False


@router.post("/api/search/import", response_model=PieceOut, status_code=status.HTTP_201_CREATED)
def import_file(
    body: ImportIn, request: Request, response: Response, u: Row, db: Db,
    blobs: Annotated[BlobStore, Depends(deps.blobs)],
) -> PieceOut:  # fmt: skip
    src = _source(request, body.source)
    terms = dict(u.terms or {})
    if not terms.get(src.id):
        if not body.accept:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Please accept IMSLP's disclaimer first.")
        terms[src.id] = now_ms()  # this person accepted it, in the app
        u.terms = terms
        db.commit()
    try:
        name, data, listing = src.download(body.work, body.file)
    except SourceError as e:
        raise _bad_gateway(e) from None
    name = name.replace("/", "_")[-200:]
    ext = "." + name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext not in SCORE_EXTS:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "That file isn't a score Rosette can read.")
    w = listing["work"]
    f = next((x for x in listing["files"] if x["id"] == body.file), {})
    source = {"id": src.id, "work": w["id"], "file": name, "page": w["page"]}
    if f.get("license"):
        source["license"] = f["license"]
    piece, existing = create_piece(request, db, blobs, User.of(u), name, data, None,
                                   title=w["title"], composer=w["composer"], source=source)  # fmt: skip
    if existing:
        response.status_code = status.HTTP_200_OK
    return PieceOut.of(piece, existing=existing)


@router.get("/api/youtube/info")
def youtube_info(request: Request, _: Row, url: Annotated[str, Query(max_length=300)]) -> dict:
    try:
        return youtube(request).info(url)
    except YouTubeError as e:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(e)) from None


@router.get("/api/youtube/search")
def youtube_search(request: Request, _: Row, q: Annotated[str, Query(max_length=150)]) -> list[dict]:
    try:
        return youtube(request).search(q)
    except YouTubeError as e:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(e)) from None

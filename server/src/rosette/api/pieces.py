"""Pieces: upload sheet music, follow its recognition, download its scores.

POST  /api/pieces                  upload (multipart "file", and "photos": how many photos the app joined into
                                   this PDF): MusicXML is ready at once; a PDF or image is read in the background
                                   (status "reading"); one that can't be read ends "failed", with what to try
GET   /api/pieces                  my pieces, recently opened first (removed ones left out)
GET   /api/pieces/{id}             one piece (ask again until status is "ready" or "failed")
PATCH /api/pieces/{id}             change title / composer / parts and bars / list, or mark it opened
DELETE /api/pieces/{id}            remove it from the library (kept, so it can be restored)
POST  /api/pieces/{id}/restore     bring a removed piece back
POST  /api/pieces/{id}/reread      read a PDF again at the other resolutions (older pieces with one reading)
GET   /api/pieces/{id}/score       the MusicXML to show
GET   /api/pieces/{id}/readings/{n}  another reading of a PDF (the app keeps the best version of each bar)
"""

import re
from pathlib import PurePosixPath
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Form, HTTPException, Request, Response, UploadFile, status
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import User, current_user, require
from ..config import Settings
from ..models import Piece, PieceGroup, new_id, now_ms
from ..services.audiveris import IMAGE_EXTS
from ..storage import BlobNotFound, BlobStore
from . import deps

router = APIRouter(prefix="/api/pieces", tags=["pieces"])

XML_EXTS = {".mxl", ".musicxml", ".xml"}
MXL = "application/vnd.recordare.musicxml"


class CamelModel(BaseModel):
    """JSON in camelCase for the TypeScript app; Python attributes stay snake_case."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, from_attributes=True)


class PieceOut(CamelModel):
    id: str
    title: str
    composer: str
    status: str
    error: str | None
    original_name: str
    from_omr: bool
    movements: int
    readings: int = Field(description="How many other readings there are (PDFs)")
    created_at: int
    opened_at: int | None
    parts: int | None
    bars: int | None
    source: dict[str, Any] | None
    rereading: bool
    can_reread: bool = Field(description="A PDF with a single reading: reading it again may improve some bars")
    videos: list[dict[str, Any]] = Field(default_factory=list, description="YouTube performances, with sync taps")
    existing: bool = Field(False, description="The same file was uploaded before; this is that piece")
    list_id: str | None = Field(None, description="The library list it is in (GET /api/lists)")

    @classmethod
    def of(cls, p: Piece, existing: bool = False) -> "PieceOut":
        return cls(
            id=p.id,
            title=p.title,
            composer=p.composer,
            status=p.status,
            error=p.error,
            original_name=p.original_name,
            from_omr=p.from_omr,
            movements=p.movements,
            readings=len(p.reading_keys or []),
            created_at=p.created_at,
            opened_at=p.opened_at,
            parts=p.parts,
            bars=p.bars,
            source=p.source,
            rereading=bool(p.rereading),
            can_reread=_can_reread(p),
            videos=(p.extra or {}).get("videos") or [],
            existing=existing,
            list_id=p.list_id,
        )


def _can_reread(p: Piece) -> bool:
    return (
        p.status == "ready"
        and p.from_omr
        and PurePosixPath(p.original_name).suffix.lower() == ".pdf"
        and not p.reading_keys
        and not p.rereading
    )


class PieceUpdate(CamelModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    composer: str | None = Field(None, max_length=200)
    opened: bool | None = Field(None, description="true: record that the piece was just opened")
    parts: int | None = Field(None, ge=0, le=100)
    bars: int | None = Field(None, ge=0, le=100000)
    list_id: str | None = Field(None, max_length=32, description="Put it in this list; null takes it out of its list")


class PieceEdits(CamelModel):
    """Saved per piece. `choices` is opaque to the server: one entry per part, as the app's editing session
    writes it (packages/core, SavedPartChoices)."""

    choices: list[Any] | None = None
    choices_at: int | None = Field(None, description="When the app saved the choices (ms); the newest save wins")
    settings: dict[str, Any] | None = None


MAX_EDITS_BYTES = 2 << 20


def _limit_body(request: Request) -> None:
    if int(request.headers.get("content-length") or 0) > MAX_EDITS_BYTES:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "Too much to save at once.")


Db = Annotated[Session, Depends(deps.db)]
Blobs = Annotated[BlobStore, Depends(deps.blobs)]
Me = Annotated[User, Depends(current_user)]


def _get(db: Session, me: User, piece_id: str, removed: bool = False) -> Piece:
    """The user's piece. Someone else's looks the same as a missing one; a removed one only when asked for."""
    p = db.get(Piece, piece_id)
    if not p or p.user_id != me.id or (p.deleted_at is not None) != removed:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Piece not found")
    return p


def _check_list(db: Session, me: User, list_id: str | None) -> str | None:
    if list_id and not db.get(PieceGroup, (me.id, list_id)):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "List not found")
    return list_id or None


async def _read_upload(file: UploadFile, limit: int) -> bytes:
    """Read the upload, refusing it as soon as it passes the limit (not after storing it all)."""
    chunks, size = [], 0
    while chunk := await file.read(1 << 20):
        size += len(chunk)
        if size > limit:
            raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, f"The file is too large (max {limit >> 20} MB).")
        chunks.append(chunk)
    return b"".join(chunks)


def create_piece(
    request: Request, db: Session, blobs: BlobStore, me: User, name: str, data: bytes, content_type: str | None,
    *, title: str | None = None, composer: str = "", source: dict[str, Any] | None = None,
) -> tuple[Piece, bool]:  # fmt: skip
    """Add a file to the user's library -> (piece, already there). A PDF or image is read in the background.
    The same file again (same name and size) gives the piece already made from it (unless reading it failed)."""
    if not data:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The file is empty.")
    ext = PurePosixPath(name).suffix.lower()
    same = db.scalars(
        select(Piece).where(
            Piece.user_id == me.id,
            Piece.original_name == name,
            Piece.original_size == len(data),
            Piece.status != "failed",
            Piece.deleted_at.is_(None),
        )
    ).first()
    if same:
        return same, True
    pid = new_id()
    folder = f"users/{me.id}/pieces/{pid}"
    original_key = f"{folder}/original{ext}"
    blobs.put(original_key, data, content_type or "application/octet-stream")
    from_omr = ext in IMAGE_EXTS
    piece = Piece(
        id=pid,
        user_id=me.id,
        title=(title or PurePosixPath(name).stem)[:200],
        composer=(composer or "")[:200],
        original_name=name,
        original_size=len(data),
        original_key=original_key,
        score_key=None if from_omr else original_key,
        reading_keys=[],
        from_omr=from_omr,
        status="reading" if from_omr else "ready",
        source=source,
    )
    db.add(piece)
    db.commit()
    if from_omr:
        request.app.state.recognizer.submit(pid)
    return piece, False


@router.post("", response_model=PieceOut, status_code=status.HTTP_201_CREATED)
async def upload(
    request: Request,
    file: UploadFile,
    response: Response,
    db: Db,
    blobs: Blobs,
    me: Me,
    settings: Annotated[Settings, Depends(deps.settings)],
    photos: Annotated[int, Form(ge=0, le=500, description="Photos of pages the app joined into this PDF")] = 0,
) -> PieceOut:
    name = PurePosixPath((file.filename or "score").replace("\\", "/")).name[:200] or "score"
    ext = PurePosixPath(name).suffix.lower()
    if ext not in XML_EXTS | IMAGE_EXTS:
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Please choose a PDF, an image (PNG, JPG, TIFF) or a MusicXML file."
        )
    data = await _read_upload(file, settings.max_upload_mb << 20)
    source = {"photos": photos} if photos and ext == ".pdf" else None
    piece, existing = create_piece(request, db, blobs, me, name, data, file.content_type, source=source)
    if existing:
        response.status_code = status.HTTP_200_OK
    return PieceOut.of(piece, existing=existing)


@router.get("", response_model=list[PieceOut])
def list_pieces(db: Db, me: Me) -> list[PieceOut]:
    rows = db.scalars(select(Piece).where(Piece.user_id == me.id, Piece.deleted_at.is_(None))).all()
    rows = sorted(rows, key=lambda p: max(p.opened_at or 0, p.created_at), reverse=True)
    return [PieceOut.of(p) for p in rows]


@router.get("/{piece_id}", response_model=PieceOut)
def get_piece(piece_id: str, db: Db, me: Me) -> PieceOut:
    return PieceOut.of(_get(db, me, piece_id))


@router.patch("/{piece_id}", response_model=PieceOut)
def update_piece(piece_id: str, body: PieceUpdate, db: Db, me: Me) -> PieceOut:
    p = _get(db, me, piece_id)
    if body.title is not None:
        p.title = body.title.strip() or p.title
    if body.composer is not None:
        p.composer = body.composer.strip()
    if body.opened:
        p.opened_at = now_ms()
    if body.parts is not None:
        p.parts = body.parts
    if body.bars is not None:
        p.bars = body.bars
    if "list_id" in body.model_fields_set:
        p.list_id = _check_list(db, me, body.list_id)
    db.commit()
    return PieceOut.of(p)


@router.delete("/{piece_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_piece(piece_id: str, db: Db, me: Me) -> None:
    # Removed pieces keep their files and choices, so "Undo" can bring them back. (A clean-up of pieces removed
    # long ago, and deleting a user's data for good, come with accounts.)
    _get(db, me, piece_id).deleted_at = now_ms()
    db.commit()


@router.post("/{piece_id}/restore", response_model=PieceOut)
def restore_piece(piece_id: str, db: Db, me: Me) -> PieceOut:
    p = _get(db, me, piece_id, removed=True)
    p.deleted_at = None
    db.commit()
    return PieceOut.of(p)


@router.post("/{piece_id}/reread", response_model=PieceOut, status_code=status.HTTP_202_ACCEPTED)
def reread_piece(piece_id: str, request: Request, db: Db, me: Me) -> PieceOut:
    p = _get(db, me, piece_id)
    if not _can_reread(p):
        raise HTTPException(status.HTTP_409_CONFLICT, "Only a PDF read once can be read again.")
    p.rereading, p.error = True, None
    db.commit()
    request.app.state.recognizer.submit_reread(p.id)
    return PieceOut.of(p)


def _file(blobs: BlobStore, key: str | None) -> Response:
    if not key:
        raise HTTPException(status.HTTP_409_CONFLICT, "The score isn't ready yet.")
    try:
        data = blobs.get(key)
    except BlobNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File missing") from None
    ctype = MXL if key.endswith(".mxl") else "application/xml"
    # a piece's files never change once written, so the browser may keep them
    return Response(data, media_type=ctype, headers={"Cache-Control": "private, max-age=31536000, immutable"})


@router.get("/{piece_id}/score")
def score(piece_id: str, db: Db, blobs: Blobs, me: Me) -> Response:
    return _file(blobs, _get(db, me, piece_id).score_key)


@router.get("/{piece_id}/readings/{n}")
def reading(piece_id: str, n: int, db: Db, blobs: Blobs, me: Me) -> Response:
    keys = _get(db, me, piece_id).reading_keys or []
    if not 0 <= n < len(keys):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such reading")
    return _file(blobs, keys[n])


@router.get("/{piece_id}/edits", response_model=PieceEdits)
def get_edits(piece_id: str, db: Db, me: Me) -> PieceEdits:
    p = _get(db, me, piece_id)
    return PieceEdits(choices=p.choices, choices_at=p.choices_at, settings=p.settings)


@router.put("/{piece_id}/edits", response_model=PieceEdits, dependencies=[Depends(_limit_body)])
def save_edits(piece_id: str, body: PieceEdits, db: Db, me: Me) -> PieceEdits:
    p = _get(db, me, piece_id)
    if "settings" in body.model_fields_set:
        p.settings = body.settings
    if "choices" in body.model_fields_set:
        newer_here = p.choices_at and body.choices_at and body.choices_at < p.choices_at
        if not newer_here:  # an older save (say, from a device that was offline) doesn't replace a newer one
            p.choices = body.choices
            p.choices_at = body.choices_at or now_ms()
    db.commit()
    return PieceEdits(choices=p.choices, choices_at=p.choices_at, settings=p.settings)


# ---------- performances ----------
YT_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")


class VideoIn(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(pattern=YT_ID.pattern)
    title: str = Field("", max_length=200)
    channel: str = Field("", max_length=120)
    taps: list[tuple[float, float]] = Field(default_factory=list, max_length=2000)


@router.put("/{piece_id}/videos", response_model=PieceOut)
def put_videos(piece_id: str, body: list[VideoIn], db: Db, me: Me) -> PieceOut:
    """The piece's YouTube videos, each with its sync taps [score position, video seconds]."""
    if len(body) > 20:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Up to 20 videos per piece.")
    p = _get(db, me, piece_id)
    videos, seen = [], set()
    for v in body:
        if v.id in seen:
            continue
        seen.add(v.id)
        taps = sorted(
            [[round(q, 4), round(t, 3)] for q, t in v.taps if 0 <= q < 1e6 and 0 <= t < 86400], key=lambda x: x[1]
        )
        videos.append({"id": v.id, "title": v.title, "channel": v.channel,
                       "thumb": f"https://i.ytimg.com/vi/{v.id}/mqdefault.jpg", "taps": taps})  # fmt: skip
    p.extra = {**(p.extra or {}), "videos": videos}
    db.commit()
    return PieceOut.of(p)


# ---------- a piece cut out of a book (Split a book) ----------
@router.post("/from-book", response_model=PieceOut, status_code=status.HTTP_201_CREATED)
async def add_from_book(
    request: Request,
    file: UploadFile,
    response: Response,
    db: Db,
    blobs: Blobs,
    me: Annotated[User, Depends(require("split_book"))],
    settings: Annotated[Settings, Depends(deps.settings)],
    title: Annotated[str, Form(max_length=200)] = "",
    composer: Annotated[str, Form(max_length=200)] = "",
    book: Annotated[str, Form(max_length=200)] = "",
    pages: Annotated[str, Form(max_length=20, pattern=r"^(\d{1,4}(-\d{1,4})?)?$")] = "",
    list_id: Annotated[str, Form(alias="listId", max_length=32)] = "",
) -> PieceOut:
    """One piece's pages, cut from a book in the browser; read in the background like any PDF. With a listId,
    the piece goes in that list (a piece already in the library is moved there)."""
    group = _check_list(db, me, list_id)
    data = await _read_upload(file, settings.max_upload_mb << 20)
    if not data.startswith(b"%PDF"):
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Expected a PDF.")
    name = PurePosixPath((file.filename or "piece.pdf").replace("\\", "/")).name[:200] or "piece.pdf"
    if not name.lower().endswith(".pdf"):
        name += ".pdf"
    source = {"book": {"name": book.strip(), "pages": pages}} if book.strip() else None
    piece, existing = create_piece(request, db, blobs, me, name, data, "application/pdf",
                                   title=title.strip() or None, composer=composer.strip(), source=source)  # fmt: skip
    if group and piece.list_id != group:
        piece.list_id = group
        db.commit()
    if existing:
        response.status_code = status.HTTP_200_OK
    return PieceOut.of(piece, existing=existing)

"""Recordings: takes saved from Record & rate, with their rating.

    GET    /api/recordings[?piece=<id>]   my recordings, newest first
    POST   /api/recordings                save a take (multipart: file = WAV, meta = JSON)   [Rate pieces]
    GET    /api/recordings/{id}
    PATCH  /api/recordings/{id}           rename
    DELETE /api/recordings/{id}           remove (kept, so it can be restored)
    POST   /api/recordings/{id}/restore
    GET    /api/recordings/{id}/audio     the audio; supports Range requests, so players can seek

Takes arrive as Opus in WebM (compressed in the browser) or WAV (compressed here) and are stored as Opus at 96 kbps
in WebM: practically indistinguishable for a solo guitar, about 7 times smaller. Recordings saved before that, and
those imported from the original app, stay WAV.

The audio goes to the blob store (a cloud bucket when hosted), never served to anyone but its owner.
"""

import json
import re
import secrets
import time
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Form, Header, HTTPException, Query, Response, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import User, current_user, require
from ..models import Piece, Recording, now_ms
from ..services.audio import AudioError, store_take
from ..storage import BlobNotFound, BlobStore
from . import deps
from .pieces import CamelModel, _read_upload

router = APIRouter(prefix="/api/recordings", tags=["recordings"])

REC_ID = re.compile(r"^[A-Za-z0-9_-]{4,32}$")
MAX_AUDIO = 60 << 20  # about 11 minutes of 16-bit mono at 48 kHz
LEVELS = {"good", "fair", "poor"}


def _str(n: int):
    return Field("", max_length=n)


class Scores(BaseModel):
    model_config = ConfigDict(extra="ignore")
    overall: int = Field(ge=0, le=100)
    notes: int | None = Field(None, ge=0, le=100)
    timing: int | None = Field(None, ge=0, le=100)
    tone: int | None = Field(None, ge=0, le=100)
    label: str = _str(40)


class PointerIn(BaseModel):
    model_config = ConfigDict(extra="ignore")
    title: str = _str(200)
    text: str = _str(600)
    sev: int = Field(0, ge=0, le=3)


class RecordingMeta(CamelModel):
    """What the app sends with a take; checked and trimmed, anything else is dropped."""

    model_config = CamelModel.model_config | {"extra": "ignore"}

    piece_id: str | None = Field(None, max_length=32)
    title: str = Field("Recording", max_length=200)
    composer: str = _str(200)
    part: str = _str(120)
    name: str = _str(120)
    mode: Literal["metronome", "free"] = "free"
    bpm: int | None = Field(None, ge=1, le=600)
    bars: str = _str(60)
    bar_from: str = _str(12)
    bar_to: str = _str(12)
    scores: Scores | None = None
    metrics: dict[str, int | float | None] = Field(default_factory=dict, max_length=20)
    bar_levels: list[tuple[str, str]] = Field(default_factory=list, max_length=2000)
    pointers: list[PointerIn] = Field(default_factory=list, max_length=8)
    duration: int | None = Field(None, ge=0, le=3600)
    # learning mode: one recording of several passes, with each pass's overall score (None: couldn't be rated)
    passes: list[Annotated[int, Field(ge=0, le=100)] | None] = Field(default_factory=list, max_length=50)


class RenameIn(BaseModel):
    name: str = Field(max_length=120)


Db = Annotated[Session, Depends(deps.db)]
Blobs = Annotated[BlobStore, Depends(deps.blobs)]
Me = Annotated[User, Depends(current_user)]


def audio_format(r: Recording) -> str:
    """ "opus" (saved since recordings were compressed) or "wav" (earlier ones, and the original app's)."""
    return "opus" if r.audio_key.endswith(".webm") else "wav"


MIME = {"opus": "audio/webm", "wav": "audio/wav"}


def out(r: Recording) -> dict[str, Any]:
    return {**r.meta, "id": r.id, "pieceId": r.piece_id, "title": r.title, "name": r.name, "size": r.size,
            "duration": r.duration, "created": r.created_at, "format": audio_format(r)}  # fmt: skip


def _get(db: Session, me: User, rec_id: str, removed: bool = False) -> Recording:
    r = db.get(Recording, (me.id, rec_id)) if REC_ID.match(rec_id or "") else None
    if not r or (r.deleted_at is not None) != removed:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such recording")
    return r


def new_rec_id() -> str:
    return time.strftime("%Y%m%d-%H%M%S") + "-" + secrets.token_hex(3)


def is_wav(data: bytes) -> bool:
    return len(data) > 44 and data[:4] == b"RIFF" and data[8:12] == b"WAVE"


def clean_meta(m: RecordingMeta) -> dict[str, Any]:
    d = m.model_dump(by_alias=True, exclude={"piece_id", "title", "name", "duration"})
    d["barLevels"] = [[b, lv] for b, lv in m.bar_levels if lv in LEVELS]
    d["metrics"] = {k[:24]: v for k, v in m.metrics.items()}
    return d


def link_piece(db: Session, me: User, piece_id: str | None) -> str | None:
    """Only a piece of this user can be linked."""
    if not piece_id:
        return None
    p = db.get(Piece, piece_id)
    return piece_id if p and p.user_id == me.id else None


@router.get("")
def list_recordings(db: Db, me: Me, piece: Annotated[str | None, Query(max_length=32)] = None) -> list[dict]:
    q = select(Recording).where(Recording.user_id == me.id, Recording.deleted_at.is_(None))
    if piece:
        q = q.where(Recording.piece_id == piece)
    return [out(r) for r in db.scalars(q.order_by(Recording.created_at.desc()))]


@router.post("", status_code=status.HTTP_201_CREATED)
async def save_recording(
    file: UploadFile,
    db: Db,
    blobs: Blobs,
    me: Annotated[User, Depends(require("rate_pieces"))],
    meta: Annotated[str, Form(max_length=200_000)] = "{}",
) -> dict:
    try:
        m = RecordingMeta.model_validate(json.loads(meta))
    except (ValueError, ValidationError):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "The rating sent with the recording isn't valid."
        ) from None
    data = await _read_upload(file, MAX_AUDIO)
    # stored as Opus at 96 kbps (about 7× smaller; the rating was made from the original in the browser): the browser
    # usually sends it already compressed (WebM), otherwise WAV, compressed here
    try:
        opus, seconds = await run_in_threadpool(store_take, data)
    except AudioError as e:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, str(e)) from None
    rid = new_rec_id()
    key = f"users/{me.id}/recordings/{rid}.webm"
    blobs.put(key, opus, MIME["opus"])
    r = Recording(user_id=me.id, id=rid, piece_id=link_piece(db, me, m.piece_id), title=m.title.strip() or "Recording",
                  name=m.name.strip(), audio_key=key, size=len(opus), duration=m.duration or round(seconds),
                  overall=m.scores.overall if m.scores else None, meta=clean_meta(m))  # fmt: skip
    db.add(r)
    db.commit()
    return out(r)


@router.get("/{rec_id}")
def get_recording(rec_id: str, db: Db, me: Me) -> dict:
    return out(_get(db, me, rec_id))


@router.patch("/{rec_id}")
def rename_recording(rec_id: str, body: RenameIn, db: Db, me: Me) -> dict:
    r = _get(db, me, rec_id)
    r.name = body.name.strip()
    db.commit()
    return out(r)


@router.delete("/{rec_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_recording(rec_id: str, db: Db, me: Me) -> None:
    _get(db, me, rec_id).deleted_at = now_ms()
    db.commit()


@router.post("/{rec_id}/restore")
def restore_recording(rec_id: str, db: Db, me: Me) -> dict:
    r = _get(db, me, rec_id, removed=True)
    r.deleted_at = None
    db.commit()
    return out(r)


RANGE = re.compile(r"^bytes=(\d*)-(\d*)$")


@router.get("/{rec_id}/audio")
def recording_audio(
    rec_id: str, db: Db, blobs: Blobs, me: Me, range: Annotated[str | None, Header()] = None
) -> Response:
    r = _get(db, me, rec_id)
    try:
        data = blobs.get(r.audio_key)
    except BlobNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Audio missing") from None
    size = len(data)
    headers = {"Accept-Ranges": "bytes", "Cache-Control": "private, max-age=31536000, immutable"}
    m = RANGE.match(range or "")
    if not m or (not m[1] and not m[2]):
        return Response(data, media_type=MIME[audio_format(r)], headers=headers)
    if m[1]:
        start, end = int(m[1]), min(size - 1, int(m[2])) if m[2] else size - 1
    else:  # the last n bytes
        start, end = max(0, size - int(m[2])), size - 1
    if start >= size or end < start:
        return Response(status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE, headers={"Content-Range": f"bytes */{size}"})
    headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    return Response(
        data[start : end + 1],
        status_code=status.HTTP_206_PARTIAL_CONTENT,
        media_type=MIME[audio_format(r)],
        headers=headers,
    )

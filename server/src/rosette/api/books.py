"""Practice books: PDFs of method books and studies, each with exercises (a title and a page).

    GET    /api/books                my books
    POST   /api/books                upload (multipart: file, title, short, pages)
    PATCH  /api/books/{id}           rename, page count, my exercises
    DELETE /api/books/{id}           remove (kept, so it can be restored)
    POST   /api/books/{id}/restore
    GET    /api/books/{id}/file      the PDF

A book's PDF is only ever served to its owner. (Sharing books with everyone, by an admin, comes with accounts.)
"""

import re
import secrets
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Form, HTTPException, Response, UploadFile, status
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import User, current_user
from ..config import Settings
from ..models import Book, now_ms
from ..storage import BlobNotFound, BlobStore
from . import deps
from .pieces import CamelModel, _read_upload

router = APIRouter(prefix="/api/books", tags=["books"])

BOOK_ID = re.compile(r"^[a-z0-9][a-z0-9-]{0,47}$")
KEYS = {"C", "C#", "Db", "D", "D#", "Eb", "E", "F", "F#", "Gb", "G", "G#", "Ab", "A", "A#", "Bb", "B"}
MODES = {"major", "minor-any", "minor-natural", "minor-harmonic", "minor-melodic"}
KINDS = {"scale", "arpeggio", "study"}


class BookOut(CamelModel):
    id: str
    title: str
    short: str
    pages: int | None
    template: str | None
    exercises: list[dict[str, Any]]
    size: int
    source: dict[str, Any] | None
    created_at: int

    @classmethod
    def of(cls, b: Book) -> "BookOut":
        return cls(
            id=b.id, title=b.title, short=b.short, pages=b.pages, template=b.template, exercises=b.exercises or [],
            size=b.size, source=b.source, created_at=b.created_at,
        )  # fmt: skip


class BookUpdate(CamelModel):
    title: str | None = Field(None, max_length=200)
    short: str | None = Field(None, max_length=40)
    pages: int | None = Field(None, ge=1, le=5000)
    exercises: list[Any] | None = Field(None, max_length=500)


def clean_exercises(items: list[Any]) -> list[dict[str, Any]]:
    """The user's exercises, checked: a title and a page each, and only known kinds, keys and modes."""
    out = []
    for x in items:
        if not isinstance(x, dict) or not str(x.get("title") or "").strip():
            continue
        try:
            page = max(1, min(5000, int(x.get("page") or 1)))
        except (TypeError, ValueError):
            page = 1
        e: dict[str, Any] = {
            "id": re.sub(r"[^a-z0-9-]", "", str(x.get("id") or "").lower())[:24] or "x-" + secrets.token_hex(4),
            "title": str(x["title"]).strip()[:120],
            "page": page,
            "kind": x.get("kind") if x.get("kind") in KINDS else "study",
        }
        for k, n in (("group", 60), ("tip", 500)):
            if x.get(k):
                e[k] = str(x[k]).strip()[:n]
        if x.get("key") in KEYS:
            e["key"] = x["key"]
            if x.get("mode") in MODES:
                e["mode"] = x["mode"]
        if isinstance(x.get("count"), int) and 1 < x["count"] <= 200:
            e["count"] = x["count"]
        out.append(e)
    return out


Db = Annotated[Session, Depends(deps.db)]
Blobs = Annotated[BlobStore, Depends(deps.blobs)]
Me = Annotated[User, Depends(current_user)]


def _get(db: Session, me: User, book_id: str, removed: bool = False) -> Book:
    b = db.get(Book, (me.id, book_id)) if BOOK_ID.match(book_id or "") else None
    if not b or (b.deleted_at is not None) != removed:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Book not found")
    return b


@router.get("", response_model=list[BookOut])
def list_books(db: Db, me: Me) -> list[BookOut]:
    rows = db.scalars(select(Book).where(Book.user_id == me.id, Book.deleted_at.is_(None)).order_by(Book.created_at))
    return [BookOut.of(b) for b in rows]


@router.post("", response_model=BookOut, status_code=status.HTTP_201_CREATED)
async def upload_book(
    file: UploadFile,
    db: Db,
    blobs: Blobs,
    me: Me,
    settings: Annotated[Settings, Depends(deps.settings)],
    title: Annotated[str, Form(max_length=200)] = "",
    short: Annotated[str, Form(max_length=40)] = "",
    pages: Annotated[int | None, Form(ge=1, le=5000)] = None,
) -> BookOut:
    data = await _read_upload(file, settings.max_upload_mb << 20)
    if not data.startswith(b"%PDF"):
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Please choose a PDF.")
    bid = "b-" + secrets.token_hex(4)
    key = f"users/{me.id}/books/{bid}.pdf"
    blobs.put(key, data, "application/pdf")
    name = (title or (file.filename or "Book").rsplit(".", 1)[0]).strip()[:200] or "Book"
    b = Book(user_id=me.id, id=bid, title=name, short=(short.strip() or name)[:40], file_key=key, size=len(data),
             pages=pages, template=None, exercises=[])  # fmt: skip
    db.add(b)
    db.commit()
    return BookOut.of(b)


@router.patch("/{book_id}", response_model=BookOut)
def update_book(book_id: str, body: BookUpdate, db: Db, me: Me) -> BookOut:
    b = _get(db, me, book_id)
    if body.title is not None:
        b.title = body.title.strip() or b.title
    if body.short is not None:
        b.short = body.short.strip() or b.short
    if body.pages is not None:
        b.pages = body.pages
    if body.exercises is not None:
        b.exercises = clean_exercises(body.exercises)
    db.commit()
    return BookOut.of(b)


@router.delete("/{book_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_book(book_id: str, db: Db, me: Me) -> None:
    _get(db, me, book_id).deleted_at = now_ms()
    db.commit()


@router.post("/{book_id}/restore", response_model=BookOut)
def restore_book(book_id: str, db: Db, me: Me) -> BookOut:
    b = _get(db, me, book_id, removed=True)
    b.deleted_at = None
    db.commit()
    return BookOut.of(b)


@router.get("/{book_id}/file")
def book_file(book_id: str, db: Db, blobs: Blobs, me: Me) -> Response:
    b = _get(db, me, book_id)
    try:
        data = blobs.get(b.file_key)
    except BlobNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File missing") from None
    return Response(
        data, media_type="application/pdf", headers={"Cache-Control": "private, max-age=31536000, immutable"}
    )

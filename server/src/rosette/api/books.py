"""Practice books: PDFs of method books and studies, each with exercises (a title and a page).

    GET    /api/books                my books
    POST   /api/books                upload (multipart: file, title, short, pages)
    PATCH  /api/books/{id}           rename, page count, my exercises
    DELETE /api/books/{id}           remove (kept, so it can be restored)
    POST   /api/books/{id}/restore
    GET    /api/books/{id}/file      the PDF
    POST   /api/books/{id}/share     { confirm: true }: an admin shares it with everyone

    GET    /api/shared-books                 the shared library
    POST   /api/shared-books/{id}/import     add a copy to my books
    GET    /api/shared-books/{id}/file
    DELETE /api/shared-books/{id}            stop sharing (admins); copies people added stay theirs

A book's PDF is only served to its owner. Sharing is an admin action that needs a confirmation that the book is
public domain or theirs to share; it copies the book into the shared library and records who shared it and when.
"""

import re
import secrets
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Form, HTTPException, Response, UploadFile, status
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import User, current_user, require_admin
from ..config import Settings
from ..models import Book, SharedBook, now_ms
from ..storage import BlobNotFound, BlobStore
from . import deps
from .pieces import CamelModel, _read_upload

router = APIRouter(prefix="/api/books", tags=["books"])
shared_router = APIRouter(prefix="/api/shared-books", tags=["books"])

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
    # the shared book it was copied from, and whether it's shared now (its id in the shared library)
    shared_from: str | None = None
    shared_as: str | None = None

    @classmethod
    def of(cls, b: Book, shared_as: str | None = None) -> "BookOut":
        return cls(
            id=b.id, title=b.title, short=b.short, pages=b.pages, template=b.template, exercises=b.exercises or [],
            size=b.size, source=b.source, created_at=b.created_at, shared_from=(b.source or {}).get("sharedFrom"),
            shared_as=shared_as,
        )  # fmt: skip


class SharedOut(CamelModel):
    id: str
    title: str
    short: str
    pages: int | None
    template: str | None
    exercises: list[dict[str, Any]]
    size: int
    shared_at: int
    shared_by: str | None = None  # admins only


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


def _shared_ids(db: Session, me: User) -> dict[str, str]:
    """my book id -> its id in the shared library"""
    return dict(db.execute(select(SharedBook.from_book, SharedBook.id).where(SharedBook.from_user == me.id)).all())


@router.get("", response_model=list[BookOut])
def list_books(db: Db, me: Me) -> list[BookOut]:
    rows = db.scalars(select(Book).where(Book.user_id == me.id, Book.deleted_at.is_(None)).order_by(Book.created_at))
    shared = _shared_ids(db, me)
    return [BookOut.of(b, shared.get(b.id)) for b in rows]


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


# ---------- the shared library ----------
class ShareIn(CamelModel):
    confirm: bool = False


TEMPLATES = ("segovia", "grades", "giuliani")


@router.post("/{book_id}/share", response_model=SharedOut)
def share_book(
    book_id: str, body: ShareIn, db: Db, blobs: Blobs, me: Annotated[User, Depends(require_admin)]
) -> SharedOut:
    if not body.confirm:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Please confirm you have the right to share this book.")
    b = _get(db, me, book_id)
    sb = db.scalar(select(SharedBook).where(SharedBook.from_user == me.id, SharedBook.from_book == b.id))
    if not sb:
        sid = "s-" + secrets.token_hex(4)
        sb = SharedBook(
            id=sid, file_key=f"shared/books/{sid}.pdf", from_user=me.id, from_book=b.id, size=0, title="", short=""
        )
        db.add(sb)
    blobs.put(sb.file_key, blobs.get(b.file_key), "application/pdf")
    # sharing again updates the shared copy (title, exercises, a new PDF)
    sb.title, sb.short, sb.pages, sb.template, sb.exercises = b.title, b.short, b.pages, b.template, b.exercises or []
    sb.size, sb.shared_by, sb.shared_at, sb.rights_confirmed = b.size, me.id, now_ms(), True
    db.commit()
    return _shared_out(sb, me)


def _shared_out(sb: SharedBook, me: User) -> SharedOut:
    return SharedOut(id=sb.id, title=sb.title, short=sb.short, pages=sb.pages, template=sb.template,
                     exercises=sb.exercises or [], size=sb.size, shared_at=sb.shared_at,
                     shared_by=sb.shared_by if me.is_admin else None)  # fmt: skip


def _shared(db: Session, sid: str) -> SharedBook:
    sb = db.get(SharedBook, sid) if BOOK_ID.match(sid or "") else None
    if not sb:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That book is no longer in the shared library.")
    return sb


@shared_router.get("", response_model=list[SharedOut])
def list_shared(db: Db, me: Me) -> list[SharedOut]:
    return [_shared_out(sb, me) for sb in db.scalars(select(SharedBook).order_by(SharedBook.title))]


@shared_router.post("/{sid}/import", response_model=BookOut)
def import_shared(sid: str, response: Response, db: Db, blobs: Blobs, me: Me) -> BookOut:
    sb = _shared(db, sid)
    for b in db.scalars(select(Book).where(Book.user_id == me.id, Book.deleted_at.is_(None))):
        if (b.source or {}).get("sharedFrom") == sid or (sb.from_user == me.id and sb.from_book == b.id):
            response.status_code = status.HTTP_200_OK
            return BookOut.of(b)  # already in my books
    # a built-in book keeps its usual id when it's free, so its practice log entries group the same way
    bid = (
        sb.template
        if sb.template in TEMPLATES and not db.get(Book, (me.id, sb.template))
        else "b-" + secrets.token_hex(4)
    )
    key = f"users/{me.id}/books/{bid}-{secrets.token_hex(2)}.pdf"
    try:
        blobs.put(key, blobs.get(sb.file_key), "application/pdf")
    except BlobNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "The shared book's file is missing.") from None
    old = db.get(Book, (me.id, bid))  # a removed book with the same id: replaced
    if old:
        db.delete(old)
        db.flush()
    b = Book(user_id=me.id, id=bid, title=sb.title, short=sb.short, file_key=key, size=sb.size, pages=sb.pages,
             template=sb.template, exercises=sb.exercises or [], source={"sharedFrom": sid})  # fmt: skip
    db.add(b)
    db.commit()
    response.status_code = status.HTTP_201_CREATED
    return BookOut.of(b)


@shared_router.get("/{sid}/file")
def shared_file(sid: str, db: Db, blobs: Blobs, _: Me) -> Response:
    sb = _shared(db, sid)
    try:
        data = blobs.get(sb.file_key)
    except BlobNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File missing") from None
    return Response(data, media_type="application/pdf", headers={"Cache-Control": "private, max-age=3600"})


@shared_router.delete("/{sid}", status_code=status.HTTP_204_NO_CONTENT)
def unshare(sid: str, db: Db, blobs: Blobs, _: Annotated[User, Depends(require_admin)]) -> None:
    sb = _shared(db, sid)
    blobs.delete(sb.file_key)
    db.delete(sb)
    db.commit()

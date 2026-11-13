"""Database tables. Each change to this file comes with a migration in server/migrations/versions."""

import time
import uuid

from sqlalchemy import JSON, Boolean, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


def now_ms() -> int:
    return int(time.time() * 1000)


def new_id() -> str:
    return uuid.uuid4().hex[:16]


class Piece(Base):
    """A piece of music a user added. Its files (the upload, the recognised score and the other readings)
    live in the blob store under users/<user>/pieces/<id>/; this row says where and what state it's in."""

    __tablename__ = "pieces"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(String(64), index=True)
    title: Mapped[str] = mapped_column(String(200))
    composer: Mapped[str] = mapped_column(String(200), default="")
    original_name: Mapped[str] = mapped_column(String(255))
    original_size: Mapped[int] = mapped_column(Integer)
    original_key: Mapped[str] = mapped_column(String(400))
    # the MusicXML to show; for a PDF, the best single reading (the others are combined bar by bar in the app)
    score_key: Mapped[str | None] = mapped_column(String(400), nullable=True)
    reading_keys: Mapped[list[str]] = mapped_column(JSON, default=list)
    from_omr: Mapped[bool] = mapped_column(Boolean, default=False)
    movements: Mapped[int] = mapped_column(Integer, default=1)
    # "reading" (recognition running), "ready" or "failed"
    status: Mapped[str] = mapped_column(String(16), default="ready")
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[int] = mapped_column(Integer, default=now_ms)
    updated_at: Mapped[int] = mapped_column(Integer, default=now_ms, onupdate=now_ms)
    opened_at: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # the user's fingering choices per part (locks, pins, pitch fixes, added notes) and when they were saved
    choices: Mapped[list | None] = mapped_column(JSON, nullable=True)
    choices_at: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # how the piece is set up: style, tuning, capo, highest fret, octave, part shown...
    settings: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # shown in the library: how many guitar parts and bars (recorded when the piece is first opened)
    parts: Mapped[int | None] = mapped_column(Integer, nullable=True)
    bars: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # where it came from (a book and its pages, an import) and things later modules use (videos)
    source: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    extra: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # a PDF being read again at more resolutions (the piece stays usable meanwhile)
    rereading: Mapped[bool] = mapped_column(Boolean, default=False)
    # removed from the library (kept, so it can be restored)
    deleted_at: Mapped[int | None] = mapped_column(Integer, nullable=True)

    __table_args__ = (Index("ix_pieces_user_created", "user_id", "created_at"),)


class PracticeSession(Base):
    """One practice session. The session itself is a document (`data`, the shape the app works with, which grows
    as features arrive: takes, ratings...); the columns copied out of it are the ones looked up by."""

    __tablename__ = "practice_sessions"

    user_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    # made by the app, so the same session can be saved repeatedly (and offline) without duplicates
    id: Mapped[str] = mapped_column(String(48), primary_key=True)
    day: Mapped[str] = mapped_column(String(10))  # the user's local day, "2026-11-13"
    item_id: Mapped[str] = mapped_column(String(80))
    book: Mapped[str] = mapped_column(String(64))
    piece_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    seconds: Mapped[int] = mapped_column(Integer, default=0)
    data: Mapped[dict] = mapped_column(JSON)
    updated_at: Mapped[int] = mapped_column(Integer, default=now_ms, onupdate=now_ms)

    __table_args__ = (Index("ix_practice_user_day", "user_id", "day"),)


class UserPrefs(Base):
    """Settings that belong to the person, not a piece (the daily practice goal...)."""

    __tablename__ = "user_prefs"

    user_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    practice: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class Book(Base):
    """A practice book (a PDF) of one user. Ids are per user, so the known books keep the ids the practice log
    uses ("segovia", "grades", "giuliani"). `template` names a built-in exercise list (packages/core catalog);
    `exercises` are the user's own (a title and a page each)."""

    __tablename__ = "books"

    user_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    id: Mapped[str] = mapped_column(String(48), primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    short: Mapped[str] = mapped_column(String(40))
    file_key: Mapped[str] = mapped_column(String(400))
    size: Mapped[int] = mapped_column(Integer)
    pages: Mapped[int | None] = mapped_column(Integer, nullable=True)
    template: Mapped[str | None] = mapped_column(String(32), nullable=True)
    exercises: Mapped[list] = mapped_column(JSON, default=list)
    source: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[int] = mapped_column(Integer, default=now_ms)
    updated_at: Mapped[int] = mapped_column(Integer, default=now_ms, onupdate=now_ms)
    deleted_at: Mapped[int | None] = mapped_column(Integer, nullable=True)


class Recording(Base):
    """A take saved from Record & rate: the audio (a WAV in the blob store) and how it was rated. `meta` holds the
    rating as the app shows it (scores, bar by bar, pointers, tempo, bars played); the columns are what lists
    and filters use."""

    __tablename__ = "recordings"

    user_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    piece_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    title: Mapped[str] = mapped_column(String(200))
    name: Mapped[str] = mapped_column(String(120), default="")
    audio_key: Mapped[str] = mapped_column(String(400))
    size: Mapped[int] = mapped_column(Integer)
    duration: Mapped[int | None] = mapped_column(Integer, nullable=True)
    overall: Mapped[int | None] = mapped_column(Integer, nullable=True)
    meta: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[int] = mapped_column(Integer, default=now_ms)
    deleted_at: Mapped[int | None] = mapped_column(Integer, nullable=True)

    __table_args__ = (Index("ix_recordings_user_piece", "user_id", "piece_id"),)

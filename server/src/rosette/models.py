"""Database tables. Each change to this file comes with a migration in server/migrations/versions."""

import time
import uuid

from sqlalchemy import JSON, BigInteger, Boolean, Index, Integer, String, Text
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
    original_size: Mapped[int] = mapped_column(BigInteger)
    original_key: Mapped[str] = mapped_column(String(400))
    # the MusicXML to show; for a PDF, the best single reading (the others are combined bar by bar in the app)
    score_key: Mapped[str | None] = mapped_column(String(400), nullable=True)
    reading_keys: Mapped[list[str]] = mapped_column(JSON, default=list)
    from_omr: Mapped[bool] = mapped_column(Boolean, default=False)
    movements: Mapped[int] = mapped_column(Integer, default=1)
    # "reading" (recognition running), "ready" or "failed"
    status: Mapped[str] = mapped_column(String(16), default="ready")
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[int] = mapped_column(BigInteger, default=now_ms)
    updated_at: Mapped[int] = mapped_column(BigInteger, default=now_ms, onupdate=now_ms)
    opened_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    # the user's fingering choices per part (locks, pins, pitch fixes, added notes) and when they were saved
    choices: Mapped[list | None] = mapped_column(JSON, nullable=True)
    choices_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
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
    deleted_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    # the list (group) it is in, in the library; none: not in a list
    list_id: Mapped[str | None] = mapped_column(String(32), nullable=True)

    __table_args__ = (Index("ix_pieces_user_created", "user_id", "created_at"),)


class PieceGroup(Base):
    """A list of pieces in a user's library ("Sor, 20 Studies", "Recital"). A piece is in at most one list;
    removing a list leaves its pieces in the library, outside any list."""

    __tablename__ = "piece_lists"

    user_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(120))
    # the order lists are shown in (smallest first)
    position: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[int] = mapped_column(BigInteger, default=now_ms)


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
    updated_at: Mapped[int] = mapped_column(BigInteger, default=now_ms, onupdate=now_ms)

    __table_args__ = (Index("ix_practice_user_day", "user_id", "day"),)


class LearningEntry(Base):
    """Time spent learning a piece (reading it through, working out fingerings): a note in a log of its own, kept
    apart from practice time, its graphs and its streaks."""

    __tablename__ = "learning_log"

    user_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    day: Mapped[str] = mapped_column(String(10))  # the user's local day, "2026-11-24"
    minutes: Mapped[int] = mapped_column(Integer, default=0)
    title: Mapped[str] = mapped_column(String(200))  # the piece's name (kept if the piece is removed)
    piece_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    note: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[int] = mapped_column(BigInteger, default=now_ms)

    __table_args__ = (Index("ix_learning_user_day", "user_id", "day"),)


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
    size: Mapped[int] = mapped_column(BigInteger)
    pages: Mapped[int | None] = mapped_column(Integer, nullable=True)
    template: Mapped[str | None] = mapped_column(String(32), nullable=True)
    exercises: Mapped[list] = mapped_column(JSON, default=list)
    source: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[int] = mapped_column(BigInteger, default=now_ms)
    updated_at: Mapped[int] = mapped_column(BigInteger, default=now_ms, onupdate=now_ms)
    deleted_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)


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
    size: Mapped[int] = mapped_column(BigInteger)
    duration: Mapped[int | None] = mapped_column(Integer, nullable=True)
    overall: Mapped[int | None] = mapped_column(Integer, nullable=True)
    meta: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[int] = mapped_column(BigInteger, default=now_ms)
    deleted_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)

    __table_args__ = (Index("ix_recordings_user_piece", "user_id", "piece_id"),)


class UserRow(Base):
    """An account. Signs in with a password, Google, or both. `profile` holds what the person tells about
    themselves (instrument, level, bio, favourite pieces); `grants` are special features given by an admin."""

    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    username: Mapped[str] = mapped_column(String(32))
    # lower case, so "Alice" and "alice" are the same name
    username_key: Mapped[str] = mapped_column(String(32), unique=True)
    email: Mapped[str | None] = mapped_column(String(254), unique=True, nullable=True)  # lower case
    name: Mapped[str] = mapped_column(String(80), default="")
    role: Mapped[str] = mapped_column(String(16), default="user")  # "user" or "admin"
    password_hash: Mapped[str | None] = mapped_column(String(200), nullable=True)
    google_sub: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    profile: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    grants: Mapped[list] = mapped_column(JSON, default=list)
    # the person's own choices for the app's options (api/options): {"home_messages": false}; missing = on
    options: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # terms the person accepted in the app, and when (ms): {"imslp": 1794...}
    terms: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # billing later: a plan name and when it ends (ms); features list which plans include them
    plan: Mapped[str | None] = mapped_column(String(32), nullable=True)
    plan_ends: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    disabled: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[int] = mapped_column(BigInteger, default=now_ms)
    last_login: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    # removed by an admin: can't sign in; their data is kept
    deleted_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)


class AuthSession(Base):
    """A signed-in browser or app. Only a SHA-256 hash of the token is stored, so a copy of the database can't be
    used to sign in."""

    __tablename__ = "auth_sessions"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(32), index=True)
    created_at: Mapped[int] = mapped_column(BigInteger, default=now_ms)
    expires_at: Mapped[int] = mapped_column(BigInteger)
    last_seen: Mapped[int] = mapped_column(BigInteger, default=now_ms)
    user_agent: Mapped[str] = mapped_column(String(200), default="")


class SharedBook(Base):
    """A practice book an admin shared with everyone (after confirming they have the right to). People add a
    copy to their own books; the shared one can be withdrawn without touching those copies."""

    __tablename__ = "shared_books"

    id: Mapped[str] = mapped_column(String(48), primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    short: Mapped[str] = mapped_column(String(40))
    file_key: Mapped[str] = mapped_column(String(400))
    size: Mapped[int] = mapped_column(BigInteger)
    pages: Mapped[int | None] = mapped_column(Integer, nullable=True)
    template: Mapped[str | None] = mapped_column(String(32), nullable=True)
    exercises: Mapped[list] = mapped_column(JSON, default=list)
    # where it came from: the admin's book
    from_user: Mapped[str] = mapped_column(String(32))
    from_book: Mapped[str] = mapped_column(String(48))
    shared_by: Mapped[str] = mapped_column(String(32))
    shared_at: Mapped[int] = mapped_column(BigInteger, default=now_ms)
    rights_confirmed: Mapped[bool] = mapped_column(Boolean, default=False)


class SiteSetting(Base):
    """Settings for the whole site, set by an admin: "options" -> {"home_messages": false} turns an option off for
    everyone (api/options)."""

    __tablename__ = "site_settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[dict] = mapped_column(JSON, default=dict)
    updated_at: Mapped[int] = mapped_column(BigInteger, default=now_ms, onupdate=now_ms)

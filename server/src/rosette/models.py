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

    __table_args__ = (Index("ix_pieces_user_created", "user_id", "created_at"),)

"""The learning log: time spent learning a piece, noted by hand. It is kept apart from the practice log: it isn't
counted in practice time, goals, streaks or graphs.

GET    /api/learning          my entries, newest day first
POST   /api/learning          a new entry {day, minutes, title, pieceId?, note?}
PATCH  /api/learning/{id}     change it (any of those fields)
DELETE /api/learning/{id}
"""

import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..auth import User, current_user
from ..models import LearningEntry, Piece, new_id
from . import deps
from .pieces import CamelModel

router = APIRouter(prefix="/api/learning", tags=["learning"])

Db = Annotated[Session, Depends(deps.db)]
Me = Annotated[User, Depends(current_user)]
DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MAX_ENTRIES = 20_000


def _day(v: str | None) -> str | None:
    if v is not None and not DAY.match(v):
        raise ValueError("day must be YYYY-MM-DD")
    return v


class EntryOut(CamelModel):
    id: str
    day: str
    minutes: int
    title: str
    piece_id: str | None
    note: str
    created_at: int


class EntryIn(CamelModel):
    day: str
    minutes: int = Field(ge=1, le=1440)
    title: str = Field(max_length=200)
    piece_id: str | None = Field(None, max_length=32)
    note: str = Field("", max_length=4000)

    @field_validator("day")
    @classmethod
    def _check_day(cls, v: str | None) -> str | None:
        return _day(v)


class EntryPatch(CamelModel):
    day: str | None = None
    minutes: int | None = Field(None, ge=1, le=1440)
    title: str | None = Field(None, max_length=200)
    piece_id: str | None = Field(None, max_length=32)
    note: str | None = Field(None, max_length=4000)

    @field_validator("day")
    @classmethod
    def _check_day(cls, v: str | None) -> str | None:
        return _day(v)


def _get(db: Session, me: User, entry_id: str) -> LearningEntry:
    e = db.get(LearningEntry, (me.id, entry_id))
    if not e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such entry")
    return e


def _apply(db: Session, me: User, e: LearningEntry, fields: dict) -> None:
    if "piece_id" in fields:
        pid = fields["piece_id"]
        p = db.get(Piece, pid) if pid else None
        e.piece_id = p.id if p and p.user_id == me.id else None  # only one of my pieces
        if p and p.user_id == me.id and not (fields.get("title") or "").strip():
            fields["title"] = p.title
    if "title" in fields:
        title = " ".join((fields["title"] or "").split())
        if not title:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Say which piece you were learning.")
        e.title = title
    for k in ("day", "minutes"):
        if fields.get(k) is not None:
            setattr(e, k, fields[k])
    if fields.get("note") is not None:
        e.note = fields["note"].strip()


@router.get("", response_model=list[EntryOut])
def list_entries(db: Db, me: Me) -> list[EntryOut]:
    q = select(LearningEntry).where(LearningEntry.user_id == me.id)
    rows = db.scalars(q.order_by(LearningEntry.day.desc(), LearningEntry.created_at.desc())).all()
    return [EntryOut.model_validate(r) for r in rows]


@router.post("", response_model=EntryOut, status_code=status.HTTP_201_CREATED)
def add_entry(body: EntryIn, db: Db, me: Me) -> EntryOut:
    count = db.scalar(select(func.count()).select_from(LearningEntry).where(LearningEntry.user_id == me.id))
    if count >= MAX_ENTRIES:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Up to {MAX_ENTRIES} entries.")
    e = LearningEntry(user_id=me.id, id=new_id(), note="")
    _apply(db, me, e, body.model_dump())
    db.add(e)
    db.commit()
    return EntryOut.model_validate(e)


@router.patch("/{entry_id}", response_model=EntryOut)
def change_entry(entry_id: str, body: EntryPatch, db: Db, me: Me) -> EntryOut:
    e = _get(db, me, entry_id)
    _apply(db, me, e, body.model_dump(exclude_unset=True))
    db.commit()
    return EntryOut.model_validate(e)


@router.delete("/{entry_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_entry(entry_id: str, db: Db, me: Me) -> None:
    db.delete(_get(db, me, entry_id))
    db.commit()

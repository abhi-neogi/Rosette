"""The practice log.

GET    /api/practice/sessions?since=YYYY-MM-DD   my sessions (all, or from a day on)
PUT    /api/practice/sessions/{id}                save a session (made or changed); the same id replaces it
POST   /api/practice/sessions/{id}                the same, for navigator.sendBeacon when a page closes
DELETE /api/practice/sessions/{id}
GET    /api/practice/settings                     { goalMin }
PUT    /api/practice/settings
"""

import re
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import User, current_user
from ..models import Piece, PracticeSession, UserPrefs, now_ms
from . import deps
from .pieces import CamelModel

router = APIRouter(prefix="/api/practice", tags=["practice"])

DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
SESSION_ID = re.compile(r"^[A-Za-z0-9_-]{4,48}$")
MAX_SESSION_BYTES = 256 << 10


class SessionIn(CamelModel):
    """The fields the server relies on are checked; anything else the app keeps in a session is stored as is."""

    model_config = CamelModel.model_config | {"extra": "allow"}

    start: int = Field(ge=0)
    day: str
    seconds: float = Field(ge=0, le=86400)
    item_id: str = Field(max_length=80)
    book: str = Field(max_length=64)
    kind: str = Field("", max_length=40)
    title: str = Field(max_length=200)
    ex_key: str = Field("", max_length=300)
    bpms: list[int] = Field(default_factory=list, max_length=200)
    max_bpm: int | None = None
    takes: list[dict[str, Any]] = Field(default_factory=list, max_length=500)
    note: str = Field("", max_length=4000)
    piece_id: str | None = Field(None, max_length=32)

    @field_validator("day")
    @classmethod
    def _day(cls, v: str) -> str:
        if not DAY.match(v):
            raise ValueError("day must be YYYY-MM-DD")
        return v


class PracticeSettings(CamelModel):
    goal_min: int = Field(30, ge=1, le=600)


Db = Annotated[Session, Depends(deps.db)]
Me = Annotated[User, Depends(current_user)]


def _limit(request: Request) -> None:
    if int(request.headers.get("content-length") or 0) > MAX_SESSION_BYTES:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "Session too large.")


@router.get("/sessions")
def list_sessions(db: Db, me: Me, since: Annotated[str | None, Query(pattern=DAY.pattern)] = None) -> list[dict]:
    q = select(PracticeSession).where(PracticeSession.user_id == me.id)
    if since:
        q = q.where(PracticeSession.day >= since)
    rows = db.scalars(q.order_by(PracticeSession.day, PracticeSession.updated_at)).all()
    return [{**r.data, "id": r.id, "updated": r.updated_at} for r in rows]


def _save(session_id: str, body: SessionIn, db: Session, me: User) -> dict:
    if not SESSION_ID.match(session_id):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Bad session id")
    data = body.model_dump(by_alias=True)
    data["seconds"] = round(body.seconds)
    if body.piece_id:  # only a piece of this user can be linked
        p = db.get(Piece, body.piece_id)
        if not p or p.user_id != me.id:
            data["pieceId"] = None
    row = db.get(PracticeSession, (me.id, session_id))
    if not row:
        row = PracticeSession(user_id=me.id, id=session_id)
        db.add(row)
    row.day, row.item_id, row.book = body.day, body.item_id, body.book
    row.piece_id, row.seconds, row.data = data.get("pieceId"), data["seconds"], data
    row.updated_at = now_ms()
    db.commit()
    return {**data, "id": session_id, "updated": row.updated_at}


@router.put("/sessions/{session_id}", dependencies=[Depends(_limit)])
def put_session(session_id: str, body: SessionIn, db: Db, me: Me) -> dict:
    return _save(session_id, body, db, me)


@router.post("/sessions/{session_id}", dependencies=[Depends(_limit)])
def post_session(session_id: str, body: SessionIn, db: Db, me: Me) -> dict:
    return _save(session_id, body, db, me)


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_session(session_id: str, db: Db, me: Me) -> None:
    row = db.get(PracticeSession, (me.id, session_id))
    if not row:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such session")
    db.delete(row)
    db.commit()


@router.get("/settings", response_model=PracticeSettings)
def get_settings(db: Db, me: Me) -> PracticeSettings:
    prefs = db.get(UserPrefs, me.id)
    return PracticeSettings(**(prefs.practice or {})) if prefs and prefs.practice else PracticeSettings()


@router.put("/settings", response_model=PracticeSettings)
def put_settings(body: PracticeSettings, db: Db, me: Me) -> PracticeSettings:
    prefs = db.get(UserPrefs, me.id) or UserPrefs(user_id=me.id)
    prefs.practice = body.model_dump(by_alias=True)
    db.merge(prefs)
    db.commit()
    return body

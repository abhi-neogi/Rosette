"""Looking after accounts (admins only).

    GET    /api/admin/users                    everyone, with how much they've used the app
    PATCH  /api/admin/users/{id}               { role, disabled, grants }
    POST   /api/admin/users/{id}/reset-password  -> { password }: a one-time password to pass on
    DELETE /api/admin/users/{id}               remove the account (their data is kept, not destroyed)

An admin can't remove their own admin access, and the last admin can't be removed.
"""

import secrets
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import accounts
from ..auth import FEATURES, User, require_admin
from ..models import Piece, PracticeSession, Recording, UserRow, now_ms
from . import deps
from .me import public_user

router = APIRouter(prefix="/api/admin", tags=["admin"])

Db = Annotated[Session, Depends(deps.db)]
Admin = Annotated[User, Depends(require_admin)]


class UserUpdate(BaseModel):
    role: str | None = None
    disabled: bool | None = None
    grants: list[str] | None = None


def _target(db: Session, uid: str) -> UserRow:
    u = db.get(UserRow, uid)
    if not u or u.deleted_at:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such user")
    return u


def _counts(db: Session, model, col) -> dict[str, int]:
    return dict(db.execute(select(model.user_id, col).group_by(model.user_id)).all())


@router.get("/users")
def list_users(db: Db, _: Admin) -> dict:
    pieces = _counts(db, Piece, func.count().filter(Piece.deleted_at.is_(None)))
    seconds = _counts(db, PracticeSession, func.coalesce(func.sum(PracticeSession.seconds), 0))
    recs = _counts(db, Recording, func.count().filter(Recording.deleted_at.is_(None)))
    users = []
    for u in db.scalars(select(UserRow).where(UserRow.deleted_at.is_(None)).order_by(UserRow.created_at)):
        users.append({**public_user(u), "pieces": pieces.get(u.id, 0), "minutes": round((seconds.get(u.id) or 0) / 60),
                      "recordings": recs.get(u.id, 0)})  # fmt: skip
    features = {k: {"name": f["name"], "about": f["about"], "roles": sorted(f["roles"])} for k, f in FEATURES.items()}
    return {"users": users, "features": features}


@router.patch("/users/{uid}")
def update_user(uid: str, body: UserUpdate, db: Db, me: Admin) -> dict:
    u = _target(db, uid)
    demoting = (body.role == "user" and u.role == "admin") or (body.disabled and u.role == "admin")
    if u.id == me.id and demoting:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "You can't remove your own admin access.")
    if demoting and accounts.count_admins(db) <= 1:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "There must always be one admin.")
    if body.role in ("admin", "user"):
        u.role = body.role
    if body.disabled is not None:
        u.disabled = body.disabled
    if body.grants is not None:
        u.grants = sorted({g for g in body.grants if g in FEATURES})
    db.commit()
    if u.disabled:
        accounts.end_all_sessions(db, u.id)
    return public_user(u)


@router.post("/users/{uid}/reset-password")
def reset_password(uid: str, db: Db, _: Admin) -> dict:
    u = _target(db, uid)
    temp = secrets.token_urlsafe(9)
    u.password_hash = accounts.hash_password(temp)
    db.commit()
    accounts.end_all_sessions(db, u.id)
    return {"password": temp}


@router.delete("/users/{uid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(uid: str, db: Db, me: Admin) -> None:
    u = _target(db, uid)
    if u.id == me.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "You can't delete your own account here.")
    if u.role == "admin" and accounts.count_admins(db) <= 1:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "There must always be one admin.")
    # the account goes; the name and email are freed; pieces, log and recordings stay (stored under the id)
    u.deleted_at, u.disabled = now_ms(), True
    u.username_key = f"~{u.id}"[:32]
    u.email = None
    u.google_sub = None
    db.commit()
    accounts.end_all_sessions(db, u.id)
